// 表单小部件：电话（选国家区号 + 号码）、WhatsApp、地址分字段 + 验证、语言、国家、姓名分开。
// 客户成员、诊所联系人、捐献者身份共用。读值用 readPhone / readAddress。
import { api } from '../api.js';
import { currentPath } from '../router.js';
import { esc, toast } from '../ui.js';
import { COUNTRY_LIST, COUNTRY, LANGUAGES, STATES, parsePhone, formatPhone, emptyAddress, checkAddress, langList } from '../intl.js';

const dialOpts = (sel) => {
  const seen = new Set();
  return COUNTRY_LIST.filter((c) => c.dial && !seen.has(c.code) && seen.add(c.code))
    .map((c) => `<option value="${c.dial}|${c.code}" ${sel === c.code ? 'selected' : ''}>${esc(c.zh)} +${c.dial}</option>`).join('');
};

/** 电话：国家区号下拉 + 号码。val 是 "+86 186..." 或空；country 是没有值时默认的国家 */
export function phoneField(name, label, val, { country = 'CN', attrs = '', hint = '' } = {}) {
  const p = parsePhone(val || '', country);
  const code = COUNTRY[p.country] ? p.country : COUNTRY[country] ? country : 'CN';
  const masked = val === '***';
  return `<div class="field"><span>${label}${hint ? ` <span class="muted small">${esc(hint)}</span>` : ''}</span><div class="phone-in" data-phone="${name}">
    <select class="input" name="${name}__dial" ${attrs} ${masked ? 'disabled' : ''}>${dialOpts(code)}</select>
    <input class="input" name="${name}" value="${esc(masked ? '***' : p.number)}" inputmode="tel" placeholder="号码" ${attrs} ${masked ? 'disabled' : ''}></div></div>`;
}
/** 读电话："+86 18605550191"；空返回 ''；看不到（***）返回 undefined（不提交） */
export function readPhone(root, name) {
  const num = root.querySelector(`[name="${name}"]`);
  if (!num || num.disabled) return undefined;
  const raw = num.value.trim();
  if (!raw) return '';
  if (raw.startsWith('+')) return raw;
  const dial = root.querySelector(`[name="${name}__dial"]`).value.split('|')[0];
  return formatPhone(dial, raw.replace(/\D/g, '').replace(/^0+/, '')); // 去掉国内拨号的 0
}

/**
 * 语言多选：点选，先点的是主要语言（标"主"）。值存在隐藏输入框里，比如 "zh,en"，后端拆成 language + languages。
 * vals：数组或 "zh,en"。attrs 里有 disabled 就不能改。
 */
