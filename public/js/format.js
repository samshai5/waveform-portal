// Tiny HTML templating: values are escaped unless they came from another h`...` template.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Safe {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
export const raw = (s) => new Safe(s);
const part = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : v === false || v == null ? '' : esc(v));
export const h = (strings, ...vals) => new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? part(vals[i]) : ''), ''));
export const setHtml = (el, safe) => {
  el.innerHTML = String(safe);
};

export const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** 'YYYY-MM-DD' -> 'Mar 29, 2027' (no time zone shifting). */
export const date = (iso) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';

export const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

const CHIPS = {
  pending: ['neutral', 'Pending'],
  confirmed: ['info', 'Confirmed'],
  shipped: ['info', 'Shipped'],
  delivered: ['ok', 'Delivered'],
  cancelled: ['bad', 'Cancelled'],
  open: ['info', 'Open'],
  overdue: ['bad', 'Overdue'],
  paid: ['ok', 'Paid'],
  sellable: ['ok', 'Sellable'],
  'near-expiry': ['warn', 'Too close to expiry'],
  expired: ['bad', 'Expired'],
  quarantined: ['hold', 'Quarantined'],
  empty: ['neutral', 'Empty'],
};
export const chip = (status) => {
  const [cls, label] = CHIPS[status] ?? ['neutral', status];
  return h`<span class="chip chip-${cls}">${label}</span>`;
};

/** A shipping-tag style label: which lot, how many units, when it expires. */
export const lotLabel = (lot, quantity) =>
  h`<span class="lot"><b>${lot.lot_code}</b><span>${quantity !== undefined ? `×${quantity}` : ''}</span><small>exp ${date(lot.expires_on)}</small></span>`;
