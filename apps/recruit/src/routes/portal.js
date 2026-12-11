// 申请人门户：完整申请（自动保存）、照片 / 视频 / 录音、证件、签名、提交、消息。交了以后锁定（证件和消息还能用）。
import { Router } from 'express';
import { donorPortalReady } from './signin.js';
import multer from 'multer';
import { one, many, query, tx } from '../db/index.js';
import { requireApplicant } from '../auth.js';
import { sendMail } from '../domain/mail.js';
import { audit, saveFile, listFiles, removeStored, setStatus, siteBase } from '../domain/applications.js';
import { queueSync } from '../domain/sync.js';
import { SECTIONS, SECTION_KEYS, cleanAnswers, validateSection, progressOf, DISCLOSURE_VERSION, DISCLOSURE_TEXT } from '../../public/js/full-app.js';
import { BRAND, DOC_TYPES, STAFF_ROLES } from '../../public/js/constants.js';

export const router = Router();
router.use('/portal', requireApplicant);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024, files: 5 } });
const bad = (msg, status = 400, extra = {}) => Object.assign(new Error(msg), { status, ...extra });
const MAX = { photo: 5, childhood: 5, video: 1, audio: 1, document: 20 };

async function mine(req, q) {
  const app = await one('SELECT * FROM applications WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [req.user.id], q);
  if (!app) throw bad('No application found for this account.', 404);
  const full = (await one('SELECT * FROM full_applications WHERE application_id=$1', [app.id], q))
    || (await one('INSERT INTO full_applications(application_id) VALUES ($1) RETURNING *', [app.id], q));
  return { app, full };
}
const locked = (full) => Boolean(full.submitted_at);
const strip = ({ storage_key, ...f }) => f;

router.get('/portal', async (req, res) => {
  const { app, full } = await mine(req);
  const files = await listFiles(app.id);
  const messages = await many(`SELECT m.id, m.direction, m.subject, m.body, m.created_at, m.read_at, u.first_name AS author FROM messages m
    LEFT JOIN users u ON u.id=m.author_id WHERE m.application_id=$1 ORDER BY m.created_at`, [app.id]);
  await query(`UPDATE messages SET read_at=now() WHERE application_id=$1 AND direction='outbound' AND read_at IS NULL`, [app.id]);
  res.json({
    application: { public_id: app.public_id, donor_type: app.donor_type, first_name: app.first_name, last_name: app.last_name, email: app.email, status: app.status, created_at: app.created_at },
    full: { sections: full.sections, completed_sections: full.completed_sections, signed_name: full.signed_name, signed_at: full.signed_at, submitted_at: full.submitted_at },
    files, messages, progress: progressOf(full, files.filter((f) => f.kind === 'photo').length), disclosure_version: DISCLOSURE_VERSION,
    // 批准进入筛查以后：门户里给一个按钮直接进美麒麟捐献者门户（同一个登录，不用另开账号）
    donor_portal: donorPortalReady(app),
  });
});

// 自动保存：只存，不检查必填；之前点过"完成"但现在不完整了 → 取消完成
router.put('/portal/sections/:k', async (req, res) => {
  if (!SECTION_KEYS.includes(req.params.k)) throw bad('Unknown section', 404);
  const out = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    if (locked(full)) throw bad('Your application was already submitted and can no longer be changed.', 409);
    const answers = cleanAnswers(req.params.k, req.body?.answers || {}, app.donor_type);
    const stillDone = Object.keys(validateSection(req.params.k, answers, app.donor_type)).length === 0;
    const completed = full.completed_sections.filter((k) => k !== req.params.k || stillDone);
    const row = await one(`UPDATE full_applications SET sections = sections || jsonb_build_object($2::text, $3::jsonb), completed_sections=$4, updated_at=now()
      WHERE application_id=$1 RETURNING completed_sections`, [app.id, req.params.k, JSON.stringify(answers), completed], q);
    return { saved: true, completed_sections: row.completed_sections };
  });
  res.json(out);
});

router.post('/portal/sections/:k/complete', async (req, res) => {
  if (!SECTION_KEYS.includes(req.params.k)) throw bad('Unknown section', 404);
  const out = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    if (locked(full)) throw bad('Your application was already submitted.', 409);
    const answers = cleanAnswers(req.params.k, req.body?.answers || {}, app.donor_type);
    const errors = validateSection(req.params.k, answers, app.donor_type);
    if (Object.keys(errors).length) throw bad('Please complete the highlighted questions.', 422, { detail: errors });
    const completed = [...new Set([...full.completed_sections, req.params.k])];
    await query(`UPDATE full_applications SET sections = sections || jsonb_build_object($2::text, $3::jsonb), completed_sections=$4, updated_at=now() WHERE application_id=$1`,
      [app.id, req.params.k, JSON.stringify(answers), completed], q);
    const files = await listFiles(app.id, q);
    return { completed_sections: completed, progress: progressOf({ ...full, completed_sections: completed }, files.filter((f) => f.kind === 'photo').length) };
  });
  res.json(out);
});

