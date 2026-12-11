// 外框 + 路由：公开网站（英文）、申请人门户（英文）、招募后台（中文）共用一个单页。
import { api } from './api.js';
import { currentPath, currentQuery, go, replace, onChange } from './router.js';
import { esc, toast } from './ui.js';
import { BRAND, ROLES } from './constants.js';
import * as site from './views/site.js';

let me;
const root = () => document.getElementById('root');

export function nav(path) { if (go(path)) route(); }
onChange(() => route());
document.addEventListener('click', (e) => {
  // 跳到美麒麟并直接登录（整页跳转，交给浏览器）；在线演示没有另一边，只提示
  const sso = e.target.closest('a[data-sso]');
  if (sso) { if (window.RECRUIT_DEMO) { e.preventDefault(); toast(sso.dataset.sso || '演示版：正式环境点这里会直接登录美麒麟，不用再输密码'); } return; }
  const a = e.target.closest('a[href^="/"]');
  if (!a || e.metaKey || e.ctrlKey || a.target === '_blank' && !window.RECRUIT_DEMO) return;
  const href = a.getAttribute('href');
  if (href.startsWith('/api/')) return;
  e.preventDefault();
  nav(href);
});

let meta = {}; // /api/me 的 links（接了美麒麟：它的地址）、dev（没配邮件：显示演示账号）
export async function loadMe(force = false) {
  if (me === undefined || force) { const r = await api.get('/me'); me = r.user; meta = { links: r.links || {}, dev: r.dev }; }
  return me;
}
export const setMe = (u) => { me = u; };

// ───────── 登录（照 goodbeginningsclub：团队 /admin/login、申请人 /portal/login）/ 设密码 / 忘记密码 ─────────
function authCard(inner) {
  return `<div class="portal-shell"><div class="portal-top"><a href="/" style="display:flex;gap:10px;align-items:center;color:#fff">${site.LOGO}<b>${BRAND}</b></a></div>
    <div class="portal-auth card"><div class="bd stack" style="padding:26px">${inner}</div></div></div>`;
}

const ICON = {
  shield: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>',
  eye: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c4.97 0 8.36 3.6 9.94 6.65a1 1 0 0 1 0 .7 10.7 10.7 0 0 1-1.44 2.49"/><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24"/><path d="M17.48 17.5A10.75 10.75 0 0 1 2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14"/><path d="m2 2 20 20"/></svg>',
  mail: '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/><path d="m16 19 2 2 4-4"/></svg>',
};
const LINK_ERROR = 'That sign-in link is invalid or has expired. Please request a new one.';
const EMAIL_RE = /^\S+@\S+\.\S+$/;
/** 只允许站内相对路径，而且团队只去 /admin…、申请人只去 /portal…（和服务器同样的规则） */
function safeNext(next, fallback) {
  const s = String(next || '');
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || s.startsWith(`${fallback}/login`)) return fallback;
  return s === fallback || s.startsWith(`${fallback}/`) || s.startsWith(`${fallback}?`) ? s : fallback;
}
/** 换地址再画（演示版的 hash 跳转自己会触发重画） */
function goTo(path) { replace(path); if (!window.RECRUIT_DEMO) route(); }

const passwordForm = () => `<form class="signin-form pw-form" novalidate>
    <label class="field"><span>Email <span class="req">*</span></span><input class="input" name="email" type="email" autocomplete="username"></label>
    <label class="field"><span>Password <span class="req">*</span></span><div class="pw-wrap"><input class="input" name="password" type="password" autocomplete="current-password">
      <button type="button" class="eye" aria-label="Show password" aria-pressed="false">${ICON.eye}</button></div><div class="field-err" role="alert"></div></label>
    <button class="btn" type="submit">Sign In</button></form>`;
const linkForm = () => `<form class="signin-form link-form" novalidate>
    <label class="field"><span>Email <span class="req">*</span></span><input class="input" name="email" type="email" autocomplete="email"><div class="field-err" role="alert"></div></label>
    <button class="btn" type="submit">Email Me a Sign-In Link</button></form>`;
const alertBox = (text) => (text ? `<p role="alert" class="signin-alert">${esc(text)}</p>` : '');

