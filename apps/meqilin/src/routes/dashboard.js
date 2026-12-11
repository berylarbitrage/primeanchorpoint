// 工作台、今日上传清单、下班打卡、管理员看板、日历。
import { Router } from 'express';
import { one, many, query } from '../db/index.js';
import { beijingDate, beijingDayRange } from '../domain/time.js';
import { audit } from '../domain/audit.js';

export const router = Router();

/** 今天应该有文件进来的事项：今天到期、已逾期且还缺文件的步骤。两个门户都算，因为国内客服两边都管。 */
async function uploadList(dateStr) {
  const [, end] = beijingDayRange(dateStr);
  const rows = await many(
    `SELECT s.id, s.name, s.due_at, s.def, s.case_id, s.donor_id, s.donor_cycle_id,
            COALESCE(c.code, d.code, yd.code) AS ref, y.code AS cycle_code,
            (SELECT array_agg(label) FROM documents x WHERE x.step_id=s.id) AS have
     FROM steps s
     LEFT JOIN cases c ON c.id=s.case_id
     LEFT JOIN donors d ON d.id=s.donor_id
     LEFT JOIN donor_cycles y ON y.id=s.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
     WHERE s.status='todo' AND s.mirror_of IS NULL AND s.due_at < $1
     ORDER BY s.due_at`, [end]);
  return rows.map((r) => {
    const have = new Set(r.have || []);
    const missing = (r.def.docs || []).filter((x) => !have.has(x.label)).map((x) => x.label);
    return { id: r.id, name: r.name, ref: r.ref, cycle_code: r.cycle_code, due_at: r.due_at, missing,
      portal: r.case_id ? 'ivf' : 'donor', case_id: r.case_id, donor_id: r.donor_id, donor_cycle_id: r.donor_cycle_id };
  });
}

router.get('/dashboard', async (req, res) => {
  const today = beijingDate();
  const [start, end] = beijingDayRange(today);
  const weekEnd = new Date(start.getTime() + 7 * 864e5);
  const ivf = req.portal === 'ivf';
  const uploads = await uploadList(today);
  const [appts, payments, updates, closeout, counts] = await Promise.all([
    many(`SELECT * FROM calendar_events WHERE at >= $1 AND at < $2 AND color IN ('client','donor','travel') ORDER BY at`, [start, weekEnd]),
    many(`SELECT p.*, COALESCE(c.code, d.code) AS ref FROM payments p LEFT JOIN cases c ON c.id=p.case_id
          LEFT JOIN donor_cycles y ON y.id=p.donor_cycle_id LEFT JOIN donors d ON d.id=y.donor_id
          WHERE p.paid_on IS NULL AND p.due_on < $1::date + 14 AND ${ivf ? 'p.case_id IS NOT NULL' : 'p.donor_cycle_id IS NOT NULL'}
          ORDER BY p.due_on`, [today]),
    // 另一边传来的更新 + 美国白天（北京夜间）发生的事
    many(`SELECT a.*, u.display_name AS by_name,
                 CASE WHEN a.entity='cases' THEN (SELECT code FROM cases WHERE id=a.entity_id)
                      WHEN a.entity='donor_cycles' THEN (SELECT code FROM donor_cycles WHERE id=a.entity_id)
                      WHEN a.entity='donors' THEN (SELECT code FROM donors WHERE id=a.entity_id)
                      WHEN a.entity='documents' THEN (SELECT COALESCE(c.code, d.code, yd.code) FROM documents x LEFT JOIN cases c ON c.id=x.case_id
                        LEFT JOIN donors d ON d.id=x.donor_id LEFT JOIN donor_cycles y ON y.id=x.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
                        WHERE x.id=a.entity_id) END AS ref
          FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
          WHERE a.action IN ('sync','status','upload','new_transfer_attempt') AND a.at > now() - interval '3 days'
            AND ${ivf ? "(a.entity='cases' OR (a.entity='documents' AND EXISTS (SELECT 1 FROM documents x WHERE x.id=a.entity_id AND x.case_id IS NOT NULL)))"
                      : "(a.entity IN ('donor_cycles','donors') OR (a.entity='documents' AND EXISTS (SELECT 1 FROM documents x WHERE x.id=a.entity_id AND x.case_id IS NULL)))"}
          ORDER BY a.at DESC LIMIT 15`),
    one('SELECT * FROM daily_closeouts WHERE user_id=$1 AND work_date=$2', [req.user.id, today]),
    ivf
      ? one(`SELECT count(*) FILTER (WHERE status NOT IN ('Closed','Withdrawn'))::int AS active,
                    count(*) FILTER (WHERE status='Pregnant')::int AS pregnant,
                    count(*) FILTER (WHERE status='Lead')::int AS leads FROM cases`)
      : one(`SELECT count(*) FILTER (WHERE status='Candidate' AND listed)::int AS listed,
                    count(*) FILTER (WHERE status='Active Donor')::int AS active,
                    count(*) FILTER (WHERE funnel_stage IN ('lead','prescreen','application','interview'))::int AS funnel FROM donors`),
  ]);
  const mine = uploads.filter((u) => u.portal === req.portal);
  res.json({
    today, counts,
    todo: {
      overdue: mine.filter((u) => new Date(u.due_at) < start),
      today: mine.filter((u) => new Date(u.due_at) >= start),
    },
    uploads, appts, payments, updates, closeout,
  });
});

