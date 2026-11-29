import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrder, listOrders, placeOrder, transitionOrder } from '../src/services/orders.js';
import { getRetailer } from '../src/services/retailers.js';
import { assertInvariants, loadFixture, lotQty, makeCtx, thrown } from './helpers.js';

function setup() {
  const made = makeCtx();
  loadFixture(made.db);
  return made;
}
const order = (ctx, items, retailer_id = 1) => placeOrder(ctx, { retailer_id, items });

test('allocation is first-expired-first-out and spills across lots', () => {
  const { ctx, db } = setup();
  const o = order(ctx, [{ product_id: 1, quantity: 15 }]);

  assert.equal(o.status, 'pending');
  assert.equal(o.total_cents, 15_000);
  assert.deepEqual(o.items[0].lots.map((l) => [l.lot_code, l.quantity]), [['A', 10], ['B', 5]]);
  assert.equal(lotQty(db, 1), 0);
  assert.equal(lotQty(db, 2), 15);
  assert.equal(lotQty(db, 3), 50, 'short-dated lot C is never touched');
  assertInvariants(db);
});

test('an order is all-or-nothing: one short product leaves every lot untouched', () => {
  const { ctx, db } = setup();
  const err = thrown(() => order(ctx, [{ product_id: 1, quantity: 5 }, { product_id: 2, quantity: 99 }]));
  assert.equal(err.code, 'INSUFFICIENT_STOCK');
  assert.deepEqual(err.details.shortages, [{ product_id: 2, sku: 'SKU-2', requested: 99, available: 5 }]);
  assert.equal(lotQty(db, 1), 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 0);
});

test('every shortage is reported together', () => {
  const { ctx } = setup();
  const err = thrown(() => order(ctx, [{ product_id: 1, quantity: 31 }, { product_id: 2, quantity: 6 }]));
  assert.equal(err.details.shortages.length, 2);
});

test('the same product on two lines becomes one line', () => {
  const { ctx } = setup();
  const o = order(ctx, [{ product_id: 1, quantity: 2 }, { product_id: 1, quantity: 3 }]);
  assert.equal(o.items.length, 1);
  assert.equal(o.items[0].quantity, 5);
});

test('validation reports every bad field', () => {
  const { ctx } = setup();
  assert.equal(thrown(() => placeOrder(ctx, { retailer_id: 1, items: [] })).status, 422);
  const err = thrown(() => placeOrder(ctx, { retailer_id: 'x', items: [{ product_id: 1, quantity: 0 }, 'nope'] }));
  assert.deepEqual(Object.keys(err.details).sort(), ['items[0].quantity', 'items[1].product_id', 'items[1].quantity', 'retailer_id']);
});

test('unknown or inactive retailers and unknown products are rejected', () => {
  const { ctx } = setup();
  assert.equal(thrown(() => order(ctx, [{ product_id: 1, quantity: 1 }], 999)).status, 404);
  assert.equal(thrown(() => order(ctx, [{ product_id: 1, quantity: 1 }], 2)).code, 'RETAILER_INACTIVE');
  assert.equal(thrown(() => order(ctx, [{ product_id: 999, quantity: 1 }])).status, 404);
});

test('credit limit counts orders already placed, not just invoices', () => {
  const { ctx, db } = setup();
  db.prepare('UPDATE retailers SET credit_limit_cents = 26000 WHERE id = 1').run();
  order(ctx, [{ product_id: 1, quantity: 25 }]); // $250.00 of a $260.00 limit
  const err = thrown(() => order(ctx, [{ product_id: 2, quantity: 3 }])); // +$15.00
  assert.equal(err.code, 'CREDIT_LIMIT_EXCEEDED');
  assert.deepEqual(err.details, { credit_limit_cents: 26000, exposure_cents: 25000, order_total_cents: 1500 });
  assert.equal(getRetailer(ctx, '1').available_credit_cents, 1000);
});

test('lifecycle: invalid jumps are rejected and shipping issues an invoice with net terms', () => {
  const { ctx } = setup();
  const o = order(ctx, [{ product_id: 1, quantity: 4 }]);

  const err = thrown(() => transitionOrder(ctx, o.id, { status: 'shipped' }));
  assert.equal(err.code, 'INVALID_TRANSITION');
  assert.deepEqual(err.details.allowed, ['confirmed', 'cancelled']);

  transitionOrder(ctx, o.id, { status: 'confirmed' });
  const shipped = transitionOrder(ctx, o.id, { status: 'shipped' });
  assert.equal(shipped.invoice.amount_cents, 4000);
  assert.equal(shipped.invoice.issued_on, '2026-11-25');
  assert.equal(shipped.invoice.due_on, '2026-12-25'); // net 30
  assert.equal(shipped.invoice.status, 'open');

  assert.equal(thrown(() => transitionOrder(ctx, o.id, { status: 'cancelled' })).code, 'INVALID_TRANSITION');
  assert.equal(transitionOrder(ctx, o.id, { status: 'delivered' }).status, 'delivered');
  assert.equal(thrown(() => transitionOrder(ctx, o.id, { status: 'pending' })).code, 'INVALID_TRANSITION');
});

test('cancelling restores stock to the exact lots it came from', () => {
  const { ctx, db } = setup();
  const o = order(ctx, [{ product_id: 1, quantity: 15 }]);
  transitionOrder(ctx, o.id, { status: 'cancelled' });
  assert.equal(lotQty(db, 1), 10);
  assert.equal(lotQty(db, 2), 20);
  assert.equal(getOrder(ctx, o.id).status, 'cancelled');
  assert.equal(getRetailer(ctx, '1').exposure_cents, 0);
  assertInvariants(db);
});

test('order lookups and lists', () => {
  const { ctx } = setup();
  order(ctx, [{ product_id: 1, quantity: 1 }]);
  const second = order(ctx, [{ product_id: 2, quantity: 1 }]);
  transitionOrder(ctx, second.id, { status: 'confirmed' });

  assert.equal(thrown(() => getOrder(ctx, '999')).status, 404);
  assert.equal(listOrders(ctx, {}).data[0].id, second.id); // newest first
  assert.equal(listOrders(ctx, { status: 'confirmed' }).data.length, 1);
  assert.equal(thrown(() => listOrders(ctx, { status: 'bogus' })).status, 422);
});

test('the audit log records each change', () => {
  const { ctx, db } = setup();
  const o = order(ctx, [{ product_id: 1, quantity: 1 }]);
  transitionOrder(ctx, o.id, { status: 'confirmed' });
  const actions = db.prepare("SELECT action FROM audit_log WHERE entity = 'order' ORDER BY id").all().map((r) => r.action);
  assert.deepEqual(actions, ['order.created', 'order.status_changed']);
});
