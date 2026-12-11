// 客户门户 · 捐献者库（只有登录的客户能看，去身份化）：捐卵者 / 捐精者两个分页；筛选、收藏（家庭成员共用）、最多 3 位并排比较、
// 看详细档案、"请顾问介绍这位"——直接选顾问的空闲时间，员工"咨询"里看到是哪位捐献者。
import { api } from '../api.js';
import { esc, toast, fmt } from '../ui.js';
import { MEETING_METHODS, METHOD_ZH } from '../services.js';
import { tv } from '../public-donor.js';
import { slotPicker, tzLabel } from '../slot-picker.js';

const LABEL = { age: '年龄', height_cm: '身高', weight_kg: '体重', bmi: 'BMI', blood: '血型', ethnicity: '族裔', eyes: '眼睛', hair: '头发', education: '学历', amh: 'AMH', afc: 'AFC', motility: '精子活力', count: '精子密度', open_id: '孩子成年后可联系' };
const val = (p, k) => {
  const v = p[k];
  if (v === undefined || v === null || v === '') return '—';
  if (k === 'age') return `${v} 岁`;
  if (k === 'height_cm') return `${v} cm`;
  if (k === 'weight_kg') return `${v} kg`;
  if (k === 'amh') return `${v} ng/mL`;
  return tv(v, 'zh');
};
const EDU = (e) => { const s = String(e || ''); return /博士|Doctor/.test(s) ? 4 : /硕士|Master/.test(s) ? 3 : /本科|Bachelor/.test(s) && !/在读/.test(s) ? 2 : 1; };
const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'; } catch { return 'Asia/Shanghai'; } };

let kind = 'egg'; // egg 捐卵者 | sperm 捐精者
const WHO = () => (kind === 'sperm' ? '捐精者' : '捐卵者');
let view = 'list'; // list | detail | compare
let current = null;
let picked = [];
const filters = { blood: '', edu: '', age: '', height: '', fav: false, proven: false };

