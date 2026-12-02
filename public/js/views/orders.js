import { api } from '../api.js';
import { chip, date, dateTime, h, lotLabel, money, setHtml } from '../format.js';
import { ACTION_LABEL, NEXT_STATUS, STATUS_TOAST, summarizeAudit } from '../logic.js';

let filter = '';

export async function renderList(root, app) {
  const { data } = await api.get(`/orders?limit=200${filter ? `&status=${filter}` : ''}`);
  setHtml(
    root,
    h`
    <h1>Orders</h1>
    <p class="lede">Open an order to move it along, see the lots behind each line, and read its history.</p>
    <div class="toolbar">
      <label>Status
        <select name="status">
          <option value="">All</option>
          ${['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'].map((s) => h`<option value="${s}" ${s === filter ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`)}
        </select>
      </label>
      <a href="#/order"><button type="button" class="primary">New order</button></a>
    </div>
    ${data.length
      ? h`<div class="table-wrap"><table>
        <thead><tr><th>Order</th><th>Retailer</th><th>Status</th><th class="num">Items</th><th class="num">Total</th><th>Placed</th></tr></thead>
        <tbody>${data.map(
          (o) => h`<tr><td><a class="id" href="#/orders/${o.id}">#${o.id}</a></td><td>${o.retailer_name}</td><td>${chip(o.status)}</td>
            <td class="num">${o.item_count}</td><td class="num">${money(o.total_cents)}</td><td>${dateTime(o.created_at)}</td></tr>`,
        )}</tbody></table></div>`
      : h`<p class="empty">No orders with this status. Choose All, or <a href="#/order">place a new order</a>.</p>`}`,
  );
  root.onchange = (e) => {
    if (e.target.name === 'status') {
      filter = e.target.value;
      renderList(root, app);
    }
  };
}

const FLOW = ['pending', 'confirmed', 'shipped', 'delivered'];

export async function renderDetail(root, app, id) {
  const [order, trail] = await Promise.all([api.get(`/orders/${id}`), api.get(`/audit-log?entity=order&entity_id=${id}`)]);
  const at = FLOW.indexOf(order.status);
  const next = NEXT_STATUS[order.status];
  const inv = order.invoice;

  setHtml(
    root,
    h`
    <p><a href="#/orders">All orders</a></p>
    <div class="head-row"><h1>Order #${order.id}</h1>${chip(order.status)}</div>
    <p class="lede">${order.retailer_name}, placed ${dateTime(order.created_at)}.</p>

    ${order.status === 'cancelled'
      ? h`<p class="hint">Cancelled ${dateTime(order.cancelled_at)}. The stock went back to the lots it came from.</p>`
      : h`<ol class="steps" aria-label="Order progress">${FLOW.map((s, i) => h`<li class="${i < at ? 'done' : i === at ? 'now' : ''}" aria-current="${i === at ? 'step' : 'false'}">${s}</li>`)}</ol>`}

    ${next.length
      ? h`<div class="actions">
          ${next.map((s) => h`<button type="button" class="${s === 'cancelled' ? 'danger' : 'primary'}" data-action="status" data-to="${s}">${ACTION_LABEL[s]}</button>`)}
          ${order.status === 'pending' || order.status === 'confirmed'
            ? h`<button type="button" class="link" data-action="invalid">Try an invalid move</button>`
            : ''}
        </div>`
      : ''}

    <h2 class="mt">Items and the lots behind them</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Line total</th><th>Filled from lots</th></tr></thead>
      <tbody>${order.items.map(
        (it) => h`<tr><td>${it.name}<br><span class="mono hint">${it.sku}</span></td><td class="num">${it.quantity}</td>
          <td class="num">${money(it.unit_price_cents)}</td><td class="num">${money(it.line_total_cents)}</td>
          <td><div class="lots">${it.lots.map((l, i) => h`<span class="${i === 0 ? 'lot-first' : ''}">${lotLabel(l, l.quantity)}</span>`)}</div></td></tr>`,
      )}</tbody>
      <tfoot><tr><td colspan="3"></td><td class="num"><strong>${money(order.total_cents)}</strong></td><td></td></tr></tfoot>
    </table></div>

    <div class="two-col">
      <section class="panel">
        <h2>Invoice</h2>
        ${inv
          ? h`<dl class="facts"><dt>Invoice</dt><dd>#${inv.id} ${chip(inv.status)}</dd><dt>Amount</dt><dd>${money(inv.amount_cents)}</dd>
              <dt>Paid</dt><dd>${money(inv.paid_cents)}</dd><dt>Balance</dt><dd>${money(inv.balance_cents)}</dd><dt>Due</dt><dd>${date(inv.due_on)}${inv.days_overdue ? ` (${inv.days_overdue} days overdue)` : ''}</dd></dl>
              <p class="mt-s"><a href="#/invoices">Go to invoices to record a payment</a></p>`
          : h`<p class="hint">No invoice yet. Shipping the order issues one, due after the retailer's payment terms.</p>`}
      </section>
      <section class="panel">
        <h2>History</h2>
        ${trail.data.length
          ? h`<ul class="rules">${trail.data.map((t) => h`<li>${summarizeAudit(t)} <span class="hint">${dateTime(t.at)}</span></li>`)}</ul>`
          : h`<p class="hint">Nothing recorded yet.</p>`}
      </section>
    </div>`,
  );

  root.onclick = async (e) => {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    button.disabled = true;
    if (button.dataset.action === 'invalid') {
      // Skipping ahead is not allowed; show how the API says no.
      await app.run(() => api.post(`/orders/${id}/status`, { status: 'delivered' }));
      button.disabled = false;
      return;
    }
    const to = button.dataset.to;
    const updated = await app.run(() => api.post(`/orders/${id}/status`, { status: to }));
    if (updated) {
      app.toast(STATUS_TOAST[to](updated));
      renderDetail(root, app, id);
    } else button.disabled = false;
  };
}
