import { notFound } from '../errors.js';
import { Validator, pagination, toId } from '../validate.js';

/**
 * Credit exposure = everything ordered (not cancelled) minus everything paid.
 * It counts orders from the moment they are placed, not only once invoiced.
 */
export function creditExposure(ctx, retailerId) {
  const row = ctx.db
    .prepare(
      `SELECT
         COALESCE((SELECT SUM(total_cents) FROM orders WHERE retailer_id = ? AND status != 'cancelled'), 0)
         - COALESCE((SELECT SUM(p.amount_cents) FROM payments p
                     JOIN invoices i ON i.id = p.invoice_id WHERE i.retailer_id = ?), 0) AS exposure`,
    )
    .get(retailerId, retailerId);
  return row.exposure;
}

function present(ctx, r) {
  const exposure = creditExposure(ctx, r.id);
  return {
    ...r,
    active: Boolean(r.active),
    exposure_cents: exposure,
    available_credit_cents: r.credit_limit_cents - exposure,
  };
}

export function listRetailers(ctx, query) {
  const v = new Validator();
  const { limit, offset } = pagination(query, v);
  v.finish();
  const rows = ctx.db.prepare('SELECT * FROM retailers ORDER BY name LIMIT ? OFFSET ?').all(limit, offset);
  return { data: rows.map((r) => present(ctx, r)), limit, offset };
}

export function getRetailer(ctx, rawId) {
  const id = toId(rawId);
  const row = id && ctx.db.prepare('SELECT * FROM retailers WHERE id = ?').get(id);
  if (!row) throw notFound('Retailer', rawId);
  return present(ctx, row);
}
