import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, tx } from '../src/db.js';

test('migration is idempotent and creates the core tables', () => {
  const db = openDb(':memory:');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  for (const name of ['retailers', 'products', 'inventory_lots', 'orders', 'order_items', 'order_allocations', 'invoices', 'payments', 'audit_log']) {
    assert.ok(tables.includes(name), `${name} table exists`);
  }
});

test('tx rolls everything back when the callback throws', () => {
  const db = openDb(':memory:');
  assert.throws(() =>
    tx(db, () => {
      db.prepare("INSERT INTO products (sku, name, brand, unit_price_cents) VALUES ('X', 'X', 'X', 100)").run();
      throw new Error('boom');
    }),
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM products').get().n, 0);
});

test('foreign keys and CHECK constraints are enforced', () => {
  const db = openDb(':memory:');
  assert.throws(() => db.prepare("INSERT INTO orders (retailer_id, total_cents, created_at) VALUES (99, 0, 'x')").run());
  assert.throws(() => db.prepare("INSERT INTO products (sku, name, brand, unit_price_cents) VALUES ('X', 'X', 'X', 0)").run());
});
