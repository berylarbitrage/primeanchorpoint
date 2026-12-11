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
  const a = e.target.closest('a[href^="/"]');
  if (!a || e.metaKey || e.ctrlKey || a.target === '_blank' && !window.RECRUIT_DEMO) return;
  const href = a.getAttribute('href');
  if (href.startsWith('/api/')) return;
  e.preventDefault();
  nav(href);
});

export async function loadMe(force = false) {
  if (me === undefined || force) me = (await api.get('/me')).user;
  return me;
}
export const setMe = (u) => { me = u; };

// ───────── 登录 / 设密码 / 忘记密码（英文；团队后台登录在 /admin，中文） ─────────
function authCard(inner) {
  return `<div class="portal-shell"><div class="portal-top"><a href="/" style="display:flex;gap:10px;align-items:center;color:#fff">${site.LOGO}<b>${BRAND}</b></a></div>
    <div class="portal-auth card"><div class="bd stack" style="padding:26px">${inner}</div></div></div>`;
}

function loginPage(staff = false) {
  root().innerHTML = staff
    ? `<div class="login"><div class="art"><div class="row">${site.LOGO}<div><div style="font-family:var(--latin-serif);font-size:24px">MeQilin 美麒麟</div><div class="tag">DONOR RECRUITING</div></div></div>
        <div><div class="tag">美麒麟 · 招募后台</div><h1>捐献者招募</h1><p>预审、完整申请、和申请人的消息、决定和推荐人都在这里；进入筛查后自动同步到美麒麟捐献者门户。</p></div>
        <div class="small" style="opacity:.5">内部系统 · 仅限团队成员</div></div>
      <form id="lf" class="stack"><div><div class="eyebrow">Team sign-in</div><h2>团队登录</h2><div class="muted small">演示账号（密码都是 meqilin-demo-2026）：owner@ / admin@ / coord@ / viewer@meqilin.example</div></div>
        <label class="field"><span>邮箱</span><input class="input" name="email" value="admin@meqilin.example" autocomplete="username"></label>
        <label class="field"><span>密码</span><input class="input" name="password" type="password" value="meqilin-demo-2026" autocomplete="current-password"></label>
        <button class="btn" style="width:100%;justify-content:center;padding:10px">登录</button>
        <a href="/forgot" class="small">忘记密码</a></form></div>`
    : authCard(`<div><div class="eyebrow">Applicant portal</div><h2 style="font-size:26px">Welcome back</h2><div class="small muted">Sign in to continue your application. Demo: maya.demo@example.com / meqilin-demo-2026</div></div>
      <form id="lf" class="stack"><label class="field"><span>Email</span><input class="input" name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
        <button class="btn" style="justify-content:center;padding:10px">Sign in</button>
        <div class="row small"><a href="/forgot">Forgot password?</a><span class="grow"></span><a href="/apply">New here? Apply</a></div></form>`);
  root().querySelector('#lf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/login', { email: e.target.email.value.trim(), password: e.target.password.value });
      await loadMe(true);
      if (staff && r.role === 'applicant') return nav('/portal');
      nav(staff ? currentPath() : r.next);
    } catch (err) { toast(err.message, true); }
  };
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
    <button class="btn" style="justify-content:center;padding:10px">Send reset link</button><a href="/login" class="small">Back to sign in</a></form>`);
  root().querySelector('#ff').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/forgot', { email: e.target.email.value.trim() });
      e.target.innerHTML = '<div class="notice green">If that email has an account, a reset link is on its way.</div><a href="/login" class="small">Back to sign in</a>';
    } catch (err) { toast(err.message, true); }
  };
}

export async function logout() {
  await api.post('/logout');
  me = null;
  nav('/');
}

export async function route() {
  document.querySelectorAll('.modal-bg').forEach((m) => m.remove());
  const path = currentPath();
  try {
    if (path === '/login') { const u = await loadMe(); if (u) return nav(u.role === 'applicant' ? '/portal' : '/admin'); return loginPage(false); }
    if (path === '/register') return registerPage();
    if (path === '/forgot') return forgotPage();
    if (path.startsWith('/portal')) {
      const u = await loadMe();
      if (!u) return loginPage(false);
      if (u.role !== 'applicant') return nav('/admin');
      document.title = `My application · ${BRAND}`;
      return (await import('./views/portal.js')).render(root(), path, { me: u, nav, route, logout });
    }
    if (path.startsWith('/admin')) {
      const u = await loadMe();
      if (!u || u.role === 'applicant') return loginPage(true);
      document.title = `美麒麟招募后台`;
      return (await import('./views/admin.js')).render(root(), path, { me: u, nav, route, logout, roleName: ROLES[u.role] });
    }
    site.render(root(), path);
  } catch (err) {
    if (err.status === 401) { me = null; return route(); }
    root().innerHTML = `<div class="notice red" style="margin:40px">${esc(err.message)}</div>`;
  }
  window.scrollTo?.(0, 0);
}

route();
