// 家庭成员表单：客户资料和新建案例共用。一个家庭可以是一个人，也可以是两个人（各自一份资料、各自一个客户门户）。
// 身份（女方 / 男方）决定"准妈妈检查""准爸爸检查""促排取卵"这些步骤落到谁身上；"知情同意书"每人一份。
// 姓名分开填：中文姓 / 名 + 英文 First / Last（护照拼写，诊所用）；称呼（郑女士）用于微信提醒，不填按姓 + 女士 / 先生。
import { api } from '../api.js';
import { can } from '../session.js';
import { esc, toast, modal, fmt } from '../ui.js';
import { personNames, prettyPhone, whatsappLink, langsOf } from '../intl.js';
import { phoneField, readPhone, addressFields, readAddress, bindAddresses, langPick, nameFields } from './fields.js';

export const SEX = { F: '女方（准妈妈）', M: '男方（准爸爸）', '': '不区分' };
export const sexShort = (s) => ({ F: '女', M: '男' }[s] || '');

export function portalStatus(p, who = '客户') {
  const a = p.portal;
  if (!a) return '<span class="pill grey">还没开通</span>';
  if (a.active === false) return '<span class="pill red">已停用</span>';
  if (a.activated_at) return `<span class="pill">已开通</span><span class="muted small">${a.last_login_at ? ` 上次登录 ${fmt(a.last_login_at)}` : ' 还没登录过'}</span>`;
  const expired = a.expires && new Date(a.expires) < new Date();
  return `<span class="pill ${expired ? 'red' : 'amber'}">${expired ? '链接已过期' : `已发链接，等${who}设置`}</span>`;
}