router.post('/portal/files', upload.single('file'), async (req, res) => {
  const kind = String(req.body?.kind || '');
  if (!req.file) throw bad('Please choose a file.');
  if (!MAX[kind]) throw bad('Unknown file type');
  const docType = kind === 'document' ? String(req.body?.doc_type || '') : null;
  const f = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    if (locked(full) && kind !== 'document') throw bad('Your application was already submitted — photos can no longer be changed. Message us if you need to update something.', 409);
    if (kind === 'document' && !DOC_TYPES.some((d) => d.k === docType && (!d.type || d.type === app.donor_type))) throw bad('Please choose the document type.');
    const n = (await one('SELECT count(*)::int AS n FROM files WHERE application_id=$1 AND kind=$2', [app.id, kind], q)).n;
    if (n >= MAX[kind]) throw bad(kind === 'photo' ? 'You can upload up to 5 photos. Remove one to add another.' : `You've reached the limit for this kind of file.`, 409);
    const row = await saveFile(q, { applicationId: app.id, kind, docType, file: req.file, userId: req.user.id });
    await audit(q, req.user.id, 'upload', app.id, { kind, doc_type: docType, file: row.file_name });
    return row;
  });
  res.json({ file: strip(f) });
});

router.delete('/portal/files/:id', async (req, res) => {
  const key = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    const f = await one(`SELECT * FROM files WHERE id=$1 AND application_id=$2 AND kind <> 'attachment'`, [req.params.id, app.id], q);
    if (!f) throw bad('File not found', 404);
    if (locked(full) && f.kind !== 'document') throw bad('Your application was already submitted.', 409);
    await query('DELETE FROM files WHERE id=$1', [f.id], q);
    if (f.kind === 'photo' && full.signed_at) await query('UPDATE full_applications SET signed_at=NULL, signed_name=NULL, attestation=NULL WHERE application_id=$1', [app.id], q);
    return f.storage_key;
  });
  await removeStored([key]);
  res.json({ ok: true });
});

router.post('/portal/sign', async (req, res) => {
  const out = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    if (locked(full)) throw bad('Your application was already submitted.', 409);
    const name = String(req.body?.signed_name || '').trim().slice(0, 160);
    if (name.length < 4 || !name.includes(' ')) throw bad('Please type your full legal name (first and last).');
    if (req.body?.disclosure !== true || req.body?.certify !== true) throw bad('Please check both boxes to sign.');
    const row = await one(`UPDATE full_applications SET signed_name=$2, signed_at=now(), attestation=$3 WHERE application_id=$1 RETURNING signed_name, signed_at`,
      [app.id, name, JSON.stringify({ accepted_at: new Date().toISOString(), disclosure_version: DISCLOSURE_VERSION, disclosure_text: DISCLOSURE_TEXT, ip: req.ip })], q);
    await audit(q, req.user.id, 'signed', app.id);
    return row;
  });
  res.json(out);
});

router.post('/portal/submit', async (req, res) => {
  const app = await tx(async (q) => {
    const { app, full } = await mine(req, q);
    if (locked(full)) throw bad('Your application was already submitted.', 409);
    const missing = SECTIONS.filter((s) => !full.completed_sections.includes(s.k)).map((s) => s.title);
    const photos = (await one(`SELECT count(*)::int AS n FROM files WHERE application_id=$1 AND kind='photo'`, [app.id], q)).n;
    if (photos < 3) missing.push('Photos (at least 3)');
    if (!full.signed_at) missing.push('Review & sign');
    if (missing.length) throw bad(`Please finish: ${missing.join(', ')}`, 409);
    await query('UPDATE full_applications SET submitted_at=now() WHERE application_id=$1', [app.id], q);
    const row = await setStatus(q, app, 'full_app_submitted', req.user.id, { reason: 'full application submitted' });
    await queueSync(q, app.id); // 完整申请里的资料（眼睛、头发、血型……）也推给美麒麟
    return row;
  });
  await sendMail({ to: app.email, applicationId: app.id, kind: 'submitted', subject: `Your full application is in — ${BRAND}`,
    text: `Hi ${app.first_name},\n\nThank you — we've received your full application! Our team will review it and get back to you, usually within a week.\n\nYou can check your status and message us anytime from your portal: ${siteBase(req)}/portal\n\nWarmly,\nThe ${BRAND} team` });
  const team = await many(`SELECT email FROM users WHERE role = ANY($1) AND role <> 'viewer' AND active AND activated_at IS NOT NULL`, [STAFF_ROLES]);
  for (const t of team) {
    await sendMail({ to: t.email, applicationId: app.id, kind: 'team', subject: `完整申请已提交：${app.first_name} ${app.last_name}`,
      text: `${app.first_name} ${app.last_name}（${app.donor_type === 'egg' ? '捐卵' : '捐精'}）交了完整申请。\n\n去审核：${siteBase(req)}/admin/applications/${app.public_id}` });
  }
  res.json({ ok: true, status: app.status });
});

// 消息：申请人发给团队（可带附件，5 个，每个 10 MB）
router.post('/portal/messages', upload.array('files', 5), async (req, res) => {
  const body = String(req.body?.body || '').trim().slice(0, 5000);
  if (!body) throw bad('Please write a message.');
  const saved = [];
  try {
    const msg = await tx(async (q) => {
      const { app } = await mine(req, q);
      const m = await one(`INSERT INTO messages(application_id, direction, body, author_id) VALUES ($1,'inbound',$2,$3) RETURNING id, direction, body, created_at`, [app.id, body, req.user.id], q);
      for (const f of req.files || []) saved.push(await saveFile(q, { applicationId: app.id, kind: 'attachment', messageId: m.id, file: f, userId: req.user.id }));
      return m;
    });
    res.json({ message: msg, files: saved.map(strip) });
  } catch (e) {
    await removeStored(saved.map((f) => f.storage_key));
    throw e;
  }
});
