// 登录：两个登录页（团队 / 申请人）、邮件里的一次性登录链接、只跳站内、从美麒麟直接登录（票据）、跳去美麒麟
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recruit-signin-'));
process.env.DATA_DIR = tmp;
delete process.env.DATABASE_URL;
delete process.env.SMTP_URL;
process.env.MEQILIN_URL = 'https://ivf.meqilin.test';
process.env.MEQILIN_SYNC_SECRET = 'signin-test-secret';

const { migrate, one, query, close } = await import('../src/db/index.js');
const { seed, DEMO_PASSWORD, DEMO_APPLICANT } = await import('../src/db/seed.js');
const { createApp } = await import('../server.js');
const { resetRateLimits } = await import('../src/auth.js');
const { signTicket, readTicket } = await import('../src/domain/sso.js');

let server, base;
before(async () => {
  await migrate();
  await seed();
  await new Promise((r) => { server = createApp().listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => resetRateLimits());

/** 带 cookie、不自动跟随跳转的客户端（要看 Location） */
function browser() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async go(url, { method = 'GET', body } = {}) {
      const headers = cookie ? { cookie } : {};
      if (body) headers['content-type'] = 'application/json';
      const r = await fetch(url.startsWith('http') ? url : `${base}${url}`, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await r.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: r.status, location: r.headers.get('location'), body: data };
    },
  };
}
const linkOf = (r) => new URL(r.body.dev_link).pathname + new URL(r.body.dev_link).search;

test('/me 不登录也给出美麒麟的地址和演示标记', async () => {
  const r = await browser().go('/api/me');
  assert.equal(r.body.user, null);
  assert.equal(r.body.links.meqilin, 'https://ivf.meqilin.test');
  assert.equal(r.body.dev, true);
});

test('密码登录：错了说 Wrong email or password.', async () => {
  const r = await browser().go('/api/login', { method: 'POST', body: { email: DEMO_APPLICANT, password: 'nope-nope-1' } });
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'Wrong email or password.');
});

test('一次性登录链接：申请人只去 /portal，用一次就作废，过期 / 乱写回登录页', async () => {
  const b = browser();
  // 没有账号的邮箱：也回 ok，不发
  let r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: 'nobody@example.com' } });
  assert.deepEqual(r.body, { ok: true });
  r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: 'not-an-email' } });
  assert.equal(r.status, 400);

  r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: DEMO_APPLICANT.toUpperCase(), next: '/portal/messages', area: 'portal' } });
  assert.ok(r.body.dev_link.includes('/auth/confirm?t='));
  const mail = await one(`SELECT * FROM emails WHERE kind='signin' ORDER BY id DESC LIMIT 1`);
  assert.equal(mail.subject, 'Your MeQilin sign-in link');
  const link = linkOf(r);
  r = await b.go(link);
  assert.equal(r.status, 303);
  assert.equal(r.location, '/portal/messages');
  assert.equal((await b.go('/api/me')).body.user.email, DEMO_APPLICANT);

  // 第二次用：回申请人登录页并提示
  const other = browser();
  r = await other.go(link);
  assert.equal(r.location, '/portal/login?error=link&next=%2Fportal%2Fmessages');
  assert.equal((await other.go('/api/me')).body.user, null);
  r = await other.go('/auth/confirm?t=garbage&next=/admin');
  assert.equal(r.location, '/admin/login?error=link&next=%2Fadmin');

  // 过期
  r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: DEMO_APPLICANT } });
  await query(`UPDATE users SET login_expires_at=now() - interval '1 minute' WHERE lower(email)=$1`, [DEMO_APPLICANT]);
  r = await browser().go(linkOf(r));
  assert.equal(r.location, '/portal/login?error=link&next=%2Fportal');
});

test('一次性登录链接：团队去 /admin；不许跳到别的网站或别人的区域', async () => {
  const b = browser();
  let r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: 'coord@meqilin.example', next: 'https://evil.example/x', area: 'admin' } });
  assert.match(r.body.dev_link, /next=%2Fadmin$/);
  r = await b.go(linkOf(r));
  assert.equal(r.location, '/admin');
  // 申请人拿着 next=/admin 的链接：只能去 /portal
  r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: DEMO_APPLICANT, next: '/admin/team', area: 'admin' } });
  r = await browser().go(linkOf(r));
  assert.equal(r.location, '/portal');
  // 限流：10 分钟 5 次
  resetRateLimits();
  for (let i = 0; i < 5; i++) await b.go('/api/auth/magic-link', { method: 'POST', body: { email: 'x@example.com' } });
  r = await b.go('/api/auth/magic-link', { method: 'POST', body: { email: 'x@example.com' } });
  assert.equal(r.status, 429);
});

