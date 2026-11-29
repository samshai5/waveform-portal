import { notFound } from '../errors.js';
import { addDays, today } from '../dates.js';
import { Validator, pagination, toId } from '../validate.js';

/** Lots must have at least this much shelf life left to be sold (ctx.minShelfLifeDays). */
export const sellableCutoff = (ctx) => addDays(today(ctx), ctx.minShelfLifeDays);

const AVAILABLE_SQL = `COALESCE((SELECT SUM(l.quantity_on_hand) FROM inventory_lots l
  WHERE l.product_id = p.id AND l.status = 'active' AND l.expires_on >= ?), 0)`;

export function listProducts(ctx, query) {
  const v = new Validator();
  const { limit, offset } = pagination(query, v);
  v.finish();

  const params = [sellableCutoff(ctx)];
  let filter = '';
  if (query.q) {
    filter = 'AND (p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ?)';
    const like = `%${String(query.q)}%`;
    params.push(like, like, like);
  }
  params.push(limit, offset);
  const rows = ctx.db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.brand, p.unit_price_cents, ${AVAILABLE_SQL} AS available_quantity
       FROM products p WHERE p.active = 1 ${filter} ORDER BY p.name LIMIT ? OFFSET ?`,
    )
    .all(...params);
  return { data: rows.map((r) => ({ ...r })), limit, offset };
}

export function getProduct(ctx, rawId) {
  const id = toId(rawId);
  const product =
    id &&
    ctx.db
      .prepare(`SELECT p.id, p.sku, p.name, p.brand, p.unit_price_cents, p.active, ${AVAILABLE_SQL} AS available_quantity
                FROM products p WHERE p.id = ?`)
      .get(sellableCutoff(ctx), id);
  if (!product) throw notFound('Product', rawId);
  const lots = ctx.db
    .prepare(
      `SELECT id, lot_code, quantity_on_hand, received_on, expires_on, status
       FROM inventory_lots WHERE product_id = ? ORDER BY expires_on, id`,
    )
    .all(id);
  return { ...product, active: Boolean(product.active), lots: lots.map((l) => ({ ...l })) };
}
