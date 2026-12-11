// 招募网站 ⇄ 美麒麟内部门户 双向同步。同一个共享密钥，HMAC 签名：
//   x-recruit-timestamp: 秒；x-recruit-signature: sha256=hex(HMAC_SHA256(secret, `${ts}.${原始 body}`))；5 分钟内有效
// 招募网站 → 美麒麟：POST {MEQILIN_URL}/api/integrations/recruit/applications（交预审、每次改状态、交完整申请时）
// 美麒麟 → 招募网站：POST /api/integrations/meqilin/donors（美麒麟那边推进 / 淘汰时，这边状态跟着走，不再推回去）
import crypto from 'node:crypto';
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';
import { meqilinProfile } from '../../public/js/full-app.js';
import { STATUSES } from '../../public/js/constants.js';

export function sign(body, ts = Math.floor(Date.now() / 1000), secret = config.meqilin.secret) {
  return { 'x-recruit-timestamp': String(ts), 'x-recruit-signature': `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}` };
}
export function verify(req) {
  if (!config.meqilin.secret) return false;
  const ts = Number(req.headers['x-recruit-timestamp']);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const want = sign(req.rawBody || Buffer.alloc(0), ts)['x-recruit-signature'];
  const got = String(req.headers['x-recruit-signature'] || '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** 在业务事务里调用：排一条（同一个申请人还没发出的就不重复排，发的时候读最新数据） */
export async function queueSync(q, applicationId) {
  const pending = await one('SELECT id FROM sync_outbox WHERE application_id=$1 AND sent_at IS NULL', [applicationId], q);
  if (pending) await query('UPDATE sync_outbox SET next_try_at=now() WHERE id=$1', [pending.id], q);
  else await query('INSERT INTO sync_outbox(application_id) VALUES ($1)', [applicationId], q);
  if (config.meqilin.enabled) setImmediate(() => flushSync().catch((e) => console.warn('[meqilin]', e.message)));
}

/** 推给美麒麟的一条（字段名和美麒麟 /integrations/recruit/applications 对齐） */
export async function payloadFor(applicationId, q) {
  const a = await one('SELECT * FROM applications WHERE id=$1', [applicationId], q);
  if (!a) return null;
  const full = await one('SELECT * FROM full_applications WHERE application_id=$1', [applicationId], q);
  return {
    id: a.public_id, donor_type: a.donor_type, first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone,
    date_of_birth: String(a.date_of_birth instanceof Date ? a.date_of_birth.toISOString() : a.date_of_birth).slice(0, 10),
    country: a.country, state: a.state, zip: a.zip, region: a.region, city: a.city, postal_code: a.postal_code,
    education: a.education, height_in: a.height_in, weight_lb: a.weight_lb, bmi: Number(a.bmi), status: a.status,
    profile: meqilinProfile(a, full),
  };
}

const BACKOFF = [1, 5, 30, 120, 720]; // 分钟
let running = false;
export async function flushSync() {
  if (running || !config.meqilin.enabled) return { sent: 0 };
  running = true;
  let sent = 0;
  try {
    const due = await many('SELECT * FROM sync_outbox WHERE sent_at IS NULL AND next_try_at <= now() ORDER BY id LIMIT 50');
    for (const row of due) {
      try {
        const p = await payloadFor(row.application_id);
        if (!p) { await query('UPDATE sync_outbox SET sent_at=now() WHERE id=$1', [row.id]); continue; }
        const body = JSON.stringify(p);
        const r = await fetch(`${config.meqilin.url}/api/integrations/recruit/applications`, {
          method: 'POST', headers: { 'content-type': 'application/json', ...sign(body) }, body, signal: AbortSignal.timeout(15000),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `美麒麟返回 ${r.status}`);
        const res = data.results?.[0];
        if (res?.error) throw new Error(res.error);
        await query(`UPDATE applications SET meqilin_donor_id=COALESCE($2, meqilin_donor_id), meqilin_code=COALESCE($3, meqilin_code),
          meqilin_status=COALESCE($4, meqilin_status), meqilin_synced_at=now() WHERE id=$1`, [row.application_id, res?.id ?? null, res?.code ?? null, res?.status ?? null]);
        await query('UPDATE sync_outbox SET sent_at=now(), attempts=attempts+1, last_error=NULL WHERE id=$1', [row.id]);
        sent++;
      } catch (e) {
        const wait = BACKOFF[Math.min(row.attempts, BACKOFF.length - 1)];
        await query(`UPDATE sync_outbox SET attempts=attempts+1, last_error=$2, next_try_at=now() + ($3 || ' minutes')::interval WHERE id=$1`,
          [row.id, String(e.message).slice(0, 300), String(wait)]);
      }
    }
  } finally { running = false; }
  return { sent };
}

/** 后台"同步"面板 */
export async function syncState(applicationId, q) {
  return one(`SELECT (SELECT count(*) FROM sync_outbox WHERE application_id=$1 AND sent_at IS NULL)::int AS pending,
    (SELECT last_error FROM sync_outbox WHERE application_id=$1 AND sent_at IS NULL ORDER BY id DESC LIMIT 1) AS last_error,
    (SELECT max(sent_at) FROM sync_outbox WHERE application_id=$1) AS last_sent`, [applicationId], q);
}

// 美麒麟推来的状态：只往前走；拒绝 / 退出随时可以
const ORDER = ['new', 'contacted', 'full_app_pending', 'full_app_submitted', 'screening', 'active', 'matched', 'completed'];
export function fromMeqilinTarget(current, incoming) {
  if (!incoming || !STATUSES.includes(incoming) || incoming === current) return null;
  if (incoming === 'rejected' || incoming === 'withdrawn') return ['rejected', 'withdrawn'].includes(current) ? null : incoming;
  if (['rejected', 'withdrawn'].includes(current)) return null; // 招募网站这边已经关了的不被重新打开
  return ORDER.indexOf(incoming) > ORDER.indexOf(current) ? incoming : null;
}
