import { api } from '../api.js';
import { h, lotLabel, money, setHtml } from '../format.js';
import { describeError, planAllocation, sellableLots } from '../logic.js';

const state = { retailerId: '', lines: [{ product_id: '', quantity: '' }] };
let data;

export async function render(root, app) {
  const [retailers, products, lots] = await Promise.all([
    api.get('/retailers?limit=200'),
    api.get('/products?limit=200'),
    api.get('/inventory/lots?limit=200'),
  ]);
  const lotsByProduct = new Map();
  for (const lot of lots.data) {
    if (!lotsByProduct.has(lot.product_id)) lotsByProduct.set(lot.product_id, []);
    lotsByProduct.get(lot.product_id).push(lot);
  }
  data = { retailers: retailers.data, products: products.data, lotsByProduct };
  if (!data.retailers.some((r) => String(r.id) === state.retailerId && r.active)) {
    state.retailerId = String(data.retailers.find((r) => r.active)?.id ?? '');
  }
  draw(root, app);
}

const productById = (id) => data.products.find((p) => String(p.id) === String(id));
const retailerById = (id) => data.retailers.find((r) => String(r.id) === String(id));

function scenarios(app) {
  const active = data.retailers.filter((r) => r.active);
  const byCredit = [...active].sort((a, b) => b.available_credit_cents - a.available_credit_cents);
  const richest = byCredit[0];
  const poorest = byCredit[byCredit.length - 1];
  const out = [];

  for (const p of data.products) {
    const eligible = sellableLots(data.lotsByProduct.get(p.id) ?? [], app.today, app.minDays);
    if (eligible.length >= 2) {
      const qty = eligible[0].quantity_on_hand + 25;
      if (qty <= p.available_quantity && qty * p.unit_price_cents <= richest.available_credit_cents) {
        out.push({
          id: 'spill',
          label: 'Fill one line from two lots',
          hint: `${qty} units of ${p.name} is more than the earliest-expiring lot holds (${eligible[0].quantity_on_hand}), so the rest comes from the next lot.`,
          retailerId: richest.id,
          lines: [{ product_id: p.id, quantity: qty }],
        });
        break;
      }
    }
  }

  const stocked = data.products.find((p) => p.available_quantity > 0);
  if (stocked) {
    out.push({
      id: 'short',
      label: 'Ask for more than is in stock',
      hint: `${stocked.available_quantity + 1} units of ${stocked.name} when only ${stocked.available_quantity} can be sold. The API refuses the whole order.`,
      retailerId: richest.id,
      lines: [{ product_id: stocked.id, quantity: stocked.available_quantity + 1 }],
    });
  }

  const biggest = [...data.products].sort((a, b) => b.available_quantity * b.unit_price_cents - a.available_quantity * a.unit_price_cents)[0];
  if (biggest && poorest) {
    const qty = Math.floor(poorest.available_credit_cents / biggest.unit_price_cents) + 1;
    if (qty <= biggest.available_quantity && qty <= 10000) {
      out.push({
        id: 'credit',
        label: 'Go over a credit limit',
        hint: `${poorest.name} has ${money(poorest.available_credit_cents)} of credit left. ${qty} units of ${biggest.name} is ${money(qty * biggest.unit_price_cents)}.`,
        retailerId: poorest.id,
        lines: [{ product_id: biggest.id, quantity: qty }],
      });
    }
  }
  return out;
}

