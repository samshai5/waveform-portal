import test from 'node:test';
import assert from 'node:assert/strict';
import { getProduct, listProducts } from '../src/services/products.js';
import { listLots, receiveLot, setLotStatus } from '../src/services/inventory.js';
import { loadFixture, makeCtx, thrown } from './helpers.js';

function setup() {
  const made = makeCtx();
  loadFixture(made.db);
  return made;
}

test('available quantity only counts sellable lots (not short-dated, expired, or quarantined)', () => {
  const { ctx, db } = setup();
  const find = (sku) => listProducts(ctx, {}).data.find((p) => p.sku === sku);
  assert.equal(find('SKU-1').available_quantity, 30); // lot C (expires in 6 days) excluded

  setLotStatus(ctx, 2, { status: 'quarantined' });
  assert.equal(find('SKU-1').available_quantity, 10);

  db.prepare("INSERT INTO inventory_lots (product_id, lot_code, quantity_on_hand, received_on, expires_on) VALUES (2, 'OLD', 99, '2026-01-01', '2026-11-01')").run();
  assert.equal(find('SKU-2').available_quantity, 5); // already-expired lot excluded
});

test('product search and detail', () => {
  const { ctx } = setup();
  assert.deepEqual(listProducts(ctx, { q: 'two' }).data.map((p) => p.sku), ['SKU-2']);
  const detail = getProduct(ctx, '1');
  assert.equal(detail.lots.length, 3);
  assert.equal(detail.lots[0].lot_code, 'C'); // soonest expiry first
  assert.equal(thrown(() => getProduct(ctx, '999')).status, 404);
  assert.equal(thrown(() => getProduct(ctx, 'abc')).status, 404);
});

test('pagination input is validated', () => {
  const { ctx } = setup();
  const err = thrown(() => listProducts(ctx, { limit: 'abc', offset: '-1' }));
  assert.equal(err.status, 422);
  assert.ok(err.details.limit && err.details.offset);
});

test('receiveLot adds stock and rejects duplicates, bad dates, and unknown products', () => {
  const { ctx } = setup();
  const lot = receiveLot(ctx, { product_id: 2, lot_code: 'E-1', quantity: 40, expires_on: '2027-01-31' });
  assert.equal(lot.quantity_on_hand, 40);
  assert.equal(lot.received_on, '2026-11-25');

  assert.equal(thrown(() => receiveLot(ctx, { product_id: 2, lot_code: 'E-1', quantity: 1, expires_on: '2027-01-31' })).code, 'DUPLICATE_LOT');
  assert.equal(thrown(() => receiveLot(ctx, { product_id: 2, lot_code: 'E-2', quantity: 1, expires_on: '2026-11-25' })).status, 422);
  assert.equal(thrown(() => receiveLot(ctx, { product_id: 999, lot_code: 'E-3', quantity: 1, expires_on: '2027-01-31' })).status, 404);

  const bad = thrown(() => receiveLot(ctx, { product_id: 'x', lot_code: 'bad code!', quantity: 0, expires_on: '31/01/2027' }));
  assert.deepEqual(Object.keys(bad.details).sort(), ['expires_on', 'lot_code', 'product_id', 'quantity']);
});

test('expiring_within_days lists only active lots that still have stock', () => {
  const { ctx } = setup();
  const lots = listLots(ctx, { expiring_within_days: '30' }).data.map((l) => l.lot_code);
  assert.deepEqual(lots, ['C', 'A']); // B expires in March
  setLotStatus(ctx, 3, { status: 'quarantined' });
  assert.deepEqual(listLots(ctx, { expiring_within_days: '30' }).data.map((l) => l.lot_code), ['A']);
});
