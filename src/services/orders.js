import { tx } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { Validator, pagination, toId } from '../validate.js';
import { audit } from './audit.js';
import { createInvoice, invoiceForOrder } from './invoices.js';
import { sellableCutoff } from './products.js';
import { creditExposure } from './retailers.js';

export const ORDER_STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];

/** The order lifecycle. Anything not listed here is rejected with 409. */
export const TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

/**
 * First-expired, first-out: take stock from the lot that expires soonest, spilling into the
 * next lot as needed. Only active lots with enough shelf life left are eligible.
 * Reads only; the caller writes the result inside its transaction.
 */
function planAllocation(ctx, productId, quantity) {
  const lots = ctx.db
    .prepare(
      `SELECT id, quantity_on_hand FROM inventory_lots
       WHERE product_id = ? AND status = 'active' AND quantity_on_hand > 0 AND expires_on >= ?
       ORDER BY expires_on, id`,
    )
    .all(productId, sellableCutoff(ctx));
  const available = lots.reduce((sum, l) => sum + l.quantity_on_hand, 0);
  const picks = [];
  let remaining = quantity;
  for (const lot of lots) {
    if (remaining === 0) break;
    const take = Math.min(lot.quantity_on_hand, remaining);
    picks.push({ lotId: lot.id, quantity: take });
    remaining -= take;
  }
  return { picks, available, short: remaining > 0 };
}

export function placeOrder(ctx, body) {
  const v = new Validator();
  const retailerId = v.int(body.retailer_id, 'retailer_id');
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50) {
    v.fail('items', 'must be an array of 1 to 50 order lines');
  } else {
    body.items.forEach((item, i) => {
      const line = item && typeof item === 'object' ? item : {};
      v.int(line.product_id, `items[${i}].product_id`);
      v.int(line.quantity, `items[${i}].quantity`, { min: 1, max: 10_000 });
    });
  }
  v.finish();

  // The same product on two lines is one line with the summed quantity.
  const wanted = new Map();
  for (const { product_id, quantity } of body.items) {
    wanted.set(product_id, (wanted.get(product_id) ?? 0) + quantity);
  }

  const orderId = tx(ctx.db, () => {
    const retailer = ctx.db.prepare('SELECT * FROM retailers WHERE id = ?').get(retailerId);
    if (!retailer) throw notFound('Retailer', retailerId);
    if (!retailer.active) throw conflict('RETAILER_INACTIVE', `Retailer ${retailerId} is not active`);

    const lines = [];
    for (const [productId, quantity] of wanted) {
      const product = ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) throw notFound('Product', productId);
      if (!product.active) throw conflict('PRODUCT_UNAVAILABLE', `Product ${product.sku} is not active`);
      lines.push({ product, quantity, plan: planAllocation(ctx, productId, quantity) });
    }

    // Report every shortage at once, and change nothing if there is any.
    const shortages = lines
      .filter((l) => l.plan.short)
      .map((l) => ({
        product_id: l.product.id,
        sku: l.product.sku,
        requested: l.quantity,
        available: l.plan.available,
      }));
    if (shortages.length > 0) {
      throw conflict('INSUFFICIENT_STOCK', 'Not enough sellable stock for one or more products', { shortages });
    }

    const total = lines.reduce((sum, l) => sum + l.quantity * l.product.unit_price_cents, 0);
    const exposure = creditExposure(ctx, retailerId);
    if (exposure + total > retailer.credit_limit_cents) {
      throw conflict('CREDIT_LIMIT_EXCEEDED', 'This order would exceed the retailer credit limit', {
        credit_limit_cents: retailer.credit_limit_cents,
        exposure_cents: exposure,
        order_total_cents: total,
      });
    }

    const created = ctx.db
      .prepare('INSERT INTO orders (retailer_id, status, total_cents, created_at) VALUES (?, ?, ?, ?)')
      .run(retailerId, 'pending', total, ctx.now().toISOString());
    const id = Number(created.lastInsertRowid);

    for (const line of lines) {
      const item = ctx.db
        .prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES (?, ?, ?, ?)')
        .run(id, line.product.id, line.quantity, line.product.unit_price_cents);
      for (const pick of line.plan.picks) {
        ctx.db
          .prepare('INSERT INTO order_allocations (order_item_id, lot_id, quantity) VALUES (?, ?, ?)')
          .run(Number(item.lastInsertRowid), pick.lotId, pick.quantity);
        ctx.db
          .prepare('UPDATE inventory_lots SET quantity_on_hand = quantity_on_hand - ? WHERE id = ?')
          .run(pick.quantity, pick.lotId);
      }
    }
    audit(ctx, 'order.created', 'order', id, { retailer_id: retailerId, total_cents: total });
    return id;
  });
  return getOrder(ctx, orderId);
}

