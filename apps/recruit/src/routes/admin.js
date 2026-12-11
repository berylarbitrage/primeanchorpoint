// 招募后台（中文）：申请列表、详情、三个决定、改状态、消息、笔记、导出、团队、推荐人、文件下载、删除申请人数据。
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { one, many, query, tx } from '../db/index.js';
import { requireStaff, issueSetupToken } from '../auth.js';
import { sendMail } from '../domain/mail.js';
import { audit, sendToApplicant, setStatus, saveFile, removeStored, listFiles, siteBase } from '../domain/applications.js';
import { storage } from '../storage.js';
import { queueSync, flushSync, syncState } from '../domain/sync.js';
import { runReminders } from '../domain/reminders.js';
import { config } from '../config.js';
import { STATUSES, STAGES, DECISIONS, STAFF_ROLES, ROLES, BRAND, NEXT_STEP_NOTE, SCREENING_TEMPLATE, REFERRAL_BONUS, can, fillTemplate } from '../../public/js/constants.js';
import { ageOn } from '../../public/js/eligibility.js';
import { progressOf } from '../../public/js/full-app.js';

export const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 5 } });
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const strip = ({ storage_key, ...f }) => f;
const PAGE = 25;

async function findApp(id, q) {
  const a = await one('SELECT * FROM applications WHERE public_id=$1', [String(id)], q);
  if (!a) throw bad('找不到这个申请', 404);
  return a;
}

// ───────── 列表 ─────────
function filters(qs) {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (qs.q) {
    const like = p(`%${String(qs.q).trim().toLowerCase()}%`);
    where.push(`(lower(a.first_name || ' ' || a.last_name) LIKE ${like} OR lower(a.email) LIKE ${like} OR a.phone LIKE ${like} OR lower(a.public_id) LIKE ${like})`);
  }
  if (['egg', 'sperm'].includes(qs.type)) where.push(`a.donor_type=${p(qs.type)}`);
  if (STATUSES.includes(qs.status)) where.push(`a.status=${p(qs.status)}`);
  if (qs.eligible === 'yes') where.push('a.eligible');
  if (qs.eligible === 'no') where.push('NOT a.eligible');
  if (qs.state) where.push(`(a.state=${p(String(qs.state).toUpperCase())} OR a.country=${p(String(qs.state).toUpperCase())})`);
  if (qs.ref === 'any') where.push('a.referral_code IS NOT NULL');
  else if (qs.ref) where.push(`a.referral_code=${p(String(qs.ref).toUpperCase())}`);
  const stage = STAGES.find((s) => s.id === qs.stage);
  return { where, params, p, stage };
}

