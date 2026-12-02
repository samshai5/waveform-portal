import { tx } from './db.js';
import { seed } from './seed.js';

// Child tables first, so foreign keys are never violated.
const TABLES = ['payments', 'invoices', 'order_allocations', 'order_items', 'orders', 'inventory_lots', 'products', 'retailers', 'audit_log'];

/** Fills an empty database with the fictional distributor. Does nothing if there is already data. */
export function seedIfEmpty(db, options) {
  if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n > 0) return null;
  return seed(db, options);
}

/** Wipes every table and loads the fictional distributor again. Used by the public demo's reset button. */
export function resetDemo(db, options) {
  tx(db, () => {
    // Tables use plain INTEGER PRIMARY KEY (no AUTOINCREMENT), so ids start again from 1 once emptied.
    for (const table of TABLES) db.exec(`DELETE FROM ${table}`);
  });
  return seed(db, options); // seed() opens its own transactions, so it must run outside tx()
}
