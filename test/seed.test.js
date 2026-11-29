import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { listInvoices } from '../src/services/invoices.js';
import { listProducts } from '../src/services/products.js';
import { assertInvariants, NOW } from './helpers.js';

test('seed data is internally consistent and exercises each business rule', () => {
  const db = openDb(':memory:');
  const now = () => new Date(NOW);
  const counts = seed(db, { now });
  assert.deepEqual(counts, { retailers: 6, products: 10, lots: 23, orders: 6, invoices: 3 });
  assertInvariants(db);

  const ctx = { db, now, minShelfLifeDays: 14 };
  const statuses = listInvoices(ctx, {}).data.map((i) => i.status).sort();
  assert.deepEqual(statuses, ['open', 'overdue', 'paid']);

  const overdue = listInvoices(ctx, { status: 'overdue' }).data[0];
  assert.equal(overdue.paid_cents, 30_000);
  assert.ok(overdue.days_overdue > 0);

  // Product 1 has a short-dated lot (80 units) that must not count as available.
  const p1 = listProducts(ctx, { q: 'MC-CHW-CIT' }).data[0];
  assert.equal(p1.available_quantity, 300 + 500 - 40); // two healthy lots minus the 40 shipped in the paid order
});
