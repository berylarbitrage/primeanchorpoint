// 打针凭证：客户（门户）或客服上传打针时的照片 / 视频，挂在那一针上，这一针自动记为"已打"。
import crypto from 'node:crypto';
import path from 'node:path';
import { one, query } from '../db/index.js';
import { storage, standardName } from './documents.js';
import { onDoseStatus } from './wechat.js';
import { audit } from './audit.js';

export const PROOF_TYPES = /^(image|video)\//;
export const PROOF_MAX = 100 * 1024 * 1024;

/** by：{ user } 客服，或 { account } 客户门户账号 */
export async function saveDoseProof(q, doseId, file, { user = null, account = null } = {}) {
  if (!file) throw Object.assign(new Error('请选照片或视频'), { status: 400 });
  if (!PROOF_TYPES.test(file.mimetype || '')) throw Object.assign(new Error('只能传照片或视频'), { status: 400 });
  const d = await one(
    `SELECT m.*, to_char(m.on_date,'YYYY-MM-DD') AS day, COALESCE(c.code, dd.code, yd.code) AS code, p.name_zh AS person_name, cp_count.n AS people_n
     FROM med_doses m LEFT JOIN cases c ON c.id=m.case_id LEFT JOIN donors dd ON dd.id=m.donor_id
     LEFT JOIN donor_cycles y ON y.id=m.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
     LEFT JOIN client_people p ON p.id=m.person_id
     LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM client_people x WHERE x.client_id=c.client_id) cp_count ON true
     WHERE m.id=$1`, [doseId], q);
  if (!d) throw Object.assign(new Error('这一针不存在'), { status: 404 });
  const label = `${d.drug} ${d.day}${d.at_time ? ` ${String(d.at_time).slice(0, 5)}` : ''}`;
  const name = standardName({ code: d.code, category: 'med_proof', label, original: file.originalname, person: d.people_n > 1 ? d.person_name : null });
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const key = `${d.code}/proof-${Date.now()}-${sha.slice(0, 8)}${path.extname(file.originalname || '') || (file.mimetype.startsWith('video') ? '.mp4' : '.jpg')}`;
  await storage.put(key, file.buffer);
  const doc = await one(
    `INSERT INTO documents(case_id, donor_id, donor_cycle_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256,
       status, uploaded_by, client_account_id, person_id, dose_id)
     VALUES ($1,$2,$3,'med_proof',$4,$5,$6,$7,$8,$9,$10,'filed',$11,$12,$13,$14) RETURNING *`,
    [d.case_id, d.donor_id, d.donor_cycle_id, `打针记录：${label}`, name, file.originalname || name, key, file.mimetype, file.size, sha,
      user?.id || null, account?.id || null, d.person_id, d.id], q);
  if (d.status === 'planned') {
    await query(`UPDATE med_doses SET status='done', done_at=now(), done_by=$2, done_by_client=$3 WHERE id=$1`, [d.id, user?.id || null, account?.id || null], q);
    await onDoseStatus(q, d.id, 'done');
  }
  await audit(q, user?.id || null, 'upload', 'documents', doc.id, { file_name: name, dose_id: d.id, by_client: account?.id || null });
  return doc;
}
