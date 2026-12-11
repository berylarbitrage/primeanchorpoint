// 招募网站全流程：预审 → 决定 → 建账号 → 完整申请 → 提交 → 批准；推给（假的）美麒麟；美麒麟推回来；权限；删除
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruit-flow-'));
process.env.DATA_DIR = dir;
process.env.MEQILIN_SYNC_SECRET = 'shared-test-secret';
process.env.MEQILIN_URL = 'http://127.0.0.1:1'; // before() 里换成本地假的美麒麟
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;

const express = (await import('express')).default;
const { migrate, one, many, close } = await import('../src/db/index.js');
const { seed, sampleSection } = await import('../src/db/seed.js');
const { createApp } = await import('../server.js');
const { config } = await import('../src/config.js');
const { sign, flushSync, fromMeqilinTarget } = await import('../src/domain/sync.js');
const { resetRateLimits, passwordProblem } = await import('../src/auth.js');
const { SECTIONS } = await import('../public/js/full-app.js');
const { client, prescreen, applyForm, verifyEmail } = await import('./helpers.js');

const got = []; // 假美麒麟收到的
let fail = false;
let server, fake, base;
before(async () => {
  await migrate();
  await seed();
  const m = express();
  m.post('/api/integrations/recruit/applications', express.json({ verify: (req, _r, buf) => { req.rawBody = buf; } }), (req, res) => {
    const ts = req.headers['x-recruit-timestamp'];
    const want = `sha256=${crypto.createHmac('sha256', 'shared-test-secret').update(`${ts}.${req.rawBody}`).digest('hex')}`;
    if (req.headers['x-recruit-signature'] !== want) return res.status(401).json({ error: 'bad sig' });
    if (fail) return res.status(503).json({ error: 'down' });
    got.push(req.body);
    res.json({ results: [{ recruit_id: req.body.id, id: 77, code: 'E-US-0077', status: 'Lead', created: got.length === 1 }] });
  });
  await new Promise((r) => { fake = m.listen(0, r); });
  config.meqilin.url = `http://127.0.0.1:${fake.address().port}`;
  await new Promise((r) => { server = createApp().listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); fake?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => resetRateLimits());
const settle = async () => { await new Promise((r) => setTimeout(r, 60)); await flushSync(); };

test('密码规则', () => {
  assert.match(passwordProblem('short1', 'a@b.c'), /10/);
  assert.match(passwordProblem('onlyletterslong', 'a@b.c'), /number/);
  assert.match(passwordProblem('tess.walker2026', 'tess.walker@example.com'), /email/);
  assert.equal(passwordProblem('sunshine-2026', 'tess.walker@example.com'), null);
});

test('同步状态只往前走；拒绝 / 退出随时可以；关了的不被重开', () => {
  assert.equal(fromMeqilinTarget('screening', 'active'), 'active');
  assert.equal(fromMeqilinTarget('active', 'screening'), null);
  assert.equal(fromMeqilinTarget('matched', 'rejected'), 'rejected');
  assert.equal(fromMeqilinTarget('rejected', 'active'), null);
  assert.equal(fromMeqilinTarget('active', 'bogus'), null);
});

let publicId;
test('预审：要验证邮箱、3–5 张照片、18 岁以上；不符合标准也收；24 小时内同一邮箱不能重复交；推给美麒麟', async () => {
  const c = client(base);
  let r = await c.post('/apply', applyForm(prescreen()));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /verify/i);
  await verifyEmail(c, 'tess.walker@example.com');
  r = await c.post('/apply', applyForm(prescreen(), 2));
  assert.match(r.body.error, /3 to 5/);
  r = await c.post('/apply', applyForm(prescreen({ date_of_birth: '2012-01-01' })));
  assert.match(r.body.error, /18/);
  r = await c.post('/apply', applyForm(prescreen({ weight_lb: 190 }))); // BMI 30.7：不符合，但照收
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.eligible, false);
  publicId = r.body.public_id;
  const app = await one('SELECT * FROM applications WHERE public_id=$1', [publicId]);
  assert.deepEqual(app.fail_reasons, ['bmi']);
  assert.equal(app.phone, '+1 619 555 0142');
  assert.equal((await many('SELECT id FROM files WHERE application_id=$1', [app.id])).length, 3);
  r = await c.post('/apply', applyForm(prescreen()));
  assert.equal(r.status, 409);
  // 机器人填了隐藏栏：装作成功，什么都不存
  r = await c.post('/apply', applyForm(prescreen({ email: 'bot@example.com', website: 'spam' })));
  assert.equal(r.body.public_id, 'thanks');
  await settle();
  const pushed = got.find((g) => g.id === publicId);
  assert.ok(pushed, '推给了美麒麟');
  assert.equal(pushed.country, 'US');
  assert.equal(pushed.status, 'new');
  assert.equal((await one('SELECT meqilin_code FROM applications WHERE public_id=$1', [publicId])).meqilin_code, 'E-US-0077');
  const conf = await one(`SELECT subject FROM emails WHERE kind='confirmation' ORDER BY id DESC LIMIT 1`);
  assert.match(conf.subject, /received your application/);
});

