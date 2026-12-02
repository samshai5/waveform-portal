import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, describeError, lotState, planAllocation, summarizeAudit } from '../public/js/logic.js';
import { esc, h, money } from '../public/js/format.js';

const TODAY = '2026-11-25';
const lot = (id, expires_on, quantity_on_hand, status = 'active') => ({ id, lot_code: `L${id}`, expires_on, quantity_on_hand, status });

test('lotState explains why a lot can or cannot be sold', () => {
  assert.equal(lotState(lot(1, '2027-03-01', 5), TODAY, 14), 'sellable');
  assert.equal(lotState(lot(2, '2026-12-08', 5), TODAY, 14), 'near-expiry');
  assert.equal(lotState(lot(3, '2026-12-09', 5), TODAY, 14), 'sellable'); // exactly on the cutoff is sellable
  assert.equal(lotState(lot(4, '2026-11-20', 5), TODAY, 14), 'expired');
  assert.equal(lotState(lot(5, '2027-03-01', 5, 'quarantined'), TODAY, 14), 'quarantined');
  assert.equal(lotState(lot(6, '2027-03-01', 0), TODAY, 14), 'empty');
});

test('planAllocation takes the soonest-expiring lot first and spills into the next', () => {
  const lots = [lot(2, '2027-03-01', 20), lot(1, '2026-12-20', 10), lot(3, '2026-12-01', 50)];
  const plan = planAllocation(lots, 12, TODAY, 14);
  assert.deepEqual(plan.picks.map((p) => [p.lot.id, p.quantity]), [[1, 10], [2, 2]]);
  assert.equal(plan.available, 30); // lot 3 is too close to expiry to count
  assert.equal(plan.short, false);
});

test('planAllocation reports a shortage and skips quarantined lots', () => {
  const lots = [lot(1, '2027-03-01', 10), lot(2, '2027-04-01', 100, 'quarantined')];
  const plan = planAllocation(lots, 11, TODAY, 14);
  assert.equal(plan.available, 10);
  assert.equal(plan.short, true);
});

test('addDays crosses month and year boundaries', () => {
  assert.equal(addDays('2026-12-25', 14), '2027-01-08');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});

test('describeError gives plain next steps', () => {
  const stock = describeError({ code: 'INSUFFICIENT_STOCK', status: 409, details: { shortages: [{ sku: 'X-1', requested: 9, available: 4 }] } });
  assert.match(stock.lines[0], /X-1: asked for 9, only 4/);
  assert.match(stock.lines.at(-1), /Nothing was changed/);
  assert.match(describeError({ code: 'INVALID_TRANSITION', status: 409, details: { from: 'pending', to: 'delivered', allowed: ['confirmed', 'cancelled'] } }).lines[0], /confirmed, cancelled/);
  assert.match(describeError(new TypeError('Failed to fetch')).title, /Cannot reach the server/);
});

test('summarizeAudit is readable', () => {
  assert.equal(summarizeAudit({ action: 'order.status_changed', detail: { from: 'pending', to: 'confirmed' } }), 'pending → confirmed');
  assert.equal(summarizeAudit({ action: 'payment.recorded', detail: { amount_cents: 12345 } }), '$123.45 received');
});

test('the html template escapes values and keeps nested templates intact', () => {
  const evil = '<img src=x onerror="alert(1)">';
  assert.equal(String(h`<p>${evil}</p>`), `<p>${esc(evil)}</p>`);
  assert.equal(String(h`<ul>${[1, 2].map((n) => h`<li>${n}</li>`)}</ul>`), '<ul><li>1</li><li>2</li></ul>');
  assert.equal(String(h`${false}${null}${undefined}`), '');
  assert.equal(money(145000), '$1,450.00');
});
