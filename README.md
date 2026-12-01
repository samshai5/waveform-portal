## Wholesale Ordering API (phase 1)

Backend for a **fictional** wholesale ordering portal: retailers order regulated, lot-tracked goods from a
distributor; the distributor allocates stock by expiry date, ships, invoices, and keeps an audit trail.

> Built as a portfolio project. Every brand, product, retailer, license number, and address is invented.
> No real regulated-industry data or credentials are used anywhere.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Database, REST API, business rules, tests | **done** |
| 2 | Retailer portal (Next.js / React) | next |
| 3 | Compliance sync worker + mock state-tracking API | planned |
| 4 | SQL reports, dashboard, delivery manifest | planned |
| 5 | Polish: architecture diagram, demo video | planned |

## Requirements

Node.js **22.13 or newer** (24 LTS recommended). There are **no npm dependencies**: the server uses only
Node's standard library (`node:http`, `node:sqlite`, `node:test`). `node:sqlite` is still marked experimental
by Node, which is why the npm scripts silence its warning.

## Run it

```bash
node --version        # v22.13 or newer
npm run seed          # creates data/portal.db with a fictional distributor
npm start             # http://localhost:3001
npm test              # 29 tests
```

Try it (PowerShell):

```powershell
Invoke-RestMethod http://localhost:3001/products
Invoke-RestMethod "http://localhost:3001/invoices?status=overdue"

$body = @{ retailer_id = 1; items = @(@{ product_id = 1; quantity = 12 }) } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri http://localhost:3001/orders -ContentType 'application/json' -Body $body
```

Optional environment variables: `PORT` (3001), `DB_PATH`, `PORTAL_API_KEY` (if set, send
`Authorization: Bearer <key>`), `CORS_ORIGIN` (http://localhost:3000), `MIN_SHELF_LIFE_DAYS` (14).

## API

Lists accept `limit` (max 200) and `offset`. Errors always look like
`{ "error": { "code", "message", "details" } }`.

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness check (never needs the API key) |
| `GET /products?q=` , `GET /products/:id` | Catalog with sellable quantity; detail shows every lot |
| `GET /retailers` , `GET /retailers/:id` | Retailers with credit exposure and available credit |
| `GET /inventory/lots?product_id=&expiring_within_days=` | Lots, soonest expiry first |
| `POST /inventory/lots` | Receive a lot (`product_id`, `lot_code`, `quantity`, `expires_on`) |
| `POST /inventory/lots/:id/status` | Quarantine or release a lot (`active` / `quarantined`) |
| `GET /orders?retailer_id=&status=` , `GET /orders/:id` | Orders; detail lists the lots behind each line |
| `POST /orders` | Place an order (`retailer_id`, `items[]`); allocates stock immediately |
| `POST /orders/:id/status` | Move an order along its lifecycle |
| `GET /invoices?retailer_id=&status=open\|overdue\|paid` , `GET /invoices/:id` | Invoices with balance and days overdue |
| `POST /invoices/:id/payments` | Record a payment (`amount_cents`, optional `paid_on`) |
| `GET /audit-log?entity=&entity_id=` | Append-only change history |

## Business rules (all covered by tests)

- **First-expired, first-out allocation.** An order takes stock from the lot that expires soonest and spills into
  the next. Every order line records exactly which lots filled it, so a unit can be traced back to a lot.
- **Shelf-life floor.** Lots expiring within `MIN_SHELF_LIFE_DAYS`, expired lots, and quarantined lots are never
  sold and do not count as available.
- **All-or-nothing orders.** Allocation runs inside one SQLite transaction. If any product is short, nothing
  changes and the response lists every shortage at once (`INSUFFICIENT_STOCK`).
- **Credit limit.** Exposure = everything ordered (not cancelled) minus everything paid, so a retailer cannot
  exceed their limit by placing orders before invoices exist (`CREDIT_LIMIT_EXCEEDED`).
- **Order lifecycle.** `pending -> confirmed -> shipped -> delivered`, with cancel allowed only before shipping.
  Anything else is `409 INVALID_TRANSITION`. Cancelling returns stock to the exact lots it came from.
- **Invoicing.** Shipping issues an invoice due after the retailer's payment terms. Status (open / overdue /
  paid) is computed from the clock, so tests can move "today".
- **Money is integer cents** everywhere; dates are ISO `YYYY-MM-DD`.
- **Invariants** checked after complex test scenarios: order totals equal the sum of their lines, every line is
  fully allocated to lots, and stock never goes negative.

## Layout

```
src/
  schema.sql      tables, constraints, indexes
  db.js           connection, migration, transaction helper
  services/       business logic (orders, inventory, invoices, retailers, products, audit)
  http/           router, routes, server (validation, errors, auth, CORS)
  seed.js         fictional distributor with orders in every state
test/             node:test suite
```

## Known limitations (phase 1)

- No user accounts yet; the optional API key is a placeholder until phase 2 adds retailer login.
- Quarantining a lot does not reach back into orders already allocated from it.
- One process, one SQLite file. Reporting queries will be written in standard SQL so they can move to Snowflake.
- `node:sqlite` is experimental in Node 22 and 24.

## License

MIT
