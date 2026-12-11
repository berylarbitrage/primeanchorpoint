// 外框 + 路由。两个门户共用一个单页：/ivf/... 和 /donor/...（正式环境是两个子域名）。
import { api, openDocument } from './api.js';
import { portal, currentPath, go, replace, onChange, setStepTarget } from './router.js';
import { esc, toast, fmt, BJ } from './ui.js';
import * as dashboard from './views/dashboard.js';
import * as cases from './views/cases.js';
import * as donors from './views/donors.js';
import * as calendar from './views/calendar.js';
import * as admin from './views/admin.js';
import * as clients from './views/clients.js';
import * as clinics from './views/clinics.js';
import * as staff from './views/staff.js';
import * as inquiries from './views/inquiries.js';
import { setMe } from './session.js';
import { ROLES } from './categories.js';

const SITE_PATH = /^\/((consult|services|profiles|plan|costs|faq|about)(\/.*)?)?$/;

const NAV = {
  ivf: [
    ['', '◈', '工作台'], ['inquiries', '✉', '咨询'], ['cases', '▤', '案例看板'], ['clients', '☷', '全部客户'], ['catalog', '❖', '捐献者目录'], ['calendar', '▦', '日历'],
    ['sep', '', '管理'], ['clinics', '✚', '对接诊所'], ['unfiled', '⊡', '待归档'], ['board', '◎', '缺件看板'], ['staff', '⚿', '员工与权限', 'admin'],
  ],
  donor: [
    ['', '◈', '工作台'], ['funnel', '⋮', '招募漏斗'], ['donors', '❖', '捐献者库'], ['calendar', '▦', '日历'],
    ['sep', '', '管理'], ['clinics', '✚', '对接诊所'], ['board', '◎', '缺件看板'], ['staff', '⚿', '员工与权限', 'admin'],
  ],
};

const ROUTES = [
  [/^$/, dashboard.render],
  [/^cases$/, cases.renderBoard],
  [/^cases\/(\d+)$/, cases.renderDetail],
  [/^catalog$/, donors.renderCatalog],
  [/^funnel$/, donors.renderFunnel],
  [/^donors$/, donors.renderLibrary],
  [/^donors\/(\d+)$/, donors.renderDonor],
  [/^cycles\/(\d+)$/, donors.renderCycle],
  [/^calendar$/, calendar.render],
  [/^unfiled$/, admin.renderUnfiled],
  [/^board$/, admin.renderBoard],
  [/^clients$/, clients.render],
  [/^clients\/(\d+)$/, clients.render],
  [/^clinics$/, clinics.renderList],
  [/^clinics\/(\d+)$/, clinics.renderDetail],
  [/^staff$/, staff.render],
  [/^inquiries$/, inquiries.render],
];

let me = null;
const sub = () => currentPath().replace(/^\/(ivf|donor)\/?/, '').replace(/\/$/, '');

export function nav(path) {
  const [base, step] = (path.startsWith('/') ? path : `/${portal()}/${path}`).split('#step-');
  if (step) setStepTarget(step);
  if (go(base)) route();
}
onChange(() => route());
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a || e.metaKey || e.ctrlKey) return;
  // 跳到招募网站并直接登录（整页跳转，交给浏览器）；在线演示没有另一边，只提示
  if (a.closest('.site') && a.hasAttribute('data-jump')) return; // 客户网站里的页内跳转自己处理
  if (a.hasAttribute('data-sso')) { if (window.MQ_DEMO) { e.preventDefault(); toast('演示版：正式环境点这里会直接登录招募后台（donor.meiqilin.com/admin），不用再输密码'); } return; }
  e.preventDefault();
  const href = a.getAttribute('href');
  if (href.startsWith('/api/')) openDocument(href);
  else nav(href);
});

const logo = `<svg class="logo" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#c49e64" stroke-width="1.2"/><circle cx="20" cy="20" r="15" fill="none" stroke="#c49e64" stroke-width=".5" opacity=".6"/><text x="20" y="26.5" text-anchor="middle" font-size="17" fill="#c49e64" font-family="Songti SC, Noto Serif SC, serif">麒</text></svg>`;

let links = {}; // /api/me 给的：links.recruit = 接了招募网站

