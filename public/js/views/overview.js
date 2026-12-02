import { api } from '../api.js';
import { chip, date, h, money, setHtml } from '../format.js';
import { lotState } from '../logic.js';
import { barChart, dollars, inventoryByProduct, invoiceTotals, ordersByStatus, stockChart } from '../charts.js';

export async function render(root, app) {
  const [orders, invoices, lots, products] = await Promise.all([
    api.get('/orders?limit=200'),
    api.get('/invoices?limit=200'),
    api.get('/inventory/lots?limit=200'),
    api.get('/products?limit=200'),
  ]);
  const toHandle = orders.data.filter((o) => o.status === 'pending' || o.status === 'confirmed').length;
  const owed = invoices.data.reduce((sum, i) => sum + i.balance_cents, 0);
  const overdue = invoices.data.filter((i) => i.status === 'overdue');
  const overdueSum = overdue.reduce((sum, i) => sum + i.balance_cents, 0);
  const attention = lots.data.filter(
    (l) => l.quantity_on_hand > 0 && ['near-expiry', 'expired', 'quarantined'].includes(lotState(l, app.today, app.minDays)),
  ).length;

  setHtml(
    root,
    h`
    <h1>Wholesale ordering portal</h1>
    <p class="lede">A working front end for the ordering API. Everything you click here calls the same REST API: place an order, see which lots fill it, ship it, and record a payment. All data is fictional.</p>

    <div class="stats">
      <a class="stat" href="#/orders"><strong>${toHandle}</strong><span>orders to confirm or ship</span></a>
      <a class="stat" href="#/invoices"><strong>${money(owed)}</strong><span>owed across ${invoices.data.filter((i) => i.balance_cents > 0).length} invoices</span></a>
      <a class="stat ${overdue.length ? 'alert' : ''}" href="#/invoices"><strong>${money(overdueSum)}</strong><span>overdue on ${overdue.length} ${overdue.length === 1 ? 'invoice' : 'invoices'}</span></a>
      <a class="stat ${attention ? 'alert' : ''}" href="#/inventory"><strong>${attention}</strong><span>lots held back from sale</span></a>
    </div>

    <div class="charts">
      <section class="panel">
        <h2>Orders by status</h2>
        ${barChart(ordersByStatus(orders.data), { title: 'Orders by status' })}
        <p class="hint">${orders.data.length} orders in total. <a href="#/orders">See all orders</a></p>
      </section>
      <section class="panel">
        <h2>Invoices</h2>
        ${barChart(invoiceTotals(invoices.data), { title: 'Invoices in dollars', format: dollars })}
        <p class="hint">Collected so far, owed but not yet due, and overdue. <a href="#/invoices">See all invoices</a></p>
      </section>
      <section class="panel wide">
        <h2>Inventory by product</h2>
        <p class="key"><span><i class="sw-ok"></i>Sellable units</span><span><i class="sw-warn"></i>Held back: expired, too close to expiry, or quarantined</span></p>
        ${stockChart(inventoryByProduct(products.data, lots.data, app.today, app.minDays), { title: 'Units on hand by product' })}
        <p class="hint"><a href="#/inventory">See every lot</a></p>
      </section>
    </div>

    <div class="two-col">
      <section class="panel">
        <h2>Try it in four steps</h2>
        <ol class="steps-list">
          <li><a href="#/order">Place an order.</a> The preview shows which lots would fill it, soonest expiry first.</li>
          <li>On the order page, confirm it, then ship it. Shipping issues an invoice.</li>
          <li><a href="#/invoices">Record a payment</a> against that invoice, in full or in part.</li>
          <li>Open the <a href="#/audit">audit log</a> to see every change recorded.</li>
        </ol>
        <p class="hint">Made a mess? The reset button in the sidebar restores the starting data.</p>
      </section>
      <section class="panel">
        <h2>Rules the API enforces</h2>
        <ul class="rules">
          <li>Stock is taken from the lot that expires first, and each order line records its lots.</li>
          <li>Lots expiring within ${app.minDays} days, expired lots and quarantined lots are never sold.</li>
          <li>An order is filled in full or not at all.</li>
          <li>A retailer cannot order past their credit limit.</li>
          <li>Orders move pending, confirmed, shipped, delivered. Cancelling returns stock to its lots.</li>
        </ul>
        <p class="hint">The <a href="#/order">new order page</a> has buttons that trigger each rule on purpose.</p>
      </section>
    </div>

    <h2>Recent orders</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Order</th><th>Retailer</th><th>Status</th><th class="num">Items</th><th class="num">Total</th><th>Placed</th></tr></thead>
      <tbody>${orders.data.slice(0, 5).map(
        (o) => h`<tr>
          <td><a class="id" href="#/orders/${o.id}">#${o.id}</a></td><td>${o.retailer_name}</td><td>${chip(o.status)}</td>
          <td class="num">${o.item_count}</td><td class="num">${money(o.total_cents)}</td><td>${date(o.created_at.slice(0, 10))}</td></tr>`,
      )}</tbody></table></div>`,
  );
}
