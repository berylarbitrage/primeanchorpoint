// 诊所邮件、来件归档、用药说明解析 → 打针日历。不接邮箱服务器（发件箱模式），不调 AI（规则解析）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-mail-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;

const { migrate, one, many, tx, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { seedRefs } = await import('./seed-refs.js');
let R = {};
const { effectivePerms } = await import('../src/auth.js');
const { sendClinicMail, receiveClinicMail, autoParseIfInstruction, fileDocument } = await import('../src/domain/mail.js');
const { parseInstruction, importParse } = await import('../src/domain/instructions.js');
const { parseInstructionRules } = await import('../public/js/med-rules.js');
const { config } = await import('../src/config.js');

let cs;
let caseRow;
let clinic;
before(async () => {
  await migrate();
  await seed();
  R = await seedRefs();
  cs = await one(`SELECT * FROM users WHERE username='cs'`);
  cs.perms = effectivePerms(cs);
  caseRow = await one(`SELECT * FROM cases WHERE code='${R.C0098}'`);
  clinic = await one('SELECT * FROM organizations WHERE id=$1', [caseRow.clinic_id]);
});
after(async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const contactEmail = () => clinic.contacts.find((c) => c.email).email;

test('只能发给这家诊所 / 机构登记的联系人', async () => {
  await assert.rejects(sendClinicMail(undefined, cs, { owner: { case_id: caseRow.id }, to: ['someone@elsewhere.test'], subject: 's', body: 'b' }, []), /只能发给 .* 登记的联系人/);
});

test('发信 → 诊所回信带附件 → 归档到步骤的必传文件', async () => {
  const msg = await sendClinicMail(undefined, cs, { owner: { case_id: caseRow.id }, to: [contactEmail()], kind: 'request_docs', subject: `[MeQilin ${R.C0098}] Document request`, body: 'Please send.' }, []);
  assert.equal(msg.status, 'outbox');
  assert.ok(msg.ref_token);
  const received = await receiveClinicMail(undefined, {
    from: `Clinic <${contactEmail()}>`, to: [`${config.mail.replyLocal}+${msg.ref_token}@${config.mail.replyDomain}`],
    subject: 'Re: Document request', text: 'Attached.',
    attachments: [{ filename: 'receipt.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.4 test') }],
  });
  assert.equal(received.msg.thread_id, msg.id);
  assert.equal(received.docs.length, 1);
  const doc = await one('SELECT * FROM documents WHERE id=$1', [received.docs[0].id]);
  assert.equal(doc.status, 'unfiled');
  // 找一个还缺文件的步骤，把附件归到它的第一个必传文件
  const step = await one(`SELECT s.* FROM steps s WHERE s.case_id=$1 AND s.status='todo' AND s.step_key='gc_match'`, [caseRow.id]);
  const label = '代孕第 1 期电汇凭证';
  const filed = await tx((q) => fileDocument(q, cs, doc.id, { step_id: step.id, label }));
  assert.equal(filed.status, 'filed');
  assert.equal(filed.step_id, step.id);
  assert.ok(filed.file_name.startsWith(`${R.C0098}_`), filed.file_name);
});

test('不认识的发件人、没有编号的信不归到任何人', async () => {
  const r = await receiveClinicMail(undefined, { from: 'x@unknown.test', to: ['care@meiqilin.com'], subject: 'hello', text: 'hi' });
  assert.equal(r, null);
});

test('回信像用药说明 → 自动解析成草稿；导入后进打针日历，不能导入两次', async () => {
  const msg = await sendClinicMail(undefined, cs, { owner: { case_id: caseRow.id }, to: [contactEmail()], kind: 'progress', subject: `[MeQilin ${R.C0098}] Status`, body: 'Any update?' }, []);
  const received = await receiveClinicMail(undefined, {
    from: contactEmail(), to: [`${config.mail.replyLocal}+${msg.ref_token}@${config.mail.replyDomain}`], subject: 'Re: Status',
    text: 'Medication instructions:\n12/14 - 12/16: Gonal-F 225 IU subcutaneous at 8:00 PM\n12/17 9:30 PM: Trigger – Ovidrel 250 mcg',
  });
  const parse = await autoParseIfInstruction(received);
  assert.ok(parse, '应当识别为用药说明');
  assert.equal(parse.status, 'draft');
  assert.equal(parse.engine, 'rules');
  assert.equal(parse.result.items.length, 4);
  const n = await tx((q) => importParse(q, cs, parse.id, parse.result.items));
  assert.equal(n, 4);
  await assert.rejects(tx((q) => importParse(q, cs, parse.id, parse.result.items)), /已经处理过了/);
  const doses = await many(`SELECT to_char(on_date,'YYYY-MM-DD') AS d, to_char(at_time,'HH24:MI') AS t, timezone, starts_at FROM med_doses WHERE parse_id=$1 ORDER BY starts_at`, [parse.id]);
  assert.equal(doses[0].t, '20:00');
  // 诊所当地 20:00（美西冬令时）= UTC 次日 04:00
  assert.equal(new Date(doses[0].starts_at).toISOString().slice(11, 16), '04:00');
  const ev = await one(`SELECT count(*)::int AS n FROM calendar_events WHERE color='med' AND case_id=$1`, [caseRow.id]);
  assert.ok(ev.n >= 4);
});

test('粘贴文字解析：时间格式错误不导入', async () => {
  const p = await parseInstruction(cs, { case_id: caseRow.id }, { text: 'Dec 20: Cetrotide 0.25 mg at 7am' });
  await assert.rejects(tx((q) => importParse(q, cs, p.id, [{ date: '2026-12-20', time: '7am', drug: 'Cetrotide' }])), /时间格式不对/);
});

test('规则解析：散文、范围、一天两次', () => {
  const r = parseInstructionRules('Please start Cetrotide 0.25 mg SC every morning at 7am from Dec 20 to Dec 22. Trigger with Ovidrel 250 mcg on Dec 23 at 9:30 PM.', '2026-12-11');
  assert.deepEqual(r.items.map((x) => `${x.date} ${x.time} ${x.drug}`), [
    '2026-12-20 07:00 Cetrotide', '2026-12-21 07:00 Cetrotide', '2026-12-22 07:00 Cetrotide', '2026-12-23 21:30 Ovidrel（夜针 trigger）']);
  const b = parseInstructionRules('Estrace 2 mg orally twice daily from 1/5 to 1/6', '2026-12-11');
  assert.deepEqual(b.items.map((x) => `${x.date} ${x.time} ${x.kind}`), ['2027-01-05 08:00 oral', '2027-01-05 20:00 oral', '2027-01-06 08:00 oral', '2027-01-06 20:00 oral']);
  assert.equal(b.warnings.length, 1);
});

test('案例里也能给相关的其他机构发邮件（收件人仍限那家的联系人）', async () => {
  const { relatedOrgs } = await import('../src/domain/mail.js');
  const rel = await relatedOrgs({ case_id: caseRow.id });
  assert.equal(rel[0].id, caseRow.clinic_id, '对接诊所排第一');
  const other = await one(`SELECT * FROM organizations WHERE id<>$1 AND active AND jsonb_array_length(contacts) > 0 AND contacts->0->>'email' IS NOT NULL LIMIT 1`, [caseRow.clinic_id]);
  const msg = await sendClinicMail(undefined, cs, { owner: { case_id: caseRow.id }, org_id: other.id, to: [other.contacts[0].email], subject: 'Hello', body: 'Hi' }, []);
  assert.equal(msg.org_id, other.id);
  await assert.rejects(sendClinicMail(undefined, cs, { owner: { case_id: caseRow.id }, org_id: other.id, to: [contactEmail()], subject: 's', body: 'b' }, []), /登记的联系人/);
  const rel2 = await relatedOrgs({ case_id: caseRow.id });
  assert.ok(rel2.some((o) => o.id === other.id && /往来/.test(o.role)), '发过的机构进相关列表');
});
