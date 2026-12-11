// 家庭成员表单：客户资料和新建案例共用。一个家庭可以是一个人，也可以是两个人（各自一份资料）。
// 身份（女方 / 男方）决定"准妈妈检查""准爸爸检查""促排取卵"这些步骤落到谁身上；"知情同意书"每人一份。
import { esc } from '../ui.js';

export const SEX = { F: '女方（准妈妈）', M: '男方（准爸爸）', '': '不区分' };
export const sexShort = (s) => ({ F: '女', M: '男' }[s] || '');

/** 一个成员的卡片。p：成员（新的为 {}）；opts.editable / opts.contactLocked / opts.removable */
export function personCard(p = {}, i = 0, { editable = true, contactLocked = false, removable = true } = {}) {
  const dis = editable ? '' : 'disabled';
  const lock = contactLocked ? 'disabled title="没有看联系方式的权限"' : dis;
  const f = (name, label, val, attrs = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;
  return `<div class="person card" data-person data-id="${p.id || ''}">
    <div class="hd"><h3>成员 ${i + 1}${p.name_zh ? ` · ${esc(p.name_zh)}` : ''}</h3>
      ${editable && removable ? '<button type="button" class="btn link sm" data-remove-person title="删除这位（名下有步骤、文件就不能删）">删除</button>' : ''}</div>
    <div class="bd stack">
      <div class="grid g3">
        ${f('p_name_zh', '称呼 *', p.name_zh, `placeholder="如：郑女士" ${dis}`)}
        ${f('p_name_en', '英文名（诊所用）', p.name_en, `placeholder="如：Yan Zheng" ${dis}`)}
        <label class="field"><span>身份</span><select class="input" name="p_sex" ${dis}>${Object.entries(SEX).map(([k, v]) => `<option value="${k}" ${(p.sex || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
      <div class="grid g3">
        ${f('p_wechat', '微信', p.wechat, lock)}
        ${f('p_phone', '电话', p.phone, lock)}
        ${f('p_email', '邮箱', p.email, lock)}
      </div>
      <div class="grid g3">
        ${f('p_birth_date', '出生日期', p.birth_date ? String(p.birth_date).slice(0, 10) : '', `type="date" ${dis}`)}
        <div class="field"><span>打针微信提醒</span>
          <label class="row small" style="gap:8px;padding:8px 0"><input type="checkbox" name="p_remind" ${p.remind ? 'checked' : ''} ${dis}> 发给这个人，提前
            <input class="input" type="number" name="p_remind_lead_min" min="0" max="720" step="15" value="${p.remind_lead_min ?? 60}" style="width:76px" ${dis}> 分钟</label></div>
        ${f('p_notes', '备注', p.notes, dis)}
      </div>
    </div></div>`;
}

/** 从表单里读出成员列表（看不到联系方式的人不提交联系方式） */
export function readPeople(root, { contactLocked = false } = {}) {
  return [...root.querySelectorAll('[data-person]')].map((el) => {
    const v = (n) => el.querySelector(`[name=p_${n}]`).value;
    const p = { id: Number(el.dataset.id) || undefined, name_zh: v('name_zh'), name_en: v('name_en'), sex: v('sex'), birth_date: v('birth_date'), notes: v('notes'),
      remind: el.querySelector('[name=p_remind]').checked, remind_lead_min: Number(v('remind_lead_min') || 60) };
    if (!contactLocked) Object.assign(p, { wechat: v('wechat'), phone: v('phone'), email: v('email') });
    return p;
  });
}

/** 成员列表的一行小字：郑女士（女）· 微信 wx_125 */
export const peopleLine = (people = []) => people.map((p) => `${esc(p.name_zh)}${p.sex ? `<span class="muted">（${sexShort(p.sex)}）</span>` : ''}${p.remind ? ' <span title="开了打针微信提醒">⏰</span>' : ''}`).join('　');