// 下班打卡：汇总今天传了什么、还缺什么、明天要做什么
router.post('/closeout', async (req, res) => {
  const today = beijingDate();
  const [start, end] = beijingDayRange(today);
  const uploaded = await many(`SELECT file_name FROM documents WHERE uploaded_by=$1 AND uploaded_at >= $2 AND uploaded_at < $3`, [req.user.id, start, end]);
  const missing = (await uploadList(today)).filter((u) => u.missing.length);
  const tomorrow = await many(`SELECT s.name, COALESCE(c.code, d.code, yd.code) AS ref FROM steps s
     LEFT JOIN cases c ON c.id=s.case_id LEFT JOIN donors d ON d.id=s.donor_id
     LEFT JOIN donor_cycles y ON y.id=s.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
     WHERE s.status='todo' AND s.mirror_of IS NULL AND s.due_at >= $1 AND s.due_at < $2`, [end, new Date(end.getTime() + 864e5)]);
  const summary = { uploaded: uploaded.map((u) => u.file_name), missing: missing.map((m) => `${m.ref} ${m.name}：${m.missing.join('、')}`), tomorrow: tomorrow.map((t) => `${t.ref} ${t.name}`) };
  await query(`INSERT INTO daily_closeouts(user_id, work_date, summary) VALUES ($1,$2,$3)
               ON CONFLICT (user_id, work_date) DO UPDATE SET summary=EXCLUDED.summary, closed_at=now()`, [req.user.id, today, JSON.stringify(summary)]);
  await audit(null, req.user.id, 'closeout', 'users', req.user.id, { missing: summary.missing.length });
  res.json(summary);
});

// 管理员看板：谁的档案没跟上
router.get('/admin-board', async (_req, res) => {
  res.json(await many(
    `WITH todo AS (
       SELECT s.*, (SELECT array_agg(label) FROM documents x WHERE x.step_id=s.id) AS have FROM steps s
       WHERE s.status='todo' AND s.mirror_of IS NULL AND s.due_at < now())
     SELECT COALESCE(c.code, d.code, yd.code) AS ref, COALESCE(c.case_type, 'donor') AS kind,
            count(*)::int AS overdue_steps,
            sum((SELECT count(*) FROM jsonb_array_elements(t.def->'docs') e WHERE NOT (e->>'label' = ANY(COALESCE(t.have,'{}')))))::int AS missing_docs,
            max(extract(day FROM now() - t.due_at))::int AS max_days_late,
            min(t.case_id) AS case_id, min(t.donor_id) AS donor_id, min(t.donor_cycle_id) AS donor_cycle_id
     FROM todo t LEFT JOIN cases c ON c.id=t.case_id LEFT JOIN donors d ON d.id=t.donor_id
     LEFT JOIN donor_cycles y ON y.id=t.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
     GROUP BY 1,2 ORDER BY max_days_late DESC`));
});

// 日历：日程 + 付款 + 文件到期 + 出行（视图），再加上步骤截止（今日上传）
router.get('/calendar', async (req, res) => {
  const from = new Date(req.query.from || Date.now() - 864e5);
  const to = new Date(req.query.to || Date.now() + 7 * 864e5);
  const events = await many(`SELECT * FROM calendar_events WHERE at >= $1 AND at < $2 ORDER BY at`, [from, to]);
  const due = await many(
    `SELECT s.id, s.name, s.due_at, COALESCE(c.code, d.code, yd.code) AS ref, s.case_id, s.donor_id, s.donor_cycle_id
     FROM steps s LEFT JOIN cases c ON c.id=s.case_id LEFT JOIN donors d ON d.id=s.donor_id
     LEFT JOIN donor_cycles y ON y.id=s.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
     WHERE s.status='todo' AND s.mirror_of IS NULL AND s.due_at >= $1 AND s.due_at < $2`, [from, to]);
  res.json({ events, due });
});