let seq = 0;
/** 一个成员的卡片。p：成员（新的为 {}）；opts.editable / opts.contactLocked / opts.removable / opts.country（默认国家） */
export function personCard(p = {}, i = 0, { editable = true, contactLocked = false, removable = true, country = 'CN' } = {}) {
  const dis = editable ? '' : 'disabled';
  const lock = contactLocked ? 'disabled title="没有看联系方式的权限"' : dis;
  const f = (name, label, val, attrs = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;
  const n = personNames(p);
  const addrMasked = contactLocked || p.address?.masked;
  return `<div class="person card" data-person data-id="${p.id || ''}">
    <div class="hd"><h3>成员 ${i + 1}${n.label ? ` · ${esc(n.label)}` : ''}</h3>
      ${editable && removable ? '<button type="button" class="btn link sm" data-remove-person title="删除这位（名下有步骤、文件就不能删）">删除</button>' : ''}</div>
    <div class="bd stack">
      ${nameFields(p, { attrs: dis })}
      <div class="grid g4">
        ${f('p_name_zh', '称呼（微信提醒用）', p.name_zh, `placeholder="不填自动：姓 + 女士 / 先生" ${dis}`)}
        <label class="field"><span>身份</span><select class="input" name="p_sex" ${dis}>${Object.entries(SEX).map(([k, v]) => `<option value="${k}" ${(p.sex || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        ${f('p_birth_date', '出生日期', p.birth_date ? String(p.birth_date).slice(0, 10) : '', `type="date" ${dis}`)}
        <div class="field" style="grid-column:1/-1"><span>沟通语言 <span class="muted small">可多选，先点的是主要语言</span></span>${langPick('p_language', langsOf(p).length ? langsOf(p) : ['zh'], dis)}</div>
      </div>
      <div class="grid g4">
        ${f('p_wechat', '微信', p.wechat, lock)}
        ${phoneField('p_phone', '电话', p.phone, { country, attrs: lock })}
        ${phoneField('p_whatsapp', 'WhatsApp', p.whatsapp, { country, attrs: lock })}
        ${f('p_email', '邮箱', p.email, lock)}
      </div>
      ${addressFields(`pa${seq++}_`, p.address?.masked ? null : p.address, { country, attrs: dis, title: '住址', masked: addrMasked })}
      <div class="grid g2">
        <div class="field"><span>打针微信提醒</span>
          <label class="row small" style="gap:8px;padding:8px 0"><input type="checkbox" name="p_remind" ${p.remind ? 'checked' : ''} ${dis}> 发给这个人，提前
            <input class="input" type="number" name="p_remind_lead_min" min="0" max="720" step="15" value="${p.remind_lead_min ?? 60}" style="width:76px" ${dis}> 分钟</label></div>
        ${f('p_notes', '备注（客户看不到）', p.notes, dis)}
      </div>
      ${p.id ? `<div class="portal-row row wrap"><b class="small">客户门户</b> ${portalStatus(p)}<span class="grow"></span>
        ${can('client.edit') ? `<button type="button" class="btn sm ghost" data-invite="${p.id}">${p.portal?.activated_at ? '重设密码链接' : p.portal ? '重新生成链接' : '生成邀请链接'}</button>
          ${p.portal ? `<button type="button" class="btn sm ghost" data-portal-active="${p.portal.active === false ? 1 : 0}" data-pid="${p.id}">${p.portal.active === false ? '恢复' : '停用'}</button>` : ''}` : ''}</div>`
        : '<div class="muted small">保存后可以给这位成员单独发客户门户的邀请链接（每人一个账号）。</div>'}
    </div></div>`;
}

/** 从表单里读出成员列表（看不到联系方式的人不提交联系方式） */
export function readPeople(root, { contactLocked = false } = {}) {
  return [...root.querySelectorAll('[data-person]')].map((el) => {
    const v = (n) => el.querySelector(`[name=p_${n}]`)?.value ?? '';
    const p = { id: Number(el.dataset.id) || undefined, cn_last: v('cn_last'), cn_first: v('cn_first'), en_first: v('en_first'), en_last: v('en_last'),
      name_zh: v('name_zh').trim(), sex: v('sex'), birth_date: v('birth_date'), notes: v('notes'), language: v('language'),
      remind: el.querySelector('[name=p_remind]').checked, remind_lead_min: Number(v('remind_lead_min') || 60) };
    if (!p.name_zh && p.cn_last.trim()) p.name_zh = `${p.cn_last.trim()}${p.sex === 'M' ? '先生' : p.sex === 'F' ? '女士' : ''}`;
    if (!contactLocked) {
      Object.assign(p, { wechat: v('wechat'), email: v('email'), phone: readPhone(el, 'p_phone'), whatsapp: readPhone(el, 'p_whatsapp') });
      const prefix = el.querySelector('[data-addr]')?.dataset.addr;
      if (prefix) p.address = readAddress(el, prefix);
    }
    return p;
  });
}

/** 成员表单的按钮：地址验证、门户邀请 / 重设密码 / 停用。onChange：门户状态变了以后刷新 */
export function bindPeople(root, { onChange } = {}) {
  bindAddresses(root);
  root.addEventListener('click', async (e) => {
    const inv = e.target.closest('[data-invite]');
    const act = e.target.closest('[data-portal-active]');
    try {
      if (inv) {
        const email = inv.closest('[data-person]').querySelector('[name=p_email]')?.value.trim();
        inviteModal(Number(inv.dataset.invite), email, onChange);
      }
      if (act) {
        const on = act.dataset.portalActive === '1';
        if (!on && !confirm('停用后这位客户马上退出、不能再登录门户。确定？')) return;
        await api.patch(`/people/${act.dataset.pid}/portal`, { active: on });
        toast(on ? '已恢复' : '已停用，已退出所有设备');
        onChange?.();
      }
    } catch (err) { toast(err.message, true); }
  });
}

/** 生成链接 → 复制（微信发）或直接发邮件。target：家庭成员 id，或 { url, donor: true } */
export function inviteModal(target, email, onChange) {
  const donor = typeof target === 'object' && target.donor;
  const url = typeof target === 'object' ? target.url : `/people/${target}/invite`;
  const who = donor ? '捐献者' : '客户';
  modal({
    title: `${who}门户链接`, submit: '生成链接',
    body: `<div class="stack small">
      <div>${donor ? '每位捐献者一个账号，能看自己的进度、要做的事、打针日历、预约和视频通话，上传文件；看不到客户是谁。' : '每位成员一个账号，男女分开。'}${who}点链接设登录名和密码；已开通的再生成就是<b>重设密码</b>的链接，旧密码立即作废。链接 7 天有效、只能用一次。</div>
      <label class="row"><input type="checkbox" name="email" ${email && email !== '***' ? 'checked' : 'disabled'}> 直接发到${who}邮箱 ${email && email !== '***' ? `<span class="mono">${esc(email)}</span>` : '<span class="muted">（没登记邮箱，复制链接用微信 / WhatsApp 发）</span>'}</label></div>`,
    onSubmit: async (f) => {
      const r = await api.post(url, { email: f.email.checked });
      setTimeout(() => linkModal(r, onChange), 0);
    },
  });
}

export function linkModal(r, onChange) {
  const { el } = modal({
    title: r.reset ? '重设密码链接已生成' : '邀请链接已生成', footer: false,
    body: `<div class="stack">
      ${r.emailed ? (r.emailed.ok ? `<div class="notice green">已发到 ${esc(r.emailed.to)}${r.emailed.mode === 'outbox' ? '（还没接邮箱服务器，邮件存在发件箱）' : ''}</div>` : `<div class="notice red">邮件没发出去：${esc(r.emailed.error || '')}。请复制下面的文字用微信发</div>`) : ''}
      <label class="field"><span>发给对方的文字（微信 / WhatsApp / 短信）</span><textarea class="input" rows="4" readonly>${esc(r.message)}</textarea></label>
      <div class="row"><button type="button" class="btn sm" data-copy>复制文字</button><button type="button" class="btn sm ghost" data-copy-url>只复制链接</button>
        <span class="grow muted small">${esc(new Date(r.expires_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }))} 前有效</span></div></div>`,
  });
  el.querySelector('[data-copy]').onclick = () => copy(r.message);
  el.querySelector('[data-copy-url]').onclick = () => copy(r.url);
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-x]')) onChange?.(); });
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('已复制');
}

/** 成员列表的一行小字：郑晓雯 Xiaowen Zheng（女）⏰ */
export const peopleLine = (people = []) => people.map((p) => `${esc(personNames(p).label)}${p.sex ? `<span class="muted">（${sexShort(p.sex)}）</span>` : ''}${p.remind ? ' <span title="开了打针微信提醒">⏰</span>' : ''}`).join('　');

/** 案例页成员：姓名（中 + 英）、联系方式（电话、WhatsApp 可点）、门户状态 */
export const personContact = (p) => {
  const n = personNames(p);
  const bits = [p.wechat && `微信 ${esc(p.wechat)}`,
    p.phone && (p.phone === '***' ? '电话 ***' : `<a href="tel:${esc(p.phone.replace(/\s/g, ''))}">${esc(prettyPhone(p.phone))}</a>`),
    p.whatsapp && (p.whatsapp === '***' ? 'WhatsApp ***' : `<a href="${esc(whatsappLink(p.whatsapp))}" target="_blank" rel="noopener">WhatsApp</a>`)].filter(Boolean);
  return `<span class="nowrap"><b>${esc(n.zh)}</b>${n.en ? ` ${esc(n.en)}` : ''}${p.sex ? `<span class="muted">（${sexShort(p.sex)}）</span>` : ''}</span> <span class="muted small">${bits.join(' · ')}</span>${p.remind ? ' <span title="开了打针微信提醒">⏰</span>' : ''}${p.portal?.activated_at ? ' <span class="pill" title="客户门户已开通">门户</span>' : ''}`;
};

/** 下拉里的成员名：郑晓雯 Xiaowen Zheng */
export const personLabel = (p) => personNames(p).label || p.name_zh || '';
