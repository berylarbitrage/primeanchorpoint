import { query } from '../db/index.js';

/** 写操作日志。action='sync' 的记录同时作为"另一边传来的更新"显示在工作台。 */
export async function audit(q, userId, action, entity, entityId, detail = null) {
  await query(
    'INSERT INTO audit_log(user_id, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5)',
    [userId || null, action, entity, entityId || null, detail ? JSON.stringify(detail) : null],
    q,
  );
}