test('只读角色不能做决定；第一条消息把"新预审"改成"已联系"', async () => {
  const v = client(base);
  await v.post('/login', { email: 'viewer@meqilin.example', password: 'meqilin-demo-2026' });
  assert.equal((await v.get(`/admin/applications/${publicId}`)).status, 200);
  assert.equal((await v.post(`/admin/applications/${publicId}/decision`, { kind: 'next_step' })).status, 403);
  assert.equal((await v.get('/admin/export.csv')).status, 403);
  const a = client(base);
  await a.post('/login', { email: 'coord@meqilin.example', password: 'meqilin-demo-2026' });
  const fd = new FormData();
  fd.append('subject', 'Hello {firstName}');
  fd.append('body', 'Hi {firstName}, can we chat?');
  const r = await a.post(`/admin/applications/${publicId}/messages`, fd);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.message.subject, 'Hello Tess');
  assert.equal((await one('SELECT status FROM applications WHERE public_id=$1', [publicId])).status, 'contacted');
});

test('进入下一步 → 建账号 → 完整申请（自动保存、检查、条件题）→ 签名 → 提交 → 批准，每一步都推给美麒麟', async () => {
  const admin = client(base);
  await admin.post('/login', { email: 'admin@meqilin.example', password: 'meqilin-demo-2026' });
  let r = await admin.post(`/admin/applications/${publicId}/decision`, { kind: 'next_step' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'full_app_pending');
  const token = new URL(r.body.link).searchParams.get('t');
  assert.equal((await admin.post(`/admin/applications/${publicId}/decision`, { kind: 'screening' })).status, 409, '现在不能批准');

  const me = client(base);
  assert.equal((await me.get('/portal')).status, 401);
  assert.equal((await me.get(`/setup/${token}`)).body.email, 'tess.walker@example.com');
  assert.equal((await me.post(`/setup/${token}`, { password: 'short' })).status, 400);
  r = await me.post(`/setup/${token}`, { password: 'sunshine-2026' });
  assert.equal(r.body.next, '/portal');
  assert.equal((await me.get(`/setup/${token}`)).status, 404, '链接只能用一次');
  assert.equal((await me.get('/admin/applications')).status, 403, '申请人进不了后台');

  r = await me.get('/portal');
  assert.equal(r.body.application.status, 'full_app_pending');
  assert.equal(r.body.progress.done, 1, '预审照片已经算进去了');

  // 自动保存不检查；"完成"检查必填
  r = await me.put('/portal/sections/medical', { answers: { medications: 'yes' } });
  assert.equal(r.status, 200);
  r = await me.post('/portal/sections/medical/complete', { answers: { medications: 'yes' } });
  assert.equal(r.status, 422);
  assert.ok(r.body.detail.medications_details, '选了"是"要说明');
  assert.equal((await me.post('/portal/submit')).status, 409);

  for (const s of SECTIONS) {
    r = await me.post(`/portal/sections/${s.k}/complete`, { answers: sampleSection(s.k, 'egg', 2) });
    assert.equal(r.status, 200, `${s.k}: ${JSON.stringify(r.body)}`);
  }
  // 精子相关的题不会存进卵子申请人的答案
  r = await me.put('/portal/sections/reproductive', { answers: { ...sampleSection('reproductive', 'egg', 2), vasectomy: 'yes' } });
  assert.equal((await one(`SELECT sections->'reproductive'->>'vasectomy' AS v FROM full_applications f JOIN applications a ON a.id=f.application_id WHERE a.public_id=$1`, [publicId])).v, null);

  assert.equal((await me.post('/portal/sign', { signed_name: 'Tess', disclosure: true, certify: true })).status, 400);
  assert.equal((await me.post('/portal/sign', { signed_name: 'Tess Walker', disclosure: true, certify: true })).status, 200);
  const before = got.length;
  r = await me.post('/portal/submit');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await me.put('/portal/sections/personal', { answers: {} })).status, 409, '交了以后锁定');
  await settle();
  const last = got.slice(before).at(-1);
  assert.equal(last.status, 'full_app_submitted');
  assert.ok(last.profile.eyes && last.profile.hair, `完整申请的资料也推了：${JSON.stringify(last.profile)}`);
  assert.ok(await one(`SELECT 1 FROM emails WHERE kind='team' AND subject LIKE '%Tess%'`), '团队收到通知');

  // 申请人发消息 → 后台未读
  const fd = new FormData();
  fd.append('body', 'Submitted! Anything else you need?');
  fd.append('files', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'note.pdf');
  assert.equal((await me.post('/portal/messages', fd)).status, 200);
  r = await admin.get('/admin/applications?stage=review');
  const row = r.body.rows.find((x) => x.public_id === publicId);
  assert.equal(row.unread, 1);
  assert.equal(r.body.stages.find((s) => s.id === 'review').n >= 1, true);

  r = await admin.post(`/admin/applications/${publicId}/decision`, { kind: 'screening' });
  assert.equal(r.body.status, 'screening');
  await settle();
  assert.equal(got.at(-1).status, 'screening');
});