export async function library(pv) {
  const all = await api.get(`/portal/donors?kind=${kind}`);
  const again = () => library(pv);
  if (view === 'detail') return detail(pv, all.find((d) => d.code === current), again);
  if (view === 'compare') return compare(pv, picked.map((c) => all.find((d) => d.code === c)).filter(Boolean), again);
  const bloods = [...new Set(all.map((d) => d.profile.blood).filter(Boolean))].sort();
  const sel = (name, opts) => `<select class="input" name="${name}"><option value="">全部</option>${opts.map(([v, l]) => `<option value="${v}" ${filters[name] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  pv.innerHTML = `<div class="card"><div class="hd"><div><h2>捐献者库</h2><div class="small muted">去身份化档案，只有签约客户能看。照片、病史和家族史在匹配阶段按捐献者同意的范围提供。</div></div>
      <div class="seg lib-kind" style="margin-left:auto"><button data-k="egg" class="${kind === 'egg' ? 'on' : ''}">捐卵者</button><button data-k="sperm" class="${kind === 'sperm' ? 'on' : ''}">捐精者</button></div></div>
    <div class="bd"><form class="lib-filter" id="lf">
      <label>血型${sel('blood', bloods.map((b) => [b, b]))}</label>
      <label>学历${sel('edu', [['2', '本科及以上'], ['3', '硕士及以上']])}</label>
      <label>年龄${sel('age', [['0-25', '25 岁及以下'], ['26-29', '26–29 岁'], ['30-99', '30 岁及以上']])}</label>
      <label>身高${sel('height', kind === 'sperm' ? [['175', '175 cm 以上'], ['180', '180 cm 以上']] : [['165', '165 cm 以上'], ['170', '170 cm 以上']])}</label>
      <label class="row"><input type="checkbox" name="proven" ${filters.proven ? 'checked' : ''}> 有过成功捐献</label>
      <label class="row"><input type="checkbox" name="fav" ${filters.fav ? 'checked' : ''}> 只看收藏</label>
    </form><div class="row wrap lib-bar"><span class="small muted" id="lib-n"></span><span class="grow"></span>
      <span class="small" id="cmp-n"></span><button class="btn sm" id="cmp-go" ${picked.length >= 2 ? '' : 'disabled'}>并排比较</button></div>
    <div class="lib-grid" id="lg"></div></div></div>`;
  const f = pv.querySelector('#lf');
  pv.querySelector('.lib-kind').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b && b.dataset.k !== kind) { kind = b.dataset.k; picked = []; Object.assign(filters, { blood: '', edu: '', age: '', height: '', fav: false, proven: false }); again(); } };
  const draw = () => {
    Object.assign(filters, { blood: f.blood.value, edu: f.edu.value, age: f.age.value, height: f.height.value, proven: f.proven.checked, fav: f.fav.checked });
    const [a0, a1] = (filters.age || '0-999').split('-').map(Number);
    const rows = all.filter((d) => (!filters.blood || d.profile.blood === filters.blood) && (!filters.edu || EDU(d.profile.education) >= Number(filters.edu))
      && (!filters.age || (d.profile.age >= a0 && d.profile.age <= a1)) && (!filters.height || (d.profile.height_cm || 0) >= Number(filters.height))
      && (!filters.proven || d.proven) && (!filters.fav || d.fav));
    pv.querySelector('#lib-n').textContent = `共 ${rows.length} 位${all.some((d) => d.fav) ? ` · 已收藏 ${all.filter((d) => d.fav).length} 位` : ''}`;
    pv.querySelector('#cmp-n').textContent = picked.length ? `已选 ${picked.length} / 3 位比较` : '勾选 2–3 位可以并排比较';
    pv.querySelector('#cmp-go').disabled = picked.length < 2;
    pv.querySelector('#lg').innerHTML = rows.map((d) => `<div class="lib-card${d.fav ? ' fav' : ''}">
        <div class="lib-top"><span class="lib-code">${esc(d.code)}</span>${d.proven ? '<span class="badge-gold">★ 有过成功捐献</span>' : ''}<span class="grow"></span>
          <button class="lib-heart" data-fav="${esc(d.code)}" title="${d.fav ? '取消收藏' : '收藏'}">${d.fav ? '♥' : '♡'}</button></div>
        <div class="lib-facts">${['age', 'height_cm', 'blood', 'ethnicity', 'education', kind === 'sperm' ? 'motility' : 'amh'].filter((k) => d.profile[k] !== undefined).map((k) => `<div><span>${LABEL[k]}</span><b>${esc(val(d.profile, k))}</b></div>`).join('')}</div>
        ${d.profile.bio ? `<p class="lib-bio">${esc(d.profile.bio.slice(0, 110))}${d.profile.bio.length > 110 ? '…' : ''}</p>` : ''}
        <div class="row lib-act"><label class="small row" style="gap:5px"><input type="checkbox" data-pick="${esc(d.code)}" ${picked.includes(d.code) ? 'checked' : ''}> 比较</label><span class="grow"></span>
          <button class="btn sm" data-open="${esc(d.code)}">详细档案</button></div></div>`).join('') || `<div class="empty">没有符合条件的${WHO()}</div>`;
  };
  f.onchange = draw;
  pv.querySelector('#cmp-go').onclick = () => { view = 'compare'; again(); };
  pv.querySelector('#lg').onclick = async (e) => {
    const h = e.target.closest('[data-fav]'); const o = e.target.closest('[data-open]'); const c = e.target.closest('[data-pick]');
    if (h) { const d = all.find((x) => x.code === h.dataset.fav); await favorite(d); draw(); }
    if (o) { current = o.dataset.open; view = 'detail'; again(); }
    if (c) {
      if (c.checked && picked.length >= 3) { c.checked = false; toast('最多比较 3 位', true); return; }
      picked = c.checked ? [...picked, c.dataset.pick] : picked.filter((x) => x !== c.dataset.pick); draw();
    }
  };
  draw();
}

async function favorite(d) {
  try { const r = await api.post(`/portal/donors/${encodeURIComponent(d.code)}/favorite`, { on: !d.fav }); d.fav = r.fav; toast(d.fav ? '已收藏，家庭成员都能看到' : '已取消收藏'); } catch (err) { toast(err.message, true); }
}

