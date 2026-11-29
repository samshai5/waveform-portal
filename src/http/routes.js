import { listAudit } from '../services/audit.js';
import { getLot, listLots, receiveLot, setLotStatus } from '../services/inventory.js';
import { getInvoice, listInvoices, recordPayment } from '../services/invoices.js';
import { getOrder, listOrders, placeOrder, transitionOrder } from '../services/orders.js';
import { getProduct, listProducts } from '../services/products.js';
import { getRetailer, listRetailers } from '../services/retailers.js';

/** [method, path, handler]. A handler returns { status?, body }. Services do the real work. */
export const routes = [
  ['GET', '/health', ({ ctx }) => ({ body: { status: 'ok', time: ctx.now().toISOString() } })],

  ['GET', '/products', ({ ctx, query }) => ({ body: listProducts(ctx, query) })],
  ['GET', '/products/:id', ({ ctx, params }) => ({ body: getProduct(ctx, params.id) })],

  ['GET', '/retailers', ({ ctx, query }) => ({ body: listRetailers(ctx, query) })],
  ['GET', '/retailers/:id', ({ ctx, params }) => ({ body: getRetailer(ctx, params.id) })],

  ['GET', '/inventory/lots', ({ ctx, query }) => ({ body: listLots(ctx, query) })],
  ['POST', '/inventory/lots', ({ ctx, body }) => ({ status: 201, body: receiveLot(ctx, body) })],
  ['GET', '/inventory/lots/:id', ({ ctx, params }) => ({ body: getLot(ctx, params.id) })],
  ['POST', '/inventory/lots/:id/status', ({ ctx, params, body }) => ({ body: setLotStatus(ctx, params.id, body) })],

  ['GET', '/orders', ({ ctx, query }) => ({ body: listOrders(ctx, query) })],
  ['POST', '/orders', ({ ctx, body }) => ({ status: 201, body: placeOrder(ctx, body) })],
  ['GET', '/orders/:id', ({ ctx, params }) => ({ body: getOrder(ctx, params.id) })],
  ['POST', '/orders/:id/status', ({ ctx, params, body }) => ({ body: transitionOrder(ctx, params.id, body) })],

  ['GET', '/invoices', ({ ctx, query }) => ({ body: listInvoices(ctx, query) })],
  ['GET', '/invoices/:id', ({ ctx, params }) => ({ body: getInvoice(ctx, params.id) })],
  ['POST', '/invoices/:id/payments', ({ ctx, params, body }) => ({ status: 201, body: recordPayment(ctx, params.id, body) })],

  ['GET', '/audit-log', ({ ctx, query }) => ({ body: listAudit(ctx, query) })],
];