function draw(root, app) {
  const list = scenarios(app);
  setHtml(
    root,
    h`
    <h1>New order</h1>
    <p class="lede">Choose a retailer and products. The panel on the right shows which lots would fill the order before you place it.</p>
    <div class="order-grid">
      <form id="order-form" novalidate>
        <label>Retailer
          <select name="retailer">${data.retailers.map(
            (r) => h`<option value="${r.id}" ${String(r.id) === state.retailerId ? 'selected' : ''} ${r.active ? '' : 'disabled'}>${r.name}${r.active ? '' : ' (inactive)'}</option>`,
          )}</select>
        </label>
        <fieldset>
          <legend>Products</legend>
          ${state.lines.map(
            (line, i) => h`<div class="line" data-i="${i}">
              <label><span class="sr">Product</span><select data-field="product_id">
                <option value="">Choose a product</option>
                ${data.products.map(
                  (p) => h`<option value="${p.id}" ${String(p.id) === String(line.product_id) ? 'selected' : ''}>${p.name} (${p.available_quantity} sellable, ${money(p.unit_price_cents)})</option>`,
                )}</select></label>
              <label><span class="sr">Quantity</span><input data-field="quantity" type="number" inputmode="numeric" min="1" max="10000" step="1" placeholder="Qty" value="${line.quantity}"></label>
              ${state.lines.length > 1 ? h`<button type="button" data-action="remove-line" data-i="${i}">Remove</button>` : ''}
            </div>`,
          )}
          <div><button type="button" data-action="add-line">Add a product</button></div>
        </fieldset>
        <button type="submit" class="primary">Place order</button>
      </form>
      <section class="panel" id="preview" aria-live="polite"></section>
    </div>
    <div id="result"></div>
    ${list.length
      ? h`<section class="panel try">
          <h2>Try the rules</h2>
          <p class="hint">Each button fills in the form. Then place the order and see what the API does.</p>
          ${list.map((s) => h`<div class="scenario"><button type="button" data-action="scenario" data-id="${s.id}">${s.label}</button><span class="hint">${s.hint}</span></div>`)}
        </section>`
      : ''}`,
  );
  drawPreview(root, app);

  root.onclick = (e) => {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const { action, i, id } = button.dataset;
    if (action === 'add-line') state.lines.push({ product_id: '', quantity: '' });
    else if (action === 'remove-line') state.lines.splice(Number(i), 1);
    else if (action === 'scenario') {
      const s = list.find((x) => x.id === id);
      state.retailerId = String(s.retailerId);
      state.lines = s.lines.map((l) => ({ product_id: String(l.product_id), quantity: String(l.quantity) }));
    }
    draw(root, app);
    if (action === 'scenario') document.getElementById('preview').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  root.oninput = (e) => {
    if (e.target.name === 'retailer') state.retailerId = e.target.value;
    else if (e.target.dataset.field) {
      state.lines[Number(e.target.closest('.line').dataset.i)][e.target.dataset.field] = e.target.value;
    } else return;
    document.getElementById('result').innerHTML = '';
    drawPreview(root, app);
  };

  root.onsubmit = async (e) => {
    e.preventDefault();
    const items = state.lines
      .filter((l) => l.product_id !== '' || l.quantity !== '')
      .map((l) => ({ product_id: Number(l.product_id), quantity: Number(l.quantity) }));
    try {
      if (!items.length) {
        showError(null, { title: 'Add at least one product', lines: ['Choose a product and a quantity, then place the order.'] });
        return;
      }
      const placed = await api.post('/orders', { retailer_id: Number(state.retailerId), items });
      state.lines = [{ product_id: '', quantity: '' }];
      app.toast(`Order #${placed.id} placed. Stock was taken from the lots that expire first.`);
      app.go(`#/orders/${placed.id}`);
    } catch (err) {
      showError(err, describeError(err));
    }
  };
}

function showError(err, { title, lines }) {
  setHtml(
    document.getElementById('result'),
    h`<div class="callout" role="alert"><strong>${err?.status ? `${err.status} ${err.code}: ` : ''}${title}</strong><ul>${lines.map((l) => h`<li>${l}</li>`)}</ul></div>`,
  );
}

function drawPreview(root, app) {
  const retailer = retailerById(state.retailerId);
  const wanted = new Map();
  for (const l of state.lines) {
    const qty = Number(l.quantity);
    if (l.product_id !== '' && Number.isInteger(qty) && qty > 0) wanted.set(l.product_id, (wanted.get(l.product_id) ?? 0) + qty);
  }
  let total = 0;
  const rows = [...wanted].map(([productId, qty]) => {
    const product = productById(productId);
    const plan = planAllocation(data.lotsByProduct.get(product.id) ?? [], qty, app.today, app.minDays);
    const subtotal = qty * product.unit_price_cents;
    total += subtotal;
    return h`<div class="alloc">
      <div class="alloc-head"><span>${qty} × ${product.name}</span><span>${money(subtotal)}</span></div>
      <div class="lots">${plan.picks.map((p, i) => h`<span class="${i === 0 ? 'lot-first' : ''}">${lotLabel(p.lot, p.quantity)}</span>`)}</div>
      ${plan.short ? h`<p class="warn-text">Only ${plan.available} can be sold. The API will refuse this order.</p>` : ''}
    </div>`;
  });

  const after = retailer ? retailer.available_credit_cents - total : 0;
  setHtml(
    document.getElementById('preview'),
    h`<h2>Where the stock comes from</h2>
    ${retailer
      ? h`<dl class="facts"><dt>Credit limit</dt><dd>${money(retailer.credit_limit_cents)}</dd><dt>Owed or on order</dt><dd>${money(retailer.exposure_cents)}</dd><dt>Payment terms</dt><dd>${retailer.payment_terms_days} days</dd></dl>`
      : ''}
    ${rows.length
      ? h`${rows}<div class="total"><span>Order total</span><span>${money(total)}</span></div>
          ${retailer ? h`<p class="${after < 0 ? 'warn-text' : 'hint'}">${after < 0 ? `Over the credit limit by ${money(-after)}. The API will refuse this order.` : `${money(after)} of credit left after this order.`}</p>` : ''}`
      : h`<p class="hint">Pick a product and quantity to see which lots fill it. The earliest-expiring lot is marked in green.</p>`}`,
  );
}
