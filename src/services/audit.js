/** Append-only record of who/what changed. The compliance sync (phase 3) builds on this. */
export function audit(ctx, action, entity, entityId, detail = null) {
  ctx.db
    .prepare('INSERT INTO audit_log (at, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)')
    .run(ctx.now().toISOString(), action, entity, entityId, detail ? JSON.stringify(detail) : null);
}

export function listAudit(ctx, query) {
  const where = [];
  const params = [];
  if (query.entity) {
    where.push('entity = ?');
    params.push(String(query.entity));
  }
  if (query.entity_id) {
    where.push('entity_id = ?');
    params.push(Number(query.entity_id));
  }
  const rows = ctx.db
    .prepare(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`)
    .all(...params);
  return { data: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })) };
}