export const langPick = (name, vals, attrs = '') => {
  const list = langList(vals);
  const off = /\bdisabled\b/.test(attrs);
  const order = [...list, ...Object.keys(LANGUAGES).filter((k) => !list.includes(k))];
  return `<div class="lang-pick" data-lang-pick><input type="hidden" name="${name}" value="${esc(list.join(','))}">
    ${order.map((k) => `<button type="button" data-l="${k}" class="${list.includes(k) ? 'on' : ''}" ${off ? 'disabled' : ''}>${esc(LANGUAGES[k])}${list[0] === k ? '<i>主</i>' : ''}</button>`).join('')}</div>`;
};
if (typeof document !== 'undefined' && !window.__langPick) {
  window.__langPick = true;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang-pick] button[data-l]');
    if (!b || b.disabled) return;
    const box = b.closest('[data-lang-pick]');
    const input = box.querySelector('input[type=hidden]');
    let list = langList(input.value);
    list = list.includes(b.dataset.l) ? list.filter((x) => x !== b.dataset.l) : [...list, b.dataset.l];
    input.value = list.join(',');
    box.querySelectorAll('button[data-l]').forEach((x) => {
      x.classList.toggle('on', list.includes(x.dataset.l));
      x.innerHTML = `${esc(LANGUAGES[x.dataset.l])}${list[0] === x.dataset.l ? '<i>主</i>' : ''}`;
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
export const langSelect = (name, val, attrs = '') => `<select class="input" name="${name}" ${attrs}>${Object.entries(LANGUAGES).map(([k, v]) => `<option value="${k}" ${val === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
export const countrySelect = (name, val, attrs = '', { blank = false } = {}) => `<select class="input" name="${name}" ${attrs}>${blank ? '<option value="">—</option>' : ''}${COUNTRY_LIST.map((c) => `<option value="${c.code}" ${val === c.code ? 'selected' : ''}>${esc(c.zh)}</option>`).join('')}</select>`;

const stateInput = (prefix, country, val, attrs) => {
  const st = STATES[country];
  const label = COUNTRY[country]?.state || '州 / 省';
  return `<label class="field"><span>${esc(label)}</span>${st
    ? `<select class="input" name="${prefix}state" ${attrs}><option value="">—</option>${Object.entries(st).map(([k, v]) => `<option value="${k}" ${String(val || '').toUpperCase() === k || val === v ? 'selected' : ''}>${esc(v)}${k.length <= 3 && k !== v ? ` (${k})` : ''}</option>`).join('')}</select>`
    : `<input class="input" name="${prefix}state" value="${esc(val || '')}" ${attrs}>`}</label>`;
};

/** 地址：国家、街道、门牌 / 单元、城市、州省、邮编，加"验证地址"按钮。prefix 区分同一表单里的几个地址 */
export function addressFields(prefix, addr, { country = 'CN', attrs = '', title = '地址', masked = false } = {}) {
  if (masked) return `<div class="field"><span>${esc(title)}</span><div class="muted small">*** 没有看联系方式的权限</div></div>`;
  const a = { ...emptyAddress(country), ...(addr || {}) };
  if (!a.country) a.country = country;
  return `<fieldset class="addr" data-addr="${prefix}"><legend>${esc(title)}${a.verified ? ' <span class="pill" title="验证过">✓ 已验证</span>' : ''}</legend>
    <div class="grid g3">
      <label class="field"><span>国家 / 地区</span>${countrySelect(`${prefix}country`, a.country, attrs)}</label>
      <label class="field" style="grid-column:span 2"><span>街道地址</span><input class="input" name="${prefix}line1" value="${esc(a.line1)}" placeholder="${a.country === 'CN' ? '如：浦东新区世纪大道 100 号' : 'e.g. 1200 Harbor View Dr'}" ${attrs}></label>
    </div>
    <div class="grid g4">
      <label class="field"><span>门牌 / 单元（选填）</span><input class="input" name="${prefix}line2" value="${esc(a.line2)}" placeholder="Suite / Apt / 室" ${attrs}></label>
      <label class="field"><span>城市</span><input class="input" name="${prefix}city" value="${esc(a.city)}" ${attrs}></label>
      <span data-state>${stateInput(prefix, a.country, a.state, attrs)}</span>
      <label class="field"><span>邮编</span><input class="input" name="${prefix}postal" value="${esc(a.postal)}" placeholder="${esc(COUNTRY[a.country]?.postalHint || '')}" ${attrs}></label>
    </div>
    ${attrs.includes('disabled') ? '' : `<div class="row small"><button type="button" class="btn sm ghost" data-verify-addr="${prefix}">验证地址</button><span class="grow addr-msg" data-addr-msg="${prefix}"></span></div>`}
  </fieldset>`;
}
export function readAddress(root, prefix) {
  const box = root.querySelector(`[data-addr="${prefix}"]`);
  if (!box) return undefined;
  const v = (k) => box.querySelector(`[name="${prefix}${k}"]`)?.value.trim() || '';
  const a = { country: v('country'), line1: v('line1'), line2: v('line2'), city: v('city'), state: v('state'), postal: v('postal') };
  if (box.dataset.verified) a.verified = box.dataset.verified;
  return a;
}

/** 绑定地址行为：换国家时州省换成下拉 / 文字；点"验证地址"先本地检查，再问后端（配了 Google 就做真实验证） */
export function bindAddresses(root) {
  root.addEventListener('change', (e) => {
    const box = e.target.closest('[data-addr]');
    if (!box) return;
    delete box.dataset.verified;
    const prefix = box.dataset.addr;
    if (e.target.name === `${prefix}country`) {
      box.querySelector('[data-state]').innerHTML = stateInput(prefix, e.target.value, '', '');
      box.querySelector(`[name="${prefix}postal"]`).placeholder = COUNTRY[e.target.value]?.postalHint || '';
    }
  });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-verify-addr]');
    if (!b) return;
    const prefix = b.dataset.verifyAddr;
    const box = root.querySelector(`[data-addr="${prefix}"]`);
    const msg = root.querySelector(`[data-addr-msg="${prefix}"]`);
    const a = readAddress(root, prefix);
    const local = checkAddress(a, { required: true });
    if (local.errors.length) { msg.innerHTML = `<span style="color:var(--red)">${esc(local.errors.join('；'))}</span>`; return; }
    b.disabled = true; msg.textContent = '验证中…';
    try {
      const r = await api.post(currentPath().startsWith('/portal') ? '/portal/address/validate' : '/address/validate', a);
      const bits = [];
      if (r.errors?.length) bits.push(`<span style="color:var(--red)">${esc(r.errors.join('；'))}</span>`);
      if (r.warnings?.length) bits.push(`<span style="color:var(--amber-700,#9a6b00)">${esc(r.warnings.join('；'))}</span>`);
      if (r.ok && !r.errors?.length) {
        bits.unshift(r.confirmed ? '<span class="pill">✓ 地址存在</span>' : `<span class="pill amber">格式正确${r.provider === 'local' ? '（只检查了格式）' : '，但没完全确认'}</span>`);
        if (r.confirmed) box.dataset.verified = new Date().toISOString().slice(0, 10);
      }
      if (r.suggestion) bits.push(`建议：<b>${esc(r.formatted || '')}</b> <button type="button" class="btn sm ghost" data-use-addr>用这个</button>`);
      msg.innerHTML = bits.join(' ');
      const use = msg.querySelector('[data-use-addr]');
      if (use) use.onclick = () => {
        for (const [k, v] of Object.entries(r.suggestion)) { const x = box.querySelector(`[name="${prefix}${k}"]`); if (x && v) x.value = v; }
        box.dataset.verified = new Date().toISOString().slice(0, 10);
        msg.innerHTML = '<span class="pill">✓ 已换成验证过的地址</span>';
      };
      // 州 / 省规范成代码
      if (r.addr?.state) { const s = box.querySelector(`[name="${prefix}state"]`); if (s && s.tagName === 'SELECT') s.value = r.addr.state; }
    } catch (err) { msg.textContent = ''; toast(err.message, true); } finally { b.disabled = false; }
  });
}

/** 中文姓 / 名 + 英文 First / Last（护照拼写） */
export function nameFields(p = {}, { prefix = 'p_', attrs = '', zh = true } = {}) {
  const f = (n, label, val, ph = '') => `<label class="field"><span>${label}</span><input class="input" name="${prefix}${n}" value="${esc(val ?? '')}" placeholder="${ph}" ${attrs}></label>`;
  return `${zh ? `<div class="grid g4">${f('cn_last', '中文姓 *', p.cn_last, '郑')}${f('cn_first', '中文名', p.cn_first, '晓雯')}${f('en_first', '英文名 First（护照）', p.en_first, 'Xiaowen')}${f('en_last', '英文姓 Last（护照）', p.en_last, 'ZHENG')}</div>`
    : `<div class="grid g2">${f('first_name', '名 First *', p.first_name, '')}${f('last_name', '姓 Last *', p.last_name, '')}</div>`}`;
}
