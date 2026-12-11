// 和诊所的邮件往来。
// 发：SMTP（配了 SMTP_URL）或本地发件箱 data/outbox/*.eml（没配时，不真发，方便测试）。
// 收：邮件服务商把回信 POST 到 /api/inbound/email；按回信地址里的 token（care+<token>@…）
//     或主题里的编号挂回原来的客户 / 捐献者。附件先进"待归档"，由人选择归到哪个模块。
// 回信像用药说明 → 自动解析成打针日历草稿（instructions.js）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { one, many, query } from '../db/index.js';
import { storage, standardName, stepPerson } from './documents.js';
import { audit } from './audit.js';
import { looksLikeInstruction } from '../../public/js/mail-templates.js';
import { parseInstruction } from './instructions.js';

const SENSITIVE = new Set(['identity', 'ip_tests', 'verification', 'medical', 'psych']);
export const OWNER_KEYS = ['case_id', 'donor_id', 'donor_cycle_id'];
export const ownerOf = (x) => Object.fromEntries(OWNER_KEYS.map((k) => [k, Number(x?.[k]) || null]));
export const hasOwner = (o) => OWNER_KEYS.filter((k) => o[k]).length === 1;

let transport;
function getTransport() {
  if (transport) return transport;
  transport = config.mail.smtpUrl
    ? nodemailer.createTransport(config.mail.smtpUrl)
    : nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return transport;
}
export const mailMode = () => (config.mail.smtpUrl ? 'smtp' : 'outbox');
/** 发给客户的通知邮件（门户邀请 / 重设密码）。没接 SMTP 时存进发件箱文件夹。返回 { mode, ok, error } */
export async function sendNotice({ to, subject, text }) {
  try {
    const r = await getTransport().sendMail({ from: config.mail.from, to, subject, text });
    if (mailMode() === 'outbox') {
      const dir = path.join(config.dataDir, 'outbox');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `notice-${Date.now()}.eml`), r.message);
    }
    return { mode: mailMode(), ok: true };
  } catch (e) {
    return { mode: mailMode(), ok: false, error: String(e.message).slice(0, 300) };
  }
}
const replyAddress = (token) => `${config.mail.replyLocal}+${token}@${config.mail.replyDomain}`;

/** 客户 / 捐献者 / 周期 → 编号、对外称呼、对接诊所 */
export async function subjectInfo(owner, personId = null) {
  if (owner.case_id) {
    const r = await one(`SELECT c.code, cl.name_en, cl.name_zh, c.clinic_id FROM cases c JOIN clients cl ON cl.id=c.client_id WHERE c.id=$1`, [owner.case_id]);
    if (!r) return null;
    // 邮件是关于家里某一个人的（比如男方的精液分析）：对外称呼用这个人的英文名
    const p = personId ? await one(`SELECT p.id, p.name_en, p.name_zh FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 AND p.id=$2`, [owner.case_id, personId]) : null;
    if (personId && !p) throw Object.assign(new Error('这个人不在这个家庭里'), { status: 400 });
    return { ref: r.code, patient: `${p?.name_en || r.name_en || 'our client'} (ref ${r.code})`, clinic_id: r.clinic_id, person_id: p?.id || null };
  }
  if (owner.donor_cycle_id) {
    const r = await one(`SELECT y.code, d.code AS donor_code, COALESCE(y.clinic_id, d.clinic_id) AS clinic_id FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1`, [owner.donor_cycle_id]);
    return r && { ref: `${r.donor_code}/${r.code}`, patient: `donor ${r.donor_code} (cycle ${r.code})`, clinic_id: r.clinic_id };
  }
  const r = await one('SELECT code, clinic_id FROM donors WHERE id=$1', [owner.donor_id]);
  return r && { ref: r.code, patient: `donor ${r.code}`, clinic_id: r.clinic_id };
}

/**
 * 可以直接发邮件的本人：捐献者（要能看真实身份）或客户家庭成员（要能看联系方式）。
 * 返回 [{ key, name, email, languages }]，没登记邮箱的不列。
 */
