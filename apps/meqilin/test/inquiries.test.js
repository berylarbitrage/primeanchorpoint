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
const { router: casesRoutes } = await import('../src/routes/cases.js');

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
  app.use('/api', (req, _res, next) => { req.user = staff === 'cs2' ? cs2 : admin; next(); }, inquiryRoutes, meetingRoutes, clientRoutes, casesRoutes);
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

test('选顾问时段：只能选空着的；选走后别人看不到；状态链接能看、改时间、取消；确认邮件带链接', async () => {
  const s = await call('GET', '/api/public/slots');
  assert.equal(s.status, 200);
  assert.ok(s.body.slots.length > 10);
  const [a, b, c] = [s.body.slots[3], s.body.slots[4], s.body.slots[5]];
  assert.equal((await call('POST', '/api/public/inquiries', form({ meeting: { method: 'zoom', timezone: 'America/Los_Angeles', slot_at: '2099-01-01T00:00:00Z' } }), { ip: '198.51.100.30' })).body.error, 'slot_taken');
  const r = await call('POST', '/api/public/inquiries', form({ lang: 'en', meeting: { method: 'zoom', timezone: 'America/Los_Angeles', slot_at: a } }), { ip: '198.51.100.31' });
  assert.equal(r.status, 200);
  assert.match(r.body.token, /^[0-9a-f]{32}$/);
  assert.equal(r.body.slot_at, a);
  // 同一时段别人约不到
  assert.ok(!(await call('GET', '/api/public/slots')).body.slots.includes(a));
  const dup = await call('POST', '/api/public/inquiries', form({ meeting: { method: 'zoom', timezone: 'Asia/Shanghai', slot_at: a } }), { ip: '198.51.100.32' });
  assert.equal(dup.status, 409);
  // 数据库只存哈希
  const row = await one('SELECT * FROM inquiries WHERE ref=$1', [r.body.ref]);
  assert.notEqual(row.token_hash, r.body.token);
  assert.equal(row.lang, 'en');
  // 确认邮件（outbox）按访客语言，带状态链接
  const out = fs.readdirSync(path.join(dir, 'outbox')).map((f) => fs.readFileSync(path.join(dir, 'outbox', f), 'utf8')).join('\n');
  assert.ok(out.includes(`/consult/s/${r.body.token}`));
  assert.ok(out.includes('Hello Mei,'));
  // 状态页
  const st = await call('GET', `/api/public/inquiries/s/${r.body.token}`);
  assert.equal(st.body.ref, r.body.ref);
  assert.equal(st.body.can_change, true);
  assert.equal(st.body.email, undefined);
  assert.equal((await call('GET', '/api/public/inquiries/s/0123456789abcdef0123456789abcdef')).status, 404);
  // 改时间：不能改到别人占的；改了以后原时段放出来
  const other = await call('POST', '/api/public/inquiries', form({ meeting: { method: 'phone', timezone: 'Asia/Shanghai', slot_at: c } }), { ip: '198.51.100.33' });
  assert.equal((await call('POST', `/api/public/inquiries/s/${r.body.token}/reschedule`, { slot_at: c })).status, 409);
  const mv = await call('POST', `/api/public/inquiries/s/${r.body.token}/reschedule`, { slot_at: b });
  assert.equal(mv.body.slot_at, new Date(b).toISOString());
  assert.ok((await call('GET', '/api/public/slots')).body.slots.includes(a));
  // 取消
  const cx = await call('POST', `/api/public/inquiries/s/${other.body.token}/cancel`);
  assert.equal(cx.body.cancelled, true);
  assert.equal(cx.body.can_change, false);
  assert.ok((await call('GET', '/api/public/slots')).body.slots.includes(c));
  // 员工转客户时按选的时段排会议 → 咨询"已约会议"，状态页显示会议、不能再自己改
  staff = 'admin';
  const id = row.id;
  const conv = await call('POST', `/api/inquiries/${id}/convert`, { schedule: true });
  assert.ok(conv.body.meeting_id);
  const after = await call('GET', `/api/public/inquiries/s/${r.body.token}`);
  assert.equal(after.body.status, 'scheduled');
  assert.equal(after.body.scheduled.starts_at && new Date(after.body.scheduled.starts_at).toISOString(), new Date(b).toISOString());
  assert.equal(after.body.can_change, false);
  assert.equal((await call('POST', `/api/public/inquiries/s/${r.body.token}/cancel`)).status, 409);
  // 排好的会议也占着时段
  assert.ok(!(await call('GET', '/api/public/slots')).body.slots.includes(new Date(b).toISOString()));
  // 员工列表里看不到 token 哈希
  const list = await call('GET', '/api/inquiries');
  assert.ok(list.body.inquiries.every((i) => !('token_hash' in i)));
  assert.ok((await call('GET', '/api/inquiries/count')).body.new >= 1);
});