function shell() {
  const p = portal();
  const cur = sub().split('/')[0];
  const items = NAV[p].filter(([, , , only]) => !only || me.role === only).map(([k, ico, label]) => (k === 'sep'
    ? `<div class="sep">${label}</div>`
    : `<a href="/${p}/${k}" class="${cur === k || (k === 'cases' && cur === 'cases') || (k === 'donors' && ['donors', 'cycles'].includes(cur)) ? 'on' : ''}"><span class="ico">${ico}</span>${label}</a>`)).join('');
  document.getElementById('root').innerHTML = `
  <div class="app">
    <aside class="side">
      <div class="brand"><div class="mark">${logo}<div><div class="cn">美麒麟</div><div class="en">MEQILIN</div></div></div></div>
      <div class="portal-switch"><a href="/ivf" class="${p === 'ivf' ? 'on' : ''}">IVF 客户</a><a href="/donor" class="${p === 'donor' ? 'on' : ''}">DONOR 捐献</a></div>
      <div class="portal-host">ivf.meiqilin.com${p === 'donor' ? '/donor' : ''}</div>
      <nav class="nav">${items}${p === 'donor' && links.recruit ? '<div class="sep">招募网站</div><a href="/api/integrations/recruit/sso-out?to=/admin" target="_blank" rel="noopener" data-sso><span class="ico">↗</span>招募后台</a>' : ''}</nav>
      <div class="me"><div class="avatar">${esc(me.display_name.slice(0, 1))}</div><div><div>${esc(me.display_name)}</div><div class="small" style="opacity:.55">${ROLES[me.role] || me.role}</div></div><button id="logout">退出</button></div>
    </aside>
    <div class="main">
      <header class="topbar"><div class="crumbs" id="crumbs"></div>
        <div class="clocks"><span>北京<b id="clk-bj"></b></span><span>圣地亚哥<b id="clk-sd"></b></span><span>蒂华纳<b id="clk-tj"></b></span></div>
      </header>
      <main class="content" id="view"></main>
    </div>
  </div>`;
  if (p === 'ivf') api.get('/inquiries/count').then((r) => { // 侧栏"咨询"后面标新咨询数
    const a = document.querySelector('.nav a[href="/ivf/inquiries"]');
    if (a && r.new) a.insertAdjacentHTML('beforeend', `<span class="nav-badge">${r.new}</span>`);
  }).catch(() => {});
  document.getElementById('logout').onclick = async () => { await api.post('/logout'); me = null; setMe(null); route(); };
  tick();
}

function tick() {
  const now = new Date().toISOString();
  const set = (id, tz) => { const el = document.getElementById(id); if (el) el.textContent = fmt(now, tz); };
  set('clk-bj', BJ); set('clk-sd', 'America/Los_Angeles'); set('clk-tj', 'America/Tijuana');
}
setInterval(tick, 30_000);

export function crumbs(...parts) {
  const el = document.getElementById('crumbs');
  // 第一段是门户名（views 里写 'ivf.meqilin' / 'donor.meqilin'）：显示成侧栏同样的叫法
  const ROOT = { 'ivf.meqilin': 'IVF 客户', 'donor.meqilin': 'DONOR 捐献' };
  if (ROOT[parts[0]]) parts[0] = ROOT[parts[0]];
  if (el) el.innerHTML = parts.map((p, i) => (i === parts.length - 1 ? `<b>${p}</b>` : p)).join(' &nbsp;/&nbsp; ');
}

function loginPage() {
  const p = portal();
  document.getElementById('root').innerHTML = `
  <div class="login">
    <div class="art">
      <div class="row">${logo.replace('class="logo"', 'class="logo" style="width:44px;height:44px"')}<div><div style="font-family:var(--serif);font-size:22px;letter-spacing:.14em">美麒麟</div><div class="tag">MEQILIN</div></div></div>
      <div><div class="tag">${p === 'ivf' ? 'IVF.MEIQILIN.COM' : 'IVF.MEIQILIN.COM/DONOR'}</div>
        <h1>${p === 'ivf' ? '客户档案门户' : '捐献者门户'}</h1>
        <p>${p === 'ivf' ? '每个客户一份档案，文件和沟通放在对应的位置。国内客服和美国团队看到的是同一份最新信息。' : '招募、建档、捐卵和捐精周期。和客户案例按编号联动，每件事只录一次。'}</p></div>
      <div class="small" style="opacity:.5">内部系统 · 仅限员工使用 · <a href="/" style="color:inherit;text-decoration:underline">客户网站</a></div>
    </div>
    <form id="login-form" class="stack">
      <div><div class="eyebrow">Staff Sign-in</div><h2>员工登录</h2><div class="muted small">演示账号（密码都是 meqilin2026）：admin 管理员 · cs 国内客服 · cs2 新客服（权限少）</div></div>
      <label class="field"><span>用户名或邮箱</span><input class="input" name="username" value="cs" autocomplete="username"></label>
      <label class="field"><span>密码</span><input class="input" name="password" type="password" value="meqilin2026" autocomplete="current-password"></label>
      <button class="btn" style="width:100%;justify-content:center;padding:10px">登录</button>
      <div class="muted small">新员工用管理员发的邀请链接设密码；忘记密码请找管理员发重设链接。第一期上线前加两步验证（TOTP）。</div>
    </form>
  </div>`;
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api.post('/login', { username: f.get('username'), password: f.get('password') });
      const next = new URLSearchParams(location.search).get('next') || '';
      if (next.startsWith('/api/integrations/recruit/sso-out')) { location.href = next; return; }
      route();
    } catch (err) { toast(err.message, true); }
  };
}

