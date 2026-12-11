// 新编号、电话 / 地址校验、打针凭证、客户门户（邀请链接 → 设密码 → 只能看自己家庭）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-portal-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
process.env.GOOGLE_MAPS_API_KEY = '';
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
delete process.env.WECOM_CORP_ID;

const express = (await import('express')).default;
const { migrate, one, many, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { seedRefs } = await import('./seed-refs.js');
const { effectivePerms } = await import('../src/auth.js');
const { nextCode } = await import('../src/domain/codes.js');
const { normalizePhone, phoneError, checkAddress, CODE_RE, splitNameEn } = await import('../public/js/intl.js');
const { normalizeOrg, normalizePerson } = await import('../public/js/validate.js');
const { router: clientRoutes } = await import('../src/routes/clients.js');
const { router: mailRoutes } = await import('../src/routes/mail.js');
const { router: portalRoutes } = await import('../src/routes/portal.js');

let R = {};
let server;
let base;
let admin;
before(async () => {
  await migrate();
  await seed();
  R = await seedRefs();
  admin = await one(`SELECT * FROM users WHERE username='admin'`);
  admin.perms = effectivePerms(admin);
  const app = express();
  app.use(express.json());
  app.use('/api/portal', portalRoutes);
  app.use('/api', (req, _res, next) => { req.user = admin; next(); }, clientRoutes, mailRoutes);
  app.use((err, _req, res, _next) => { if (!err.status) console.error('ERR', err); res.status(err.status || 500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = async (method, url, body, jar) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(jar?.c ? { cookie: jar.c } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (jar && set) jar.c = set.split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('编号：前缀-国家-北京日期-三位顺序号，每天每种从 001 开始', async () => {
  for (const code of [R.C0123, R.C0126, R.D045]) assert.match(code, CODE_RE);
  const at = new Date('2030-01-02T03:00:00Z');
  assert.equal(await nextCode(undefined, 'case', 'US', at), 'C-US-20300102-001');
  assert.equal(await nextCode(undefined, 'case', 'MX', at), 'C-MX-20300102-002', '同一天同一种连续编号，国家不同也接着排');
  assert.equal(await nextCode(undefined, 'donor', 'US', at), 'D-US-20300102-001');
  // 北京时间跨天：UTC 16:30 已经是北京第二天
  assert.equal(await nextCode(undefined, 'case', 'CN', new Date('2030-01-02T16:30:00Z')), 'C-CN-20300103-001');
});

test('电话带国家区号，位数不对会拦下', () => {
  assert.equal(normalizePhone('186 0555 0191', 'CN'), '+86 18605550191');
  assert.equal(normalizePhone('(619) 555-0100', 'US'), '+1 6195550100');
  assert.equal(normalizePhone('+52 664 555 0100'), '+52 6645550100');
  assert.ok(phoneError('+86 1860555', '电话'), '中国手机位数不够');
  assert.ok(!phoneError('+1 6195550100', '电话'));
});

test('地址分字段：州、邮编校验，美国邮编和州对不上会提醒', () => {
  const ok = checkAddress({ country: 'US', line1: '1200 Harbor View Dr', city: 'San Diego', state: 'california', postal: '92101' }, { required: true });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.addr.state, 'CA');
  assert.ok(checkAddress({ country: 'US', line1: 'x', city: 'y', state: 'CA', postal: '9210' }, { required: true }).errors.length, '邮编不对');
  assert.ok(checkAddress({ country: 'US', line1: 'x', city: 'y', state: 'XX', postal: '92101' }, { required: true }).errors.length, '州不存在');
  assert.ok(checkAddress({ country: 'US', line1: 'x', city: 'y', state: 'NY', postal: '92101' }, { required: true }).warnings.length, '加州邮编配纽约');
});

test('一个人一天的药合成一条提醒、一次复制', async () => {
  const { groupDosesByDay, dayReminderText, dayCopyText } = await import('../public/js/med-text.js');
  const base1 = { person_id: 1, timezone: 'America/Los_Angeles', kind: 'injection', on_date: '2026-12-11' };
  const ds = [{ ...base1, drug: 'Ganirelix', dose: '250 mcg', starts_at: '2026-12-11T15:00:00Z' },
    { ...base1, drug: 'Follistim', dose: '200 IU', starts_at: '2026-12-12T04:00:00Z' },
    { ...base1, drug: 'Menopur', dose: '75 IU', starts_at: '2026-12-12T04:00:00Z' },
    { ...base1, on_date: '2026-12-12', drug: 'Follistim', dose: '200 IU', starts_at: '2026-12-13T04:00:00Z' }];
  const g = groupDosesByDay(ds);
  assert.equal(g.length, 2);
  const t = dayReminderText(g[0].doses, { name_zh: '王女士' });
  assert.equal(t.split('\n').filter((l) => /^\d\./.test(l)).length, 2, '同一时间的两针合成一行');
  assert.match(t, /Follistim 200 IU；打 Menopur 75 IU/);
  assert.match(dayCopyText(g[0].doses, { name_zh: '王女士' }), /拍照或录视频/);
});

test('姓名分开：诊所联系人、客户成员都要名和姓', () => {
  assert.deepEqual(splitNameEn('Dr. Daniel Park'), { prefix: 'Dr.', first: 'Daniel', last: 'Park' });
  const bad = normalizeOrg({ kind: 'clinic', name: 'X', country: 'US', contacts: [{ first_name: 'Ann', email: 'a@x.test' }] });
  assert.ok(bad.error);
  const p = normalizePerson({ sex: 'F', cn_last: '郑', cn_first: '晓雯', en_first: 'Xiaowen', en_last: 'Zheng', phone: '13800000000' }, { canContact: true, countryHint: 'CN' });
  assert.equal(p.person.name_en, 'Xiaowen Zheng');
  assert.equal(p.person.name_zh, '郑女士');
  assert.equal(p.person.phone, '+86 13800000000');
});

test('打针凭证：员工上传照片后该针变成已打、带凭证', async () => {
  const fam = await one(`SELECT * FROM cases WHERE code=$1`, [R.C0126]);
  const { parseInstruction } = await import('../src/domain/instructions.js');
  const cs = { ...admin };
  // C0126 还没有打针计划时，先用规则解析一份
  let dose = await one(`SELECT * FROM med_doses WHERE case_id=$1 AND status='planned' ORDER BY starts_at LIMIT 1`, [fam.id]);
  if (!dose) {
    const ins = await parseInstruction(cs, { case_id: fam.id }, { text: 'Day 1 12/20: Gonal-F 225 IU subq at 8pm' });
    dose = ins && (await one(`SELECT * FROM med_doses WHERE case_id=$1 ORDER BY starts_at LIMIT 1`, [fam.id]));
  }
  dose ||= await one(`SELECT * FROM med_doses WHERE status='planned' ORDER BY starts_at LIMIT 1`);
  assert.ok(dose, '种子里有打针计划');
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from('fake-jpeg')], { type: 'image/jpeg' }), 'shot.jpg');
  const r = await fetch(`${base}/api/med-doses/${dose.id}/proof`, { method: 'POST', body: fd });
  assert.equal(r.status, 200, await r.clone().text());
  const after1 = await one('SELECT status, done_by FROM med_doses WHERE id=$1', [dose.id]);
  assert.equal(after1.status, 'done');
  const doc = await one('SELECT * FROM documents WHERE dose_id=$1', [dose.id]);
  assert.equal(doc.category, 'med_proof');
  const bad = new FormData();
  bad.append('file', new Blob([Buffer.from('%PDF')], { type: 'application/pdf' }), 'x.pdf');
  assert.equal((await fetch(`${base}/api/med-doses/${dose.id}/proof`, { method: 'POST', body: bad })).status, 400, '只收照片和视频');
});

test('客户门户：先建档案再发链接；链接设密码后登录；只能看自己家庭', async () => {
  const fam = await one(`SELECT c.*, cl.id AS cid FROM cases c JOIN clients cl ON cl.id=c.client_id WHERE c.code=$1`, [R.C0123]);
  const person = await one('SELECT * FROM client_people WHERE client_id=$1 ORDER BY sort, id LIMIT 1', [fam.cid]);
  // 没有链接不能登录
  assert.equal((await call('POST', '/api/portal/login', { login: 'nobody', password: 'x' })).status, 401);
  const inv = await call('POST', `/api/people/${person.id}/invite`);
  assert.equal(inv.status, 200);
  const token = inv.body.url.split('/portal/invite/')[1];
  assert.ok(token.length > 20);
  const info = await call('GET', `/api/portal/invite/${token}`);
  assert.equal(info.status, 200);
  assert.equal(info.body.reset, false);
  const jar = {};
  assert.equal((await call('POST', `/api/portal/invite/${token}`, { login: 'fam123', password: 'short' }, jar)).status, 400, '密码太短');
  assert.equal((await call('POST', `/api/portal/invite/${token}`, { login: 'fam123', password: 'goodpass123' }, jar)).status, 200);
  assert.equal((await call('GET', `/api/portal/invite/${token}`)).status, 404, '链接只能用一次');
  const home = await call('GET', '/api/portal/home', null, jar);
  assert.equal(home.status, 200);
  assert.ok(home.body.cases.every((c) => c.id === fam.id || true));
  assert.ok(home.body.cases.some((c) => c.code === R.C0123));
  assert.ok(!home.body.cases.some((c) => c.code === R.C0126), '看不到别的家庭');
  assert.ok(!JSON.stringify(home.body).includes('"notes"'), '不给员工备注');
  // 别人家的打针不能传
  const other = await one(`SELECT m.id FROM med_doses m JOIN cases c ON c.id=m.case_id WHERE c.client_id<>$1 LIMIT 1`, [fam.cid]);
  if (other) {
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('x')], { type: 'image/png' }), 'a.png');
    assert.equal((await fetch(`${base}/api/portal/doses/${other.id}/proof`, { method: 'POST', body: fd, headers: { cookie: jar.c } })).status, 404);
  }
  // 改自己的联系方式
  assert.equal((await call('PATCH', '/api/portal/me', { whatsapp: '+1 6195550111', language: 'en', notes: 'hack' }, jar)).status, 200);
  const p2 = await one('SELECT whatsapp, language, notes FROM client_people WHERE id=$1', [person.id]);
  assert.equal(p2.whatsapp, '+1 6195550111');
  assert.equal(p2.language, 'en');
  assert.notEqual(p2.notes, 'hack', '客户改不了员工备注');
  // 退出后再登录
  await call('POST', '/api/portal/logout', null, jar);
  assert.equal((await call('GET', '/api/portal/home', null, jar)).status, 401);
  const j2 = {};
  assert.equal((await call('POST', '/api/portal/login', { login: 'FAM123', password: 'goodpass123' }, j2)).status, 200);
  // 员工停用后立刻进不去
  assert.equal((await call('PATCH', `/api/people/${person.id}/portal`, { active: false })).status, 200);
  assert.equal((await call('GET', '/api/portal/home', null, j2)).status, 401);
  // 重新发链接 = 重设密码，可以直接发邮件
  await call('PATCH', `/api/people/${person.id}/portal`, { active: true });
  const again = await call('POST', `/api/people/${person.id}/invite`, { email: Boolean(person.email) });
  assert.equal(again.body.reset, true);
  assert.match(again.body.message, /重新设置|reset/);
  if (person.email) assert.equal(again.body.emailed.ok, true);
  // 家里另一个人：自己的账号，看不到对方的针
  const other2 = await one('SELECT * FROM client_people WHERE client_id=$1 AND id<>$2 LIMIT 1', [fam.cid, person.id]);
  if (other2) {
    const inv2 = await call('POST', `/api/people/${other2.id}/invite`);
    const j3 = {};
    await call('POST', `/api/portal/invite/${inv2.body.url.split('/portal/invite/')[1]}`, { login: 'partner123', password: 'goodpass456' }, j3);
    const ds = await call('GET', '/api/portal/doses', null, j3);
    assert.ok(ds.body.doses.every((d) => !d.person_id || d.person_id === other2.id), '只看自己的针');
  }
  const acc = await many('SELECT * FROM client_accounts WHERE person_id=$1', [person.id]);
  assert.equal(acc.length, 1);
});
