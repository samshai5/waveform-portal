import { api } from '../api.js';
import { chip, date, h, money, setHtml } from '../format.js';
import { addDays, lotState } from '../logic.js';

export async function render(root, app) {
  const [products, lots] = await Promise.all([api.get('/products?limit=200'), api.get('/inventory/lots?limit=200')]);
  const byProduct = new Map(products.data.map((p) => [p.id, []]));
  for (const lot of lots.data) byProduct.get(lot.product_id)?.push(lot);
  const states = new Map(lots.data.map((l) => [l.id, lotState(l, app.today, app.minDays)]));
  const needsAttention = (l) => l.quantity_on_hand > 0 && ['near-expiry', 'expired', 'quarantined'].includes(states.get(l.id));

  setHtml(
    root,
    h`
    <h1>Inventory</h1>
    <p class="lede">Stock is tracked by lot. Lots expiring within ${app.minDays} days, expired lots and quarantined lots are held back from sale. Products with held-back stock are open below.</p>

    ${products.data.map((p) => {
      const plots = byProduct.get(p.id);
      const open = plots.some(needsAttention);
      return h`<details class="product" ${open ? 'open' : ''}>
        <summary><strong>${p.name}</strong><span class="mono hint">${p.sku}</span><span class="grow"></span>
          <span>${p.available_quantity} sellable</span></summary>
        <div class="table-wrap"><table>
          <thead><tr><th>Lot</th><th class="num">On hand</th><th>Received</th><th>Expires</th><th>Can it be sold?</th><th></th></tr></thead>
          <tbody>${plots.map(
            (l) => h`<tr><td class="mono">${l.lot_code}</td><td class="num">${l.quantity_on_hand}</td><td>${date(l.received_on)}</td><td>${date(l.expires_on)}</td>
              <td>${chip(states.get(l.id))}</td>
              <td>${l.status === 'quarantined'
                ? h`<button type="button" data-action="status" data-id="${l.id}" data-to="active">Release</button>`
                : h`<button type="button" data-action="status" data-id="${l.id}" data-to="quarantined">Quarantine</button>`}</td></tr>`,
          )}</tbody></table></div>
      </details>`;
    })}

    <section class="panel">
      <h2>Receive a lot</h2>
      <form id="receive" class="toolbar" novalidate>
        <label>Product<select name="product_id" required>${products.data.map((p) => h`<option value="${p.id}">${p.name}</option>`)}</select></label>
        <label>Lot code<input name="lot_code" required maxlength="40" placeholder="L01-C" pattern="[A-Za-z0-9._-]+"></label>
        <label>Quantity<input name="quantity" type="number" min="1" step="1" required value="100"></label>
        <label>Expires<input name="expires_on" type="date" required min="${addDays(app.today, 1)}" value="${addDays(app.today, 180)}"></label>
        <button type="submit" class="primary">Receive lot</button>
      </form>
      <p class="hint">Quarantining a lot removes it from what retailers can order. Orders already filled from it are not changed.</p>
    </section>`,
  );

  root.onclick = async (e) => {
    const button = e.target.closest('[data-action="status"]');
    if (!button) return;
    button.disabled = true;
    const lot = await app.run(() => api.post(`/inventory/lots/${button.dataset.id}/status`, { status: button.dataset.to }));
    if (lot) {
      app.toast(lot.status === 'quarantined' ? `Lot ${lot.lot_code} quarantined. It will not be sold.` : `Lot ${lot.lot_code} released for sale.`);
      render(root, app);
    } else button.disabled = false;
  };

  root.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const lot = await app.run(() =>
      api.post('/inventory/lots', {
        product_id: Number(f.get('product_id')),
        lot_code: String(f.get('lot_code')).trim(),
        quantity: Number(f.get('quantity')),
        expires_on: String(f.get('expires_on')),
      }),
    );
    if (lot) {
      app.toast(`Lot ${lot.lot_code} received: ${lot.quantity_on_hand} units, expires ${date(lot.expires_on)}.`);
      render(root, app);
    }
  };
}
