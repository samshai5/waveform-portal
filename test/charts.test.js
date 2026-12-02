import test from 'node:test';
import assert from 'node:assert/strict';
import { barChart, inventoryByProduct, invoiceTotals, ordersByStatus, stockChart } from '../public/js/charts.js';

const TODAY = '2026-11-25';
const lot = (id, product_id, expires_on, quantity_on_hand, status = 'active') => ({ id, product_id, lot_code: `L${id}`, expires_on, quantity_on_hand, status });

test('ordersByStatus counts every status in lifecycle order, including zeros', () => {
  const orders = [{ status: 'pending' }, { status: 'shipped' }, { status: 'shipped' }, { status: 'cancelled' }];
  const rows = ordersByStatus(orders);
  assert.deepEqual(rows.map((r) => r.key), ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled']);
  assert.deepEqual(rows.map((r) => r.value), [1, 0, 2, 0, 1]);
});

test('inventoryByProduct splits sellable from held-back units with the server rule', () => {
  const products = [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }];
  const lots = [
    lot(1, 1, '2027-03-01', 40), // sellable
    lot(2, 1, '2026-12-01', 10), // too close to expiry
    lot(3, 1, '2027-04-01', 5, 'quarantined'), // quarantined
    lot(4, 1, '2027-05-01', 0), // empty: counts nowhere
    lot(5, 2, '2026-11-01', 7), // expired
  ];
  const rows = inventoryByProduct(products, lots, TODAY, 14);
  assert.deepEqual(rows, [
    { id: 1, name: 'Alpha', sellable: 40, held: 15 },
    { id: 2, name: 'Beta', sellable: 0, held: 7 },
  ]);
});

test('inventoryByProduct ignores lots of unknown products', () => {
  const rows = inventoryByProduct([{ id: 1, name: 'Alpha' }], [lot(1, 99, '2027-03-01', 5)], TODAY, 14);
  assert.deepEqual(rows, [{ id: 1, name: 'Alpha', sellable: 0, held: 0 }]);
});

test('invoiceTotals separates collected, open and overdue money', () => {
  const invoices = [
    { status: 'paid', paid_cents: 5000, balance_cents: 0 },
    { status: 'open', paid_cents: 1000, balance_cents: 3000 },
    { status: 'overdue', paid_cents: 0, balance_cents: 2500 },
  ];
  assert.deepEqual(invoiceTotals(invoices).map((r) => [r.key, r.value]), [['paid', 6000], ['open', 3000], ['overdue', 2500]]);
});

test('barChart draws one bar per item, scales to the largest, and describes itself', () => {
  const svg = String(barChart([{ label: 'A', tone: 'ok', value: 10 }, { label: 'B', tone: 'bad', value: 5 }], { title: 'Demo' }));
  assert.equal((svg.match(/<rect /g) ?? []).length, 2);
  assert.match(svg, /aria-label="Demo: A 10, B 5"/);
  assert.match(svg, /height="136"/); // the largest bar fills the plot area
  assert.match(svg, /height="68"/); // half the value, half the height
});

test('barChart escapes labels and says so when there is nothing to chart', () => {
  const svg = String(barChart([{ label: '<b>x</b>', tone: 'ok', value: 1 }], { title: 'T' }));
  assert.ok(!svg.includes('<b>x</b>'));
  assert.match(String(barChart([{ label: 'A', tone: 'ok', value: 0 }], { title: 'T' })), /Nothing to chart yet/);
  assert.match(String(barChart([], { title: 'T' })), /Nothing to chart yet/);
});

test('stockChart draws sellable and held-back segments and shortens long names', () => {
  const rows = [{ id: 1, name: 'A very long product name that will not fit', sellable: 100, held: 20 }];
  const svg = String(stockChart(rows, { title: 'Stock' }));
  assert.match(svg, /tone-ok/);
  assert.match(svg, /tone-warn/);
  assert.match(svg, /…/);
  assert.match(svg, /100 \(\+20 held\)/);
  assert.match(String(stockChart([], { title: 'Stock' })), /Nothing to chart yet/);
});