router.get('/admin/applications', requireStaff('view'), async (req, res) => {
  const { where, params, p, stage } = filters(req.query);
  const base = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // 阶段计数：在其他筛选条件下
  const counts = await many(`SELECT a.status, count(*)::int AS n FROM applications a ${base} GROUP BY a.status`, params);
  const byStatus = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  const stages = STAGES.map((s) => ({ id: s.id, n: s.statuses.reduce((t, st) => t + (byStatus[st] || 0), 0) }));
  const w2 = [...where];
  if (stage) w2.push(`a.status = ANY(${p(stage.statuses)})`);
  const all = w2.length ? `WHERE ${w2.join(' AND ')}` : '';
  const total = (await one(`SELECT count(*)::int AS n FROM applications a ${all}`, params)).n;
  const page = Math.max(1, Number(req.query.page) || 1);
  const rows = await many(`SELECT a.public_id, a.donor_type, a.first_name, a.last_name, a.email, a.phone, a.country, a.state, a.zip, a.city, a.region,
      a.date_of_birth, a.bmi, a.height_in, a.education, a.eligible, a.fail_reasons, a.status, a.referral_code, a.created_at, a.updated_at, a.meqilin_code,
      (SELECT count(*)::int FROM messages m WHERE m.application_id=a.id AND m.direction='inbound' AND m.read_at IS NULL AND m.no_reply_needed_at IS NULL) AS unread,
      f.submitted_at, f.completed_sections, (SELECT count(*)::int FROM files x WHERE x.application_id=a.id AND x.kind='photo') AS photos,
      (SELECT id FROM files x WHERE x.application_id=a.id AND x.kind='photo' ORDER BY id LIMIT 1) AS photo_id
    FROM applications a LEFT JOIN full_applications f ON f.application_id=a.id ${all}
    ORDER BY CASE WHEN a.status IN ('new','full_app_submitted') THEN 0 ELSE 1 END, a.created_at DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params);
  for (const r of rows) {
    r.age = ageOn(r.date_of_birth);
    r.progress = r.completed_sections ? progressOf({ completed_sections: r.completed_sections, signed_at: r.submitted_at }, r.photos).pct : null;
    delete r.completed_sections;
  }
  // 提醒横幅：有没有等着回的消息、搁了太久的预审
  const banners = await one(`SELECT
      (SELECT count(DISTINCT application_id)::int FROM messages WHERE direction='inbound' AND read_at IS NULL AND no_reply_needed_at IS NULL) AS unread_threads,
      (SELECT count(*)::int FROM applications WHERE status='new' AND created_at < now() - interval '3 days') AS stale_new,
      (SELECT count(*)::int FROM applications WHERE status='full_app_submitted') AS to_review,
      (SELECT count(*)::int FROM sync_outbox WHERE sent_at IS NULL AND attempts > 0) AS sync_failing`);
  res.json({ rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)), stages, banners, meqilin: config.meqilin.enabled });
});

router.get('/admin/stats', requireStaff('view'), async (_req, res) => {
  const s = await one(`SELECT
      count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new_week,
      count(*) FILTER (WHERE created_at > now() - interval '14 days' AND created_at <= now() - interval '7 days')::int AS new_prev_week,
      count(*)::int AS total, count(*) FILTER (WHERE eligible)::int AS eligible,
      count(*) FILTER (WHERE donor_type='egg')::int AS egg, count(*) FILTER (WHERE donor_type='sperm')::int AS sperm,
      count(*) FILTER (WHERE status IN ('screening','active','matched','completed'))::int AS approved
    FROM applications`);
  const sources = await many(`SELECT COALESCE(CASE WHEN referral_code IS NOT NULL THEN 'Referral' END, how_heard, 'Unknown') AS source, count(*)::int AS n
    FROM applications GROUP BY 1 ORDER BY 2 DESC`);
  res.json({ ...s, prequal_rate: s.total ? Math.round((s.eligible / s.total) * 100) : 0, sources });
});

// ───────── 详情 ─────────
router.get('/admin/applications/:id', requireStaff('view'), async (req, res) => {
  const a = await findApp(req.params.id);
  const full = await one('SELECT * FROM full_applications WHERE application_id=$1', [a.id]);
  const files = await listFiles(a.id);
  const messages = await many(`SELECT m.*, u.first_name AS author FROM messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.application_id=$1 ORDER BY m.created_at`, [a.id]);
  const notes = await many(`SELECT n.id, n.body, n.created_at, u.first_name AS author FROM notes n LEFT JOIN users u ON u.id=n.author_id WHERE n.application_id=$1 ORDER BY n.created_at DESC`, [a.id]);
  const timeline = await many(`SELECT * FROM (
      SELECT 'audit' AS t, l.action AS what, l.meta, l.at, u.first_name AS who FROM audit_log l LEFT JOIN users u ON u.id=l.actor_id WHERE l.application_id=$1
      UNION ALL SELECT 'email', e.kind, jsonb_build_object('subject', e.subject, 'ok', e.ok, 'mode', e.mode, 'to', e.to_addr), e.at, NULL FROM emails e WHERE e.application_id=$1
    ) x ORDER BY at DESC LIMIT 200`, [a.id]);
  const account = a.user_id ? await one('SELECT email, activated_at, setup_expires_at FROM users WHERE id=$1', [a.user_id]) : null;
  const referrer = a.referral_code ? await one('SELECT code, name, email FROM referrers WHERE code=$1', [a.referral_code]) : null;
  res.json({
    application: { ...a, age: ageOn(a.date_of_birth) }, full, files, messages, notes, timeline, account, referrer,
    progress: full ? progressOf(full, files.filter((f) => f.kind === 'photo').length) : null,
    sync: { enabled: config.meqilin.enabled, url: config.meqilin.url, ...(await syncState(a.id)) },
    can: { edit: can(req.user.role, 'edit'), delete: can(req.user.role, 'delete') },
  });
});

// ───────── 三个决定 ─────────
router.post('/admin/applications/:id/decision', requireStaff('edit'), async (req, res) => {
  const kind = req.body?.kind;
  const d = DECISIONS[kind];
  if (!d) throw bad('不认识的决定');
  const out = await tx(async (q) => {
    let a = await findApp(req.params.id, q);
    if (!d.from.includes(a.status)) throw bad(`现在的状态不能做这个决定`, 409);
    const base = siteBase(req);
    if (kind === 'next_step') {
      let user = a.user_id ? await one('SELECT * FROM users WHERE id=$1', [a.user_id], q) : await one('SELECT * FROM users WHERE lower(email)=lower($1)', [a.email], q);
      if (user && user.role !== 'applicant') throw bad('这个邮箱是团队成员的账号', 409);
      if (!user) user = await one(`INSERT INTO users(email, first_name, last_name, role) VALUES ($1,$2,$3,'applicant') RETURNING *`, [a.email, a.first_name, a.last_name], q);
      await query('UPDATE applications SET user_id=$2, invited_at=now() WHERE id=$1', [a.id, user.id], q);
      a = await setStatus(q, { ...a, user_id: user.id }, 'full_app_pending', req.user.id, { reason: 'next step' });
      const link = user.password_hash ? `${base}/portal/login` : `${base}/register?t=${await issueSetupToken(q, user.id, '/portal')}`;
      const note = String(req.body?.note ?? NEXT_STEP_NOTE).trim();
      const body = `Hi {firstName},\n\nGreat news — we'd love to move forward with your application to {brand}!\n\n${note ? `${note}\n\n` : ''}${user.password_hash ? 'Sign in to continue your full application' : 'Create your account to start your full application (this link is valid for 14 days)'}:\n${link}\n\nWarmly,\nThe {brand} team`;
      await sendToApplicant(q, a, { subject: "You're invited to the next step — {brand}", body, authorId: req.user.id, kind: 'next_step' });
      return { status: 'full_app_pending', link: config.mail.smtpUrl ? undefined : link };
    }
    if (kind === 'decline') {
      a = await setStatus(q, a, 'rejected', req.user.id, { reason: String(req.body?.reason || 'declined').slice(0, 200) });
      if (req.body?.send_email !== false && String(req.body?.body || '').trim()) {
        await sendToApplicant(q, a, { subject: req.body.subject, body: req.body.body, authorId: req.user.id, kind: 'decline' });
      }
      return { status: 'rejected' };
    }
    a = await setStatus(q, a, 'screening', req.user.id, { reason: 'approved for screening' });
    await sendToApplicant(q, a, { subject: req.body?.subject || SCREENING_TEMPLATE.subject, body: req.body?.body || SCREENING_TEMPLATE.body, authorId: req.user.id, kind: 'screening', vars: { portalUrl: `${base}/portal` } });
    return { status: 'screening' };
  });
  res.json(out);
});