export async function directRecipients(owner, kind, user, q) {
  if (kind === 'donor') {
    if (!owner.donor_id && !owner.donor_cycle_id) return [];
    if (!user.perms.includes('donor.identity')) throw Object.assign(new Error('需要"看捐献者真实身份"权限才能直接给捐献者发邮件'), { status: 403 });
    const r = await one(`SELECT d.code, d.language, d.languages, i.first_name, i.last_name, i.legal_name, i.email FROM donors d JOIN donor_identities i ON i.donor_id=d.id
      WHERE d.id = COALESCE($1, (SELECT donor_id FROM donor_cycles WHERE id=$2))`, [owner.donor_id, owner.donor_cycle_id], q);
    return r?.email ? [{ key: 'donor', name: r.first_name || r.legal_name, full_name: r.legal_name, email: r.email, languages: r.languages?.length ? r.languages : [r.language] }] : [];
  }
  if (!owner.case_id) return [];
  if (!user.perms.includes('client.contact')) throw Object.assign(new Error('需要"看客户联系方式"权限才能直接给客户发邮件'), { status: 403 });
  const rows = await many(`SELECT p.id, p.name_zh, p.name_en, p.email, p.language, p.languages FROM client_people p JOIN cases c ON c.client_id=p.client_id
    WHERE c.id=$1 AND p.email IS NOT NULL ORDER BY p.sort, p.id`, [owner.case_id], q);
  return rows.map((p) => ({ key: `person:${p.id}`, person_id: p.id, name: p.name_zh, name_en: p.name_en, email: p.email, languages: p.languages?.length ? p.languages : [p.language].filter(Boolean) }));
}

const ORG_ROLE_SQL = {
  case_id: `SELECT c.clinic_id AS id, '对接诊所' AS role, 1 AS o FROM cases c WHERE c.id=$1
    UNION SELECT y.clinic_id, '捐献者周期诊所', 2 FROM donor_cycles y WHERE y.case_id=$1
    UNION SELECT y.bank_org_id, '蛋库', 3 FROM donor_cycles y WHERE y.case_id=$1
    UNION SELECT s.source_org_id, '代母机构', 4 FROM case_surrogate_matches m JOIN surrogates s ON s.id=m.surrogate_id WHERE m.case_id=$1
    UNION SELECT p.bank_org_id, '精子库', 5 FROM sperm_purchases p WHERE p.case_id=$1
    UNION SELECT p.ship_to_org_id, '寄送目的地', 6 FROM sperm_purchases p WHERE p.case_id=$1
    UNION SELECT a.ship_to_org_id, '寄送目的地', 6 FROM sperm_allocations a WHERE a.case_id=$1
    UNION SELECT a.org_id, '预约地点', 7 FROM appointments a WHERE a.case_id=$1
    UNION SELECT m.org_id, '有过邮件往来', 8 FROM clinic_messages m WHERE m.case_id=$1`,
  donor_cycle_id: `SELECT COALESCE(y.clinic_id, d.clinic_id) AS id, '对接诊所' AS role, 1 AS o FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1
    UNION SELECT c.clinic_id, '客户的诊所', 2 FROM donor_cycles y JOIN cases c ON c.id=y.case_id WHERE y.id=$1
    UNION SELECT y.bank_org_id, '蛋库', 3 FROM donor_cycles y WHERE y.id=$1
    UNION SELECT m.org_id, '有过邮件往来', 8 FROM clinic_messages m WHERE m.donor_cycle_id=$1`,
  donor_id: `SELECT d.clinic_id AS id, '对接诊所' AS role, 1 AS o FROM donors d WHERE d.id=$1
    UNION SELECT y.clinic_id, '周期诊所', 2 FROM donor_cycles y WHERE y.donor_id=$1
    UNION SELECT m.org_id, '有过邮件往来', 8 FROM clinic_messages m WHERE m.donor_id=$1`,
};