test('捐卵者库不公开：公开网站只给人数；客户登录后才能看、收藏、比较、请顾问介绍', async () => {
  assert.equal((await call('GET', '/api/public/profiles')).status, 404, '公开接口已经去掉');
  const site = await call('GET', '/api/public/site');
  assert.ok(site.body.clinics.length >= 2);
  assert.ok(site.body.clinics.every((c) => Object.keys(c).join() === 'city,country'));
  assert.ok(site.body.donors >= 4, '只给上架的人数');
  assert.equal((await call('GET', '/api/portal/donors')).status, 401, '没登录看不到');

  const person = await one(`SELECT p.* FROM client_people p ORDER BY p.id DESC LIMIT 1`);
  const inv = await call('POST', `/api/people/${person.id}/invite`);
  const jar = {};
  assert.equal((await call('POST', `/api/portal/invite/${inv.body.url.split('/portal/invite/')[1]}`, { login: 'libview', password: 'goodpass123' }, { jar })).status, 200);
  const r = await call('GET', '/api/portal/donors', null, { jar });
  assert.equal(r.status, 200);
  assert.ok(r.body.length >= 4);
  const allowed = ['age', 'height_cm', 'weight_kg', 'bmi', 'blood', 'ethnicity', 'eyes', 'hair', 'education', 'amh', 'afc', 'motility', 'count', 'open_id', 'bio'];
  for (const d of r.body) {
    assert.deepEqual(Object.keys(d).sort(), ['code', 'cycles_done', 'fav', 'kind', 'profile', 'proven', 'region']);
    for (const k of Object.keys(d.profile)) assert.ok(allowed.includes(k), `不该给 ${k}`);
  }
  const hidden = await one(`SELECT code FROM donors WHERE NOT listed LIMIT 1`);
  assert.equal((await call('GET', `/api/portal/donors/${hidden.code}`, null, { jar })).status, 404, '没上架的看不到');

  // 收藏：家庭共用，员工目录里看到是哪家收藏的
  const code = r.body.find((d) => !d.fav).code;
  assert.equal((await call('POST', `/api/portal/donors/${code}/favorite`, { on: true }, { jar })).body.fav, true);
  assert.equal((await call('GET', `/api/portal/donors/${code}`, null, { jar })).body.fav, true);
  const client = await one('SELECT code FROM clients WHERE id=$1', [person.client_id]);
  const cat = await call('GET', '/api/catalog');
  assert.ok(cat.body.find((d) => d.code === code).favorited_by.includes(client.code));
  await call('POST', `/api/portal/donors/${code}/favorite`, { on: false }, { jar });
  assert.equal((await call('GET', `/api/portal/donors/${code}`, null, { jar })).body.fav, false);

  // 请顾问介绍这位：选顾问的空闲时段；员工"咨询"里看到是哪位
  const slots = (await call('GET', '/api/public/slots')).body.slots;
  assert.equal((await call('POST', `/api/portal/donors/${code}/ask`, { method: 'zoom', slot_at: '2099-01-01T00:00:00Z' }, { jar })).status, 400);
  const ask = await call('POST', `/api/portal/donors/${code}/ask`, { method: 'wechat', timezone: 'Asia/Shanghai', slot_at: slots[8], note: '想看照片' }, { jar });
  assert.equal(ask.status, 200, JSON.stringify(ask.body));
  assert.equal(ask.body.slot_at, slots[8]);
  const row = await one('SELECT * FROM inquiries WHERE ref=$1', [ask.body.ref]);
  assert.deepEqual([row.source, row.about.donor, row.services[0], row.slot_at.toISOString()], ['portal', code, 'donor_egg_surrogacy', slots[8]]);
  assert.ok(row.meeting.topic.includes(code));
  assert.ok(!(await call('GET', '/api/public/slots')).body.slots.includes(slots[8]), '选走的时段别人看不到');
  assert.equal((await call('POST', '/api/portal/meeting-request', { method: 'zoom', topic: 'x', slot_at: slots[8] }, { jar })).status, 409, '同一时段不能再约');
  assert.equal((await call('GET', `/api/portal/donors/${code}`, null, { jar })).body.fav, true, '请顾问介绍后自动收藏');
});

