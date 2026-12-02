import { api } from '../api.js';
import { chip, date, h, money, setHtml } from '../format.js';

let filter = '';

export async function render(root, app) {
  const [invoices, retailers] = await Promise.all([
    api.get(`/invoices?limit=200${filter ? `&status=${filter}` : ''}`),
    api.get('/retailers?limit=200'),
  ]);
  const names = new Map(retailers.data.map((r) => [r.id, r.name]));

  setHtml(
    root,
    h`
    <h1>Invoices</h1>
    <p class="lede">An invoice is issued when an order ships and is due after the retailer's payment terms. Status is worked out from today's date.</p>
    <div class="toolbar">
      <label>Status
        <select name="status">
          <option value="">All</option>
          ${['open', 'overdue', 'paid'].map((s) => h`<option value="${s}" ${s === filter ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`)}
        </select>
      </label>
    </div>
    ${invoices.data.length
      ? h`<div class="table-wrap"><table>
        <thead><tr><th>Invoice</th><th>Order</th><th>Retailer</th><th>Due</th><th class="num">Amount</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th><th>Payment</th></tr></thead>
        <tbody>${invoices.data.map(
          (i) => h`<tr><td class="id">#${i.id}</td><td><a class="id" href="#/orders/${i.order_id}">#${i.order_id}</a></td><td>${names.get(i.retailer_id)}</td>
            <td>${date(i.due_on)}</td><td class="num">${money(i.amount_cents)}</td><td class="num">${money(i.paid_cents)}</td><td class="num">${money(i.balance_cents)}</td>
            <td>${chip(i.status)}${i.days_overdue ? h`<br><span class="hint">${i.days_overdue} days late</span>` : ''}</td>
            <td>${i.balance_cents > 0
              ? h`<details class="payment"><summary>Record payment</summary>
                  <form data-invoice="${i.id}"><label><span class="sr">Amount in dollars</span>
                    <input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" value="${(i.balance_cents / 100).toFixed(2)}"></label>
                    <button type="submit" class="primary">Pay</button></form>
                </details>`
              : ''}</td></tr>`,
        )}</tbody></table></div>`
      : h`<p class="empty">No invoices with this status. Ship an order to create one.</p>`}`,
  );

  root.onchange = (e) => {
    if (e.target.name === 'status') {
      filter = e.target.value;
      render(root, app);
    }
  };

  root.onsubmit = async (e) => {
    e.preventDefault();
    const amount = Math.round(parseFloat(new FormData(e.target).get('amount')) * 100);
    if (!Number.isFinite(amount) || amount < 1) {
      app.toast('Enter an amount greater than zero.', 'bad');
      return;
    }
    const invoice = await app.run(() => api.post(`/invoices/${e.target.dataset.invoice}/payments`, { amount_cents: amount }));
    if (invoice) {
      app.toast(invoice.status === 'paid' ? `Invoice #${invoice.id} paid in full.` : `${money(amount)} recorded. ${money(invoice.balance_cents)} still owed.`);
      render(root, app);
    }
  };
}
