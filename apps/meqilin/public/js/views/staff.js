// 员工与权限（只有管理员能进）：一张表勾选每个客服能做什么，勾完立即生效并留记录。
import { api } from '../api.js';
import { getMe } from '../session.js';
import { esc, fmt, toast, modal, opts } from '../ui.js';
import { ROLES, PERMISSIONS, ROLE_DEFAULTS } from '../categories.js';

const PORTAL_COLS = [['ivf', 'IVF 门户'], ['donor', '捐献者门户']];

export async function render(view, _p, ctx) {
  ctx.crumbs(`${ctx.portal}.meqilin`, '员工与权限');
  if (getMe()?.role !== 'admin') { view.innerHTML = '<div class="notice red">只有管理员可以管理员工权限</div>'; return; }
  const groups = [...new Set(PERMISSIONS.map((p) => p.group))];
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">Admin · Staff</div><h1>员工与权限</h1>
    <div class="sub">管理员决定每位客服能看什么、能做什么。勾选立即生效，每次改动都记录在下方。管理员本身拥有全部权限</div></div>
    <div class="actions"><button class="btn" id="new-user">＋ 新增员工</button></div></div>
    <div class="card" style="overflow-x:auto"><table class="tbl perm-matrix"><thead>
      <tr><th rowspan="2">员工</th><th rowspan="2">角色</th><th colspan="2" class="grp">门户</th>${groups.map((g) => `<th colspan="${PERMISSIONS.filter((p) => p.group === g).length}" class="grp">${g}</th>`).join('')}<th rowspan="2"></th></tr>
      <tr>${PORTAL_COLS.map(([, l]) => `<th class="pc">${l}</th>`).join('')}${PERMISSIONS.map((p) => `<th class="pc" title="${esc(p.hint)}">${esc(p.label)}</th>`).join('')}</tr>
    </thead><tbody id="rows"></tbody></table></div>
    <div class="grid g2" style="margin-top:18px">
      <div class="card"><div class="hd"><h2>每项权限是什么</h2></div><div class="list">${PERMISSIONS.map((p) => `<div class="item"><span class="pill outline" style="min-width:56px;text-align:center">${esc(p.group)}</span><div class="grow"><div>${esc(p.label)}</div><div class="small muted">${esc(p.hint)}</div></div></div>`).join('')}</div></div>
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
        <td><div>${esc(u.display_name)}${u.id === getMe().id ? ' <span class="small muted">（我）</span>' : ''}</div><div class="small muted mono">${esc(u.username)}${u.active ? '' : ' · 已停用'}</div></td>
        <td><span class="pill ${admin ? 'gold' : 'outline'}">${esc(ROLES[u.role] || u.role)}</span></td>
        ${PORTAL_COLS.map(([k]) => box('portal', k, u.portals.includes(k))).join('')}
        ${PERMISSIONS.map((p) => box('perm', p.key, admin || u.permissions.includes(p.key))).join('')}
        <td><button class="btn sm ghost" data-edit="${u.id}">编辑</button></td></tr>`;
    }).join('');
    const name = (k) => PERMISSIONS.find((p) => p.key === k)?.label || k;
    view.querySelector('#log').innerHTML = log.map((a) => {
      const d = a.detail || {};
      const diff = d.from && d.to ? [...d.to.filter((k) => !d.from.includes(k)).map((k) => `<span style="color:var(--pay)">开通 ${esc(name(k))}</span>`),
        ...d.from.filter((k) => !d.to.includes(k)).map((k) => `<span style="color:var(--red)">关闭 ${esc(name(k))}</span>`)].join('，') : '';
      const what = a.action === 'create' ? `新增员工（${esc(ROLES[d.role] || d.role || '')}）`
        : diff || (d.changed || []).map((k) => ({ portals: '门户', role: '角色', active: '启用状态', display_name: '姓名', password: '重设密码' }[k] || k)).join('、') || '更新';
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
  });
  view.querySelector('#new-user').onclick = () => newUser(draw);
  await draw();
}

function newUser(done) {
  const permBoxes = (role) => PERMISSIONS.map((p) => `<label class="row small" title="${esc(p.hint)}"><input type="checkbox" name="perm" value="${p.key}" ${role === 'admin' || (ROLE_DEFAULTS[role] || []).includes(p.key) ? 'checked' : ''} ${role === 'admin' ? 'disabled' : ''}> ${esc(p.label)}</label>`).join('');
  const { el } = modal({
    title: '新增员工', submit: '创建账号',
    body: `<div class="stack">
      <div class="grid g2"><label class="field"><span>姓名 *</span><input class="input" name="display_name" required></label>
        <label class="field"><span>登录用户名 *</span><input class="input" name="username" required placeholder="小写字母、数字" autocomplete="off"></label></div>
      <div class="grid g2"><label class="field"><span>角色</span><select class="input" name="role">${opts(ROLES, 'cs')}</select></label>
        <label class="field"><span>初始密码 *（至少 8 位）</span><input class="input" name="password" type="text" required minlength="8" autocomplete="off"></label></div>
      <div><div class="small muted" style="margin-bottom:6px">门户</div><div class="row">${PORTAL_COLS.map(([k, l]) => `<label class="row small"><input type="checkbox" name="portal" value="${k}" checked> ${l}</label>`).join('')}</div></div>
      <div><div class="small muted" style="margin-bottom:6px">权限（按角色预勾，可以改）</div><div class="perm-grid" id="perms">${permBoxes('cs')}</div></div>
    </div>`,
    onSubmit: async (f) => {
      await api.post('/users', {
        display_name: f.display_name.value, username: f.username.value, role: f.role.value, password: f.password.value,
        portals: [...f.querySelectorAll('[name=portal]:checked')].map((x) => x.value),
        permissions: [...f.querySelectorAll('[name=perm]:checked')].map((x) => x.value),
      });
      toast(`已创建 ${f.display_name.value} 的账号`);
      done();
    },
  });
  el.querySelector('[name=role]').onchange = (e) => { el.querySelector('#perms').innerHTML = permBoxes(e.target.value); };
}

function editUser(u, done) {
  const self = u.id === getMe().id;
  modal({
    title: `编辑 · ${u.display_name}`, submit: '保存',
    body: `<div class="stack">
      <label class="field"><span>姓名</span><input class="input" name="display_name" value="${esc(u.display_name)}"></label>
      <label class="field"><span>角色</span><select class="input" name="role" ${self ? 'disabled title="不能改自己的角色"' : ''}>${opts(ROLES, u.role)}</select></label>
      <div class="small muted">改角色不会自动改权限，权限在表格里逐项勾。</div>
      <label class="field"><span>重设密码（留空不改；改了会让他重新登录）</span><input class="input" name="password" type="text" minlength="8" autocomplete="off"></label>
      ${self ? '' : `<label class="row small"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> 在职（取消勾选 = 停用账号，立即下线）</label>`}
    </div>`,
    onSubmit: async (f) => {
      const body = { display_name: f.display_name.value };
      if (!self) Object.assign(body, { role: f.role.value, active: f.active.checked });
      if (f.password.value) body.password = f.password.value;
      await api.patch(`/users/${u.id}`, body);
      toast('已保存');
      done();
    },
  });
}