router.patch('/admin/applications/:id/status', requireStaff('edit'), async (req, res) => {
  if (!STATUSES.includes(req.body?.status)) throw bad('不认识的状态');
  const a = await tx(async (q) => setStatus(q, await findApp(req.params.id, q), req.body.status, req.user.id, { reason: 'manual' }));
  res.json({ status: a.status });
});

router.post('/admin/applications/:id/resend-invite', requireStaff('edit'), async (req, res) => {
  const out = await tx(async (q) => {
    const a = await findApp(req.params.id, q);
    const user = a.user_id && await one('SELECT * FROM users WHERE id=$1', [a.user_id], q);
    if (!user || a.status !== 'full_app_pending') throw bad('只有"等完整申请"的申请人可以重发链接', 409);
    const link = user.password_hash ? `${siteBase(req)}/portal/login` : `${siteBase(req)}/register?t=${await issueSetupToken(q, user.id, '/portal')}`;
    await sendToApplicant(q, a, { subject: 'Your link to continue — {brand}', body: `Hi {firstName},\n\nHere's a fresh link to ${user.password_hash ? 'sign in and continue' : 'create your account and start'} your full application:\n${link}\n\nWarmly,\nThe {brand} team`, authorId: req.user.id, kind: 'next_step' });
    await query('UPDATE applications SET invited_at=now() WHERE id=$1', [a.id], q);
    return { link: config.mail.smtpUrl ? undefined : link };
  });
  res.json(out);
});

// ───────── 消息 ─────────
router.post('/admin/applications/:id/messages', requireStaff('edit'), upload.array('files', 5), async (req, res) => {
  const saved = [];
  try {
    const msg = await tx(async (q) => {
      const a = await findApp(req.params.id, q);
      const m = await sendToApplicant(q, a, { subject: req.body?.subject, body: req.body?.body, authorId: req.user.id, vars: { portalUrl: `${siteBase(req)}/portal` } });
      for (const f of req.files || []) saved.push(await saveFile(q, { applicationId: a.id, kind: 'attachment', messageId: m.id, file: f, userId: req.user.id }));
      // 回了信：之前没读的来信算处理过
      await query(`UPDATE messages SET read_at=COALESCE(read_at, now()) WHERE application_id=$1 AND direction='inbound'`, [a.id], q);
      return m;
    });
    res.json({ message: msg, files: saved.map(strip) });
  } catch (e) {
    await removeStored(saved.map((f) => f.storage_key));
    throw e;
  }
});

