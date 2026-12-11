// 多语言、捐献者门户、直接给捐献者发邮件、同步给客户的进展、视频通话文字记录（手动 + Zoom 回调）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-donorportal-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
process.env.ZOOM_WEBHOOK_SECRET = 'test-secret';
delete process.env.ZOOM_ACCOUNT_ID;
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
delete process.env.WECOM_CORP_ID;

const express = (await import('express')).default;
const { migrate, one, query, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { seedRefs } = await import('./seed-refs.js');
const { effectivePerms } = await import('../src/auth.js');
const { langList, langNames, prefersChinese } = await import('../public/js/intl.js');
const { normalizeOrg, normalizePerson } = await import('../public/js/validate.js');
const { vttToText } = await import('../src/domain/zoom.js');
const { router: clientRoutes } = await import('../src/routes/clients.js');
const { router: donorRoutes } = await import('../src/routes/donors.js');
const { router: mailRoutes } = await import('../src/routes/mail.js');
const { router: portalRoutes } = await import('../src/routes/portal.js');
const { router: meetingRoutes, zoomWebhook } = await import('../src/routes/meetings.js');

let R = {};
let server;
let base;
let admin;
let user; // 当前请求用的员工（测试权限时换成受限的）
const VTT = `WEBVTT

1
00:00:01.000 --> 00:00:04.000
Coordinator Amy: Hi Grace, thanks for joining.

2
00:00:04.500 --> 00:00:07.000
Coordinator Amy: Your retrieval is planned for next Thursday.

3
00:00:08.000 --> 00:00:10.000
Grace Lin: Great, I will book the flight.
`;
before(async () => {
  await migrate();
  await seed();
  R = await seedRefs();
  admin = await one(`SELECT * FROM users WHERE username='admin'`);
  admin.perms = effectivePerms(admin);
  user = admin;
  const app = express();
  app.use('/api/zoom', express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.json());
  app.get('/files/transcript.vtt', (_req, res) => res.type('text/vtt').send(VTT)); // 假装是 Zoom 的下载地址
  app.get('/files/video.mp4', (_req, res) => res.type('video/mp4').send(Buffer.alloc(4096, 7)));
  app.get('/files/chat.txt', (_req, res) => res.type('text/plain').send('00:00:05\t From Grace Lin to Everyone: see you!'));
  app.use('/api/portal', portalRoutes);
  app.use('/api', zoomWebhook);
  app.use('/api', (req, _res, next) => { req.user = user; next(); }, clientRoutes, donorRoutes, mailRoutes, meetingRoutes);
  app.use((err, _req, res, _next) => { if (!err.status) console.error('ERR', err); res.status(err.status || 500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = async (method, url, body, jar, headers = {}) => {
  const isForm = body instanceof FormData;
  const r = await fetch(base + url, {
    method, headers: { ...(isForm ? {} : { 'content-type': 'application/json' }), ...(jar?.c ? { cookie: jar.c } : {}), ...headers },
    body: body ? (isForm || typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const set = r.headers.get('set-cookie');
  if (jar && set) jar.c = set.split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null) };
};
const file = (name, type, text = 'x') => { const f = new FormData(); f.append('file', new Blob([text], { type }), name); return f; };
const donorOf = (code) => one('SELECT id FROM donors WHERE code=$1', [code]);

test('多语言：可以选多种，第一种是主要语言', async () => {
  assert.deepEqual(langList(['en', 'zh', 'xx', 'en']), ['en', 'zh']);
  assert.deepEqual(langList('es, en'), ['es', 'en']);
  assert.match(langNames(['zh', 'en']), /中文.*English/);
  assert.equal(prefersChinese({ languages: ['en', 'yue'] }), true, '会粤语也发中文');
  assert.equal(prefersChinese({ languages: ['es', 'en'] }), false);
  const { person } = normalizePerson({ name_zh: '王女士', languages: ['en', 'zh'] });
  assert.equal(person.language, 'en');
  assert.deepEqual(person.languages, ['en', 'zh']);
  const { org } = normalizeOrg({ name: 'X Clinic', country: 'MX', languages: ['es', 'en'], contacts: [{ first_name: 'Ana', last_name: 'Ruiz', email: 'a@x.test', languages: ['es', 'en'] }] });
  assert.equal(org.language, 'es');
  assert.deepEqual(org.contacts[0].languages, ['es', 'en']);
  // 客户家庭：PATCH 多语言
  const c = await one(`SELECT cl.id FROM clients cl JOIN cases c ON c.client_id=cl.id WHERE c.code=$1`, [R.C0124]);
  const r = await call('PATCH', `/api/clients/${c.id}`, { languages: ['zh', 'en'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = await one('SELECT language, languages FROM clients WHERE id=$1', [c.id]);
  assert.equal(row.language, 'zh');
  assert.deepEqual(row.languages, ['zh', 'en']);
});

test('捐献者门户：邀请 → 设密码 → 只看到自己的进度、打针、预约，看不到客户', async () => {
  const d = await donorOf(R.D045);
  await query(`UPDATE donor_identities SET email='grace.test@example.com' WHERE donor_id=$1`, [d.id]);
  const inv = await call('POST', `/api/donors/${d.id}/invite`, { email: true });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  assert.equal(inv.body.emailed.to, 'grace.test@example.com');
  assert.match(inv.body.message, /donor portal|捐献者门户|portal de donantes/);
  const token = inv.body.url.split('/invite/')[1];
  const info = await call('GET', `/api/portal/invite/${token}`);
  assert.equal(info.body.kind, 'donor');
  const jar = {};
  assert.equal((await call('POST', `/api/portal/invite/${token}`, { login: 'grace.donor', password: 'goodpass123' }, jar)).status, 200);
  const me = await call('GET', '/api/portal/me', null, jar);
  assert.equal(me.body.account.kind, 'donor');
  assert.equal(me.body.account.donor_code, R.D045);

  // 加一针捐献者周期的药，再加一个视频通话
  const y = await one('SELECT id FROM donor_cycles WHERE code=$1', [R.Y0201]);
  const dose = await one(`INSERT INTO med_doses(donor_cycle_id, kind, drug, dose, on_date, at_time, timezone, starts_at) VALUES ($1,'injection','Gonal-F','225 IU', current_date + 1, '20:00', 'America/Los_Angeles', now() + interval '1 day') RETURNING id`, [y.id]);
  const mt = await call('POST', '/api/meetings', { donor_cycle_id: y.id, topic: '取卵前沟通', with_whom: 'donor', starts_at: new Date(Date.now() + 2 * 864e5).toISOString(), join_url: 'https://zoom.us/j/123456789', timezone: 'America/Los_Angeles' });
  assert.equal(mt.status, 200, JSON.stringify(mt.body));

  const home = await call('GET', '/api/portal/home', null, jar);
  assert.equal(home.status, 200, JSON.stringify(home.body));
  assert.equal(home.body.donor.code, R.D045);
  assert.ok(home.body.cycles.some((c) => c.code === R.Y0201));
  assert.ok(home.body.steps.length > 0);
  assert.ok(home.body.meetings.some((m) => m.join_url === 'https://zoom.us/j/123456789' && !('start_url' in m)), '给对方的链接，没有主持人链接');
  const text = JSON.stringify(home.body);
  assert.ok(!text.includes(R.C0124) && !text.includes('赵女士'), '捐献者看不到客户是谁');

  const doses = await call('GET', '/api/portal/doses', null, jar);
  assert.ok(doses.body.doses.some((x) => x.id === dose.id));
  const proof = await call('POST', `/api/portal/doses/${dose.id}/proof`, file('shot.jpg', 'image/jpeg'), jar);
  assert.equal(proof.status, 200, JSON.stringify(proof.body));
  assert.equal((await one('SELECT status FROM med_doses WHERE id=$1', [dose.id])).status, 'done');

  const upload = await call('POST', '/api/portal/donor/upload', (() => { const f = file('id.pdf', 'application/pdf'); f.append('label', '身份证件'); return f; })(), jar);
  assert.equal(upload.status, 200, JSON.stringify(upload.body));
  assert.equal(upload.body.status, 'unfiled');
  assert.equal((await call('POST', '/api/portal/cases/1/upload', file('a.pdf', 'application/pdf'), jar)).status, 404, '捐献者不能用客户的上传');

  const patch = await call('PATCH', '/api/portal/me', { phone: '+1 619 555 0199', languages: ['es', 'en'] }, jar);
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  const row = await one('SELECT d.language, d.languages, i.phone FROM donors d JOIN donor_identities i ON i.donor_id=d.id WHERE d.id=$1', [d.id]);
  assert.equal(row.language, 'es');
  assert.match(row.phone, /^\+1 ?6195550199$/);

  // 协调员看得到门户状态；停用后马上退出
  const detail = await call('GET', `/api/donors/${d.id}`);
  assert.ok(detail.body.portal.activated_at);
  assert.equal((await call('PATCH', `/api/donors/${d.id}/portal`, { active: false })).status, 200);
  assert.equal((await call('GET', '/api/portal/home', null, jar)).status, 401);
  // 重设密码的链接：再发一次就是 reset
  const again = await call('POST', `/api/donors/${d.id}/invite`, {});
  assert.equal(again.body.reset, true);
});

test('直接给捐献者本人发邮件：只能发到档案里的邮箱；没权限看真实身份就不行', async () => {
  const d = await donorOf(R.D045);
  const ctx = await call('GET', `/api/clinic-mail/context?donor_id=${d.id}`);
  assert.equal(ctx.body.direct.donor[0].email, 'grace.test@example.com');
  const send = (to, extra = {}) => {
    const f = new FormData();
    f.append('data', JSON.stringify({ donor_id: d.id, to_kind: 'donor', to: [to], subject: 'Your next steps', body: 'Hi Grace', kind: 'other', ...extra }));
    return call('POST', '/api/clinic-messages', f);
  };
  assert.equal((await send('someone@else.test')).status, 400);
  const ok = await send('grace.test@example.com');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.to_kind, 'donor');
  assert.equal(ok.body.org_id, null);
  const comm = await one(`SELECT counterparty, summary_zh FROM communications WHERE donor_id=$1 ORDER BY id DESC LIMIT 1`, [d.id]);
  assert.equal(comm.counterparty, 'donor');
  // 国内客服没有"看捐献者真实身份"权限
  const cs = await one(`SELECT * FROM users WHERE username='cs'`);
  user = { ...cs, perms: effectivePerms(cs).filter((p) => p !== 'donor.identity') };
  try {
    const f = new FormData();
    f.append('data', JSON.stringify({ donor_id: d.id, to_kind: 'donor', to: ['grace.test@example.com'], subject: 's', body: 'b' }));
    const r = await call('POST', '/api/clinic-messages', f);
    assert.ok([403].includes(r.status), `应该拒绝：${r.status}`);
  } finally { user = admin; }
});

test('同步给客户：捐献者的文件归档时选客户案例，客户在门户看到进展；勾了才给看文件', async () => {
  const y = await one('SELECT y.id, y.case_id FROM donor_cycles y WHERE y.code=$1', [R.Y0201]);
  const ctx = await call('GET', `/api/clinic-mail/context?donor_cycle_id=${y.id}`);
  assert.ok(ctx.body.share_cases.some((c) => c.id === y.case_id), '默认列出周期对应的客户案例');
  // 一份待归档的捐献者文件
  const doc = await one(`INSERT INTO documents(donor_cycle_id, category, label, file_name, original_name, storage_key, mime, size_bytes, sha256, status)
    VALUES ($1,'unfiled','labs.pdf','x_待归档_labs.pdf','labs.pdf','none/labs.pdf','application/pdf',1,'0','unfiled') RETURNING id`, [y.id]);
  await query(`UPDATE client_people SET email='family.test@example.com' WHERE id = (SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 ORDER BY p.id LIMIT 1)`, [y.case_id]);
  const filed = await call('POST', `/api/documents/${doc.id}/file`, { category: 'medical', label: '传染病检查', share: { case_id: y.case_id, text: '捐卵者传染病检查已完成，结果正常', attach: false, notify: true } });
  assert.equal(filed.status, 200, JSON.stringify(filed.body));
  assert.ok(filed.body.shared.notified.length >= 1, '家里有邮箱的人收到邮件通知');

  // 客户（这个家庭的一位成员）开通门户后能看到这条进展，但打不开没勾选的文件
  const person = await one(`SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.id=$1 ORDER BY p.id LIMIT 1`, [y.case_id]);
  const inv = await call('POST', `/api/people/${person.id}/invite`, {});
  const jar = {};
  await call('POST', `/api/portal/invite/${inv.body.url.split('/invite/')[1]}`, { login: 'zhao.client', password: 'goodpass123' }, jar);
  const home = await call('GET', '/api/portal/home', null, jar);
  const c = home.body.cases.find((x) => x.id === y.case_id);
  assert.ok(c.updates.some((u) => u.text.includes('传染病检查已完成') && u.source === 'donor' && !u.document_id));
  assert.equal((await fetch(`${base}/api/portal/documents/${doc.id}`, { headers: { cookie: jar.c } })).status, 404);
  // 客服再同步一次，附上文件：客户能打开
  const shared = await call('POST', `/api/documents/${doc.id}/share`, { case_id: y.case_id, text: '附上检查报告', attach: true });
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  const list = await call('GET', `/api/cases/${y.case_id}/updates`);
  assert.equal(list.body[0].document_id, doc.id);
  // 另一个家庭的人看不到
  const other = await one(`SELECT p.id FROM client_people p JOIN cases c ON c.client_id=p.client_id WHERE c.code=$1 ORDER BY p.id LIMIT 1`, [R.C0123]);
  const inv2 = await call('POST', `/api/people/${other.id}/invite`, {});
  const jar2 = {};
  await call('POST', `/api/portal/invite/${inv2.body.url.split('/invite/')[1]}`, { login: 'wang.client', password: 'goodpass123' }, jar2);
  const home2 = await call('GET', '/api/portal/home', null, jar2);
  assert.ok(!JSON.stringify(home2.body).includes('传染病检查已完成'));
});

test('视频通话：VTT 转文字；手动上传文字记录；Zoom 回调验签后自动保存讲话和聊天', async () => {
  assert.equal(vttToText(VTT), '[00:00:01] Coordinator Amy：Hi Grace, thanks for joining. Your retrieval is planned for next Thursday.\n[00:00:08] Grace Lin：Great, I will book the flight.');
  const d = await donorOf(R.D045);
  const m = await call('POST', '/api/meetings', { donor_id: d.id, topic: '视频面试', with_whom: 'donor', starts_at: new Date().toISOString() });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(m.body.provider, 'manual');
  const up = await call('POST', `/api/meetings/${m.body.id}/transcript`, file('meeting.vtt', 'text/vtt', VTT));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.status, 'transcribed');
  const doc = await one('SELECT * FROM documents WHERE id=$1', [up.body.transcript_doc_id]);
  assert.equal(doc.category, 'video');
  assert.match(doc.file_name, /视频通话文字记录_视频面试/);
  const comm = await one(`SELECT * FROM communications WHERE donor_id=$1 AND channel='meeting' ORDER BY id DESC LIMIT 1`, [d.id]);
  assert.match(comm.summary_zh, /文字记录已保存/);

  // Zoom：先验证回调地址，再收 recording.completed
  const z = await one(`INSERT INTO meetings(case_id, topic, starts_at, provider, zoom_id) SELECT id, '签约说明', now(), 'zoom', '987654321' FROM cases WHERE code=$1 RETURNING id`, [R.C0123]);
  const sign = (body) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = 'v0=' + crypto.createHmac('sha256', 'test-secret').update(`v0:${ts}:${body}`).digest('hex');
    return { 'x-zm-request-timestamp': ts, 'x-zm-signature': sig };
  };
  const v = JSON.stringify({ event: 'endpoint.url_validation', payload: { plainToken: 'abc' } });
  const vr = await call('POST', '/api/zoom/webhook', v, null, sign(v));
  assert.equal(vr.body.encryptedToken, crypto.createHmac('sha256', 'test-secret').update('abc').digest('hex'));
  const ev = JSON.stringify({ event: 'recording.completed', download_token: 't', payload: { object: { id: 987654321, share_url: 'https://zoom.us/rec/share/xyz', recording_files: [
    { file_type: 'MP4', download_url: `${base}/files/video.mp4`, status: 'completed', file_size: 4096 },
    { file_type: 'TRANSCRIPT', download_url: `${base}/files/transcript.vtt`, status: 'completed' },
    { file_type: 'CHAT', download_url: `${base}/files/chat.txt`, status: 'completed' },
  ] } } });
  assert.equal((await call('POST', '/api/zoom/webhook', ev, null, { 'x-zm-request-timestamp': '1', 'x-zm-signature': 'v0=bad' })).status, 401, '签名不对拒绝');
  const r = await call('POST', '/api/zoom/webhook', ev, null, sign(ev));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { matched: true, transcript: true, chat: true });
  const row = await one('SELECT * FROM meetings WHERE id=$1', [z.id]);
  assert.equal(row.status, 'transcribed');
  assert.equal(row.recording_url, 'https://zoom.us/rec/share/xyz');
  assert.match(row.transcript, /Grace Lin：Great/);
  assert.match(row.chat, /see you/);
  const doc2 = await one('SELECT category FROM documents WHERE id=$1', [row.transcript_doc_id]);
  assert.equal(doc2.category, 'comms');
  // 录像在回调返回后下载，存进我们自己的存储
  let rec;
  for (let i = 0; i < 50 && !rec?.recording_doc_id; i++) { await new Promise((ok) => setTimeout(ok, 50)); rec = await one('SELECT * FROM meetings WHERE id=$1', [z.id]); }
  assert.ok(rec.recording_doc_id, '录像已存档');
  const vid = await one('SELECT * FROM documents WHERE id=$1', [rec.recording_doc_id]);
  assert.equal(vid.size_bytes, 4096);
  assert.equal(vid.mime, 'video/mp4');
  assert.match(vid.file_name, /视频通话录像_签约说明.*\.mp4$/);
  assert.equal(rec.zoom_deleted_at, null, '没配 Zoom API 时不删云端');
});

test('录像上传：和捐献者的面试录像算进"视频面试"一步，文字记录算"面试记录"', async () => {
  const st = await one(`SELECT s.id, s.donor_id FROM steps s WHERE s.step_key='interview' AND s.status='todo' AND s.donor_id IS NOT NULL ORDER BY s.id LIMIT 1`);
  assert.ok(st, '种子数据里有没做完的视频面试');
  const m = await call('POST', '/api/meetings', { donor_id: st.donor_id, topic: '初次面试', with_whom: 'donor', starts_at: new Date().toISOString() });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal((await call('POST', `/api/meetings/${m.body.id}/recording`, file('a.txt', 'text/plain'))).status, 400, '只收录像');
  const up = await call('POST', `/api/meetings/${m.body.id}/recording`, file('interview.mp4', 'video/mp4', 'fake-video-bytes'));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const doc = await one('SELECT * FROM documents WHERE id=$1', [up.body.recording.id]);
  assert.equal(doc.step_id, st.id);
  assert.equal(doc.label, '面试录像');
  assert.equal(doc.category, 'video');
  const tr = await call('POST', `/api/meetings/${m.body.id}/transcript`, file('meeting.vtt', 'text/vtt', VTT));
  const tdoc = await one('SELECT step_id, label FROM documents WHERE id=$1', [tr.body.transcript_doc_id]);
  assert.deepEqual({ ...tdoc }, { step_id: st.id, label: '面试记录' });
  const list = await call('GET', `/api/meetings?donor_id=${st.donor_id}`);
  assert.ok(list.body.meetings.some((x) => x.recording_doc_id === doc.id));
});

test('捐献者档案：只收定义过的字段；对接人要有对应的"对接捐卵 / 捐精"权限', async () => {
  const d = await donorOf(R.D045);
  const egg = await call('GET', '/api/donor-coordinators?kind=egg');
  assert.equal(egg.status, 200);
  assert.ok(egg.body.some((u) => u.id === admin.id), '管理员能当对接人');
  // 一个只开了"对接捐精者"的员工
  const u = await one(`INSERT INTO users(username, display_name, role, permissions, portals, active) VALUES ('sp', 'Sperm Coord', 'donor_coord', '{donor.sperm}', '{donor}', true) RETURNING id`);
  assert.ok(!egg.body.some((x) => x.id === u.id) && !(await call('GET', '/api/donor-coordinators?kind=egg')).body.some((x) => x.id === u.id));
  assert.ok((await call('GET', '/api/donor-coordinators?kind=sperm')).body.some((x) => x.id === u.id));
  const bad = await call('PATCH', `/api/donors/${d.id}/profile`, { owner_id: u.id });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /对接捐卵者/);

  const r = await call('PATCH', `/api/donors/${d.id}/profile`, { profile: { height_cm: '168', blood: 'O+', amh: '3.2', motility: '60%', hack: 'x', bio: 'Loves hiking' }, fee: '12000', owner_id: admin.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.profile.height_cm, 168);
  assert.equal(r.body.profile.amh, 3.2);
  assert.equal(r.body.profile.motility, undefined, '捐卵的不存精液字段');
  assert.equal(r.body.profile.hack, undefined, '没定义的字段不收');
  assert.equal(r.body.fee_cents, 1200000);
  assert.equal(r.body.owner_id, admin.id);
  const list = await call('GET', `/api/donors?owner=${admin.id}`);
  assert.ok(list.body.some((x) => x.id === d.id && x.owner_name));
  const det = await call('GET', `/api/donors/${d.id}`);
  assert.equal(det.body.owner.id, admin.id);
});