async function joinPage(token) {
  const root = document.getElementById('root');
  let info;
  try { info = await api.get(`/staff-invite/${encodeURIComponent(token)}`); } catch (err) {
    root.innerHTML = `<div class="login"><div class="stack" style="max-width:420px;margin:80px auto"><h2>链接不能用</h2><div class="notice red">${esc(err.message)}</div><a href="/ivf">去登录</a></div></div>`;
    return;
  }
  root.innerHTML = `<div class="portal-shell"><div class="portal-top"><b>美麒麟</b><span class="small" style="opacity:.7">员工系统</span></div>
    <form class="portal-auth card" id="jf"><div class="bd stack">
      <div><div class="eyebrow">${info.reset ? 'Reset password' : 'Welcome'}</div><h2>${info.reset ? '重新设置密码' : '开通员工账号'}</h2>
        <div class="small muted">${esc(info.name)}您好。登录名 <b class="mono">${esc(info.username)}</b>（也可以用邮箱 ${esc(info.email || '')} 登录）。${info.reset ? '设好后旧密码作废，其他设备上的登录会退出。' : ''}</div></div>
      <label class="field"><span>密码（至少 8 位，要有字母和数字）</span><input class="input" type="password" name="password" autocomplete="new-password" required></label>
      <label class="field"><span>再输一次</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>
      <button class="btn" style="justify-content:center">${info.reset ? '保存新密码' : '开通并登录'}</button></div></form></div>`;
  root.querySelector('#jf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.password.value !== f.password2.value) return toast('两次密码不一样', true);
    try {
      const r = await api.post(`/staff-invite/${encodeURIComponent(token)}`, { password: f.password.value });
      toast(info.reset ? '密码已更新' : '开通成功');
      me = null; root.innerHTML = '';
      if (go(`/${r.portal || 'ivf'}`)) route();
    } catch (err) { toast(err.message, true); }
  };
}

export async function route() {
  document.querySelectorAll('.modal-bg').forEach((m) => m.remove()); // 换页时关掉没关的弹窗
  // 客户门户：不走员工登录
  if (currentPath().startsWith('/portal')) {
    try { return await (await import('./views/portal.js')).render(); } catch (err) { document.getElementById('root').innerHTML = `<div class="notice red" style="margin:40px">${esc(err.message)}</div>`; return; }
  }
  // 给客户看的网站：首页、服务详情、捐卵者库、费用、常见问题、关于我们、约会议和状态页
  if (SITE_PATH.test(currentPath())) return (await import('./views/site.js')).render();
  // 员工邀请 / 重设密码链接：/join/<链接>
  const j = currentPath().match(/^\/join\/(.+)$/);
  if (j) return joinPage(window.MQ_DEMO ? j[1].replaceAll('/', '-') : j[1]);
  if (!currentPath().match(/^\/(ivf|donor)/)) replace('/ivf');
  if (!me) { const r = await api.get('/me'); me = r.user; links = r.links || {}; setMe(me); }
  if (!me) return loginPage();
  shell();
  const path = sub();
  const view = document.getElementById('view');
  const hit = ROUTES.find(([re]) => re.test(path));
  if (!hit) { view.innerHTML = '<div class="empty">页面不存在</div>'; return; }
  const params = path.match(hit[0]).slice(1);
  view.innerHTML = '<div class="empty">加载中…</div>';
  try {
    await hit[1](view, params, { me, portal: portal(), nav, crumbs, refresh: route });
  } catch (err) {
    if (err.status === 401) { me = null; return loginPage(); }
    view.innerHTML = `<div class="notice red">${esc(err.message)}</div>`;
  }
  window.scrollTo?.(0, 0);
}

route();
