// 打针微信提醒。每一针（med_doses）给同意接收提醒的那个家庭成员生成一条，发送时间 = 打针时间 − 提前量。
//
// 两种发法：
//   manual：没接企业微信时。工作台"待发微信提醒"列出快到时间的提醒，客服点"复制"发到客户微信，再点"已发"。
//   wecom ：配了企业微信（WECOM_CORP_ID / WECOM_SECRET / WECOM_SENDER），并且这个人已经是企业微信的外部联系人
//           （wecom_external_userid）。到点由系统创建"发给客户"的消息，企业微信的规定是由员工在手机上确认后发出。
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';
import { reminderText, groupDosesByDay, dayReminderText } from '../../public/js/med-text.js';

export const wechatMode = () => (config.wechat.corpId && config.wechat.secret && config.wechat.sender ? 'wecom' : 'manual');

export { reminderText } from '../../public/js/med-text.js';

/** 给一批针生成提醒（只给同意提醒的人、只生成还没过的） */
export async function scheduleReminders(q, doseIds) {
  if (!doseIds.length) return 0;
  const rows = await many(
    `SELECT m.*, p.name_zh AS p_name, p.remind_lead_min, p.wecom_external_userid
     FROM med_doses m JOIN client_people p ON p.id=m.person_id
     WHERE m.id = ANY($1::bigint[]) AND p.remind AND m.status='planned'
       AND m.starts_at - make_interval(mins => p.remind_lead_min) > now() - interval '10 minutes'`, [doseIds], q);
  for (const d of rows) {
    await query(
      `INSERT INTO wechat_reminders(dose_id, person_id, send_at, text, channel)
       VALUES ($1,$2,$3::timestamptz - make_interval(mins => $4::int),$5,$6)
       ON CONFLICT (dose_id, person_id) DO UPDATE SET send_at=EXCLUDED.send_at, text=EXCLUDED.text, channel=EXCLUDED.channel, status='pending', error=NULL
       WHERE wechat_reminders.status IN ('pending','cancelled','failed')`,
      [d.id, d.person_id, d.starts_at, d.remind_lead_min, reminderText(d, { name_zh: d.p_name }),
        wechatMode() === 'wecom' && d.wecom_external_userid ? 'wecom' : 'manual'], q);
  }
  return rows.length;
}

/** 成员的提醒设置改了：打开 → 给以后的针补上；关掉 → 还没发的取消；提前量改了 → 重算 */
export async function syncPersonReminders(q, personId) {
  const p = await one('SELECT * FROM client_people WHERE id=$1', [personId], q);
  if (!p) return;
  if (!p.remind) {
    await query(`UPDATE wechat_reminders SET status='cancelled' WHERE person_id=$1 AND status='pending'`, [personId], q);
    return;
  }
  const future = await many(`SELECT id FROM med_doses WHERE person_id=$1 AND status='planned' AND starts_at > now()`, [personId], q);
  await scheduleReminders(q, future.map((r) => r.id));
}

/** 针的状态变了：打完 / 漏打 → 还没发的提醒取消；改回待打 → 重新生成 */
export async function onDoseStatus(q, doseId, status) {
  if (status === 'planned') return scheduleReminders(q, [doseId]);
  return query(`UPDATE wechat_reminders SET status='cancelled' WHERE dose_id=$1 AND status='pending'`, [doseId], q);
}

