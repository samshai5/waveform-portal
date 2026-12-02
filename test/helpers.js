import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/http/server.js';

/** "Today" for every test unless a test moves the clock. */
export const NOW = '2026-11-25T12:00:00Z';

export function makeCtx(overrides = {}) {
  const db = openDb(':memory:');
  const clock = { current: new Date(NOW) };
  const ctx = { db, now: () => new Date(clock.current), minShelfLifeDays: 14, ...overrides };
  return { ctx, db, clock };
}

/**
 * Today is 2026-11-25, so sellable lots must expire on or after 2026-12-09.
 *   product 1 ($10.00): lot A 10 units exp 2026-12-20, lot B 20 units exp 2027-03-01,
 *                       lot C 50 units exp 2026-12-01 (too close to expiry to sell)
 *   product 2 ($5.00):  lot D 5 units exp 2027-06-01
 *   retailer 1: credit limit $1,000.00, net 30.  retailer 2: inactive.
 */
export function loadFixture(db) {
  db.prepare(
    `INSERT INTO retailers (id, name, license_number, email, city, credit_limit_cents, payment_terms_days, active)
     VALUES (1, 'Test Retailer', 'FAKE-1', 'a@example.test', 'Testville', 100000, 30, 1),
            (2, 'Inactive Retailer', 'FAKE-2', 'b@example.test', 'Testville', 100000, 30, 0)`,
  ).run();
  db.prepare(
    `INSERT INTO products (id, sku, name, brand, unit_price_cents)
     VALUES (1, 'SKU-1', 'Product One', 'Brand', 1000), (2, 'SKU-2', 'Product Two', 'Brand', 500)`,
  ).run();
  db.prepare(
    `INSERT INTO inventory_lots (id, product_id, lot_code, quantity_on_hand, received_on, expires_on)
     VALUES (1, 1, 'A', 10, '2026-10-01', '2026-12-20'),
            (2, 1, 'B', 20, '2026-10-01', '2027-03-01'),
            (3, 1, 'C', 50, '2026-10-01', '2026-12-01'),
            (4, 2, 'D', 5,  '2026-10-01', '2027-06-01')`,
  ).run();
}

export const lotQty = (db, id) => db.prepare('SELECT quantity_on_hand AS q FROM inventory_lots WHERE id = ?').get(id).q;

/** Rules that must hold no matter what happened before. */
export function assertInvariants(db) {
  const badTotals = db
    .prepare(
      `SELECT o.id FROM orders o
       WHERE o.total_cents != (SELECT COALESCE(SUM(quantity * unit_price_cents), 0) FROM order_items WHERE order_id = o.id)`,
    )
    .all();
  assert.deepEqual(badTotals, [], 'order total must equal the sum of its lines');

  const badAllocs = db
    .prepare(
      `SELECT oi.id FROM order_items oi
       WHERE oi.quantity != (SELECT COALESCE(SUM(quantity), 0) FROM order_allocations WHERE order_item_id = oi.id)`,
    )
    .all();
  assert.deepEqual(badAllocs, [], 'every order line must be fully allocated to lots');

  const negative = db.prepare('SELECT id FROM inventory_lots WHERE quantity_on_hand < 0').all();
  assert.deepEqual(negative, [], 'stock must never go negative');
}

export async function startApp(options = {}) {
  const { ctx, db, clock } = makeCtx();
  loadFixture(db);
  const server = createApp({ db, now: ctx.now, minShelfLifeDays: 14, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined };
  };
  return { ctx, db, clock, base, call, close: () => new Promise((r) => server.close(r)) };
}

/** Runs fn and returns the AppError it throws (fails the test if nothing is thrown). */
export function thrown(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  assert.fail('expected the call to throw');
}
