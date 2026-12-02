// Overview charts, drawn as plain SVG from the API's own data. No chart library.
// The data functions are pure so node can test them; the draw functions return safe HTML (see format.js).
import { h } from './format.js';
import { lotState } from './logic.js';

const ORDER_STEPS = [
  ['pending', 'Pending', 'neutral'],
  ['confirmed', 'Confirmed', 'info'],
  ['shipped', 'Shipped', 'info'],
  ['delivered', 'Delivered', 'ok'],
  ['cancelled', 'Cancelled', 'bad'],
];

/** How many orders are in each status, in lifecycle order. */
export function ordersByStatus(orders) {
  return ORDER_STEPS.map(([key, label, tone]) => ({ key, label, tone, value: orders.filter((o) => o.status === key).length }));
}

/**
 * Units on hand per product, split into what can be sold today and what is held back
 * (expired, too close to expiry, or quarantined). Uses the same lot rule as the server.
 */
export function inventoryByProduct(products, lots, today, minDays) {
  const rows = new Map(products.map((p) => [p.id, { id: p.id, name: p.name, sellable: 0, held: 0 }]));
  for (const lot of lots) {
    const row = rows.get(lot.product_id);
    if (!row || lot.quantity_on_hand <= 0) continue;
    if (lotState(lot, today, minDays) === 'sellable') row.sellable += lot.quantity_on_hand;
    else row.held += lot.quantity_on_hand;
  }
  return [...rows.values()];
}

/** Money collected, money owed but not yet due, and money overdue. All in cents. */
export function invoiceTotals(invoices) {
  const t = { paid: 0, open: 0, overdue: 0 };
  for (const i of invoices) {
    t.paid += i.paid_cents;
    if (i.status === 'open') t.open += i.balance_cents;
    else if (i.status === 'overdue') t.overdue += i.balance_cents;
  }
  return [
    { key: 'paid', label: 'Collected', tone: 'ok', value: t.paid },
    { key: 'open', label: 'Owed, not due', tone: 'info', value: t.open },
    { key: 'overdue', label: 'Overdue', tone: 'bad', value: t.overdue },
  ];
}

export const dollars = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const count = (n) => n.toLocaleString('en-US');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const empty = h`<p class="hint">Nothing to chart yet.</p>`;

/** Vertical bars, one per item: { label, value, tone }. `format` turns a value into its label. */
export function barChart(items, { title, format = count }) {
  if (!items.length || items.every((i) => i.value === 0)) return empty;
  const W = 320;
  const H = 190;
  const side = 8;
  const top = 24;
  const bottom = 30;
  const gap = 14;
  const plotH = H - top - bottom;
  const max = Math.max(...items.map((i) => i.value));
  const slot = (W - side * 2) / items.length;
  const barW = slot - gap;
  const summary = `${title}: ${items.map((i) => `${i.label} ${format(i.value)}`).join(', ')}`;
  return h`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${summary}">
    <line class="axis" x1="${side}" y1="${top + plotH}" x2="${W - side}" y2="${top + plotH}"/>
    ${items.map((item, i) => {
      const height = item.value > 0 ? Math.max(2, Math.round((item.value / max) * plotH)) : 0;
      const x = side + i * slot + gap / 2;
      const y = top + plotH - height;
      return h`<g><title>${item.label}: ${format(item.value)}</title>
        <rect class="tone-${item.tone}" x="${x}" y="${y}" width="${barW}" height="${height}" rx="2"/>
        <text class="v" x="${x + barW / 2}" y="${y - 6}" text-anchor="middle">${format(item.value)}</text>
        <text class="k" x="${x + barW / 2}" y="${H - 10}" text-anchor="middle">${item.label}</text></g>`;
    })}
  </svg>`;
}

/** Horizontal bars, one row per product: sellable units, then held-back units in amber. */
export function stockChart(rows, { title }) {
  if (!rows.length || rows.every((r) => r.sellable + r.held === 0)) return empty;
  const W = 640;
  const rowH = 26;
  const left = 170;
  const right = 150;
  const plotW = W - left - right;
  const H = rows.length * rowH + 8;
  const max = Math.max(...rows.map((r) => r.sellable + r.held));
  const scale = (n) => (n / max) * plotW;
  const summary = `${title}: ${rows.map((r) => `${r.name} ${count(r.sellable)} sellable${r.held ? `, ${count(r.held)} held back` : ''}`).join('; ')}`;
  return h`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${summary}">
    ${rows.map((r, i) => {
      const y = 4 + i * rowH;
      const sellableW = scale(r.sellable);
      const heldW = scale(r.held);
      return h`<g><title>${r.name}: ${count(r.sellable)} sellable, ${count(r.held)} held back</title>
        <text class="k" x="${left - 8}" y="${y + 15}" text-anchor="end">${clip(r.name, 26)}</text>
        <rect class="tone-ok" x="${left}" y="${y + 3}" width="${sellableW}" height="${rowH - 9}"/>
        <rect class="tone-warn" x="${left + sellableW}" y="${y + 3}" width="${heldW}" height="${rowH - 9}"/>
        <text class="v" x="${left + sellableW + heldW + 6}" y="${y + 15}">${count(r.sellable)}${r.held ? ` (+${count(r.held)} held)` : ''}</text></g>`;
    })}
  </svg>`;
}
