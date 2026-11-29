import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './http/server.js';

const port = Number(process.env.PORT ?? 3001);
const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/portal.db', import.meta.url));
const db = openDb(dbPath);

const server = createApp({
  db,
  apiKey: process.env.PORTAL_API_KEY ?? '',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  minShelfLifeDays: Number(process.env.MIN_SHELF_LIFE_DAYS ?? 14),
});

server.listen(port, () => {
  console.log(`Portal API listening on http://localhost:${port}  (database: ${dbPath})`);
  console.log(process.env.PORTAL_API_KEY ? 'API key required.' : 'No PORTAL_API_KEY set: API is open (fine for local development).');
});

process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
