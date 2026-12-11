// 客户端：网站上填信息约会议 → 员工"咨询"里看、转成客户（建客户 + 线索案例）→ 案例上排会议后咨询变"已约会议"；
// 已签约客户在门户里约会议。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-inquiry-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
delete process.env.ZOOM_ACCOUNT_ID;

const express = (await import('express')).default;
const { migrate, one, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { effectivePerms } = await import('../src/auth.js');
const { router: inquiryRoutes, publicRouter } = await import('../src/routes/inquiries.js');
const { router: meetingRoutes } = await import('../src/routes/meetings.js');
const { router: clientRoutes } = await import('../src/routes/clients.js');
const { router: portalRoutes } = await import('../src/routes/portal.js');

let server; let base; let staff;
before(async () => {
  await migrate();
  await seed();
  const admin = await one(`SELECT * FROM users WHERE username='admin'`);
  admin.perms = effectivePerms(admin);
  const cs2 = await one(`SELECT * FROM users WHERE username='cs2'`);
  cs2.perms = effectivePerms(cs2);
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/portal', portalRoutes);
  app.use('/api', publicRouter);
  app.use('/api', (req, _res, next) => { req.user = staff === 'cs2' ? cs2 : admin; next(); }, inquiryRoutes, meetingRoutes, clientRoutes);
  app.use((err, _req, res, _next) => { if (!err.status) console.error('ERR', err); res.status(err.status || 500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = async (method, url, body, { jar, ip } = {}) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(jar?.c ? { cookie: jar.c } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (jar && set) jar.c = set.split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null) };
};
const soon = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const form = (extra = {}) => ({
  services: ['donor_egg_surrogacy'], en_first: 'Mei', en_last: 'Lin', name_zh: '林美', sex: 'F', country: 'CN', languages: ['zh', 'en'],
  email: 'mei.lin@example.test', wechat: 'meilin_wx', about: { age: 38, ivf_before: 'yes', frozen: 'embryos', start: '3m', note: '有两个冻胚胎' },
  meeting: { method: 'wechat', timezone: 'Asia/Shanghai', slots: [soon(30), soon(54)], topic: '捐卵流程' }, ...extra,
});

test('网站咨询：校验（姓名、联系方式、服务、会议时间）、防机器人、限流', async () => {
  const ip = { ip: '203.0.113.10' };
  const before = (await one(`SELECT count(*)::int AS n FROM inquiries`)).n;
  assert.equal((await call('POST', '/api/public/inquiries', form({ en_first: '', name_zh: '' }), ip)).body.error, 'name');
  assert.equal((await call('POST', '/api/public/inquiries', form({ email: '', wechat: '' }), ip)).body.error, 'contact');
  assert.equal((await call('POST', '/api/public/inquiries', form({ email: 'nope' }), ip)).body.error, 'email');
  assert.equal((await call('POST', '/api/public/inquiries', form({ services: ['bogus'] }), ip)).body.error, 'services');
  assert.equal((await call('POST', '/api/public/inquiries', form({ meeting: { method: 'zoom', slots: [] } }), ip)).body.error, 'meeting_time');
  assert.equal((await call('POST', '/api/public/inquiries', form({ meeting: { method: 'zoom', slots: ['2001-01-01T00:00:00Z'] } }), { ip: '203.0.113.11' })).body.error, 'meeting_time', '过去的时间不算');
  const bot = await call('POST', '/api/public/inquiries', form({ website: 'http://spam' }), { ip: '203.0.113.12' });
  assert.equal(bot.status, 200, '机器人假装成功');
  assert.equal((await one(`SELECT count(*)::int AS n FROM inquiries`)).n, before, '机器人和不合格的都没存');
  // 同一个 IP 一小时 5 次（前面已经 5 次）
  assert.equal((await call('POST', '/api/public/inquiries', form(), ip)).status, 429);
});

test('员工：看咨询（没权限的看不到联系方式）→ 转成客户建线索案例 → 排会议后变"已约会议"', async () => {
  const r = await call('POST', '/api/public/inquiries', form(), { ip: '198.51.100.7' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.ref, /^Q-[0-9A-F]{6}$/);

  const list = await call('GET', '/api/inquiries');
  const i = list.body.inquiries.find((x) => x.ref === r.body.ref);
  assert.equal(i.status, 'new');
  assert.deepEqual(i.meeting.slots.length, 2);
  assert.equal(i.email, 'mei.lin@example.test');
  staff = 'cs2';
  const masked = (await call('GET', '/api/inquiries')).body.inquiries.find((x) => x.ref === r.body.ref);
  if (!(await one(`SELECT 'client.contact' = ANY(permissions) AS ok FROM users WHERE username='cs2'`)).ok) assert.equal(masked.email, '***');
  staff = null;

  assert.equal((await call('PATCH', `/api/inquiries/${i.id}`, { status: 'contacted', staff_note: '微信加上了' })).body.status, 'contacted');
  const conv = await call('POST', `/api/inquiries/${i.id}/convert`, {});
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  const c = await one('SELECT c.*, cl.source, cl.name_zh AS family FROM cases c JOIN clients cl ON cl.id=c.client_id WHERE c.id=$1', [conv.body.case_id]);
  assert.deepEqual([c.case_type, c.status, c.source], ['donor_egg_surrogacy', 'Lead', '官网咨询']);
  const p = await one('SELECT * FROM client_people WHERE client_id=$1', [c.client_id]);
  assert.deepEqual([p.name_zh, p.en_first, p.wechat, p.email], ['林美', 'Mei', 'meilin_wx', 'mei.lin@example.test']);
  assert.equal((await call('POST', `/api/inquiries/${i.id}/convert`, {})).status, 409, '不重复建');

  const m = await call('POST', '/api/meetings', { case_id: c.id, topic: '捐卵流程', with_whom: 'client', starts_at: i.meeting.slots[0], timezone: 'Asia/Shanghai', join_url: 'https://meet.example.test/x' });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  const after = await one('SELECT status, meeting_id FROM inquiries WHERE id=$1', [i.id]);
  assert.deepEqual([after.status, after.meeting_id], ['scheduled', m.body.id]);
});

test('客户门户：约会议（要写主题和时间），看到自己的请求和排好的会议', async () => {
  const person = await one(`SELECT p.* FROM client_people p JOIN cases c ON c.client_id=p.client_id ORDER BY p.id LIMIT 1`);
  const inv = await call('POST', `/api/people/${person.id}/invite`);
  const token = inv.body.url.split('/portal/invite/')[1];
  const jar = {};
  assert.equal((await call('POST', `/api/portal/invite/${token}`, { login: 'askmeet', password: 'goodpass123' }, { jar })).status, 200);

  assert.equal((await call('POST', '/api/portal/meeting-request', { method: 'zoom', slots: [soon(40)] }, { jar })).status, 400, '要写想聊什么');
  assert.equal((await call('POST', '/api/portal/meeting-request', { method: 'zoom', topic: 'x' }, { jar })).status, 400, '要选时间');
  const ok = await call('POST', '/api/portal/meeting-request', { method: 'zoom', topic: '看检查结果', timezone: 'America/Los_Angeles', slots: [soon(40)] }, { jar });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const row = await one('SELECT * FROM inquiries WHERE ref=$1', [ok.body.ref]);
  assert.deepEqual([row.source, row.client_id, row.person_id], ['portal', person.client_id, person.id]);
  assert.ok(row.case_id, '挂在客户最新的案例上，客服直接在案例里排');

  const mine = await call('GET', '/api/portal/meetings', null, { jar });
  assert.equal(mine.body.requests[0].ref, ok.body.ref);
  assert.ok(Array.isArray(mine.body.meetings));
  assert.equal((await call('GET', '/api/portal/meetings')).status, 401, '没登录看不到');
});
