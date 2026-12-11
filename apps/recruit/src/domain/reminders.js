// 每天的自动提醒：
//  · 收到"下一步"链接但没建账号：第 3 天、第 9 天各提醒一次（链接重新生成）
//  · 建了账号没交完整申请：建号后第 3、5、7 天各一次
//  · 团队早报：等决定的、等审的、没回的消息（每天一封，发给所有者 / 管理员 / 协调员）
import { one, many, query, tx } from '../db/index.js';
import { sendMail } from './mail.js';
import { issueSetupToken } from '../auth.js';
import { BRAND, STAGES } from '../../public/js/constants.js';

const REGISTER_DAYS = [3, 9];
const FINISH_DAYS = [3, 5, 7];
const daysSince = (t) => Math.floor((Date.now() - new Date(t)) / 864e5);

export async function runReminders(base, { force = false } = {}) {
  let register = 0;
  let finish = 0;
  const pending = await many(`SELECT a.*, u.activated_at, u.id AS uid, u.password_hash IS NOT NULL AS has_pw,
      (SELECT count(*)::int FROM reminders r WHERE r.application_id=a.id AND r.kind='register') AS reg_sent,
      (SELECT count(*)::int FROM reminders r WHERE r.application_id=a.id AND r.kind='finish') AS fin_sent,
      (SELECT max(sent_at) FROM reminders r WHERE r.application_id=a.id) AS last_sent
    FROM applications a JOIN users u ON u.id=a.user_id WHERE a.status='full_app_pending' AND u.active`);
  for (const a of pending) {
    if (a.last_sent && daysSince(a.last_sent) < 1 && !force) continue;
    if (!a.activated_at) {
      const due = REGISTER_DAYS.filter((d) => daysSince(a.invited_at || a.updated_at) >= d).length;
      if (due > a.reg_sent) {
        await tx(async (q) => {
          const t = await issueSetupToken(q, a.uid, '/portal');
          await query(`INSERT INTO reminders(application_id, kind) VALUES ($1,'register')`, [a.id], q);
          await sendMail({ to: a.email, applicationId: a.id, kind: 'reminder', subject: `Reminder: create your ${BRAND} account`,
            text: `Hi ${a.first_name},\n\nWe'd still love to have you continue! Create your account to start your full application (link valid for 14 days):\n${base}/register?t=${t}\n\nWarmly,\nThe ${BRAND} team` }, q);
        });
        register++;
      }
    } else {
      const due = FINISH_DAYS.filter((d) => daysSince(a.activated_at) >= d).length;
      if (due > a.fin_sent) {
        await query(`INSERT INTO reminders(application_id, kind) VALUES ($1,'finish')`, [a.id]);
        await sendMail({ to: a.email, applicationId: a.id, kind: 'reminder', subject: 'Reminder: finish your full application',
          text: `Hi ${a.first_name},\n\nJust a friendly reminder that your full application is waiting. It saves as you go, so you can pick up where you left off:\n${base}/portal\n\nWarmly,\nThe ${BRAND} team` });
        finish++;
      }
    }
  }
  const digest = await teamDigest(base, force);
  return { register, finish, digest };
}

async function teamDigest(base, force) {
  const last = await one(`SELECT max(at) AS at FROM emails WHERE kind='digest'`);
  if (!force && last?.at && daysSince(last.at) < 1) return 0;
  const by = Object.fromEntries((await many('SELECT status, count(*)::int AS n FROM applications GROUP BY status')).map((r) => [r.status, r.n]));
  const unread = (await one(`SELECT count(DISTINCT application_id)::int AS n FROM messages WHERE direction='inbound' AND read_at IS NULL AND no_reply_needed_at IS NULL`)).n;
  const lines = STAGES.filter((s) => s.urgent).map((s) => `· ${s.zh}：${s.statuses.reduce((t, x) => t + (by[x] || 0), 0)}`);
  const team = await many(`SELECT email FROM users WHERE role IN ('owner','admin','coordinator') AND active AND activated_at IS NOT NULL`);
  for (const t of team) {
    await sendMail({ to: t.email, kind: 'digest', subject: `GBC 招募早报：${lines.join(' ')}`.slice(0, 180),
      text: `今天要处理的：\n${lines.join('\n')}\n· 没回的消息：${unread}\n\n打开后台：${base}/admin` });
  }
  return team.length;
}