function detail(pv, d, again) {
  if (!d) { view = 'list'; return again(); }
  const p = d.profile;
  pv.innerHTML = `<div class="card"><div class="hd"><div><a href="#" id="back" class="small">← ${WHO()}库</a><h2 style="margin-top:4px"><span class="code">${esc(d.code)}</span>
      ${d.proven ? `<span class="badge-gold">★ 有过成功捐献 · ${d.cycles_done} 次</span>` : ''}</h2></div>
      <button class="btn ghost" id="fav" style="margin-left:auto">${d.fav ? '♥ 已收藏' : '♡ 收藏'}</button></div>
    <div class="bd stack"><div class="lib-facts big">${Object.keys(LABEL).filter((k) => p[k] !== undefined).map((k) => `<div><span>${LABEL[k]}</span><b>${esc(val(p, k))}</b></div>`).join('')}
      ${d.region ? `<div><span>所在州</span><b>${esc(d.region)}</b></div>` : ''}</div>
      ${p.bio ? `<div><b class="small">自我介绍（${WHO()}本人写的）</b><blockquote class="lib-quote">${esc(p.bio)}</blockquote></div>` : ''}
      <div class="small muted">"有过成功捐献"表示之前的周期有过怀孕记录，不代表您周期的结果。${kind === 'sperm' ? '精子活力、密度是筛查时精液检查的数值' : 'AMH / AFC 是筛查时的数值'}，医生会结合最新检查判断。</div></div></div>
    <form class="card" id="ask"><div class="hd"><div><h2>请顾问介绍这位</h2><div class="small muted">选一个会议时间，顾问会准备这位${WHO()}的照片和更详细的资料</div></div></div><div class="bd stack">
      <div class="grid g2"><label class="field"><span>方式</span><select class="input" name="method">${MEETING_METHODS.map((k) => `<option value="${k}" ${k === 'wechat' ? 'selected' : ''}>${esc(METHOD_ZH[k])}</option>`).join('')}</select></label>
        <div class="field"><span>时区（按您的手机 / 电脑）</span><input type="hidden" name="tz" value="${esc(myTz())}"><div class="input tz-show">${esc(tzLabel(myTz()))}</div></div></div>
      <div class="field"><span>选一个顾问有空的时间 <small class="muted">已换算成您的时区，每次约 30 分钟。</small></span><div class="slots" id="ask-slots"><div class="muted">正在加载顾问的空闲时间…</div></div></div>
      <label class="row small" style="gap:6px"><input type="checkbox" name="any_time"> 这些时间都不合适，请顾问和我约</label>
      <label class="field"><span>想特别问的（选填）</span><textarea class="input" name="note" rows="2" maxlength="1000" placeholder="比如：家族病史、学历细节、能不能看照片"></textarea></label>
      <div><button class="btn">提交</button></div></div></form>`;
  pv.querySelector('#back').onclick = (e) => { e.preventDefault(); view = 'list'; again(); };
  pv.querySelector('#fav').onclick = async () => { await favorite(d); detail(pv, d, again); };
  const f = pv.querySelector('#ask');
  let pick = null;
  api.get('/public/slots').then((r) => { pick = slotPicker(pv.querySelector('#ask-slots'), r.slots, { tz: f.tz.value, noSlots: '最近两周顾问的时间都约满了，请勾下面"请顾问和我约"。' }); }).catch(() => {});
  f.onsubmit = async (e) => {
    e.preventDefault();
    const slot = f.any_time.checked ? null : pick?.get();
    try {
      const r = await api.post(`/portal/donors/${encodeURIComponent(d.code)}/ask`, { method: f.method.value, timezone: f.tz.value, slot_at: slot || undefined, any_time: f.any_time.checked, note: f.note.value });
      toast(r.slot_at ? `已约好 ${fmt(r.slot_at, f.tz.value)}，顾问会准备资料` : '已提交，顾问会尽快和您约时间');
      d.fav = true; view = 'list'; again();
    } catch (err) { toast(err.message, true); }
  };
}

function compare(pv, list, again) {
  if (list.length < 2) { view = 'list'; return again(); }
  const keys = Object.keys(LABEL).filter((k) => list.some((d) => d.profile[k] !== undefined));
  pv.innerHTML = `<div class="card"><div class="hd"><div><a href="#" id="back" class="small">← ${WHO()}库</a><h2 style="margin-top:4px">并排比较</h2></div>
      <button class="btn ghost sm" id="clear" style="margin-left:auto">清空比较</button></div>
    <div class="bd"><div class="tbl-wrap"><table class="lib-cmp"><thead><tr><th></th>${list.map((d) => `<th><span class="code">${esc(d.code)}</span>${d.fav ? ' ♥' : ''}</th>`).join('')}</tr></thead><tbody>
      <tr><td>有过成功捐献</td>${list.map((d) => `<td>${d.proven ? `★ ${d.cycles_done} 次` : '—'}</td>`).join('')}</tr>
      ${keys.map((k) => `<tr><td>${LABEL[k]}</td>${list.map((d) => `<td>${esc(val(d.profile, k))}</td>`).join('')}</tr>`).join('')}
      <tr><td>所在州</td>${list.map((d) => `<td>${esc(d.region || '—')}</td>`).join('')}</tr>
      <tr><td>自我介绍</td>${list.map((d) => `<td class="small">${esc(d.profile.bio || '—')}</td>`).join('')}</tr>
      <tr><td></td>${list.map((d) => `<td><button class="btn sm" data-open="${esc(d.code)}">详细档案 / 约顾问</button></td>`).join('')}</tr>
    </tbody></table></div></div></div>`;
  pv.querySelector('#back').onclick = (e) => { e.preventDefault(); view = 'list'; again(); };
  pv.querySelector('#clear').onclick = () => { picked = []; view = 'list'; again(); };
  pv.onclick = (e) => { const o = e.target.closest('[data-open]'); if (o) { current = o.dataset.open; view = 'detail'; again(); } };
}
