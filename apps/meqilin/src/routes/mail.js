// 诊所邮件、来件归档、打针日历（AI 解析用药说明）、客户 / 捐献者 ↔ 诊所对应。
import { Router } from 'express';
import multer from 'multer';
import { one, many, tx, query } from '../db/index.js';
import { requirePerm, can } from '../auth.js';
import { audit } from '../domain/audit.js';
import { loadSteps } from '../domain/steps-view.js';
import { shareUpdate, listUpdates, linkedCases } from '../domain/client-updates.js';
import { sendClinicMail, receiveClinicMail, autoParseIfInstruction, fileDocument, loadMessages, subjectInfo, ownerOf, hasOwner, mailMode, directRecipients, relatedOrgs } from '../domain/mail.js';
import { parseInstruction, importParse, loadDoses } from '../domain/instructions.js';
import { onDoseStatus, dueReminders, markReminder, wechatMode, scheduleReminders } from '../domain/wechat.js';
import { config } from '../config.js';
import { saveDoseProof, PROOF_MAX } from '../domain/proofs.js';

export const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });
const fixName = (f) => { f.originalname = Buffer.from(f.originalname, 'latin1').toString('utf8'); return f; };
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });

// ───────── 对接诊所：客户案例 / 捐献者 / 周期 ─────────
router.patch('/cases/:id/clinic', requirePerm('client.edit'), async (req, res) => {
  const org = await one(`SELECT * FROM organizations WHERE id=$1 AND kind='clinic'`, [Number(req.body?.clinic_id)]);
  if (!org) return bad(res, '请选一家诊所');
  await query('UPDATE cases SET clinic_id=$2 WHERE id=$1', [Number(req.params.id), org.id]);
  await audit(null, req.user.id, 'update', 'cases', Number(req.params.id), { clinic: org.name });
  res.json({ ok: true });
});
router.patch('/donors/:id/clinic', requirePerm('donor.create'), async (req, res) => {
  const org = await one(`SELECT * FROM organizations WHERE id=$1 AND kind='clinic'`, [Number(req.body?.clinic_id)]);
  if (!org) return bad(res, '请选一家诊所');
  await query('UPDATE donors SET clinic_id=$2 WHERE id=$1', [Number(req.params.id), org.id]);
  await audit(null, req.user.id, 'update', 'donors', Number(req.params.id), { clinic: org.name });
  res.json({ ok: true });
});
router.patch('/cycles/:id/clinic', requirePerm('step.work'), async (req, res) => {
  const org = await one(`SELECT * FROM organizations WHERE id=$1 AND kind='clinic'`, [Number(req.body?.clinic_id)]);
  if (!org) return bad(res, '请选一家诊所');
  await query('UPDATE donor_cycles SET clinic_id=$2 WHERE id=$1', [Number(req.params.id), org.id]);
  await audit(null, req.user.id, 'update', 'donor_cycles', Number(req.params.id), { clinic: org.name });
  res.json({ ok: true });
});

