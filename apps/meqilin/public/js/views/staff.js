// 员工与权限（只有管理员能进）：一张表勾选每个客服能做什么，勾完立即生效并留记录。
import { api } from '../api.js';
import { getMe } from '../session.js';
import { esc, fmt, toast, modal, opts } from '../ui.js';
import { ROLES, PERMISSIONS, ROLE_DEFAULTS } from '../categories.js';
import { linkModal } from './people-form.js';

// 账号状态：已开通 / 已发邀请（等本人设密码）/ 链接过期 / 停用
const accountState = (u) => {
  if (!u.active) return '<span class="pill grey">已停用</span>';
  if (u.activated_at) return u.link_pending ? '<span class="pill amber">已发重设链接</span>' : '<span class="pill">已开通</span>';
  if (u.invite_expires_at && new Date(u.invite_expires_at) < new Date()) return '<span class="pill red">邀请已过期</span>';
  return '<span class="pill amber">已发邀请，等本人设密码</span>';
};
const sendLink = async (u, done) => {
  if (!confirm(`${u.activated_at ? '给' : '重新给'} ${u.display_name} 发${u.activated_at ? '重设密码' : '邀请'}链接到 ${u.email || '（没登记邮箱）'}？${u.activated_at ? '\n对方设好新密码后旧密码作废。' : ''}`)) return;
  const r = await api.post(`/users/${u.id}/invite`, { email: Boolean(u.email) });
  linkModal(r, done);
};

const PORTAL_COLS = [['ivf', 'IVF 门户'], ['donor', '捐献者门户']];