router.post('/admin/applications/:id/read', requireStaff('view'), async (req, res) => {
  const a = await findApp(req.params.id);
  await query(`UPDATE messages SET read_at=COALESCE(read_at, now()) WHERE application_id=$1 AND direction='inbound'`, [a.id]);
  res.json({ ok: true });
});
router.post('/admin/applications/:id/no-reply', requireStaff('edit'), async (req, res) => {
  const a = await findApp(req.params.id);
  await query(`UPDATE messages SET no_reply_needed_at=now(), read_at=COALESCE(read_at, now()) WHERE application_id=$1 AND direction='inbound' AND no_reply_needed_at IS NULL`, [a.id]);
  res.json({ ok: true });
});

router.post('/admin/applications/:id/notes', requireStaff('edit'), async (req, res) => {
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  if (!body) throw bad('笔记不能为空');
  const a = await findApp(req.params.id);
  const n = await one('INSERT INTO notes(application_id, author_id, body) VALUES ($1,$2,$3) RETURNING id, body, created_at', [a.id, req.user.id, body]);
  res.json({ note: { ...n, author: req.user.first_name } });
});

router.post('/admin/applications/:id/sync', requireStaff('edit'), async (req, res) => {
  if (!config.meqilin.enabled) throw bad('还没接美麒麟（MEQILIN_URL / MEQILIN_SYNC_SECRET）', 409);
  const a = await findApp(req.params.id);
  await tx((q) => queueSync(q, a.id));
  await query('UPDATE sync_outbox SET next_try_at=now() WHERE application_id=$1 AND sent_at IS NULL', [a.id]);
  await flushSync();
  res.json({ ...(await syncState(a.id)), ...(await one('SELECT meqilin_code, meqilin_status, meqilin_synced_at FROM applications WHERE id=$1', [a.id])) });
});

// 删除申请人数据（CCPA）：申请、文件、消息、账号
router.delete('/admin/applications/:id', requireStaff('delete'), async (req, res) => {
  if (String(req.body?.confirm || '') !== 'DELETE') throw bad('请输入 DELETE 确认');
  const keys = await tx(async (q) => {
    const a = await findApp(req.params.id, q);
    const ks = (await many('SELECT storage_key FROM files WHERE application_id=$1', [a.id], q)).map((r) => r.storage_key);
    await query('DELETE FROM applications WHERE id=$1', [a.id], q);
    if (a.user_id) await query(`DELETE FROM users WHERE id=$1 AND role='applicant'`, [a.user_id], q);
    await audit(q, req.user.id, 'delete_applicant', null, { public_id: a.public_id, type: a.donor_type });
    return ks;
  });
  await removeStored(keys);
  res.json({ ok: true });
});

// ───────── 文件下载（团队 / 申请人本人） ─────────
router.get('/files/:id', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: '请先登录' });
  const f = await one('SELECT f.*, a.user_id FROM files f JOIN applications a ON a.id=f.application_id WHERE f.id=$1', [req.params.id]);
  const staff = req.user.role !== 'applicant' && can(req.user.role, 'view');
  if (!f || (!staff && f.user_id !== req.user.id)) return res.status(404).json({ error: 'Not found' });
  const body = await storage.stream(f.storage_key);
  if (!body) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `${req.query.dl ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  body.on('error', () => res.destroy()).pipe(res);
});

// ───────── 导出（不含病史） ─────────
router.get('/admin/export.csv', requireStaff('export'), async (req, res) => {
  const { where, params, p, stage } = filters(req.query);
  if (stage) where.push(`a.status = ANY(${p(stage.statuses)})`);
  const rows = await many(`SELECT a.public_id, a.created_at, a.donor_type, a.status, a.first_name, a.last_name, a.email, a.phone, a.country, a.state, a.zip, a.city,
      a.date_of_birth, a.education, a.height_in, a.weight_lb, a.bmi, a.eligible, a.how_heard, a.referral_code, a.meqilin_code
    FROM applications a ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.created_at DESC`, params);
  const cols = ['public_id', 'created_at', 'donor_type', 'status', 'first_name', 'last_name', 'email', 'phone', 'country', 'state', 'zip', 'city', 'date_of_birth', 'education', 'height_in', 'weight_lb', 'bmi', 'eligible', 'how_heard', 'referral_code', 'meqilin_code'];
  const cell = (v) => {
    let s = v instanceof Date ? v.toISOString() : String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // 防 CSV 公式注入
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  await audit(null, req.user.id, 'export', null, { rows: rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="meqilin-applications-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${cols.join(',')}\n${rows.map((r) => cols.map((c) => cell(r[c])).join(',')).join('\n')}\n`);
});