test('捐精 + 代孕：转客户时建自卵 + 代孕案例，精子来源是捐精', async () => {
  const r = await call('POST', '/api/public/inquiries', form({ services: ['donor_sperm_surrogacy'], name_zh: '捐精测试', wechat: 'sperm_case_wx' }), { ip: '198.51.100.77' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const i = await one('SELECT id FROM inquiries WHERE ref=$1', [r.body.ref]);
  const conv = await call('POST', `/api/inquiries/${i.id}/convert`, {});
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  const c = await one('SELECT case_type, settings FROM cases WHERE id=$1', [conv.body.case_id]);
  assert.deepEqual([c.case_type, c.settings.sperm_source], ['own_egg_surrogacy', 'donor']);
});

test('捐精者也在客户门户：分开列、只给去身份化几项（含精子活力和密度）、请顾问介绍建"捐精 + 代孕"咨询', async () => {
  const site = await call('GET', '/api/public/site');
  assert.ok(site.body.sperm_donors >= 2);
  const person = await one(`SELECT p.* FROM client_people p ORDER BY p.id DESC LIMIT 1 OFFSET 1`);
  const inv = await call('POST', `/api/people/${person.id}/invite`);
  const jar = {};
  assert.equal((await call('POST', `/api/portal/invite/${inv.body.url.split('/portal/invite/')[1]}`, { login: 'spermview', password: 'goodpass123' }, { jar })).status, 200);
  const eggs = (await call('GET', '/api/portal/donors', null, { jar })).body;
  const sperm = (await call('GET', '/api/portal/donors?kind=sperm', null, { jar })).body;
  assert.ok(eggs.every((d) => d.kind === 'egg'));
  assert.ok(sperm.length >= 2 && sperm.every((d) => d.kind === 'sperm'));
  assert.ok(sperm.some((d) => d.profile.motility && d.profile.count));
  assert.ok(sperm.some((d) => d.profile.open_id === '愿意'), '开放身份要给客户看');
  assert.ok(!eggs.some((d) => d.profile.open_id), '捐卵者没有开放身份这一项');
  for (const d of sperm) assert.ok(!('name' in d) && !('fee_cents' in d));
  const slots = (await call('GET', '/api/public/slots')).body.slots;
  const ask = await call('POST', `/api/portal/donors/${sperm[0].code}/ask`, { method: 'zoom', slot_at: slots[12] }, { jar });
  assert.equal(ask.status, 200, JSON.stringify(ask.body));
  const row = await one('SELECT services, about, meeting FROM inquiries WHERE ref=$1', [ask.body.ref]);
  assert.deepEqual([row.services[0], row.about.donor], ['donor_sperm_surrogacy', sperm[0].code]);
  assert.ok(row.meeting.topic.includes('捐精者'));
  // 案例里选捐卵者的目录仍然只有捐卵者；员工"捐献者目录"两种都有
  assert.ok((await call('GET', '/api/catalog')).body.every((d) => d.kind === 'egg'));
  assert.ok((await call('GET', '/api/catalog?kind=all')).body.some((d) => d.kind === 'sperm'));
});
