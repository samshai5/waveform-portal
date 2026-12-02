import { api } from '../api.js';
import { dateTime, h, setHtml } from '../format.js';
import { summarizeAudit } from '../logic.js';

let entity = '';

export async function render(root, app) {
  const { data } = await api.get(`/audit-log${entity ? `?entity=${entity}` : ''}`);
  setHtml(
    root,
    h`
    <h1>Audit log</h1>
    <p class="lede">Every change is recorded and never edited. This is the newest 200 entries.</p>
    <div class="toolbar">
      <label>Show
        <select name="entity">
          <option value="">Everything</option>
          ${[['order', 'Orders'], ['invoice', 'Invoices and payments'], ['lot', 'Lots']].map(([v, l]) => h`<option value="${v}" ${v === entity ? 'selected' : ''}>${l}</option>`)}
        </select>
      </label>
    </div>
    ${data.length
      ? h`<div class="table-wrap"><table>
        <thead><tr><th>When</th><th>What</th><th>Record</th><th>Details</th></tr></thead>
        <tbody>${data.map(
          (a) => h`<tr><td>${dateTime(a.at)}</td><td class="mono">${a.action}</td>
            <td>${a.entity === 'order' ? h`<a class="id" href="#/orders/${a.entity_id}">order #${a.entity_id}</a>` : h`<span class="id">${a.entity} #${a.entity_id}</span>`}</td>
            <td>${summarizeAudit(a)}</td></tr>`,
        )}</tbody></table></div>`
      : h`<p class="empty">Nothing recorded yet. Place an order and it will show up here.</p>`}`,
  );
  root.onchange = (e) => {
    if (e.target.name === 'entity') {
      entity = e.target.value;
      render(root, app);
    }
  };
}