/** 工作台：按"一个人一天"合并成一条。这一天最早那针的提醒时间到了（或 hours 小时内要到），整天的药一起发 */
export async function dueReminders({ caseId = null, hours = 3 } = {}) {
  const rows = await many(
    `SELECT r.id, r.person_id, r.send_at, r.status, r.channel, r.error, p.name_zh AS person_name, p.wechat,
            m.id AS dose_id, m.kind, m.drug, m.dose, m.route, m.notes, m.starts_at, m.timezone, to_char(m.on_date,'YYYY-MM-DD') AS on_date,
            c.id AS case_id, c.code AS case_code
     FROM wechat_reminders r JOIN client_people p ON p.id=r.person_id JOIN med_doses m ON m.id=r.dose_id
     LEFT JOIN cases c ON c.id=m.case_id
     WHERE r.status IN ('pending','failed') AND m.starts_at > now() - interval '12 hours' AND ($1::bigint IS NULL OR m.case_id=$1)
       AND (r.person_id, m.on_date) IN (
         SELECT r2.person_id, m2.on_date FROM wechat_reminders r2 JOIN med_doses m2 ON m2.id=r2.dose_id
         WHERE r2.status IN ('pending','failed') GROUP BY 1,2 HAVING min(r2.send_at) <= now() + make_interval(hours => $2::int))
     ORDER BY r.send_at`, [caseId, hours]);
  return groupDosesByDay(rows).map((g) => {
    const f = g.doses[0];
    return { id: f.id, ids: g.doses.map((d) => d.id), person_id: f.person_id, person_name: f.person_name, wechat: f.wechat,
      case_id: f.case_id, case_code: f.case_code, day: g.day, send_at: f.send_at, channel: f.channel,
      status: g.doses.some((d) => d.status === 'failed') ? 'failed' : 'pending', error: g.doses.find((d) => d.error)?.error || null,
      doses: g.doses.map((d) => ({ id: d.dose_id, drug: d.drug, dose: d.dose, starts_at: d.starts_at, timezone: d.timezone, kind: d.kind })),
      text: dayReminderText(g.doses, { name_zh: f.person_name }) };
  });
}

/** 发了 / 不发：同一个人同一天还没处理的提醒一起标 */
export async function markReminder(id, user, status) {
  const rows = await many(
    `UPDATE wechat_reminders r SET status=$2, sent_at=CASE WHEN $2='sent' THEN now() END, sent_by=$3
     FROM med_doses m, wechat_reminders me JOIN med_doses mm ON mm.id=me.dose_id
     WHERE me.id=$1 AND m.id=r.dose_id AND r.person_id=me.person_id AND m.on_date=mm.on_date AND r.status IN ('pending','failed')
     RETURNING r.*`, [id, status, user.id]);
  return rows.length ? { ...rows[0], count: rows.length } : null;
}

// ───────── 企业微信 ─────────
let token = { value: null, until: 0 };
async function wecomToken() {
  if (token.value && Date.now() < token.until) return token.value;
  const r = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(config.wechat.corpId)}&corpsecret=${encodeURIComponent(config.wechat.secret)}`);
  const j = await r.json();
  if (j.errcode) throw new Error(`企业微信 gettoken：${j.errcode} ${j.errmsg}`);
  token = { value: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000 };
  return token.value;
}

/** 企业微信"给客户发消息"：创建后员工在企业微信里确认发出 */
async function wecomSend(externalUserId, text) {
  const r = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/externalcontact/add_msg_template?access_token=${await wecomToken()}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_type: 'single', external_userid: [externalUserId], sender: config.wechat.sender, text: { content: text } }),
  });
  const j = await r.json();
  if (j.errcode) throw new Error(`企业微信：${j.errcode} ${j.errmsg}`);
  if (j.fail_list?.length) throw new Error('企业微信：这个客户不是发送人的外部联系人');
  return j.msgid;
}

/** 定时任务（每分钟）：把到点的 wecom 提醒发出去 */
export async function sendDueReminders() {
  if (wechatMode() !== 'wecom') return 0;
  const groups = (await dueReminders({ hours: 0 })).filter((g) => g.channel === 'wecom' && g.status === 'pending');
  for (const g of groups.slice(0, 50)) {
    const p = await one('SELECT wecom_external_userid FROM client_people WHERE id=$1', [g.person_id]);
    try {
      const msgid = await wecomSend(p.wecom_external_userid, g.text);
      await query(`UPDATE wechat_reminders SET status='sent', sent_at=now(), provider_id=$2 WHERE id = ANY($1::bigint[])`, [g.ids, msgid]);
    } catch (e) {
      // 失败的转人工：工作台上能看到，客服手动发
      await query(`UPDATE wechat_reminders SET status='failed', channel='manual', error=$2 WHERE id = ANY($1::bigint[])`, [g.ids, String(e.message).slice(0, 300)]);
    }
  }
  return groups.length;
}
