// 招募网站 → 美麒麟：签名、建档、状态只往前走、拒绝改 Disqualified
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-recruit-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
process.env.RECRUIT_SYNC_SECRET = 'recruit-test-secret';
process.env.RECRUIT_SITE_URL = 'http://127.0.0.1:1'; // 测试里改成本地假的招募网站
delete process.env.DATABASE_URL;

const express = (await import('express')).default;
const { migrate, one, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { router, signRecruit } = await import('../src/routes/recruit.js');
const { recruitTarget } = await import('../public/js/recruit.js');
const { config } = await import('../src/config.js');
const { queueRecruitPush, flushRecruitOutbox } = await import('../src/domain/recruit-sync.js');
const crypto = await import('node:crypto');
const got = []; // 假招募网站收到的推送

let server, base;
before(async () => {
  await migrate();
  await seed();
  const app = express();
  app.use(['/api/integrations', '/recruit/api/integrations'], express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api', router);
  app.post('/recruit/api/integrations/meqilin/donors', (req, res) => {
    const ts = req.headers['x-recruit-timestamp'];
    const want = 'sha256=' + crypto.createHmac('sha256', 'recruit-test-secret').update(`${ts}.${req.rawBody}`).digest('hex');
    if (req.headers['x-recruit-signature'] !== want) return res.status(401).end();
    got.push(req.body); res.json({ ok: true });
  });
  app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  config.recruit.url = `${base}/recruit`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const push = async (payload, headers) => {
  const body = JSON.stringify(payload);
  const r = await fetch(`${base}/api/integrations/recruit/applications`, { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || signRecruit(body)) }, body });
  return { status: r.status, body: await r.json() };
};
const app = (extra = {}) => ({ id: '7d1c9a40-0000-4000-8000-000000000001', donor_type: 'egg', first_name: 'Test', last_name: 'Applicant',
  email: 'applicant@example.test', phone: '+1 415 555 0100', date_of_birth: '2001-05-04', state: 'CA', zip: '94110', country: 'US',
  education: 'Bachelor', height_in: 66, weight_lb: 130, bmi: 21, status: 'new', ...extra });

test('状态对应：只往前走，拒绝 / 退出改 Disqualified', () => {
  assert.deepEqual(recruitTarget('full_app_submitted', { funnel_stage: 'prescreen', status: 'Lead' }), { funnel_stage: 'application', status: 'Qualified' });
  assert.equal(recruitTarget('screening', { funnel_stage: 'candidate', status: 'Candidate' }), null, '我们这边已经更靠前，不退回');
  assert.equal(recruitTarget('rejected', { funnel_stage: 'interview', status: 'Aspirant' }).status, 'Disqualified');
});

test('招募网站推申请：签名不对拒绝；新预审建档；状态推进；同一个 id 不重复建', async () => {
  assert.equal((await push(app(), { 'x-recruit-timestamp': String(Math.floor(Date.now() / 1000)), 'x-recruit-signature': 'sha256=00' })).status, 401);
  const old = Math.floor(Date.now() / 1000) - 3600;
  assert.equal((await push(app(), signRecruit(JSON.stringify(app()), old))).status, 401, '过期的签名拒绝');

  const r1 = await push(app());
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const [a] = r1.body.results;
  assert.equal(a.created, true);
  assert.match(a.code, /^D-US-\d{8}-\d{3}$/);
  assert.deepEqual([a.funnel_stage, a.status, a.recruit_status], ['prescreen', 'Lead', 'new']);
  const d = await one('SELECT * FROM donors WHERE id=$1', [a.id]);
  assert.equal(d.profile.height_in, 66);
  assert.equal(d.profile.source, '招募网站');
  const idn = await one('SELECT * FROM donor_identities WHERE donor_id=$1', [a.id]);
  assert.equal(idn.first_name, 'Test');
  assert.equal(idn.email, 'applicant@example.test');
  const steps = await one(`SELECT count(*)::int AS n FROM steps WHERE donor_id=$1`, [a.id]);
  assert.ok(steps.n > 0, '建档流程已生成');

  const r2 = await push({ applications: [app({ status: 'screening' })] });
  const [b] = r2.body.results;
  assert.equal(b.id, a.id, '同一条申请不重复建档');
  assert.deepEqual([b.created, b.funnel_stage, b.status, b.recruit_status], [false, 'interview', 'Aspirant', 'screening']);
  const st = await one(`SELECT json_object_agg(step_key, status) AS m FROM steps WHERE donor_id=$1 AND step_key IN ('prescreen','application','interview')`, [a.id]);
  assert.deepEqual(st.m, { prescreen: 'done', application: 'done', interview: 'todo' }, '招募网站上做完的预审、完整申请这边也勾上');

  const r3 = await push(app({ status: 'withdrawn' }));
  assert.equal(r3.body.results[0].status, 'Disqualified');
  const bad = await push(app({ id: 'x2', status: 'bogus' }));
  assert.match(bad.body.results[0].error, /不认识的状态/);
});

test('美麒麟 → 招募网站：状态变了推回去（签名），只推从招募网站来的；推不出去会重试', async () => {
  const d = await one(`SELECT id, code FROM donors WHERE recruit_application_id IS NOT NULL ORDER BY id LIMIT 1`);
  await one(`UPDATE donors SET status='Candidate' WHERE id=$1 RETURNING id`, [d.id]);
  await queueRecruitPush(null, d.id);
  await flushRecruitOutbox();
  const p = got.at(-1);
  assert.equal(p.meqilin_code, d.code);
  assert.equal(p.recruit_status, 'active');
  const plain = await one(`SELECT id FROM donors WHERE recruit_application_id IS NULL LIMIT 1`);
  const before = got.length;
  await queueRecruitPush(null, plain.id); await flushRecruitOutbox();
  assert.equal(got.length, before, '不是招募网站来的不推');
  config.recruit.url = 'http://127.0.0.1:1/x';
  await queueRecruitPush(null, d.id); await flushRecruitOutbox();
  const row = await one('SELECT * FROM recruit_outbox ORDER BY id DESC LIMIT 1');
  assert.equal(row.sent_at, null);
  assert.ok(row.last_error && row.attempts === 1, '记下失败，等着重试');
});

test('捐献者档案上"在招募后台打开"：接了招募网站时是直接登录的地址', async () => {
  const { loadUser, detectPortal, requireUser } = await import('../src/auth.js');
  const { router: authRoutes } = await import('../src/routes/auth.js');
  const { router: donorRoutes } = await import('../src/routes/donors.js');
  const staffApp = express();
  staffApp.use(express.json());
  staffApp.use(detectPortal, loadUser);
  staffApp.use('/api', authRoutes, router);
  staffApp.use('/api', requireUser, donorRoutes);
  const srv = await new Promise((r) => { const s = staffApp.listen(0, () => r(s)); });
  const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    const login = await fetch(`${b}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'meqilin2026' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const d = await one(`SELECT id, recruit_application_id FROM donors WHERE recruit_application_id=$1`, [app().id]);
    const get = async (u) => (await fetch(`${b}${u}`, { headers: { cookie, 'x-portal': 'donor' } })).json();
    config.recruit.url = 'https://donor.meiqilin.test';
    assert.equal((await get(`/api/donors/${d.id}`)).recruit.url, `/api/integrations/recruit/sso-out?to=${encodeURIComponent(`/admin/applications/${d.recruit_application_id}`)}`);
    assert.equal((await get('/api/me')).links.recruit, true);
    // 点了：带票据跳到招募网站
    const r = await fetch(`${b}/api/integrations/recruit/sso-out?to=/admin`, { headers: { cookie }, redirect: 'manual' });
    assert.match(r.headers.get('location'), /^https:\/\/donor\.meiqilin\.test\/auth\/meqilin\?ticket=/);
    config.recruit.url = '';
    assert.equal((await get(`/api/donors/${d.id}`)).recruit.url, null);
    assert.equal((await get('/api/me')).links.recruit, false);
  } finally { srv.close(); }
});
