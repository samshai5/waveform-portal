import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

test('health check, then a full order-to-payment flow over HTTP', async () => {
  const app = await startApp();
  try {
    assert.equal((await app.call('GET', '/health')).body.status, 'ok');

    const products = await app.call('GET', '/products');
    assert.equal(products.status, 200);
    assert.equal(products.body.data.length, 2);

    const created = await app.call('POST', '/orders', { retailer_id: 1, items: [{ product_id: 1, quantity: 12 }] });
    assert.equal(created.status, 201);
    assert.deepEqual(created.body.items[0].lots.map((l) => l.lot_code), ['A', 'B']);

    const id = created.body.id;
    await app.call('POST', `/orders/${id}/status`, { status: 'confirmed' });
    const shipped = await app.call('POST', `/orders/${id}/status`, { status: 'shipped' });
    assert.equal(shipped.body.invoice.amount_cents, 12_000);

    const paid = await app.call('POST', `/invoices/${shipped.body.invoice.id}/payments`, { amount_cents: 12_000 });
    assert.equal(paid.status, 201);
    assert.equal(paid.body.status, 'paid');

    const audit = await app.call('GET', `/audit-log?entity=order&entity_id=${id}`);
    assert.equal(audit.body.data.length, 3);
  } finally {
    await app.close();
  }
});

test('errors have one consistent shape and the right status', async () => {
  const app = await startApp();
  try {
    const missing = await app.call('GET', '/orders/999');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOT_FOUND');

    assert.equal((await app.call('GET', '/nope')).status, 404);

    const wrongMethod = await app.call('DELETE', '/orders');
    assert.equal(wrongMethod.status, 405);
    assert.match(wrongMethod.headers.get('allow'), /GET/);

    assert.equal((await app.call('POST', '/orders', '{not json')).body.error.code, 'INVALID_JSON');
    assert.equal((await app.call('POST', '/orders', '[1,2]')).body.error.code, 'INVALID_BODY');

    const bad = await app.call('POST', '/orders', { retailer_id: 1, items: [{ product_id: 1, quantity: 'many' }] });
    assert.equal(bad.status, 422);
    assert.ok(bad.body.error.details['items[0].quantity']);

    const stock = await app.call('POST', '/orders', { retailer_id: 1, items: [{ product_id: 2, quantity: 50 }] });
    assert.equal(stock.status, 409);
    assert.equal(stock.body.error.code, 'INSUFFICIENT_STOCK');

    assert.equal((await app.call('GET', '/products?limit=abc')).status, 422);
  } finally {
    await app.close();
  }
});

test('with an API key set, requests without it are rejected (except /health)', async () => {
  const app = await startApp({ apiKey: 'secret-key' });
  try {
    assert.equal((await app.call('GET', '/health')).status, 200);
    assert.equal((await app.call('GET', '/products')).status, 401);
    assert.equal((await app.call('GET', '/products', undefined, { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await app.call('GET', '/products', undefined, { Authorization: 'Bearer secret-key' })).status, 200);
  } finally {
    await app.close();
  }
});

test('CORS preflight is answered for the configured origin', async () => {
  const app = await startApp({ corsOrigin: 'http://localhost:3000', apiKey: 'k' });
  try {
    const res = await app.call('OPTIONS', '/orders');
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    assert.match(res.headers.get('access-control-allow-headers'), /Authorization/);
  } finally {
    await app.close();
  }
});

test('lot quarantine over HTTP removes stock from availability', async () => {
  const app = await startApp();
  try {
    const before = (await app.call('GET', '/products/1')).body.available_quantity;
    const res = await app.call('POST', '/inventory/lots/2/status', { status: 'quarantined' });
    assert.equal(res.body.status, 'quarantined');
    const after = (await app.call('GET', '/products/1')).body.available_quantity;
    assert.equal(before - after, 20);
    assert.equal((await app.call('POST', '/inventory/lots/2/status', { status: 'lost' })).status, 422);
  } finally {
    await app.close();
  }
});
