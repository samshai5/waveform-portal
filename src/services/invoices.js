import { tx } from '../db.js';
import { addDays, daysBetween, today } from '../dates.js';
import { conflict, notFound } from '../errors.js';
import { Validator, pagination, toId } from '../validate.js';
import { audit } from './audit.js';

const PAID_SQL = '(SELECT COALESCE(SUM(amount_cents), 0) FROM payments WHERE invoice_id = i.id)';

/** Adds balance, status (paid / open / overdue), and days overdue, using the injected clock. */
export function presentInvoice(ctx, row) {
  const balance = row.amount_cents - row.paid_cents;
  const now = today(ctx);
  const status = balance <= 0 ? 'paid' : row.due_on < now ? 'overdue' : 'open';
  return {
    id: row.id,
    order_id: row.order_id,
    retailer_id: row.retailer_id,
    issued_on: row.issued_on,
    due_on: row.due_on,
    amount_cents: row.amount_cents,
    paid_cents: row.paid_cents,
    balance_cents: balance,
    status,
    days_overdue: status === 'overdue' ? daysBetween(row.due_on, now) : 0,
  };
}

/** Called when an order ships. Due date = ship date + the retailer's payment terms. */
export function createInvoice(ctx, order) {
  const retailer = ctx.db.prepare('SELECT payment_terms_days FROM retailers WHERE id = ?').get(order.retailer_id);
  const issued = today(ctx);
  const due = addDays(issued, retailer.payment_terms_days);
  const res = ctx.db
    .prepare('INSERT INTO invoices (order_id, retailer_id, issued_on, due_on, amount_cents) VALUES (?, ?, ?, ?, ?)')
    .run(order.id, order.retailer_id, issued, due, order.total_cents);
  const id = Number(res.lastInsertRowid);
  audit(ctx, 'invoice.issued', 'invoice', id, { order_id: order.id, amount_cents: order.total_cents, due_on: due });
  return id;
}

export function getInvoice(ctx, rawId) {
  const id = toId(rawId);
  const row =
    id && ctx.db.prepare(`SELECT i.*, ${PAID_SQL} AS paid_cents FROM invoices i WHERE i.id = ?`).get(id);
  if (!row) throw notFound('Invoice', rawId);
  const payments = ctx.db
    .prepare('SELECT id, amount_cents, paid_on FROM payments WHERE invoice_id = ? ORDER BY id')
    .all(id);
  return { ...presentInvoice(ctx, row), payments: payments.map((p) => ({ ...p })) };
}

export function invoiceForOrder(ctx, orderId) {
  const row = ctx.db.prepare(`SELECT i.*, ${PAID_SQL} AS paid_cents FROM invoices i WHERE i.order_id = ?`).get(orderId);
  return row ? presentInvoice(ctx, row) : null;
}

export function listInvoices(ctx, query) {
  const v = new Validator();
  const { limit, offset } = pagination(query, v);
  const retailerId = v.qint(query.retailer_id, 'retailer_id', { optional: true });
  const status = v.oneOf(query.status, 'status', ['open', 'overdue', 'paid'], { optional: true });
  v.finish();

  const where = [];
  const params = [];
  if (retailerId) {
    where.push('retailer_id = ?');
    params.push(retailerId);
  }
  if (status === 'paid') where.push('amount_cents <= paid_cents');
  if (status === 'open' || status === 'overdue') {
    where.push(`amount_cents > paid_cents AND due_on ${status === 'open' ? '>=' : '<'} ?`);
    params.push(today(ctx));
  }
  params.push(limit, offset);
  const rows = ctx.db
    .prepare(
      `SELECT * FROM (SELECT i.*, ${PAID_SQL} AS paid_cents FROM invoices i)
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY due_on, id LIMIT ? OFFSET ?`,
    )
    .all(...params);
  return { data: rows.map((r) => presentInvoice(ctx, r)), limit, offset };
}

export function recordPayment(ctx, rawId, body) {
  const v = new Validator();
  const amount = v.int(body.amount_cents, 'amount_cents', { min: 1, max: 1_000_000_000 });
  const paidOn = v.date(body.paid_on, 'paid_on', { optional: true }) ?? today(ctx);
  v.finish();

  return tx(ctx.db, () => {
    const invoice = getInvoice(ctx, rawId);
    if (amount > invoice.balance_cents) {
      throw conflict('OVERPAYMENT', 'Payment exceeds the invoice balance', {
        balance_cents: invoice.balance_cents,
        attempted_cents: amount,
      });
    }
    const res = ctx.db
      .prepare('INSERT INTO payments (invoice_id, amount_cents, paid_on) VALUES (?, ?, ?)')
      .run(invoice.id, amount, paidOn);
    audit(ctx, 'payment.recorded', 'invoice', invoice.id, {
      payment_id: Number(res.lastInsertRowid),
      amount_cents: amount,
    });
    return getInvoice(ctx, invoice.id);
  });
}
