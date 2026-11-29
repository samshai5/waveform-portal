import { tx } from '../db.js';
import { addDays, today } from '../dates.js';
import { conflict, notFound } from '../errors.js';
import { Validator, pagination, toId } from '../validate.js';
import { audit } from './audit.js';

const LOT_CODE = /^[A-Za-z0-9._-]+$/;

/** Receive a new lot of stock into the warehouse. */
export function receiveLot(ctx, body) {
  const v = new Validator();
  const input = {
    product_id: v.int(body.product_id, 'product_id'),
    lot_code: v.str(body.lot_code, 'lot_code', { max: 40, pattern: LOT_CODE }),
    quantity: v.int(body.quantity, 'quantity', { min: 1, max: 1_000_000 }),
    expires_on: v.date(body.expires_on, 'expires_on'),
  };
  v.finish();
  const received_on = today(ctx);
  if (input.expires_on <= received_on) {
    v.fail('expires_on', 'must be after today');
    v.finish();
  }

  return tx(ctx.db, () => {
    const product = ctx.db.prepare('SELECT id, active FROM products WHERE id = ?').get(input.product_id);
    if (!product) throw notFound('Product', input.product_id);
    if (!product.active) throw conflict('PRODUCT_UNAVAILABLE', `Product ${input.product_id} is not active`);
    let id;
    try {
      const res = ctx.db
        .prepare(
          `INSERT INTO inventory_lots (product_id, lot_code, quantity_on_hand, received_on, expires_on)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(input.product_id, input.lot_code, input.quantity, received_on, input.expires_on);
      id = Number(res.lastInsertRowid);
    } catch (err) {
      if (/UNIQUE constraint failed/.test(err.message)) {
        throw conflict('DUPLICATE_LOT', `Lot ${input.lot_code} already exists for product ${input.product_id}`);
      }
      throw err;
    }
    audit(ctx, 'lot.received', 'lot', id, input);
    return getLot(ctx, id);
  });
}

export function getLot(ctx, rawId) {
  const id = toId(rawId);
  const lot = id && ctx.db.prepare('SELECT * FROM inventory_lots WHERE id = ?').get(id);
  if (!lot) throw notFound('Lot', rawId);
  return { ...lot };
}

/** ?expiring_within_days=N returns active lots with stock that expire within N days. */
export function listLots(ctx, query) {
  const v = new Validator();
  const { limit, offset } = pagination(query, v);
  const productId = v.qint(query.product_id, 'product_id', { optional: true });
  const within = v.qint(query.expiring_within_days, 'expiring_within_days', { min: 0, max: 3650, optional: true });
  v.finish();

  const where = [];
  const params = [];
  if (productId) {
    where.push('l.product_id = ?');
    params.push(productId);
  }
  if (within !== undefined) {
    where.push("l.status = 'active' AND l.quantity_on_hand > 0 AND l.expires_on <= ?");
    params.push(addDays(today(ctx), within));
  }
  params.push(limit, offset);
  const rows = ctx.db
    .prepare(
      `SELECT l.id, l.product_id, p.sku, l.lot_code, l.quantity_on_hand, l.received_on, l.expires_on, l.status
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY l.expires_on, l.id LIMIT ? OFFSET ?`,
    )
    .all(...params);
  return { data: rows.map((r) => ({ ...r })), limit, offset };
}

/**
 * Quarantine (or release) a lot, e.g. for a recall. Quarantined lots are never allocated.
 * Orders already allocated from the lot are not changed (phase 1 limitation).
 */
export function setLotStatus(ctx, rawId, body) {
  const v = new Validator();
  const status = v.oneOf(body.status, 'status', ['active', 'quarantined']);
  v.finish();
  return tx(ctx.db, () => {
    const lot = getLot(ctx, rawId);
    ctx.db.prepare('UPDATE inventory_lots SET status = ? WHERE id = ?').run(status, lot.id);
    audit(ctx, 'lot.status_changed', 'lot', lot.id, { from: lot.status, to: status });
    return getLot(ctx, lot.id);
  });
}
