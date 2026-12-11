// 员工账号：姓名分开、必须有邮箱；不设初始密码，发邀请链接本人设；重设密码也发链接；可以用邮箱登录。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meqilin-staff-'));
process.env.DATA_DIR = dir;
process.env.MQ_AI = 'off';
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;

const express = (await import('express')).default;
const { migrate, one, close } = await import('../src/db/index.js');
const { seed } = await import('../src/db/seed.js');
const { effectivePerms } = await import('../src/auth.js');
const { displayName } = await import('../public/js/intl.js');
const { router: staffRoutes, inviteRouter } = await import('../src/routes/staff.js');
const { router: authRoutes } = await import('../src/routes/auth.js');

let server;
let base;
let admin;
before(async () => {
  await migrate();
  await seed();
  admin = await one(`SELECT * FROM users WHERE username='admin'`);
  admin.perms = effectivePerms(admin);
  const app = express();
  app.use(express.json());
  app.use('/api', authRoutes, inviteRouter);
  app.use('/api', (req, _res, next) => { req.user = admin; next(); }, staffRoutes);
  app.use((err, _req, res, _next) => { if (!err.status) console.error('ERR', err); res.status(err.status || 500).json({ error: err.message }); });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(dir, { recursive: true, force: true }); });

const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') };
};
const tokenOf = (url) => url.split('/join/')[1];

test('姓名拼法：中文姓在前，英文 First Last', () => {
  assert.equal(displayName('小美', '林'), '林小美');
  assert.equal(displayName('Amy', 'Chen'), 'Amy Chen');
});

test('新建员工：姓名分开、要邮箱、不设密码，发邀请链接本人设', async () => {
  const bad = await call('POST', '/api/users', { username: 'nomail', first_name: 'No', last_name: 'Mail', role: 'cs' });
  assert.equal(bad.status, 400, '没邮箱不能建');
  assert.match(bad.body.error, /邮箱/);
  assert.equal((await call('POST', '/api/users', { username: 'half', first_name: 'Only', email: 'half@staff.example.com', role: 'cs' })).status, 400, '姓名要分开填全');

  const r = await call('POST', '/api/users', { username: 'lily', first_name: 'Lily', last_name: 'Park', email: 'Lily.Park@staff.example.com', role: 'cs' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.display_name, 'Lily Park');
  assert.equal(r.body.email, 'lily.park@staff.example.com');
  assert.ok(r.body.invite.url.includes('/join/'));
  assert.equal(r.body.invite.reset, false);
  assert.equal(r.body.invite.emailed.ok, true, '没配 SMTP 时邮件进发件箱也算发出');
  const row = await one(`SELECT password_hash, invite_token, activated_at FROM users WHERE username='lily'`);
  assert.equal(row.password_hash, null, '管理员不设密码');
  assert.ok(row.invite_token && row.invite_token !== tokenOf(r.body.invite.url), '库里只存 token 的 hash');
  assert.equal(row.activated_at, null);

  assert.equal((await call('POST', '/api/users', { username: 'lily2', first_name: 'L', last_name: 'P', email: 'lily.park@staff.example.com', role: 'cs' })).status, 409, '邮箱不能重复');
  assert.equal((await call('POST', '/api/login', { username: 'lily', password: 'anything1' })).status, 401, '没设密码不能登录');

  // 本人打开链接设密码
  const t = tokenOf(r.body.invite.url);
  const info = await call('GET', `/api/staff-invite/${t}`);
  assert.equal(info.body.username, 'lily');
  assert.equal(info.body.reset, false);
  assert.equal((await call('POST', `/api/staff-invite/${t}`, { password: 'short' })).status, 400);
  const set = await call('POST', `/api/staff-invite/${t}`, { password: 'goodpass123' });
  assert.equal(set.status, 200);
  assert.match(set.cookie, /mq_session=/, '设完直接登录');
  assert.equal((await call('GET', `/api/staff-invite/${t}`)).status, 404, '链接只能用一次');
  assert.equal((await call('POST', '/api/login', { username: 'lily', password: 'goodpass123' })).status, 200);
  assert.equal((await call('POST', '/api/login', { username: 'LILY.PARK@staff.example.com', password: 'goodpass123' })).status, 200, '可以用邮箱登录');
});

test('重设密码：管理员发链接，本人设新密码，旧密码作废；不能直接改密码', async () => {
  const u = await one(`SELECT id FROM users WHERE username='cs'`);
  const r = await call('POST', `/api/users/${u.id}/invite`, { email: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.reset, true, '已开通的就是重设');
  assert.ok(r.body.emailed.to.endsWith('@staff.example.com'));
  assert.equal((await call('POST', '/api/login', { username: 'cs', password: 'meqilin2026' })).status, 200, '设新密码前旧密码还能用');
  assert.equal((await call('POST', `/api/staff-invite/${tokenOf(r.body.url)}`, { password: 'newpass2027' })).status, 200);
  assert.equal((await call('POST', '/api/login', { username: 'cs', password: 'meqilin2026' })).status, 401, '旧密码作废');
  assert.equal((await call('POST', '/api/login', { username: 'cs', password: 'newpass2027' })).status, 200);

  const p = await call('PATCH', `/api/users/${u.id}`, { password: 'hacked12345', last_name: '林', first_name: '小美', email: 'cs@staff.example.com' });
  assert.equal(p.status, 200);
  assert.equal((await call('POST', '/api/login', { username: 'cs', password: 'hacked12345' })).status, 401, 'PATCH 不接受密码');
  assert.equal((await call('PATCH', `/api/users/${u.id}`, { email: 'not-an-email' })).status, 400);
});

test('停用的账号：链接作废、不能再发链接', async () => {
  const u = await one(`SELECT id FROM users WHERE username='cs2'`);
  const r = await call('POST', `/api/users/${u.id}/invite`, {});
  assert.equal(r.body.emailed, null, '不勾发邮件就只生成链接');
  assert.equal((await call('PATCH', `/api/users/${u.id}`, { active: false })).status, 200);
  assert.equal((await call('GET', `/api/staff-invite/${tokenOf(r.body.url)}`)).status, 404);
  assert.equal((await call('POST', `/api/users/${u.id}/invite`, {})).status, 400);
});
