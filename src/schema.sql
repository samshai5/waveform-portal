-- Money is stored as integer cents. Dates are ISO text (YYYY-MM-DD); timestamps are ISO 8601 UTC.

CREATE TABLE IF NOT EXISTS retailers (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  license_number     TEXT NOT NULL UNIQUE,
  email              TEXT NOT NULL,
  city               TEXT NOT NULL,
  credit_limit_cents INTEGER NOT NULL CHECK (credit_limit_cents >= 0),
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days BETWEEN 0 AND 120),
  active             INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS products (
  id               INTEGER PRIMARY KEY,
  sku              TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  brand            TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

-- Inventory is tracked per lot so every unit shipped can be traced to a lot and expiry date.
CREATE TABLE IF NOT EXISTS inventory_lots (
  id               INTEGER PRIMARY KEY,
  product_id       INTEGER NOT NULL REFERENCES products (id),
  lot_code         TEXT NOT NULL,
  quantity_on_hand INTEGER NOT NULL CHECK (quantity_on_hand >= 0),
  received_on      TEXT NOT NULL,
  expires_on       TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'quarantined')),
  UNIQUE (product_id, lot_code)
);
CREATE INDEX IF NOT EXISTS idx_lots_fefo ON inventory_lots (product_id, status, expires_on);

CREATE TABLE IF NOT EXISTS orders (
  id           INTEGER PRIMARY KEY,
  retailer_id  INTEGER NOT NULL REFERENCES retailers (id),
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled')),
  total_cents  INTEGER NOT NULL CHECK (total_cents >= 0),
  created_at   TEXT NOT NULL,
  shipped_at   TEXT,
  delivered_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_retailer ON orders (retailer_id, status);

CREATE TABLE IF NOT EXISTS order_items (
  id               INTEGER PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id       INTEGER NOT NULL REFERENCES products (id),
  quantity         INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  UNIQUE (order_id, product_id)
);

-- Which lots fulfilled which order line (the traceability record).
CREATE TABLE IF NOT EXISTS order_allocations (
  id            INTEGER PRIMARY KEY,
  order_item_id INTEGER NOT NULL REFERENCES order_items (id) ON DELETE CASCADE,
  lot_id        INTEGER NOT NULL REFERENCES inventory_lots (id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS invoices (
  id           INTEGER PRIMARY KEY,
  order_id     INTEGER NOT NULL UNIQUE REFERENCES orders (id),
  retailer_id  INTEGER NOT NULL REFERENCES retailers (id),
  issued_on    TEXT NOT NULL,
  due_on       TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY,
  invoice_id   INTEGER NOT NULL REFERENCES invoices (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_on      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL,
  action    TEXT NOT NULL,
  entity    TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  detail    TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity, entity_id);