/** 两个表单的行为：密码登录、发登录链接 */
function bindSignin(box, { area, next }) {
  const pf = box.querySelector('.pw-form');
  const eye = pf.querySelector('.eye');
  eye.onclick = () => {
    const show = pf.password.type === 'password';
    pf.password.type = show ? 'text' : 'password';
    eye.innerHTML = show ? ICON.eyeOff : ICON.eye;
    eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    eye.setAttribute('aria-pressed', String(show));
  };
  pf.onsubmit = async (e) => {
    e.preventDefault();
    const err = pf.querySelector('.field-err');
    const btn = pf.querySelector('button[type=submit]');
    if (!EMAIL_RE.test(pf.email.value.trim()) || !pf.password.value) { err.textContent = 'Please enter your email and password.'; return; }
    err.textContent = '';
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      const r = await api.post('/login', { email: pf.email.value.trim(), password: pf.password.value });
      await loadMe(true);
      // 团队登录页：回到登录页判断（是团队就进去，申请人账号会看到"不是团队账号"）；申请人登录页：直接去
      if (area === 'admin') return goTo(`/admin/login?next=${encodeURIComponent(next)}`);
      return goTo(r.role === 'applicant' ? next : '/admin');
    } catch (x) {
      btn.disabled = false; btn.textContent = 'Sign In';
      err.textContent = x.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : 'Wrong email or password.';
    }
  };
  const lf = box.querySelector('.link-form');
  lf.onsubmit = async (e) => {
    e.preventDefault();
    const err = lf.querySelector('.field-err');
    const btn = lf.querySelector('button[type=submit]');
    const email = lf.email.value.trim();
    if (!EMAIL_RE.test(email)) { err.textContent = 'Please enter a valid email'; return; }
    err.textContent = '';
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api.post('/auth/magic-link', { email, next, area });
      lf.outerHTML = `<div role="status" class="signin-sent">${ICON.mail}<b>Check your email</b>
        <p>If an account exists for ${esc(email)}, we've sent a secure sign-in link. It expires soon and can only be used once.</p>
        ${r.dev_link ? `<p style="margin-top:10px">${window.RECRUIT_DEMO ? 'Demo' : 'No email service set up'}: <a href="${esc(r.dev_link)}">open the sign-in link</a></p>` : ''}</div>`;
    } catch (x) {
      btn.disabled = false; btn.textContent = 'Email Me a Sign-In Link';
      err.textContent = x.status === 429 ? 'Too many attempts. Please wait a minute.' : 'Something went wrong.';
    }
  };
}

/** /admin/login：团队（所有者、管理员、协调员、只读）。单独一张卡片，没有网站的头和尾 */
function adminLogin(q) {
  const next = safeNext(q.get('next'), '/admin');
  if (me && me.role !== 'applicant') return goTo(next);
  const error = q.get('error') === 'link' ? LINK_ERROR
    : q.get('error') === 'sso' ? `We couldn't sign you in with your MeQilin account: ${q.get('reason') || 'please try again.'}` : '';
  const sso = meta.links?.meqilin ? `<p class="signin-or">or</p>
    <a class="btn meqilin" style="width:100%;justify-content:center;padding:12px" data-sso href="${esc(meta.links.meqilin)}/api/integrations/recruit/sso-out?to=${encodeURIComponent(next)}">Sign in with your MeQilin staff account</a>` : '';
  document.title = `Admin Sign In · ${BRAND}`;
  root().innerHTML = `<div class="signin-page"><div class="signin-card">
    <div class="who"><span class="ico">${ICON.shield}</span><div><div class="brand-name">${BRAND}</div><div class="area">Admin</div></div></div>
    <h1>Admin sign in</h1>
    <p class="signin-intro">Staff only. Sign in with your email and password, or get a one-time link by email.</p>
    ${alertBox(error)}${alertBox(me ? `You're signed in as ${me.email}, which is not a staff account.` : '')}
    ${passwordForm()}<p class="signin-or">or get a sign-in link by email</p>${linkForm()}${sso}
    ${meta.dev ? '<div class="signin-dev">Demo accounts (password <b>meqilin-demo-2026</b>): owner@ / admin@ / coord@ / viewer@meqilin.example</div>' : ''}
  </div></div>`;
  bindSignin(root(), { area: 'admin', next });
}

/** /portal/login：捐卵 / 捐精申请人。在网站里（有网站的头和尾） */
function portalLogin(q) {
  const next = safeNext(q.get('next'), '/portal');
  document.title = `Sign In · ${BRAND}`;
  root().innerHTML = site.frame('/portal/login', `<div class="signin-wrap">
    <h1>Sign in</h1>
    <p class="signin-intro">Sign in with the password you created from our invitation email. Forgot it, or haven't set one? We can email you a one-time sign-in link instead.</p>
    ${alertBox(q.get('error') === 'link' ? LINK_ERROR : '')}
    ${passwordForm()}<p class="signin-or">or get a sign-in link by email</p>${linkForm()}
    <p class="muted" style="margin-top:24px">Haven't applied yet? <a href="/egg-donor" style="text-decoration:underline">Egg donors</a> · <a href="/sperm-donor" style="text-decoration:underline">Sperm donors</a></p>
    ${meta.dev ? '<div class="signin-dev">Demo applicant: maya.demo@example.com / meqilin-demo-2026</div>' : ''}
  </div>`);
  bindSignin(root(), { area: 'portal', next });
}

/** 演示版没有服务器：邮件里的登录链接（/auth/confirm）在页面里处理。正式环境这个地址由服务器处理，到不了这里 */
async function demoConfirm(q) {
  const next = q.get('next') || '';
  try {
    const r = await api.post('/auth/confirm', { t: q.get('t'), next });
    await loadMe(true);
    goTo(r.next);
  } catch { goTo(`${next.startsWith('/admin') ? '/admin/login' : '/portal/login'}?error=link`); }
}

async function registerPage() {
  const t = currentQuery().get('t') || '';
  let info;
  try { info = await api.get(`/setup/${encodeURIComponent(t)}`); } catch (err) {
    root().innerHTML = authCard(`<h2>This link can't be used</h2><div class="notice red">${esc(err.message)}</div><a href="/forgot">Get a new link</a>`);
    return;
  }
  root().innerHTML = authCard(`<div><div class="eyebrow">${info.reset ? 'Reset password' : info.staff ? 'Team account' : 'Create your account'}</div>
      <h2 style="font-size:26px">${info.reset ? 'Choose a new password' : `Welcome${info.first_name ? `, ${esc(info.first_name)}` : ''}!`}</h2>
      <div class="small muted">Account email: <b>${esc(info.email)}</b>. ${info.staff ? '' : 'Your full application saves as you go.'}</div></div>
    <form id="sf" class="stack"><label class="field"><span>Password</span><input class="input" type="password" name="password" autocomplete="new-password" required>
      <span class="hint small muted">At least 10 characters, with a letter and a number.</span></label>
      <label class="field"><span>Confirm password</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>
      <button class="btn" style="justify-content:center;padding:10px">${info.reset ? 'Save new password' : 'Create account'}</button></form>`);
  root().querySelector('#sf').onsubmit = async (e) => {
    e.preventDefault();
    if (e.target.password.value !== e.target.password2.value) return toast("Passwords don't match", true);
    try {
      const r = await api.post(`/setup/${encodeURIComponent(t)}`, { password: e.target.password.value });
      await loadMe(true);
      replace(r.next);
      route();
    } catch (err) { toast(err.message, true); }
  };
}