export function getOrder(ctx, rawId) {
  const id = toId(rawId);
  const order =
    id &&
    ctx.db
      .prepare(
        `SELECT o.*, r.name AS retailer_name FROM orders o
         JOIN retailers r ON r.id = o.retailer_id WHERE o.id = ?`,
      )
      .get(id);
  if (!order) throw notFound('Order', rawId);

  const items = ctx.db
    .prepare(
      `SELECT oi.id, oi.product_id, p.sku, p.name, oi.quantity, oi.unit_price_cents
       FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ? ORDER BY oi.id`,
    )
    .all(id);
  const allocationsFor = ctx.db.prepare(
    `SELECT oa.lot_id, l.lot_code, l.expires_on, oa.quantity
     FROM order_allocations oa JOIN inventory_lots l ON l.id = oa.lot_id
     WHERE oa.order_item_id = ? ORDER BY l.expires_on, l.id`,
  );
  return {
    ...order,
    items: items.map((item) => ({
      product_id: item.product_id,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
      line_total_cents: item.quantity * item.unit_price_cents,
      lots: allocationsFor.all(item.id).map((a) => ({ ...a })),
    })),
    invoice: invoiceForOrder(ctx, id),
  };
}

export function listOrders(ctx, query) {
  const v = new Validator();
  const { limit, offset } = pagination(query, v);
  const retailerId = v.qint(query.retailer_id, 'retailer_id', { optional: true });
  const status = v.oneOf(query.status, 'status', ORDER_STATUSES, { optional: true });
  v.finish();

  const where = [];
  const params = [];
  if (retailerId) {
    where.push('o.retailer_id = ?');
    params.push(retailerId);
  }
  if (status) {
    where.push('o.status = ?');
    params.push(status);
  }
  params.push(limit, offset);
  const rows = ctx.db
    .prepare(
      `SELECT o.id, o.retailer_id, r.name AS retailer_name, o.status, o.total_cents, o.created_at,
              (SELECT COUNT(*) FROM order_items WHERE order_id = o.id) AS item_count
       FROM orders o JOIN retailers r ON r.id = o.retailer_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY o.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params);
  return { data: rows.map((r) => ({ ...r })), limit, offset };
}

export function transitionOrder(ctx, rawId, body) {
  const v = new Validator();
  const next = v.oneOf(body.status, 'status', ORDER_STATUSES);
  v.finish();

  const id = tx(ctx.db, () => {
    const oid = toId(rawId);
    const order = oid && ctx.db.prepare('SELECT * FROM orders WHERE id = ?').get(oid);
    if (!order) throw notFound('Order', rawId);

    const allowed = TRANSITIONS[order.status];
    if (!allowed.includes(next)) {
      throw conflict('INVALID_TRANSITION', `An order that is ${order.status} cannot become ${next}`, {
        from: order.status,
        to: next,
        allowed,
      });
    }

    const stamp = ctx.now().toISOString();
    ctx.db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(next, order.id);
    if (next === 'shipped') {
      ctx.db.prepare('UPDATE orders SET shipped_at = ? WHERE id = ?').run(stamp, order.id);
      createInvoice(ctx, order);
    } else if (next === 'delivered') {
      ctx.db.prepare('UPDATE orders SET delivered_at = ? WHERE id = ?').run(stamp, order.id);
    } else if (next === 'cancelled') {
      ctx.db.prepare('UPDATE orders SET cancelled_at = ? WHERE id = ?').run(stamp, order.id);
      const allocations = ctx.db
        .prepare(
          `SELECT oa.lot_id, oa.quantity FROM order_allocations oa
           JOIN order_items oi ON oi.id = oa.order_item_id WHERE oi.order_id = ?`,
        )
        .all(order.id);
      for (const a of allocations) {
        ctx.db
          .prepare('UPDATE inventory_lots SET quantity_on_hand = quantity_on_hand + ? WHERE id = ?')
          .run(a.quantity, a.lot_id);
      }
    }
    audit(ctx, 'order.status_changed', 'order', order.id, { from: order.status, to: next });
    return order.id;
  });
  return getOrder(ctx, id);
}