/** 和这个案例 / 捐献者有关的诊所和机构（对接诊所在最前），带联系人。写邮件时先列这些，也可以选别的机构 */
export async function relatedOrgs(owner) {
  const k = OWNER_KEYS.find((x) => owner[x]);
  const rows = await many(`SELECT r.id, min(r.o) AS o, string_agg(DISTINCT r.role, ' · ') AS role FROM (${ORG_ROLE_SQL[k]}) r WHERE r.id IS NOT NULL GROUP BY r.id`, [owner[k]]);
  if (!rows.length) return [];
  const orgs = await many('SELECT id, code, name, kind, city, country, language, timezone, contacts FROM organizations WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
  return rows.sort((a, b) => a.o - b.o).map((r) => ({ ...orgs.find((o) => o.id === r.id), role: r.role }));
}

/**
 * 发一封邮件。b: { owner, to:[emails], cc, kind, subject, body, requested, attach_doc_ids, thread_id }
 * files: 这次从电脑上传的附件（multer 文件），先存成文档（沟通记录类别）再附上。
 */
export async function sendClinicMail(q, user, b, files = []) {
  const info = await subjectInfo(b.owner, b.owner.case_id ? Number(b.person_id) || null : null);
  const personId = info?.person_id || null;
  if (!info) throw Object.assign(new Error('客户或捐献者不存在'), { status: 404 });
  // 默认发给对接诊所；也可以发给相关的其他诊所 / 机构（b.org_id），收件人只能是那家登记的联系人。
  // to_kind=donor / client：直接发给捐献者本人 / 客户家庭成员，收件人只能是档案里登记的邮箱
  const toKind = ['donor', 'client'].includes(b.to_kind) ? b.to_kind : 'org';
  let org = null;
  let allowed;
  let toName;
  if (toKind === 'org') {
    const orgId = Number(b.org_id) || info.clinic_id;
    if (!orgId) throw Object.assign(new Error('还没设置对接诊所，请先选诊所或选一家机构'), { status: 400 });
    org = await one('SELECT * FROM organizations WHERE id=$1 AND active', [orgId], q);
    if (!org) throw Object.assign(new Error('这家机构不存在或已停用'), { status: 400 });
    allowed = new Set(org.contacts.map((c) => c.email).filter(Boolean).map((e) => e.toLowerCase()));
    toName = org.name;
  } else {
    const direct = await directRecipients(b.owner, toKind, user, q);
    if (!direct.length) throw Object.assign(new Error(toKind === 'donor' ? '这位捐献者没有登记邮箱' : '这个家庭没有登记邮箱的成员'), { status: 400 });
    allowed = new Set(direct.map((x) => x.email.toLowerCase()));
    toName = toKind === 'donor' ? `捐献者 ${info.ref.split('/')[0]}` : '客户';
  }
  const to = [...new Set((b.to || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  if (!to.length) throw Object.assign(new Error('请选收件人（有邮箱的联系人）'), { status: 400 });
  const outside = to.filter((e) => !allowed.has(e));
  if (outside.length) {
    throw Object.assign(new Error(toKind === 'org' ? `只能发给 ${toName} 登记的联系人：${outside.join('、')} 不在联系人里。请先在"诊所和机构"里加上`
      : `只能发给 ${toName} 登记的邮箱：${outside.join('、')} 不在档案里。请先把邮箱登记上`), { status: 400 });
  }
  if (!String(b.subject || '').trim() || !String(b.body || '').trim()) throw Object.assign(new Error('主题和正文都要写'), { status: 400 });

  // 附件：系统里已有的文件 + 这次上传的
  const attachIds = [...new Set((b.attach_doc_ids || []).map(Number).filter(Boolean))];
  const docs = attachIds.length ? await many('SELECT * FROM documents WHERE id = ANY($1::bigint[])', [attachIds], q) : [];
  for (const d of docs) {
    const mine = OWNER_KEYS.some((k) => b.owner[k] && d[k] === b.owner[k]) || (b.owner.donor_id && d.donor_cycle_id);
    if (!mine) throw Object.assign(new Error(`文件 ${d.file_name} 不属于这个客户 / 捐献者`), { status: 400 });
    if (d.sensitive && !user.perms.includes('doc.sensitive')) throw Object.assign(new Error(`${d.file_name} 是敏感文件，需要"打开敏感文件"权限才能外发`), { status: 403 });
  }
  const category = 'comms'; // 发给诊所的新附件归"沟通记录"
  for (const f of files) {
    const sha = crypto.createHash('sha256').update(f.buffer).digest('hex');
    const key = `${info.ref.replace('/', '_')}/${Date.now()}-${sha.slice(0, 8)}${path.extname(f.originalname || '')}`;
    await storage.put(key, f.buffer);
    docs.push(await one(
      `INSERT INTO documents(case_id, donor_id, donor_cycle_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status, uploaded_by, person_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'filed',$12,$13) RETURNING *`,
      [b.owner.case_id, b.owner.donor_id, b.owner.donor_cycle_id, category, `发给${toKind === 'org' ? '诊所' : toKind === 'donor' ? '捐献者' : '客户'}：${f.originalname}`,
        standardName({ code: info.ref.split('/')[0], category, label: `发给诊所_${path.parse(f.originalname).name}`, original: f.originalname }),
        f.originalname, key, f.mimetype, f.size, sha, user.id, personId], q));
  }

  const token = crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').toLowerCase();
  const msg = await one(
    `INSERT INTO clinic_messages(org_id, case_id, donor_id, donor_cycle_id, thread_id, direction, kind, ref_token, from_addr, to_addrs, cc_addrs, subject, body, requested, status, created_by, person_id, to_kind)
     VALUES ($1,$2,$3,$4,$5,'out',$6,$7,$8,$9,$10,$11,$12,$13,'outbox',$14,$15,$16) RETURNING *`,
    [org?.id || null, b.owner.case_id, b.owner.donor_id, b.owner.donor_cycle_id, b.thread_id || null, b.kind || 'other', token, config.mail.from, to, b.cc || [],
      b.subject.trim(), b.body.trim(), JSON.stringify(b.requested || []), user.id, personId, toKind], q);
  for (const d of docs) await query('INSERT INTO clinic_message_files(message_id, document_id) VALUES ($1,$2)', [msg.id, d.id], q);

  try {
    const info2 = await getTransport().sendMail({
      from: config.mail.from, to, cc: b.cc, replyTo: replyAddress(token), subject: msg.subject, text: msg.body,
      headers: { 'X-MeQilin-Ref': `${info.ref}#${token}` },
      attachments: await Promise.all(docs.map(async (d) => ({ filename: d.original_name || d.file_name, content: await storage.get(d.storage_key), contentType: d.mime || undefined }))),
    });
    if (mailMode() === 'outbox') {
      const dir = path.join(config.dataDir, 'outbox');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${msg.id}-${token}.eml`), info2.message);
    } else {
      await query(`UPDATE clinic_messages SET status='sent', provider_id=$2 WHERE id=$1`, [msg.id, info2.messageId || null], q);
    }
  } catch (e) {
    await query(`UPDATE clinic_messages SET status='failed', error=$2 WHERE id=$1`, [msg.id, String(e.message).slice(0, 500)], q);
  }
  // 同时记一笔沟通记录，沟通记录里能看到全部往来
  await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh, created_by) VALUES ($1,$2,$3,'email',$4,$5,$6)`,
    [b.owner.case_id, b.owner.donor_id, b.owner.donor_cycle_id, toKind === 'org' ? 'clinic' : toKind, `发邮件给 ${toName}：${msg.subject}${docs.length ? `（附件 ${docs.length} 个）` : ''}`, user.id], q);
  await audit(q, user.id, 'mail_out', 'clinic_messages', msg.id, { to, subject: msg.subject, attachments: docs.length });
  return one('SELECT * FROM clinic_messages WHERE id=$1', [msg.id], q);
}

/**
 * 收到回信。p: { from, to:[...], subject, text, attachments:[{ filename, contentType, content: Buffer }] }
 * 找原邮件：回信地址里的 token → 主题里的 #token / 编号 + 发件人是诊所联系人。
 */
export async function receiveClinicMail(q, p) {
  const addrs = [...(p.to || []), ...(p.cc || [])].join(' ');
  const token = (addrs.match(new RegExp(`${config.mail.replyLocal}\\+([a-z0-9]+)@`, 'i')) || [])[1]
    || (String(p.subject || '').match(/#([a-z0-9]{6,12})\b/i) || [])[1];
  let orig = token ? await one('SELECT * FROM clinic_messages WHERE ref_token=$1', [token.toLowerCase()], q) : null;
  if (!orig) {
    // 没 token：按主题里的 [MeQilin C-US-20261211-001] 编号 + 发件人邮箱对上诊所联系人
    const code = (String(p.subject || '').match(/\[MeQilin\s+([A-Z]{1,2}-[A-Z]{2}-\d{8}-\d{3,}|[A-Z]\d{3,4})/i) || [])[1];
    const sender = String(p.from || '').match(/[^\s<>]+@[^\s<>]+/)?.[0]?.toLowerCase();
    if (code && sender) {
      orig = await one(
        `SELECT m.* FROM clinic_messages m JOIN organizations o ON o.id=m.org_id
         LEFT JOIN cases c ON c.id=m.case_id LEFT JOIN donors d ON d.id=m.donor_id
         LEFT JOIN donor_cycles y ON y.id=m.donor_cycle_id LEFT JOIN donors yd ON yd.id=y.donor_id
         WHERE m.direction='out' AND upper($1) IN (c.code, d.code, yd.code)
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(o.contacts) x WHERE lower(x->>'email')=$2)
         ORDER BY m.id DESC LIMIT 1`, [code, sender], q);
    }
  }
  if (!orig) return null;
  const thread = orig.thread_id || orig.id;
  const info = await subjectInfo(ownerOf(orig));
  const msg = await one(
    `INSERT INTO clinic_messages(org_id, case_id, donor_id, donor_cycle_id, thread_id, direction, kind, from_addr, to_addrs, subject, body, status, person_id)
     VALUES ($1,$2,$3,$4,$5,'in','reply',$6,$7,$8,$9,'received',$10) RETURNING *`,
    [orig.org_id, orig.case_id, orig.donor_id, orig.donor_cycle_id, thread, p.from || '', p.to || [], p.subject || '(无主题)', p.text || '', orig.person_id], q);
  const docs = [];
  for (const a of p.attachments || []) {
    const buf = Buffer.isBuffer(a.content) ? a.content : Buffer.from(String(a.content || ''), 'base64');
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const key = `${info.ref.replace('/', '_')}/${Date.now()}-${sha.slice(0, 8)}${path.extname(a.filename || '')}`;
    await storage.put(key, buf);
    docs.push(await one(
      `INSERT INTO documents(case_id, donor_id, donor_cycle_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status, source_message_id, person_id)
       VALUES ($1,$2,$3,'unfiled',$4,$5,$6,$7,$8,$9,$10,'unfiled',$11,$12) RETURNING *`,
      [orig.case_id, orig.donor_id, orig.donor_cycle_id, a.filename, `${info.ref.split('/')[0]}_待归档_${{ org: '诊所', donor: '捐献者', client: '客户' }[orig.to_kind || 'org']}来件_${a.filename}`, a.filename, key,
        a.contentType || 'application/octet-stream', buf.length, sha, msg.id, orig.person_id], q));
    await query('INSERT INTO clinic_message_files(message_id, document_id) VALUES ($1,$2)', [msg.id, docs.at(-1).id], q);
  }
  const who = { org: '诊所', donor: '捐献者', client: '客户' }[orig.to_kind || 'org'];
  await query(`INSERT INTO communications(case_id, donor_id, donor_cycle_id, channel, counterparty, summary_zh, needs_followup) VALUES ($1,$2,$3,'email',$4,$5,$6)`,
    [orig.case_id, orig.donor_id, orig.donor_cycle_id, orig.to_kind && orig.to_kind !== 'org' ? orig.to_kind : 'clinic', `${who}回信：${msg.subject}${docs.length ? `（附件 ${docs.length} 个，待归档）` : ''}`, docs.length > 0], q);
  await audit(q, null, 'sync', 'clinic_messages', msg.id, { step: `诊所回信：${msg.subject}${docs.length ? ` · ${docs.length} 个附件待归档` : ''}`, from: 'clinic', ref: info.ref.split('/')[0] });
  return { msg, docs, owner: ownerOf(orig) };
}

/** 收信后：像用药说明就自动解析成打针日历草稿（在事务外跑，AI 慢、失败也不影响收信） */
export async function autoParseIfInstruction(received) {
  if (!received) return null;
  const { msg, docs, owner } = received;
  const instructionDoc = docs.find((d) => looksLikeInstruction(d.original_name));
  if (!looksLikeInstruction(`${msg.subject}\n${msg.body}`) && !instructionDoc) return null;
  try {
    const p = await parseInstruction(null, owner, instructionDoc ? { document_id: instructionDoc.id, message_id: msg.id, text: msg.body } : { message_id: msg.id });
    // 自动解析什么都没认出来（比如附件名里有 hCG 的化验单），就不留空草稿
    if (!p.result.items.length) { await query('DELETE FROM instruction_parses WHERE id=$1', [p.id]); return null; }
    return p;
  } catch (e) {
    console.warn('[mail] 自动解析用药说明失败：', e.message);
    return null;
  }
}

/**
 * 把一个待归档的文件归到某个模块：某一步的某个必传文件（step_id + label），或某个类别（category）。
 * 重新按统一规则命名，算进那一步的"已上传"。
 */
export async function fileDocument(q, user, docId, { step_id, label, category, share = null }, origin = '') {
  const d = await one('SELECT * FROM documents WHERE id=$1 FOR UPDATE', [docId], q);
  if (!d) throw Object.assign(new Error('文件不存在'), { status: 404 });
  let cat = category;
  let lbl = String(label || '').trim();
  let stepId = null;
  let person = null;
  let owner = ownerOf(d);
  if (step_id) {
    const s = await one('SELECT * FROM steps WHERE id=$1', [Number(step_id)], q);
    if (!s) throw Object.assign(new Error('步骤不存在'), { status: 404 });
    if (s.mirror_of) throw Object.assign(new Error('共享步骤的文件请在另一边归档'), { status: 400 });
    const sameSubject = (d.case_id && s.case_id === d.case_id) || (d.donor_cycle_id && s.donor_cycle_id === d.donor_cycle_id) || (d.donor_id && s.donor_id === d.donor_id)
      || (d.donor_id && s.donor_cycle_id && (await one('SELECT 1 FROM donor_cycles WHERE id=$1 AND donor_id=$2', [s.donor_cycle_id, d.donor_id], q)));
    if (!sameSubject) throw Object.assign(new Error('只能归到同一个客户 / 捐献者的步骤'), { status: 400 });
    const req = (s.def.docs || []).find((x) => x.label === lbl);
    cat = req?.cat || cat;
    stepId = s.id;
    person = await stepPerson(q, s);
    owner = { case_id: s.case_id, donor_id: s.donor_id, donor_cycle_id: s.donor_cycle_id };
  }
  if (!cat) throw Object.assign(new Error('请选要归到哪一步，或选一个类别'), { status: 400 });
  if (!lbl) lbl = path.parse(d.original_name).name;
  const code = owner.case_id ? (await one('SELECT code FROM cases WHERE id=$1', [owner.case_id], q)).code
    : owner.donor_cycle_id ? (await one('SELECT d.code FROM donor_cycles y JOIN donors d ON d.id=y.donor_id WHERE y.id=$1', [owner.donor_cycle_id], q)).code
      : (await one('SELECT code FROM donors WHERE id=$1', [owner.donor_id], q)).code;
  const row = await one(
    `UPDATE documents SET step_id=$2, category=$3, label=$4, file_name=$5, status='filed', sensitive=$6, case_id=$7, donor_id=$8, donor_cycle_id=$9,
       person_id=COALESCE($10, person_id)
     WHERE id=$1 RETURNING *`,
    [d.id, stepId, cat, lbl, standardName({ code, category: cat, label: lbl, original: d.original_name, person: person?.name }), SENSITIVE.has(cat),
      owner.case_id, owner.donor_id, owner.donor_cycle_id, person?.id || null], q);
  await audit(q, user.id, 'file', 'documents', d.id, { file_name: row.file_name, step_id: stepId, from: d.file_name });
  // 归档时顺便"同步给客户"：捐献者那边的进展让客户看到（可选附上这份文件、发邮件通知）
  if (share?.case_id) {
    const { shareUpdate } = await import('./client-updates.js');
    row.shared = await shareUpdate(q, user, { ...share, document_id: row.id }, origin);
  }
  return row;
}

/** 某个客户 / 捐献者 / 诊所的邮件往来（带附件、AI 解析草稿） */
export async function loadMessages(where, id) {
  const rows = await many(
    `SELECT m.*, u.display_name AS by_name, o.name AS org_name, c.code AS case_code, d.code AS donor_code, y.code AS cycle_code, cp.name_zh AS person_name
     FROM clinic_messages m LEFT JOIN users u ON u.id=m.created_by LEFT JOIN organizations o ON o.id=m.org_id LEFT JOIN client_people cp ON cp.id=m.person_id
     LEFT JOIN cases c ON c.id=m.case_id LEFT JOIN donors d ON d.id=m.donor_id LEFT JOIN donor_cycles y ON y.id=m.donor_cycle_id
     WHERE ${where} ORDER BY COALESCE(m.thread_id, m.id) DESC, m.id`, [id]);
  const ids = rows.map((r) => r.id);
  const [files, parses] = await Promise.all([
    many(`SELECT f.message_id, d.id, d.file_name, d.original_name, d.label, d.status, d.step_id, d.sensitive, d.mime, s.name AS step_name
          FROM clinic_message_files f JOIN documents d ON d.id=f.document_id LEFT JOIN steps s ON s.id=d.step_id
          WHERE f.message_id = ANY($1::bigint[]) ORDER BY d.id`, [ids]),
    many(`SELECT id, message_id, status, engine, result->>'summary_zh' AS summary, jsonb_array_length(result->'items') AS n
          FROM instruction_parses WHERE message_id = ANY($1::bigint[]) ORDER BY id DESC`, [ids]),
  ]);
  return rows.map((r) => ({ ...r, files: files.filter((f) => f.message_id === r.id), parse: parses.find((p) => p.message_id === r.id) || null }));
}