function forgotPage() {
  root().innerHTML = authCard(`<div><div class="eyebrow">Forgot password</div><h2 style="font-size:26px">Reset your password</h2><div class="small muted">We'll email you a link to choose a new password.</div></div>
    <form id="ff" class="stack"><label class="field"><span>Email</span><input class="input" type="email" name="email" required></label>
    <button class="btn" style="justify-content:center;padding:10px">Send reset link</button><a href="/portal/login" class="small">Back to sign in</a></form>`);
  root().querySelector('#ff').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/forgot', { email: e.target.email.value.trim() });
      e.target.innerHTML = '<div class="notice green">If that email has an account, a reset link is on its way.</div><a href="/portal/login" class="small">Back to sign in</a>';
    } catch (err) { toast(err.message, true); }
  };
}

export async function logout(area = 'portal') {
  await api.post('/logout');
  me = null;
  if (area === 'admin') goTo('/admin/login'); else nav('/');
}

export async function route() {
  document.querySelectorAll('.modal-bg').forEach((m) => m.remove());
  const path = currentPath();
  const q = currentQuery();
  try {
    // 旧地址（以前邮件里的）：申请人现在在 /portal/login 登录
    if (path === '/login') return goTo(`/portal/login${q.size ? `?${q}` : ''}`);
    if (path === '/auth/confirm') return demoConfirm(q);
    if (path === '/admin/login') { await loadMe(); return adminLogin(q); }
    if (path === '/portal/login') {
      const u = await loadMe();
      if (u) return goTo(u.role === 'applicant' ? safeNext(q.get('next'), '/portal') : '/admin');
      return portalLogin(q);
    }
    if (path === '/register') return registerPage();
    if (path === '/forgot') return forgotPage();
    if (path.startsWith('/portal')) {
      const u = await loadMe();
      if (!u) return goTo(`/portal/login?next=${encodeURIComponent(path)}`);
      if (u.role !== 'applicant') return nav('/admin');
      document.title = `My application · ${BRAND}`;
      return (await import('./views/portal.js')).render(root(), path, { me: u, meta, nav, route, logout: () => logout('portal') });
    }
    if (path.startsWith('/admin')) {
      const u = await loadMe();
      if (!u || u.role === 'applicant') return goTo(`/admin/login?next=${encodeURIComponent(path)}`);
      document.title = `美麒麟招募后台`;
      return (await import('./views/admin.js')).render(root(), path, { me: u, meta, nav, route, logout: () => logout('admin'), roleName: ROLES[u.role] });
    }
    site.render(root(), path);
  } catch (err) {
    if (err.status === 401) { me = null; return route(); }
    root().innerHTML = `<div class="notice red" style="margin:40px">${esc(err.message)}</div>`;
  }
  window.scrollTo?.(0, 0);
}

route();