test('从美麒麟直接登录：第一次自动建团队账号；申请人邮箱、没权限、票据用两次、签名不对都进不来', async () => {
  const secret = process.env.MEQILIN_SYNC_SECRET;
  const ticket = (data) => signTicket(secret, 'recruit-admin', data);
  const b = browser();
  let r = await b.go(`/auth/meqilin?ticket=${encodeURIComponent(ticket({ uid: 7, email: 'Lin.Coord@meqilin-staff.test', first_name: 'Lin', meqilin_role: 'donor_coord', donor_access: true, to: '/admin/applications/DEMO0003' }))}`);
  assert.equal(r.status, 303);
  assert.equal(r.location, '/admin/applications/DEMO0003');
  const me = (await b.go('/api/me')).body.user;
  assert.equal(me.email, 'lin.coord@meqilin-staff.test');
  assert.equal(me.role, 'coordinator');
  assert.equal((await one(`SELECT meqilin_user_id FROM users WHERE id=$1`, [me.id])).meqilin_user_id, 7);
  // 已有的团队账号：角色不变
  r = await browser().go(`/auth/meqilin?ticket=${encodeURIComponent(ticket({ uid: 1, email: 'viewer@meqilin.example', meqilin_role: 'admin', donor_access: true, to: '/admin' }))}`);
  assert.equal(r.location, '/admin');
  assert.equal((await one(`SELECT role FROM users WHERE email='viewer@meqilin.example'`)).role, 'viewer');

  const fail = async (t) => decodeURIComponent((await browser().go(`/auth/meqilin?ticket=${encodeURIComponent(t)}`)).location || '');
  assert.match(await fail(ticket({ email: DEMO_APPLICANT, meqilin_role: 'admin', to: '/admin' })), /申请人账号/);
  assert.match(await fail(ticket({ email: 'cs9@meqilin-staff.test', meqilin_role: 'cs', donor_access: false })), /没有捐献者相关的权限/);
  assert.match(await fail(ticket({ email: '', meqilin_role: 'admin' })), /没有登记邮箱/);
  assert.match(await fail(signTicket('wrong-secret', 'recruit-admin', { email: 'a@b.c' })), /签名不对/);
  assert.match(await fail(signTicket(secret, 'donor-portal', { email: 'a@b.c' })), /用错了地方/);
  const once = ticket({ email: 'lin.coord@meqilin-staff.test', meqilin_role: 'cs', donor_access: true, to: 'https://evil.example' });
  assert.equal((await browser().go(`/auth/meqilin?ticket=${encodeURIComponent(once)}`)).location, '/admin'); // 外站地址换成 /admin
  assert.match(await fail(once), /用过了/);
});

test('跳去美麒麟：团队带票据跳过去；申请人进捐献者门户要先批准进入筛查', async () => {
  const staff = browser();
  let r = await staff.go('/api/sso/meqilin?to=/donor/donors/12');
  assert.match(r.location, /^\/admin\/login/); // 没登录
  await staff.go('/api/login', { method: 'POST', body: { email: 'admin@meqilin.example', password: DEMO_PASSWORD } });
  r = await staff.go('/api/sso/meqilin?to=/donor/donors/12');
  const u = new URL(r.location);
  assert.equal(`${u.origin}${u.pathname}`, 'https://ivf.meqilin.test/api/integrations/recruit/sso-in');
  const d = readTicket(process.env.MEQILIN_SYNC_SECRET, 'meqilin-staff', u.searchParams.get('ticket'));
  assert.equal(d.email, 'admin@meqilin.example');
  assert.equal(d.to, '/donor/donors/12');
  r = await staff.go('/api/sso/meqilin?to=https://evil.example');
  assert.equal(readTicket(process.env.MEQILIN_SYNC_SECRET, 'meqilin-staff', new URL(r.location).searchParams.get('ticket')).to, '/donor');

  const maya = browser();
  await maya.go('/api/login', { method: 'POST', body: { email: DEMO_APPLICANT, password: DEMO_PASSWORD } });
  const app = await one(`SELECT a.* FROM applications a JOIN users u ON u.id=a.user_id WHERE u.email=$1`, [DEMO_APPLICANT]);
  await query(`UPDATE applications SET status='full_app_pending', meqilin_donor_id=NULL, meqilin_code=NULL WHERE id=$1`, [app.id]);
  assert.equal((await maya.go('/api/portal')).body.donor_portal, false);
  assert.equal((await maya.go('/api/portal/donor-portal')).location, '/portal');
  await query(`UPDATE applications SET status='screening', meqilin_donor_id=55, meqilin_code='E-US-0055' WHERE id=$1`, [app.id]);
  assert.equal((await maya.go('/api/portal')).body.donor_portal, true);
  r = await maya.go('/api/portal/donor-portal');
  const t = new URL(r.location);
  assert.equal(t.pathname, '/api/integrations/recruit/portal-in');
  assert.equal(readTicket(process.env.MEQILIN_SYNC_SECRET, 'donor-portal', t.searchParams.get('ticket')).application_id, app.public_id);
  // 团队不能用申请人的入口，申请人不能用团队的
  assert.match((await staff.go('/api/portal/donor-portal')).location, /^\/portal\/login/);
  assert.match((await maya.go('/api/sso/meqilin')).location, /^\/admin\/login/);
});
