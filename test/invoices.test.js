import test from 'node:test';
import assert from 'node:assert/strict';
import { getInvoice, listInvoices, recordPayment } from '../src/services/invoices.js';
import { placeOrder, transitionOrder } from '../src/services/orders.js';
import { loadFixture, makeCtx, thrown } from './helpers.js';

function shippedInvoice() {
  const made = makeCtx();
  loadFixture(made.db);
  const o = placeOrder(made.ctx, { retailer_id: 1, items: [{ product_id: 1, quantity: 10 }] }); // $100.00
  transitionOrder(made.ctx, o.id, { status: 'confirmed' });
  const shipped = transitionOrder(made.ctx, o.id, { status: 'shipped' });
  return { ...made, invoiceId: shipped.invoice.id };
}

test('partial then full payment moves an invoice from open to paid', () => {
  const { ctx, invoiceId } = shippedInvoice();
  let inv = recordPayment(ctx, invoiceId, { amount_cents: 4000 });
  assert.equal(inv.balance_cents, 6000);
  assert.equal(inv.status, 'open');
  assert.equal(inv.payments.length, 1);

  inv = recordPayment(ctx, invoiceId, { amount_cents: 6000, paid_on: '2026-12-01' });
  assert.equal(inv.status, 'paid');
  assert.equal(inv.balance_cents, 0);
});

test('overpayment and bad amounts are rejected', () => {
  const { ctx, invoiceId } = shippedInvoice();
  const err = thrown(() => recordPayment(ctx, invoiceId, { amount_cents: 10_001 }));
  assert.equal(err.code, 'OVERPAYMENT');
  assert.deepEqual(err.details, { balance_cents: 10_000, attempted_cents: 10_001 });
  assert.equal(thrown(() => recordPayment(ctx, invoiceId, { amount_cents: 0 })).status, 422);
  assert.equal(thrown(() => recordPayment(ctx, 999, { amount_cents: 1 })).status, 404);
  assert.equal(getInvoice(ctx, invoiceId).paid_cents, 0);
});

test('an unpaid invoice becomes overdue once the due date has passed', () => {
  const { ctx, clock, invoiceId } = shippedInvoice();
  assert.equal(getInvoice(ctx, invoiceId).status, 'open'); // due 2026-12-25

  clock.current = new Date('2026-12-25T12:00:00Z');
  assert.equal(getInvoice(ctx, invoiceId).status, 'open'); // due today is not overdue yet

  clock.current = new Date('2027-01-04T12:00:00Z');
  const inv = getInvoice(ctx, invoiceId);
  assert.equal(inv.status, 'overdue');
  assert.equal(inv.days_overdue, 10);

  assert.equal(listInvoices(ctx, { status: 'overdue' }).data.length, 1);
  assert.equal(listInvoices(ctx, { status: 'open' }).data.length, 0);
  recordPayment(ctx, invoiceId, { amount_cents: 10_000 });
  assert.equal(listInvoices(ctx, { status: 'paid' }).data.length, 1);
  assert.equal(listInvoices(ctx, { status: 'overdue' }).data.length, 0);
});
