// 美麒麟 → 招募网站：捐献者状态变了就推回招募网站（招募网站的申请人状态跟着走，申请人在招募网站门户里看到进展）。
// 只推从招募网站进来的捐献者（有 recruit_application_id）。先写发件箱，提交后发；发不出去按 1、5、30 分钟……重试。
import crypto from 'node:crypto';
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';

// 美麒麟的捐献者状态 → 招募网站的申请状态
export const TO_RECRUIT = { Aspirant: 'screening', Candidate: 'active', 'Active Donor': 'matched', Retired: 'completed', Disqualified: 'rejected' };

export function signBody(body, ts = Math.floor(Date.now() / 1000), secret = config.recruit.secret) {
  return { 'x-recruit-timestamp': String(ts), 'x-recruit-signature': `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}` };
}

/** 在业务事务里调用：把这个捐献者现在的状态放进发件箱 */
export async function queueRecruitPush(q, donorId) {
  const d = await one('SELECT id, code, status, funnel_stage, listed, recruit_application_id FROM donors WHERE id=$1', [donorId], q);
  if (!d?.recruit_application_id) return;
  const payload = { recruit_application_id: d.recruit_application_id, meqilin_code: d.code, meqilin_status: d.status, funnel_stage: d.funnel_stage,
    listed: d.listed, recruit_status: TO_RECRUIT[d.status] || null, at: new Date().toISOString() };
  await query('INSERT INTO recruit_outbox(donor_id, payload) VALUES ($1,$2)', [d.id, JSON.stringify(payload)], q);
  setImmediate(() => flushRecruitOutbox().catch((e) => console.warn('[recruit]', e.message)));
}

const BACKOFF = [1, 5, 30, 120, 720]; // 分钟
let running = false;
/** 发到期的。没配 RECRUIT_SITE_URL / RECRUIT_SYNC_SECRET 就先攒着 */
export async function flushRecruitOutbox() {
  if (running || !config.recruit.url || !config.recruit.secret) return { sent: 0 };
  running = true;
  let sent = 0;
  try {
    const due = await many('SELECT * FROM recruit_outbox WHERE sent_at IS NULL AND next_try_at <= now() ORDER BY id LIMIT 50');
    for (const row of due) {
      const body = JSON.stringify(row.payload);
      try {
        const r = await fetch(`${config.recruit.url.replace(/\/$/, '')}/api/integrations/meqilin/donors`, {
          method: 'POST', headers: { 'content-type': 'application/json', ...signBody(body) }, body, signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw new Error(`招募网站返回 ${r.status}`);
        await query('UPDATE recruit_outbox SET sent_at=now(), attempts=attempts+1, last_error=NULL WHERE id=$1', [row.id]);
        sent++;
      } catch (e) {
        const wait = BACKOFF[Math.min(row.attempts, BACKOFF.length - 1)];
        await query(`UPDATE recruit_outbox SET attempts=attempts+1, last_error=$2, next_try_at=now() + ($3 || ' minutes')::interval WHERE id=$1`,
          [row.id, String(e.message).slice(0, 300), String(wait)]);
      }
    }
  } finally { running = false; }
  return { sent };
}