// ───────── 团队 ─────────
router.get('/admin/team', requireStaff('view'), async (_req, res) => {
  res.json({ users: await many(`SELECT id, email, first_name, last_name, role, active, activated_at, setup_expires_at, created_at FROM users WHERE role <> 'applicant' ORDER BY role='owner' DESC, created_at`) });
});

router.post('/admin/team', requireStaff('team'), async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = req.body?.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('邮箱不对');
  if (!['admin', 'coordinator', 'viewer'].includes(role)) throw bad('请选角色');
  if (role === 'admin' && !can(req.user.role, 'grant_admin')) throw bad('只有所有者能加管理员', 403);
  const out = await tx(async (q) => {
    if (await one('SELECT 1 FROM users WHERE lower(email)=$1', [email], q)) throw bad('这个邮箱已经有账号了', 409);
    const u = await one(`INSERT INTO users(email, first_name, last_name, role) VALUES ($1,$2,$3,$4) RETURNING id`, [email, String(req.body?.first_name || '').trim().slice(0, 80), String(req.body?.last_name || '').trim().slice(0, 80), role], q);
    const link = `${siteBase(req)}/register?t=${await issueSetupToken(q, u.id, '/admin')}`;
    await audit(q, req.user.id, 'team_invite', null, { email, role });
    return { id: u.id, link };
  });
  await sendMail({ to: email, kind: 'team_invite', subject: `邀请你加入 ${BRAND} 招募后台`, text: `你好，\n\n${req.user.first_name || ''} 邀请你以「${ROLES[role]}」身份加入 ${BRAND} 招募后台。用这个链接设密码（14 天有效）：\n${out.link}\n` });
  res.json({ id: out.id, link: config.mail.smtpUrl ? undefined : out.link });
});

router.patch('/admin/team/:id', requireStaff('team'), async (req, res) => {
  const out = await tx(async (q) => {
    const u = await one(`SELECT * FROM users WHERE id=$1 AND role <> 'applicant'`, [req.params.id], q);
    if (!u) throw bad('找不到这个成员', 404);
    if (u.role === 'owner') throw bad('所有者不能被改', 409);
    if (u.id === req.user.id) throw bad('不能改自己的角色', 409);
    const role = req.body?.role ?? u.role;
    if (!['admin', 'coordinator', 'viewer'].includes(role)) throw bad('不认识的角色');
    if ((role === 'admin' || u.role === 'admin') && role !== u.role && !can(req.user.role, 'grant_admin')) throw bad('只有所有者能给 / 收管理员', 403);
    if (u.role === 'admin' && !can(req.user.role, 'grant_admin')) throw bad('只有所有者能改管理员', 403);
    const active = req.body?.active ?? u.active;
    await query('UPDATE users SET role=$2, active=$3 WHERE id=$1', [u.id, role, active], q);
    if (!active) await query('DELETE FROM sessions WHERE user_id=$1', [u.id], q);
    await audit(q, req.user.id, 'team_change', null, { email: u.email, role, active });
    return { id: u.id, role, active };
  });
  res.json(out);
});

// ───────── 推荐人 ─────────
router.get('/admin/referrals', requireStaff('view'), async (_req, res) => {
  const rows = await many(`SELECT r.code, r.name, r.email, r.created_at, count(a.id)::int AS referred,
      count(a.id) FILTER (WHERE a.status IN ('screening','active','matched','completed'))::int AS approved,
      count(a.id) FILTER (WHERE a.status='completed')::int AS completed
    FROM referrers r LEFT JOIN applications a ON a.referral_code=r.code GROUP BY r.code ORDER BY referred DESC, r.created_at DESC`);
  for (const r of rows) r.bonus = r.completed * REFERRAL_BONUS;
  res.json({ rows, bonus: REFERRAL_BONUS });
});

// 发过的邮件（没接 SMTP 时在这里看）、联系表单
router.get('/admin/emails', requireStaff('view'), async (_req, res) => {
  res.json({ emails: await many(`SELECT e.id, e.kind, e.to_addr, e.subject, e.body, e.mode, e.ok, e.at, a.public_id FROM emails e LEFT JOIN applications a ON a.id=e.application_id ORDER BY e.at DESC LIMIT 100`) });
});
router.get('/admin/contacts', requireStaff('view'), async (_req, res) => {
  res.json({ contacts: await many('SELECT * FROM contacts ORDER BY created_at DESC LIMIT 200') });
});

router.post('/admin/reminders/run', requireStaff('team'), async (req, res) => {
  res.json(await runReminders(siteBase(req), { force: true }));
});