export async function render(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '员工与权限');
  if (getMe()?.role !== 'admin') { view.innerHTML = '<div class="notice red">只有管理员可以管理员工权限</div>'; return; }
  // 捐献者门户：捐献者相关的权限排在前面，再加一列"对接中的捐献者"
  const donorSide = ctx.portal === 'donor';
  const PERMS = donorSide ? [...PERMISSIONS.filter((p) => p.group === '捐献者'), ...PERMISSIONS.filter((p) => p.group !== '捐献者')] : PERMISSIONS;
  const groups = [...new Set(PERMS.map((p) => p.group))];
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Admin · Staff</div><h1>员工与权限</h1>
    <div class="sub">管理员决定每位客服能看什么、能做什么。勾选立即生效，每次改动都记录在下方。管理员本身拥有全部权限</div></div>
    <div class="actions"><button class="btn" id="new-user">＋ 新增员工</button></div></div>
    <div class="card" style="overflow-x:auto"><table class="tbl perm-matrix"><thead>
      <tr><th rowspan="2">员工</th><th rowspan="2">角色</th><th colspan="2" class="grp">门户</th>${donorSide ? '<th rowspan="2">对接中</th>' : ''}${groups.map((g) => `<th colspan="${PERMS.filter((p) => p.group === g).length}" class="grp">${g}</th>`).join('')}<th rowspan="2"></th></tr>
      <tr>${PORTAL_COLS.map(([, l]) => `<th class="pc">${l}</th>`).join('')}${PERMS.map((p) => `<th class="pc" title="${esc(p.hint)}">${esc(p.label)}</th>`).join('')}</tr>
    </thead><tbody id="rows"></tbody></table></div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="hd"><h2>每项权限是什么</h2></div><div class="list">${PERMS.map((p) => `<div class="item"><span class="pill outline" style="min-width:56px;text-align:center">${esc(p.group)}</span><div class="grow"><div>${esc(p.label)}</div><div class="small muted">${esc(p.hint)}</div></div></div>`).join('')}</div></div>
      <div class="card"><div class="hd"><h2>改动记录</h2><span class="muted small">最近 30 条</span></div><div class="list" id="log"></div></div>
    </div>`;
  let users = [];
  const draw = async () => {
    const [list, log] = await Promise.all([api.get('/users'), api.get('/staff-log')]);
    users = list;
    view.querySelector('#rows').innerHTML = users.map((u) => {
      const admin = u.role === 'admin';
      const box = (kind, key, on) => `<td class="pc"><input type="checkbox" data-u="${u.id}" data-kind="${kind}" data-key="${key}" ${on ? 'checked' : ''} ${admin && kind === 'perm' ? 'disabled title="管理员拥有全部权限"' : ''} ${u.active ? '' : 'disabled'}></td>`;
      return `<tr class="${u.active ? '' : 'off'}">
        <td><div>${esc(u.display_name)}${u.id === getMe().id ? ' <span class="small muted">（我）</span>' : ''}</div><div class="small muted mono">${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ''}</div>
          <div class="row" style="gap:4px;margin-top:2px">${accountState(u)}${u.active ? `<button class="btn link sm" data-link="${u.id}">${u.activated_at ? '发重设密码链接' : '重发邀请'}</button>` : ''}</div></td>
        <td><span class="pill ${admin ? 'gold' : 'outline'}">${esc(ROLES[u.role] || u.role)}</span></td>
        ${PORTAL_COLS.map(([k]) => box('portal', k, u.portals.includes(k))).join('')}
        ${donorSide ? `<td class="small">${u.egg_donors || u.sperm_donors ? [u.egg_donors && `捐卵 ${u.egg_donors}`, u.sperm_donors && `捐精 ${u.sperm_donors}`].filter(Boolean).join(' · ') : '<span class="muted">—</span>'}</td>` : ''}
        ${PERMS.map((p) => box('perm', p.key, admin || u.permissions.includes(p.key))).join('')}
        <td><button class="btn sm ghost" data-edit="${u.id}">编辑</button></td></tr>`;
    }).join('');
    const name = (k) => PERMISSIONS.find((p) => p.key === k)?.label || k;
    view.querySelector('#log').innerHTML = log.map((a) => {
      const d = a.detail || {};
      const diff = d.from && d.to ? [...d.to.filter((k) => !d.from.includes(k)).map((k) => `<span style="color:var(--pay)">开通 ${esc(name(k))}</span>`),
        ...d.from.filter((k) => !d.to.includes(k)).map((k) => `<span style="color:var(--red)">关闭 ${esc(name(k))}</span>`)].join('，') : '';
      const what = a.action === 'create' ? `新增员工（${esc(ROLES[d.role] || d.role || '')}）`
        : diff || (d.changed || []).map((k) => ({ portals: '门户', role: '角色', active: '启用状态', display_name: '姓名', first_name: '名', last_name: '姓', email: '邮箱', invite: '发邀请链接', reset_link: '发重设密码链接', activated: '本人开通账号', password_reset: '本人重设密码' }[k] || k)).join('、') || '更新';
      return `<div class="item"><div class="grow"><div><b>${esc(a.by_name || '')}</b> → ${esc(a.target || '')}：${what}</div><div class="small muted">${fmt(a.at)}</div></div></div>`;
    }).join('') || '<div class="empty">还没有改动</div>';
  };

  view.querySelector('#rows').addEventListener('change', async (e) => {
    const cb = e.target.closest('input[data-u]'); if (!cb) return;
    const u = users.find((x) => x.id === Number(cb.dataset.u));
    const { kind, key } = cb.dataset;
    const list = kind === 'perm' ? u.permissions : u.portals;
    const next = cb.checked ? [...new Set([...list, key])] : list.filter((k) => k !== key);
    try {
      await api.patch(`/users/${u.id}`, kind === 'perm' ? { permissions: next } : { portals: next });
      const label = kind === 'perm' ? PERMISSIONS.find((p) => p.key === key).label : PORTAL_COLS.find(([k]) => k === key)[1];
      toast(`${u.display_name}：${cb.checked ? '开通' : '关闭'}「${label}」`);
    } catch (err) { toast(err.message, true); }
    await draw();
  });
  view.querySelector('#rows').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (b) editUser(users.find((u) => u.id === Number(b.dataset.edit)), draw);
    const l = e.target.closest('[data-link]');
    if (l) sendLink(users.find((u) => u.id === Number(l.dataset.link)), draw).catch((err) => toast(err.message, true));
  });
  view.querySelector('#new-user').onclick = () => newUser(draw);
  await draw();
}

const nameFields = (u = {}) => `<div class="grid g2"><label class="field"><span>姓 Last name *</span><input class="input" name="last_name" required value="${esc(u.last_name || '')}"></label>
  <label class="field"><span>名 First name *</span><input class="input" name="first_name" required value="${esc(u.first_name || '')}"></label></div>`;

function newUser(done) {
  const permBoxes = (role) => PERMISSIONS.map((p) => `<label class="row small" title="${esc(p.hint)}"><input type="checkbox" name="perm" value="${p.key}" ${role === 'admin' || (ROLE_DEFAULTS[role] || []).includes(p.key) ? 'checked' : ''} ${role === 'admin' ? 'disabled' : ''}> ${esc(p.label)}</label>`).join('');
  const { el } = modal({
    title: '新增员工', submit: '创建并发邀请',
    body: `<div class="stack">
      ${nameFields()}
      <div class="grid g2"><label class="field"><span>邮箱 *（邀请和重设密码链接发到这里，也可以用它登录）</span><input class="input" name="email" type="email" required autocomplete="off"></label>
        <label class="field"><span>登录用户名 *</span><input class="input" name="username" required placeholder="小写字母、数字" autocomplete="off"></label></div>
      <label class="field"><span>角色</span><select class="input" name="role">${opts(ROLES, 'cs')}</select></label>
      <div class="notice small" style="margin:0">不用设初始密码：创建后系统给对方发邀请链接（3 天有效），对方点链接自己设密码。忘记密码时在这里点"发重设密码链接"。</div>
      <label class="row small"><input type="checkbox" name="send_email" checked> 直接把邀请链接发到对方邮箱（不勾也会生成链接，可以复制用微信发）</label>
      <div><div class="small muted" style="margin-bottom:6px">门户</div><div class="row">${PORTAL_COLS.map(([k, l]) => `<label class="row small"><input type="checkbox" name="portal" value="${k}" checked> ${l}</label>`).join('')}</div></div>
      <div><div class="small muted" style="margin-bottom:6px">权限（按角色预勾，可以改）</div><div class="perm-grid" id="perms">${permBoxes('cs')}</div></div>
    </div>`,
    onSubmit: async (f) => {
      const r = await api.post('/users', {
        first_name: f.first_name.value, last_name: f.last_name.value, email: f.email.value, username: f.username.value, role: f.role.value, send_email: f.send_email.checked,
        portals: [...f.querySelectorAll('[name=portal]:checked')].map((x) => x.value),
        permissions: [...f.querySelectorAll('[name=perm]:checked')].map((x) => x.value),
      });
      toast(`已创建 ${r.display_name} 的账号`);
      setTimeout(() => linkModal(r.invite, done), 0);
      done();
    },
  });
  el.querySelector('[name=role]').onchange = (e) => { el.querySelector('#perms').innerHTML = permBoxes(e.target.value); };
  // 用户名默认取邮箱 @ 前面那段
  const un = el.querySelector('[name=username]');
  el.querySelector('[name=email]').addEventListener('input', (e) => { if (!un.dataset.touched) un.value = e.target.value.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, ''); });
  un.addEventListener('input', () => { un.dataset.touched = '1'; });
}

function editUser(u, done) {
  const self = u.id === getMe().id;
  const { el } = modal({
    title: `编辑 · ${u.display_name}`, submit: '保存',
    body: `<div class="stack">
      ${nameFields(u)}
      <label class="field"><span>邮箱 *</span><input class="input" name="email" type="email" required value="${esc(u.email || '')}"></label>
      <label class="field"><span>角色</span><select class="input" name="role" ${self ? 'disabled title="不能改自己的角色"' : ''}>${opts(ROLES, u.role)}</select></label>
      <div class="small muted">改角色不会自动改权限，权限在表格里逐项勾。</div>
      <div class="row"><span class="small muted">密码</span>${accountState(u)}<span class="grow"></span>${u.active ? `<button type="button" class="btn sm ghost" data-link>${u.activated_at ? '发重设密码链接' : '重发邀请链接'}</button>` : ''}</div>
      ${self ? '' : `<label class="row small"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> 在职（取消勾选 = 停用账号，立即下线）</label>`}
    </div>`,
    onSubmit: async (f) => {
      const body = { first_name: f.first_name.value, last_name: f.last_name.value, email: f.email.value };
      if (!self) Object.assign(body, { role: f.role.value, active: f.active.checked });
      await api.patch(`/users/${u.id}`, body);
      toast('已保存');
      done();
    },
  });
  el.querySelector('[data-link]')?.addEventListener('click', () => { el.remove(); sendLink(u, done).catch((err) => toast(err.message, true)); });
}
