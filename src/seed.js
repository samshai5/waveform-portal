/**
 * Loads a fictional distributor: 3 invented brands, 10 products, 6 invented retailers,
 * lots with different expiry situations, and a handful of orders in every lifecycle state
 * (including an overdue invoice) so reports have something to show.
 *
 * Every name, license number, and address below is made up.
 */
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb } from './db.js';
import { addDays, isoDate } from './dates.js';
import { recordPayment } from './services/invoices.js';
import { placeOrder, transitionOrder } from './services/orders.js';

const RETAILERS = [
  ['Sunset Corner Market', 'FAKE-RTL-0001', 'orders@sunset-corner.example.test', 'Oakland', 500_000, 30, 1],
  ['Harbor Street Provisions', 'FAKE-RTL-0002', 'buyer@harbor-street.example.test', 'San Diego', 400_000, 30, 1],
  ['Pine & Fifth Goods', 'FAKE-RTL-0003', 'orders@pine-fifth.example.test', 'Sacramento', 300_000, 15, 1],
  ['Riverbend Mercantile', 'FAKE-RTL-0004', 'hello@riverbend.example.test', 'Fresno', 250_000, 45, 1],
  ['Laurel Canyon Pantry', 'FAKE-RTL-0005', 'stock@laurel-pantry.example.test', 'Los Angeles', 600_000, 30, 1],
  ['Old Mill General Store', 'FAKE-RTL-0006', 'info@old-mill.example.test', 'Santa Cruz', 100_000, 30, 0],
];

// sku, name, brand, unit price (cents)
const PRODUCTS = [
  ['MC-CHW-CIT-10', 'Citrus Chews, 10 ct', 'Marigold Confections', 1450],
  ['MC-CHW-BRY-10', 'Wild Berry Chews, 10 ct', 'Marigold Confections', 1450],
  ['MC-BAR-DRK-01', 'Dark Chocolate Bar', 'Marigold Confections', 1100],
  ['MC-BAR-SLT-01', 'Sea Salt Caramel Bar', 'Marigold Confections', 1100],
  ['FP-MNT-TIN-20', 'Peppermint Tin, 20 ct', 'Fernhill Provisions', 900],
  ['FP-HNY-STK-12', 'Honey Sticks, 12 ct', 'Fernhill Provisions', 1250],
  ['FP-CKE-OAT-06', 'Oat Cookies, 6 pack', 'Fernhill Provisions', 1650],
  ['TT-SPK-LMN-04', 'Sparkling Lemon, 4 pack', 'Tidewater Tonics', 1300],
  ['TT-SPK-GNG-04', 'Sparkling Ginger, 4 pack', 'Tidewater Tonics', 1300],
  ['TT-TEA-HIB-04', 'Hibiscus Iced Tea, 4 pack', 'Tidewater Tonics', 1200],
];

export function seed(db, { now = () => new Date() } = {}) {
  const base = now();
  const day = (offset) => addDays(isoDate(base), offset);

  const addRetailer = db.prepare(
    `INSERT INTO retailers (name, license_number, email, city, credit_limit_cents, payment_terms_days, active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  RETAILERS.forEach((r) => addRetailer.run(...r));

  const addProduct = db.prepare('INSERT INTO products (sku, name, brand, unit_price_cents) VALUES (?, ?, ?, ?)');
  PRODUCTS.forEach((p) => addProduct.run(...p));

  // Healthy lots first. Historical orders below allocate from these (soonest expiry first).
  const addLot = db.prepare(
    `INSERT INTO inventory_lots (product_id, lot_code, quantity_on_hand, received_on, expires_on, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  PRODUCTS.forEach((_, i) => {
    const n = String(i + 1).padStart(2, '0');
    addLot.run(i + 1, `L${n}-A`, 300, day(-80), day(120), 'active');
    addLot.run(i + 1, `L${n}-B`, 500, day(-30), day(240), 'active');
  });

  // Orders placed in the past, using a clock set back in time so dates and invoices line up.
  const at = (daysAgo) => ({ db, now: () => new Date(base.getTime() - daysAgo * 86_400_000), minShelfLifeDays: 14 });
  const move = (daysAgo, id, status) => transitionOrder(at(daysAgo), id, { status });

  const paid = placeOrder(at(75), { retailer_id: 1, items: [{ product_id: 1, quantity: 40 }, { product_id: 3, quantity: 24 }] });
  move(74, paid.id, 'confirmed');
  move(73, paid.id, 'shipped');
  const paidDelivered = move(71, paid.id, 'delivered');
  recordPayment(at(60), paidDelivered.invoice.id, { amount_cents: paidDelivered.total_cents });

  const overdue = placeOrder(at(55), { retailer_id: 2, items: [{ product_id: 5, quantity: 60 }, { product_id: 8, quantity: 36 }] });
  move(54, overdue.id, 'confirmed');
  move(52, overdue.id, 'shipped');
  const overdueDelivered = move(50, overdue.id, 'delivered');
  recordPayment(at(30), overdueDelivered.invoice.id, { amount_cents: 30_000 }); // partial payment only

  const open = placeOrder(at(12), { retailer_id: 3, items: [{ product_id: 2, quantity: 30 }, { product_id: 7, quantity: 18 }] });
  move(11, open.id, 'confirmed');
  move(10, open.id, 'shipped');
  move(8, open.id, 'delivered');

  const confirmed = placeOrder(at(2), { retailer_id: 4, items: [{ product_id: 9, quantity: 48 }] });
  move(1, confirmed.id, 'confirmed');

  placeOrder(at(0), { retailer_id: 1, items: [{ product_id: 6, quantity: 12 }, { product_id: 10, quantity: 12 }] });

  const cancelled = placeOrder(at(5), { retailer_id: 5, items: [{ product_id: 4, quantity: 20 }] });
  move(4, cancelled.id, 'cancelled');

  // Lots that exercise the stock rules, added after the orders so they stay untouched:
  addLot.run(1, 'L01-SHORT', 80, day(-60), day(10), 'active'); // too close to expiry to sell
  addLot.run(2, 'L02-EXPIRED', 40, day(-200), day(-5), 'active'); // already expired
  addLot.run(3, 'L03-RECALL', 60, day(-40), day(150), 'quarantined'); // on hold

  return {
    retailers: RETAILERS.length,
    products: PRODUCTS.length,
    lots: Number(db.prepare('SELECT COUNT(*) AS n FROM inventory_lots').get().n),
    orders: Number(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n),
    invoices: Number(db.prepare('SELECT COUNT(*) AS n FROM invoices').get().n),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dbPath = process.env.DB_PATH ?? fileURLToPath(new URL('../data/portal.db', import.meta.url));
  if (process.argv.includes('--reset')) {
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
  }
  const db = openDb(dbPath);
  if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n > 0) {
    console.error('Database already has data. Run `npm run seed` (which resets it) to start over.');
    process.exit(1);
  }
  console.log('Seeded:', seed(db));
  console.log(`Database: ${dbPath}`);
}
