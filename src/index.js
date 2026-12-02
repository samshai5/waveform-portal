import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { seedIfEmpty } from './demo.js';
import { createApp } from './http/server.js';

const port = Number(process.env.PORT ?? 3001);
const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/portal.db', import.meta.url));
const db = openDb(dbPath);

// DEMO_MODE=1 (or `npm run demo`) is for the public live demo: serve the front end, fill an empty database with
// fictional data on boot, and allow the "Reset demo data" button. Never use it with real data.
const demo = process.env.DEMO_MODE === '1' || process.argv.includes('--demo');
if (demo) {
  const seeded = seedIfEmpty(db);
  if (seeded) console.log('Demo mode: seeded fictional data', seeded);
}

const server = createApp({
  db,
  apiKey: process.env.PORTAL_API_KEY ?? '',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  minShelfLifeDays: Number(process.env.MIN_SHELF_LIFE_DAYS ?? 14),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)).replace(/[\\/]$/, ''),
  demo,
});

server.listen(port, () => {
  console.log(`Portal listening on http://localhost:${port}  (database: ${dbPath})`);
  console.log(process.env.PORTAL_API_KEY ? 'API key required.' : 'No PORTAL_API_KEY set: API is open (fine for local development).');
});

// Ctrl+C locally, SIGTERM when a host (Render) stops or redeploys the service.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