test('美麒麟推回来：签名不对 401；状态往前走、不再推回去；老状态不退回', async () => {
  const send = async (payload, headers) => {
    const body = JSON.stringify(payload);
    const r = await fetch(`${base}/api/integrations/meqilin/donors`, { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || sign(body)) }, body });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await send({ recruit_application_id: publicId, recruit_status: 'active' }, sign('{}'))).status, 401);
  const before = got.length;
  let r = await send({ recruit_application_id: publicId, meqilin_code: 'E-US-0077', meqilin_status: 'Candidate', recruit_status: 'active' });
  assert.deepEqual(r.body.results[0], { recruit_application_id: publicId, status: 'active', changed: true });
  r = await send({ recruit_application_id: publicId, meqilin_status: 'Aspirant', recruit_status: 'screening' });
  assert.equal(r.body.results[0].status, 'active', '不退回');
  await settle();
  assert.equal(got.length, before, '美麒麟推来的改动不再推回去');
  const a = await one('SELECT status, meqilin_status FROM applications WHERE public_id=$1', [publicId]);
  assert.deepEqual(a, { status: 'active', meqilin_status: 'Aspirant' });
  r = await send({ recruit_application_id: 'nope', recruit_status: 'active' });
  assert.equal(r.body.results[0].error, 'unknown application');
});

test('美麒麟连不上：留在发件箱，恢复后补发', async () => {
  const admin = client(base);
  await admin.post('/login', { email: 'admin@meqilin.example', password: 'meqilin-demo-2026' });
  fail = true;
  await admin.patch(`/admin/applications/${publicId}/status`, { status: 'matched' });
  await settle();
  let row = await one(`SELECT * FROM sync_outbox o JOIN applications a ON a.id=o.application_id WHERE a.public_id=$1 AND o.sent_at IS NULL`, [publicId]);
  assert.match(row.last_error, /down/);
  fail = false;
  const r = await admin.post(`/admin/applications/${publicId}/sync`);
  assert.equal(r.body.pending, 0);
  assert.equal(got.at(-1).status, 'matched');
});

