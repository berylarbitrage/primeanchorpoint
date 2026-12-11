// 一个客户 = 一个家庭，下面每人一份资料：检查、知情同意书按人生成；诊所邮件按人；打针提醒按人发微信。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-family-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
delete process.env.WECOM_CORP_ID;

const { migrate, one, many, tx, query, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { seedRefs } = await import('./seed-refs.js');
let R = {};
const { effectivePerms } = await import('../src/auth.js');
const { stepPeople, stepName } = await import('../src/domain/workflow.js');
const { sendClinicMail } = await import('../src/domain/mail.js');
const { parseInstruction, importParse } = await import('../src/domain/instructions.js');
const { reminderText, syncPersonReminders, onDoseStatus, dueReminders, markReminder, wechatMode } = await import('../src/domain/wechat.js');

let cs;
let fam; // C0126：吴先生 & 郑女士，自己的卵 + 伴侣的精子
let people;
before(async () => {
  await migrate();
  await seed();
  R = await seedRefs();
  cs = await one(`SELECT * FROM users WHERE username='cs'`);
  cs.perms = effectivePerms(cs);
  fam = await one(`SELECT * FROM cases WHERE code='${R.C0126}'`);
  people = await many('SELECT * FROM client_people WHERE client_id=$1 ORDER BY sort, id', [fam.client_id]);
});
after(async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const her = () => people.find((p) => p.sex === 'F');
const him = () => people.find((p) => p.sex === 'M');

test('stepPeople：女/男/每人，单人家庭都给那一个人', () => {
  const two = [{ id: 1, sex: 'F', name_zh: '郑女士' }, { id: 2, sex: 'M', name_zh: '吴先生' }];
  assert.deepEqual(stepPeople({ who: 'F' }, two).map((p) => p.id), [1]);
  assert.deepEqual(stepPeople({ who: 'M' }, two).map((p) => p.id), [2]);
  assert.deepEqual(stepPeople({ who: 'each' }, two).map((p) => p.id), [1, 2]);
  assert.deepEqual(stepPeople({}, two), [null]);
  assert.deepEqual(stepPeople({ who: 'M' }, [two[0]]).map((p) => p.id), [1]);
  assert.equal(stepName({ name: '诊所知情同意书' }, two[1], two), '诊所知情同意书（吴先生）');
  assert.equal(stepName({ name: '诊所知情同意书' }, two[1], [two[1]]), '诊所知情同意书');
});

test('两个人的家庭：检查分开、知情同意书每人一份', async () => {
  assert.equal(people.length, 2);
  const steps = await many('SELECT step_key, name, person_id FROM steps WHERE case_id=$1', [fam.id]);
  const of = (key) => steps.filter((s) => s.step_key === key);
  assert.equal(of('mom_tests')[0].person_id, her().id);
  assert.equal(of('dad_tests')[0].person_id, him().id);
  assert.deepEqual(of('person_consents').map((s) => s.person_id).sort(), [her().id, him().id].sort());
  assert.match(of('dad_tests')[0].name, /吴先生/);
  assert.equal(of('retrieval')[0].person_id, her().id);
});

test('给诊所发邮件可以指定是谁：英文名进病人标签，回信文件跟着这个人', async () => {
  const clinic = await one('SELECT * FROM organizations WHERE id=$1', [fam.clinic_id]);
  const to = clinic.contacts.find((c) => c.email).email;
  const msg = await sendClinicMail(undefined, cs, { owner: { case_id: fam.id }, person_id: him().id, to: [to], subject: 'x', body: 'y' }, []);
  assert.equal(msg.person_id, him().id);
  // 不是这个家庭的人不行
  const other = await one('SELECT id FROM client_people WHERE client_id<>$1 LIMIT 1', [fam.client_id]);
  await assert.rejects(sendClinicMail(undefined, cs, { owner: { case_id: fam.id }, person_id: other.id, to: [to], subject: 'x', body: 'y' }, []));
});

test('打针提醒：开了提醒的人，导入用药后生成；打完取消；关提醒全取消', async () => {
  assert.equal(wechatMode(), 'manual');
  const p = await parseInstruction(cs, { case_id: fam.id }, { text: 'Start Gonal-F 225 IU SC every evening at 8pm for 3 days starting tomorrow.', person_id: her().id });
  assert.equal(p.person_id, her().id);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const day2 = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const items = [{ date: tomorrow, time: '20:00', kind: 'injection', drug: 'Gonal-F', dose: '225 IU' }, { date: day2, time: '20:00', kind: 'injection', drug: 'Gonal-F', dose: '225 IU' }];
  const n = await tx((q) => importParse(q, cs, p.id, items, her().id));
  assert.equal(n, 2);
  const doses = await many('SELECT * FROM med_doses WHERE parse_id=$1 ORDER BY starts_at', [p.id]);
  assert.ok(doses.every((d) => d.person_id === her().id));
  const rems = await many('SELECT * FROM wechat_reminders WHERE dose_id = ANY($1::bigint[]) ORDER BY send_at', [doses.map((d) => d.id)]);
  assert.equal(rems.length, 2, '郑女士开了提醒，每针一条');
  assert.ok(rems.every((r) => r.status === 'pending' && r.person_id === her().id));
  // 提前量：郑女士 90 分钟
  assert.equal(new Date(doses[0].starts_at) - new Date(rems[0].send_at), 90 * 60000);
  assert.match(rems[0].text, /郑女士/);
  assert.match(rems[0].text, /Gonal-F 225 IU/);

  // 工作台 48 小时内能看到
  const due = await dueReminders({ caseId: fam.id, hours: 48 });
  assert.ok(due.some((r) => r.id === rems[0].id));

  // 第一针打完 → 这条取消；撤销 → 又回来
  await tx(async (q) => { await query(`UPDATE med_doses SET status='done' WHERE id=$1`, [doses[0].id], q); await onDoseStatus(q, doses[0].id, 'done'); });
  assert.equal((await one('SELECT status FROM wechat_reminders WHERE id=$1', [rems[0].id])).status, 'cancelled');
  await tx(async (q) => { await query(`UPDATE med_doses SET status='planned' WHERE id=$1`, [doses[0].id], q); await onDoseStatus(q, doses[0].id, 'planned'); });
  assert.equal((await one('SELECT status FROM wechat_reminders WHERE id=$1', [rems[0].id])).status, 'pending');

  // 客服发完点已发；再点一次是 null（已处理）
  assert.equal((await markReminder(rems[1].id, cs, 'sent')).status, 'sent');
  assert.equal(await markReminder(rems[1].id, cs, 'sent'), null);

  // 关掉提醒 → 还没发的取消，已发的不动
  await tx(async (q) => { await query('UPDATE client_people SET remind=false WHERE id=$1', [her().id], q); await syncPersonReminders(q, her().id); });
  const after = await many('SELECT id, status FROM wechat_reminders WHERE dose_id = ANY($1::bigint[]) ORDER BY send_at', [doses.map((d) => d.id)]);
  assert.deepEqual(after.map((r) => r.status), ['cancelled', 'sent']);
  // 再打开 → 补回来
  await tx(async (q) => { await query('UPDATE client_people SET remind=true WHERE id=$1', [her().id], q); await syncPersonReminders(q, her().id); });
  assert.equal((await one('SELECT status FROM wechat_reminders WHERE id=$1', [rems[0].id])).status, 'pending');
});

test('没开提醒的人不生成提醒；提醒文字带美西和北京时间', async () => {
  const p = await parseInstruction(cs, { case_id: fam.id }, { text: 'Semen collection appointment tomorrow 9am.', person_id: him().id });
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await tx((q) => importParse(q, cs, p.id, [{ date: tomorrow, time: '09:00', kind: 'appointment', drug: '取精' }], him().id));
  const d = await one('SELECT * FROM med_doses WHERE parse_id=$1', [p.id]);
  assert.equal(d.person_id, him().id);
  assert.equal((await one('SELECT count(*)::int AS n FROM wechat_reminders WHERE dose_id=$1', [d.id])).n, 0);
  const text = reminderText({ ...d, starts_at: '2026-12-12T17:00:00Z', timezone: 'America/Los_Angeles', kind: 'appointment', drug: '取精' }, { name_zh: '吴先生' });
  assert.match(text, /吴先生/);
  assert.match(text, /12\/12 09:00/);
  assert.match(text, /北京 12\/13 01:00/);
});
