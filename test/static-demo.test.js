import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { resetDemo, seedIfEmpty } from '../src/demo.js';
import { resolveStatic } from '../src/http/static.js';
import { startApp } from './helpers.js';

function makePublicDir() {
  const root = mkdtempSync(join(tmpdir(), 'portal-public-'));
  const publicDir = join(root, 'public');
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, 'index.html'), '<!doctype html><title>Portal</title>');
  writeFileSync(join(publicDir, 'app.js'), 'console.log("hi")');
  writeFileSync(join(root, 'secret.txt'), 'not for the web');
  return { root, publicDir };
}

async function raw(app, path, method = 'GET') {
  const res = await fetch(app.base + path, { method });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

test('serves the front end at / and its files, with security headers', async () => {
  const { publicDir } = makePublicDir();
  const app = await startApp({ publicDir });
  try {
    const home = await raw(app, '/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(home.text, /<title>Portal<\/title>/);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);

    const js = await raw(app, '/app.js');
    assert.match(js.headers.get('content-type'), /javascript/);

    assert.equal((await raw(app, '/missing.js')).status, 404);
    assert.equal((await raw(app, '/', 'HEAD')).status, 200);
  } finally {
    await app.close();
  }
});

test('API routes still win over static files, and the front end needs no API key', async () => {
  const { publicDir } = makePublicDir();
  const app = await startApp({ publicDir, apiKey: 'secret-key' });
  try {
    assert.equal((await raw(app, '/')).status, 200);
    assert.equal((await raw(app, '/products')).status, 401);
    assert.equal((await raw(app, '/does-not-exist')).status, 401);
  } finally {
    await app.close();
  }
});

test('static files cannot escape the public folder', () => {
  const { root, publicDir } = makePublicDir();
  assert.equal(resolveStatic(publicDir, '/../secret.txt'), null);
  assert.equal(resolveStatic(publicDir, '/%2e%2e/secret.txt'), null);
  assert.equal(resolveStatic(publicDir, '/..%2fsecret.txt'), null);
  assert.equal(resolveStatic(publicDir, '/app.js\0.png'), null);
  assert.equal(resolveStatic(publicDir, '/'), join(publicDir, 'index.html'));
  assert.ok(root);
});

test('POST /demo/reset is a 404 unless demo mode is on', async () => {
  const app = await startApp();
  try {
    const res = await app.call('POST', '/demo/reset');
    assert.equal(res.status, 404);
    assert.equal((await app.call('GET', '/health')).body.demo, false);
  } finally {
    await app.close();
  }
});

test('demo reset wipes changes, reloads the fictional distributor, and is rate limited', async () => {
  const app = await startApp({ demo: true });
  try {
    assert.equal((await app.call('GET', '/health')).body.demo, true);
    const res = await app.call('POST', '/demo/reset');
    assert.equal(res.status, 200);
    assert.equal(res.body.reset, true);
    assert.equal(res.body.seeded.products, 10);

    const products = await app.call('GET', '/products');
    assert.equal(products.body.data.length, 10);
    assert.equal((await app.call('GET', '/orders')).body.data.length, 6);

    const again = await app.call('POST', '/demo/reset');
    assert.equal(again.status, 429);
    assert.equal(again.body.error.code, 'TOO_MANY_RESETS');
  } finally {
    await app.close();
  }
});

test('seedIfEmpty fills an empty database once and leaves existing data alone', () => {
  const db = openDb(':memory:');
  assert.equal(seedIfEmpty(db).products, 10);
  assert.equal(seedIfEmpty(db), null);
  db.prepare('DELETE FROM payments').run();
  assert.equal(resetDemo(db).orders, 6);
});