test('推荐码、联系表单、导出 CSV、团队邀请、删除申请人数据', async () => {
  const c = client(base);
  await verifyEmail(c, 'friend@example.com', 'refer');
  let r = await c.post('/refer', { name: 'Fran Friend', email: 'friend@example.com' });
  assert.match(r.body.code, /^[A-Z0-9]{8}$/);
  const code = r.body.code;
  assert.equal((await c.get(`/ref/${code}`)).body.first_name, 'Fran');
  await verifyEmail(c, 'new.person@example.com');
  r = await c.post('/apply', applyForm(prescreen({ email: 'new.person@example.com', first_name: 'Nia', ref: code })));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const nia = r.body.public_id;

  await verifyEmail(c, 'q@example.com', 'contact');
  assert.equal((await c.post('/contact', { name: 'Q', email: 'q@example.com', topic: 'Other', message: 'Hello there' })).status, 200);

  const owner = client(base);
  await owner.post('/login', { email: 'owner@meqilin.example', password: 'meqilin-demo-2026' });
  r = await owner.get('/admin/referrals');
  assert.equal(r.body.rows.find((x) => x.code === code).referred, 1);
  r = await owner.get('/admin/export.csv');
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.ok(r.body.includes('new.person@example.com'));
  assert.ok(!r.body.includes('medications'), 'CSV 不含病史');

  r = await owner.post('/admin/team', { email: 'new.coord@meqilin.example', role: 'coordinator', first_name: 'Cara' });
  assert.ok(r.body.link);
  const coordAdmin = client(base);
  await coordAdmin.post('/login', { email: 'admin@meqilin.example', password: 'meqilin-demo-2026' });
  assert.equal((await coordAdmin.post('/admin/team', { email: 'x@meqilin.example', role: 'admin' })).status, 403, '管理员不能加管理员');

  assert.equal((await owner.del(`/admin/applications/${nia}`, { confirm: 'nope' })).status, 400);
  assert.equal((await owner.del(`/admin/applications/${nia}`, { confirm: 'DELETE' })).status, 200);
  assert.equal(await one('SELECT 1 FROM applications WHERE public_id=$1', [nia]), null);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='delete_applicant'`));
});

test('文件：申请人只能看自己的，团队都能看，没登录看不了', async () => {
  const f = await one(`SELECT f.id FROM files f JOIN applications a ON a.id=f.application_id WHERE a.public_id=$1 LIMIT 1`, [publicId]);
  const other = await one(`SELECT f.id FROM files f JOIN applications a ON a.id=f.application_id WHERE a.public_id='DEMO0001' LIMIT 1`);
  const me = client(base);
  await me.post('/login', { email: 'tess.walker@example.com', password: 'sunshine-2026' });
  assert.equal((await me.get(`/files/${f.id}`)).status, 200);
  assert.equal((await me.get(`/files/${other.id}`)).status, 404);
  assert.equal((await client(base).get(`/files/${f.id}`)).status, 401);
});

test('捐精者完整申请里问开放身份，推给美麒麟时转成中文；捐卵者没有这一题', async () => {
  const { SECTIONS, fieldsFor, meqilinProfile } = await import('../public/js/full-app.js');
  const repro = SECTIONS.find((s) => s.k === 'reproductive');
  assert.ok(fieldsFor(repro, 'sperm', {}).some((f) => f.k === 'open_identity'));
  assert.ok(!fieldsFor(repro, 'egg', {}).some((f) => f.k === 'open_identity'));
  assert.equal(meqilinProfile({ donor_type: 'sperm' }, { sections: { reproductive: { open_identity: 'Not sure yet' } } }).open_id, '还没决定');
  assert.equal(meqilinProfile({ donor_type: 'egg' }, { sections: { reproductive: { open_identity: 'Yes' } } }).open_id, undefined);
});
