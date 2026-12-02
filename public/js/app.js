import { api } from './api.js';
import { h, setHtml } from './format.js';
import { describeError } from './logic.js';
import * as overview from './views/overview.js';
import * as order from './views/order.js';
import * as orders from './views/orders.js';
import * as inventory from './views/inventory.js';
import * as invoices from './views/invoices.js';
import * as audit from './views/audit.js';

const main = document.getElementById('main');
const toasts = document.getElementById('toasts');
const resetButton = document.getElementById('reset');

const ROUTES = [
  { nav: 'overview', re: /^#?\/?$/, view: overview.render },
  { nav: 'order', re: /^#\/order$/, view: order.render },
  { nav: 'orders', re: /^#\/orders$/, view: orders.renderList },
  { nav: 'orders', re: /^#\/orders\/(\d+)$/, view: orders.renderDetail },
  { nav: 'inventory', re: /^#\/inventory$/, view: inventory.render },
  { nav: 'invoices', re: /^#\/invoices$/, view: invoices.render },
  { nav: 'audit', re: /^#\/audit$/, view: audit.render },
];

// Keep at most three messages on screen, newest last.
function pushToast(el, ms) {
  toasts.append(el);
  while (toasts.children.length > 3) toasts.firstElementChild.remove();
  setTimeout(() => el.remove(), ms);
}

/** What every screen gets: today's date and rules from the server, plus helpers. */
export const app = {
  today: new Date().toISOString().slice(0, 10),
  minDays: 14,
  demo: false,
  go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  },
  toast(message, kind = 'ok') {
    const el = document.createElement('div');
    el.className = `toast ${kind === 'ok' ? '' : 'bad'}`;
    el.setAttribute('role', kind === 'ok' ? 'status' : 'alert');
    el.textContent = message;
    pushToast(el, 6000);
  },
  error(err) {
    const { title, lines } = describeError(err);
    const el = document.createElement('div');
    el.className = 'toast bad';
    el.setAttribute('role', 'alert');
    setHtml(el, h`<strong>${title}</strong>${lines.length ? h`<ul>${lines.map((l) => h`<li>${l}</li>`)}</ul>` : ''}`);
    pushToast(el, 10000);
  },
  /** Runs an action; any API error becomes a toast. Returns undefined on failure. */
  async run(fn) {
    try {
      return await fn();
    } catch (err) {
      app.error(err);
      return undefined;
    }
  },
  refresh: () => route(),
};

let routeToken = 0;
async function route() {
  const hash = location.hash || '#/';
  const token = ++routeToken;
  const found = ROUTES.map((r) => ({ r, m: r.re.exec(hash) })).find((x) => x.m);
  const target = found ?? { r: ROUTES[0], m: [] };
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === target.r.nav) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.onclick = main.onsubmit = main.oninput = main.onchange = null;
  try {
    await target.r.view(main, app, ...target.m.slice(1));
  } catch (err) {
    if (token !== routeToken) return;
    const { title, lines } = describeError(err);
    setHtml(
      main,
      h`<div class="callout" role="alert"><strong>${title}</strong>${lines.map((l) => h`<p>${l}</p>`)}<button type="button" id="retry">Try again</button></div>`,
    );
    document.getElementById('retry').onclick = () => route();
  }
}

async function boot() {
  try {
    const health = await api.get('/health');
    app.today = health.time.slice(0, 10);
    app.minDays = health.min_shelf_life_days ?? 14;
    app.demo = Boolean(health.demo);
  } catch {
    /* the first screen will show the connection error */
  }
  if (app.demo) {
    resetButton.hidden = false;
    resetButton.onclick = async () => {
      resetButton.disabled = true;
      const result = await app.run(() => api.post('/demo/reset'));
      resetButton.disabled = false;
      if (result) {
        app.toast('Demo data reset to its starting point.');
        app.go('#/');
      }
    };
  }
  window.addEventListener('hashchange', () => {
    route();
    window.scrollTo(0, 0);
  });
  route();
}

boot();
