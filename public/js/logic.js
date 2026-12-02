// Pure rules shared by the screens. No DOM here, so node can test it.
import { date, money } from './format.js';

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Mirrors the server: why a lot can or cannot be sold today. */
export function lotState(lot, today, minDays) {
  if (lot.status === 'quarantined') return 'quarantined';
  if (lot.expires_on < today) return 'expired';
  if (lot.expires_on < addDays(today, minDays)) return 'near-expiry';
  if (lot.quantity_on_hand <= 0) return 'empty';
  return 'sellable';
}

/** Sellable lots, soonest expiry first (first-expired, first-out). */
export const sellableLots = (lots, today, minDays) =>
  lots
    .filter((l) => lotState(l, today, minDays) === 'sellable')
    .sort((a, b) => a.expires_on.localeCompare(b.expires_on) || a.id - b.id);

/** Which lots would fill `quantity` units, using the same rule as the server. */
export function planAllocation(lots, quantity, today, minDays) {
  const eligible = sellableLots(lots, today, minDays);
  const available = eligible.reduce((sum, l) => sum + l.quantity_on_hand, 0);
  const picks = [];
  let remaining = quantity;
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.quantity_on_hand, remaining);
    picks.push({ lot, quantity: take });
    remaining -= take;
  }
  return { picks, available, short: remaining > 0 };
}

export const NEXT_STATUS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export const ACTION_LABEL = {
  confirmed: 'Confirm order',
  shipped: 'Ship and invoice',
  delivered: 'Mark delivered',
  cancelled: 'Cancel and return stock',
};

export const STATUS_TOAST = {
  confirmed: (o) => `Order #${o.id} confirmed.`,
  shipped: (o) => `Order #${o.id} shipped. Invoice #${o.invoice?.id} issued.`,
  delivered: (o) => `Order #${o.id} delivered.`,
  cancelled: (o) => `Order #${o.id} cancelled. Stock went back to the lots it came from.`,
};

/** One-line, readable version of an audit log entry. */
export function summarizeAudit(entry) {
  const d = entry.detail ?? {};
  switch (entry.action) {
    case 'order.created':
      return `Order placed for ${money(d.total_cents)}`;
    case 'order.status_changed':
    case 'lot.status_changed':
      return `${d.from} → ${d.to}`;
    case 'invoice.issued':
      return `Invoice for order #${d.order_id}, ${money(d.amount_cents)}, due ${date(d.due_on)}`;
    case 'payment.recorded':
      return `${money(d.amount_cents)} received`;
    case 'lot.received':
      return `Lot ${d.lot_code}: ${d.quantity} units, expires ${date(d.expires_on)}`;
    default:
      return entry.detail ? JSON.stringify(entry.detail) : '';
  }
}

/** Turns an API error into a title and plain lines. Errors say what happened and what to do. */
export function describeError(err) {
  const d = err.details ?? {};
  switch (err.code) {
    case 'INSUFFICIENT_STOCK':
      return {
        title: 'Not enough sellable stock',
        lines: [
          ...(d.shortages ?? []).map((s) => `${s.sku}: asked for ${s.requested}, only ${s.available} can be sold.`),
          'Nothing was changed. Lower the quantity or receive more stock.',
        ],
      };
    case 'CREDIT_LIMIT_EXCEEDED':
      return {
        title: 'Over the credit limit',
        lines: [
          `Limit ${money(d.credit_limit_cents)}, already owed or on order ${money(d.exposure_cents)}, this order ${money(d.order_total_cents)}.`,
          'Nothing was changed. Record a payment or order less.',
        ],
      };
    case 'INVALID_TRANSITION':
      return {
        title: `A ${d.from} order cannot become ${d.to}`,
        lines: [d.allowed?.length ? `Allowed next steps: ${d.allowed.join(', ')}.` : 'This order is finished.'],
      };
    case 'OVERPAYMENT':
      return {
        title: 'Payment is more than the balance',
        lines: [`Balance ${money(d.balance_cents)}, payment ${money(d.attempted_cents)}. Enter the balance or less.`],
      };
    case 'VALIDATION_ERROR':
      return { title: 'Check these fields', lines: Object.entries(d).map(([field, msg]) => `${field}: ${msg}`) };
    case 'DUPLICATE_LOT':
    case 'RETAILER_INACTIVE':
    case 'PRODUCT_UNAVAILABLE':
    case 'TOO_MANY_RESETS':
      return { title: err.message, lines: [] };
    default:
      if (err.status) return { title: err.message || 'Request failed', lines: [] };
      return {
        title: 'Cannot reach the server',
        lines: ['Check your connection and try again. The free demo host sleeps when idle and can take about 30 seconds to wake.'],
      };
  }
}