// ───────── 写邮件需要的上下文：诊所联系人、还缺的文件、能附上的文件 ─────────
router.get('/clinic-mail/context', async (req, res) => {
  const owner = ownerOf(req.query);
  if (!hasOwner(owner)) return bad(res, '缺少客户或捐献者');
  const info = await subjectInfo(owner);
  if (!info) return bad(res, '不存在', 404);
  const clinic = info.clinic_id ? await one('SELECT id, name, city, timezone, contacts FROM organizations WHERE id=$1', [info.clinic_id]) : null;
  const subject = owner.case_id ? 'case' : owner.donor_cycle_id ? 'donor_cycle' : 'donor';
  const steps = await loadSteps(subject, owner.case_id || owner.donor_cycle_id || owner.donor_id);
  const missing = steps.filter((s) => s.status === 'todo' && !s.mirror).flatMap((s) => s.missing.map((m) => ({ step_id: s.id, step_name: s.name, label: m.label, cat: m.cat, due_at: s.due_at, person_id: s.person_id })));
  // 家庭成员：写邮件时选"关于谁"（关于男方的就用男方的英文名，只列男方缺的文件）
  const people = owner.case_id ? await many(`SELECT p.id, p.sex, p.name_zh, p.name_en, p.cn_last, p.cn_first, p.en_first, p.en_last FROM client_people p JOIN cases c ON c.client_id=p.client_id
    WHERE c.id=$1 ORDER BY p.sort, p.id`, [owner.case_id]) : [];
  const patients = Object.fromEntries(await Promise.all(people.map(async (p) => [p.id, (await subjectInfo(owner, p.id)).patient])));
  const col = owner.case_id ? 'case_id' : owner.donor_cycle_id ? 'donor_cycle_id' : 'donor_id';
  const docs = await many(`SELECT id, file_name, original_name, label, category, sensitive, status, person_id FROM documents WHERE ${col}=$1 ORDER BY uploaded_at DESC LIMIT 80`,
    [owner[col]]);
  const orgs = await relatedOrgs(owner);
  // 也可以直接发给本人：捐献者 / 客户家庭成员（没权限看联系方式的不列）
  const direct = {};
  for (const k of ['donor', 'client']) direct[k] = await directRecipients(owner, k, req.user).catch(() => null);
  const share_cases = owner.case_id ? [] : await linkedCases(owner);
  res.json({ ...info, clinic, orgs, direct, share_cases, missing, docs, people, patients, sender: req.user.display_name, mode: mailMode(), ai: config.ai.enabled,
    steps: steps.filter((s) => !s.mirror).map((s) => ({ id: s.id, name: s.name, status: s.status, person_id: s.person_id, required: s.required, missing: s.missing.map((m) => m.label) })) });
});

router.get('/clinic-messages', async (req, res) => {
  const { case_id, donor_id, donor_cycle_id, org_id } = req.query;
  if (org_id) return res.json(await loadMessages('m.org_id=$1', Number(org_id)));
  if (case_id) return res.json(await loadMessages('m.case_id=$1', Number(case_id)));
  if (donor_cycle_id) return res.json(await loadMessages('m.donor_cycle_id=$1', Number(donor_cycle_id)));
  if (donor_id) return res.json(await loadMessages('(m.donor_id=$1 OR m.donor_cycle_id IN (SELECT id FROM donor_cycles WHERE donor_id=$1))', Number(donor_id)));
  bad(res, '缺少客户或捐献者');
});

// 发邮件：multipart，data = JSON 字段，files = 这次上传的附件
router.post('/clinic-messages', requirePerm('mail.send'), upload.array('files', 10), async (req, res) => {
  let b;
  try { b = JSON.parse(req.body.data || '{}'); } catch { return bad(res, '数据格式不对'); }
  b.owner = ownerOf(b);
  if (!hasOwner(b.owner)) return bad(res, '缺少客户或捐献者');
  if ((req.files || []).length && !can(req.user, 'step.work')) return bad(res, '上传新附件需要"推进步骤"权限', 403);
  const msg = await sendClinicMail(undefined, req.user, b, (req.files || []).map(fixName));
  res.json(msg);
});

// 归档一个待归档的文件（诊所来件）：选步骤 + 必传文件，或选类别
router.post('/documents/:id/file', requirePerm('step.work'), async (req, res) => {
  const row = await tx((q) => fileDocument(q, req.user, Number(req.params.id), req.body || {}, origin(req)));
  res.json(row);
});

// ───────── 给客户看的进展 ─────────
const origin = (req) => `${req.protocol}://${req.get('host')}`;
router.get('/cases/:id/updates', async (req, res) => { res.json(await listUpdates(Number(req.params.id))); });
router.post('/cases/:id/updates', requirePerm('step.work'), async (req, res) => {
  res.json(await tx((q) => shareUpdate(q, req.user, { ...(req.body || {}), case_id: Number(req.params.id) }, origin(req))));
});
// 已经归好档的文件（比如捐献者的体检报告）同步给某个客户案例
router.post('/documents/:id/share', requirePerm('step.work'), async (req, res) => {
  res.json(await tx((q) => shareUpdate(q, req.user, { ...(req.body || {}), document_id: Number(req.params.id) }, origin(req))));
});

