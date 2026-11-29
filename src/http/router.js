/** Tiny router: '/orders/:id/status' style patterns, 404 vs 405 handled by the caller. */
export function createRouter(routes) {
  const compiled = routes.map(([method, pattern, handler]) => ({
    method,
    handler,
    regex: new RegExp('^' + pattern.replace(/:[A-Za-z]+/g, '([^/]+)') + '$'),
    names: [...pattern.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]),
  }));

  return function match(method, path) {
    const allowed = [];
    for (const route of compiled) {
      const m = route.regex.exec(path);
      if (!m) continue;
      if (route.method === method) {
        const params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(m[i + 1])]));
        return { handler: route.handler, params };
      }
      allowed.push(route.method);
    }
    return { allowed };
  };
}
