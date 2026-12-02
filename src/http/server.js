import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.js';
import { createRouter } from './router.js';
import { routes } from './routes.js';
import { serveStatic } from './static.js';

const MAX_BODY_BYTES = 1_000_000;

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new AppError(400, 'INVALID_BODY', 'Request body must be a JSON object'));
        }
        resolve(parsed);
      } catch {
        reject(new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function keyMatches(header, apiKey) {
  const given = Buffer.from(String(header ?? '').replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(apiKey);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Builds (but does not start) the HTTP server.
 *  - now: injectable clock, so tests can control "today"
 *  - minShelfLifeDays: lots closer to expiry than this are not sold
 *  - apiKey: if set, every API request except /health needs "Authorization: Bearer <key>"
 *  - publicDir: if set, GET requests that match no API route are served from this folder (the front end)
 *  - demo: enables POST /demo/reset, which wipes and re-seeds the database (public demo only)
 */
export function createApp({
  db,
  now = () => new Date(),
  minShelfLifeDays = 14,
  apiKey = '',
  corsOrigin = 'http://localhost:3000',
  publicDir = '',
  demo = false,
}) {
  const ctx = { db, now, minShelfLifeDays, demo, lastDemoReset: 0 };
  const match = createRouter(routes);

  return http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        ...headers,
      });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };

    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'OPTIONS') return send(204);

      const found = match(req.method, url.pathname);

      // The front end's files are public; only API calls need the key.
      if (!found.handler && !found.allowed?.length && (await serveStatic(publicDir, req, res, url.pathname))) return;

      if (apiKey && url.pathname !== '/health' && !keyMatches(req.headers.authorization, apiKey)) {
        throw new AppError(401, 'UNAUTHORIZED', 'A valid API key is required');
      }

      if (!found.handler) {
        if (found.allowed?.length) {
          return send(405, { error: { code: 'METHOD_NOT_ALLOWED', message: `Use ${found.allowed.join(', ')}` } }, {
            Allow: found.allowed.join(', '),
          });
        }
        throw new AppError(404, 'NOT_FOUND', `No route for ${url.pathname}`);
      }

      const body = req.method === 'POST' ? await readJson(req) : {};
      const result = found.handler({ ctx, params: found.params, query: Object.fromEntries(url.searchParams), body });
      send(result.status ?? 200, result.body);
    } catch (err) {
      if (err instanceof AppError) {
        send(err.status, { error: { code: err.code, message: err.message, details: err.details } });
      } else {
        console.error(err);
        send(500, { error: { code: 'INTERNAL', message: 'Unexpected error' } });
      }
    }
  });
}