// 收信：邮件服务商的 inbound webhook 转发过来（JSON：from, to[], subject, text, attachments[{filename, contentType, content(base64)}]）
export const inboundRouter = Router();
inboundRouter.post('/inbound/email', async (req, res) => {
  if (!config.mail.inboundKey || req.query.key !== config.mail.inboundKey) return res.status(403).json({ error: 'forbidden' });
  const p = req.body || {};
  const received = await receiveClinicMail(undefined, { ...p, to: [].concat(p.to || []), cc: [].concat(p.cc || []) });
  if (!received) return res.status(202).json({ matched: false });
  const parse = await autoParseIfInstruction(received);
  res.json({ matched: true, message_id: received.msg.id, attachments: received.docs.length, parse_id: parse?.id || null });
});

// 没接邮件服务器时，用来演示"诊所回信"：按原邮件要的文件生成附件；问进展的回信附一份用药说明
router.post('/clinic-messages/:id/simulate-reply', requirePerm('mail.send'), async (req, res) => {
  if (mailMode() !== 'outbox') return bad(res, '已接真实邮箱，不能模拟回信');
  const orig = await one('SELECT m.*, o.contacts FROM clinic_messages m JOIN organizations o ON o.id=m.org_id WHERE m.id=$1', [Number(req.params.id)]);
  if (!orig || orig.direction !== 'out') return bad(res, '只能模拟对已发邮件的回信', 404);
  const contact = orig.contacts.find((c) => c.email && orig.to_addrs.includes(c.email.toLowerCase())) || orig.contacts[0] || {};
  const { simulatedReply } = await import('../../public/js/demo-replies.js');
  const reply = simulatedReply(orig, contact, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()));
  const received = await receiveClinicMail(undefined, {
    from: `${contact.name || 'Clinic'} <${contact.email || 'clinic@example.com'}>`, to: [`${config.mail.replyLocal}+${orig.ref_token}@${config.mail.replyDomain}`],
    subject: `Re: ${orig.subject}`, text: reply.body,
    attachments: reply.files.map((f) => ({ filename: f.name, contentType: f.mime, content: Buffer.from(f.content) })),
  });
  const parse = await autoParseIfInstruction(received);
  res.json({ message_id: received.msg.id, attachments: received.docs.length, parse_id: parse?.id || null });
});

// ───────── 打针日历 ─────────
router.get('/med-doses', async (req, res) => {
  const owner = ownerOf(req.query);
  if (!hasOwner(owner)) return bad(res, '缺少客户或捐献者');
  res.json({ ...(await loadDoses(owner)), ai: config.ai.enabled, wechat: wechatMode() });
});

router.post('/instructions/parse', requirePerm('step.work'), async (req, res) => {
  const b = req.body || {};
  const owner = ownerOf(b);
  if (!hasOwner(owner)) return bad(res, '缺少客户或捐献者');
  if (!b.text?.trim() && !b.document_id && !b.message_id) return bad(res, '请粘贴说明文字，或选一个文件');
  try {
    res.json(await parseInstruction(req.user, owner, { text: b.text, document_id: Number(b.document_id) || null, message_id: Number(b.message_id) || null, person_id: Number(b.person_id) || null }));
  } catch (e) { bad(res, e.message, e.status || 400); }
});

router.get('/instructions/:id', async (req, res) => {
  const p = await one('SELECT * FROM instruction_parses WHERE id=$1', [Number(req.params.id)]);
  if (!p) return bad(res, '不存在', 404);
  p.people = p.case_id ? await many(`SELECT cp.id, cp.sex, cp.name_zh, cp.name_en, cp.cn_last, cp.cn_first FROM client_people cp JOIN cases c ON c.client_id=cp.client_id WHERE c.id=$1 ORDER BY cp.sort, cp.id`, [p.case_id]) : [];
  res.json(p);
});

router.post('/instructions/:id/import', requirePerm('step.work'), async (req, res) => {
  try {
    const n = await tx((q) => importParse(q, req.user, Number(req.params.id), req.body?.items, Number(req.body?.person_id) || null));
    await audit(null, req.user.id, 'import', 'instruction_parses', Number(req.params.id), { doses: n });
    res.json({ imported: n });
  } catch (e) { bad(res, e.message, e.status || 400); }
});

router.post('/instructions/:id/discard', requirePerm('step.work'), async (req, res) => {
  await query(`UPDATE instruction_parses SET status='discarded' WHERE id=$1 AND status='draft'`, [Number(req.params.id)]);
  res.json({ ok: true });
});

router.post('/med-doses/:id', requirePerm('step.work'), async (req, res) => {
  const status = req.body?.status;
  if (status === 'delete') { await query('DELETE FROM med_doses WHERE id=$1', [Number(req.params.id)]); return res.json({ ok: true }); }
  if (!['planned', 'done', 'missed'].includes(status)) return bad(res, '状态不对');
  await tx(async (q) => {
    await query(`UPDATE med_doses SET status=$2, done_at=CASE WHEN $2='planned' THEN NULL ELSE now() END, done_by=CASE WHEN $2='planned' THEN NULL ELSE $3::bigint END WHERE id=$1`,
      [Number(req.params.id), status, req.user.id], q);
    await onDoseStatus(q, Number(req.params.id), status);
  });
  res.json({ ok: true });
});

// ───────── 打针微信提醒 ─────────
// 工作台：3 小时内要发、和过点没发的。看不到客户联系方式的人，微信号显示 ***
router.get('/wechat-reminders', async (req, res) => {
  const rows = await dueReminders({ caseId: Number(req.query.case_id) || null, hours: Math.min(Number(req.query.hours) || 3, 48) });
  if (!can(req.user, 'client.contact')) rows.forEach((r) => { r.wechat = r.wechat ? '***' : null; });
  res.json({ mode: wechatMode(), rows });
});
// 客服在微信里发完了 / 这条不发了
router.post('/wechat-reminders/:id', requirePerm('step.work'), async (req, res) => {
  const status = req.body?.status;
  if (!['sent', 'cancelled'].includes(status)) return bad(res, '状态不对');
  const r = await markReminder(Number(req.params.id), req.user, status);
  if (!r) return bad(res, '这条提醒已经处理过了', 409);
  if (status === 'sent') {
    const d = await one('SELECT case_id FROM med_doses WHERE id=$1', [r.dose_id]);
    if (d?.case_id) {
      await query(`INSERT INTO communications(case_id, channel, counterparty, summary_zh, created_by) VALUES ($1,'wechat','client',$2,$3)`,
        [d.case_id, `打针提醒已发（${r.count} 项）：${r.text.split('\n')[0].replace('【美麒麟提醒】', '')}`, req.user.id]);
    }
  }
  res.json({ ok: true });
});
// 打针凭证：客服替客户上传照片 / 视频（客户自己在门户里也能传），这一针记为已打
const proofUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: PROOF_MAX } });
router.post('/med-doses/:id/proof', requirePerm('step.work'), proofUpload.single('file'), async (req, res) => {
  try {
    res.json(await tx((q) => saveDoseProof(q, Number(req.params.id), req.file, { user: req.user })));
  } catch (e) { bad(res, e.message, e.status || 400); }
});

// 给某一针补一条提醒（成员开了提醒以后才有用）
router.post('/med-doses/:id/remind', requirePerm('step.work'), async (req, res) => {
  const n = await tx((q) => scheduleReminders(q, [Number(req.params.id)]));
  if (!n) return bad(res, '没有生成：这个人没开微信提醒，或者时间已经过了');
  res.json({ ok: true });
});
