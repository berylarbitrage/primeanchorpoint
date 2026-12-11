// 一针的文字：微信提醒、"一键复制"、客户门户都用这一份（前端、后端、在线演示共用）。
const KIND_VERB = { injection: '打', oral: '吃', patch: '贴', other: '用' };
export const TZ_LABEL = { 'America/Los_Angeles': '美西', 'America/Tijuana': '蒂华纳', 'America/New_York': '美东', 'Asia/Shanghai': '北京' };
const clock = (iso, tz) => new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

/** 打针时间：诊所当地时间为准，括号里附北京时间 */
export function doseWhen(dose) {
  const bj = dose.timezone === 'Asia/Shanghai' ? '' : `（北京 ${clock(dose.starts_at, 'Asia/Shanghai')}）`;
  return `${TZ_LABEL[dose.timezone] || '当地'}时间 ${clock(dose.starts_at, dose.timezone)}${bj}`;
}
export const doseWhat = (dose) => (dose.kind === 'appointment'
  ? `按时到诊所：${dose.drug}`
  : `${KIND_VERB[dose.kind] || '用'} ${dose.drug}${dose.dose ? ` ${dose.dose}` : ''}${dose.route ? `（${dose.route}）` : ''}`);

/** 微信提醒文字 */
export function reminderText(dose, person) {
  return `【美麒麟提醒】${person.name_zh}您好，${doseWhen(dose)}请${doseWhat(dose).replace(/（[^）]*）$/, '')}。`
    + `${dose.notes ? `\n注意：${dose.notes}` : ''}\n完成后回复"已打"，有任何问题随时联系我们。`;
}

/** "一键复制"：一针的完整信息，发给客户或贴到备忘录 */
export function doseCopyText(dose, person) {
  return [`${person?.name_zh ? `${person.name_zh}：` : ''}${doseWhat(dose)}`, `时间：${doseWhen(dose)}`,
    dose.notes ? `注意：${dose.notes}` : '', '打完请拍照或录视频上传（客户门户或发给客服），我们会记录。'].filter(Boolean).join('\n');
}

// ───────── 按人按天合并：一个人一天的药一条消息、一次复制 ─────────
const hm = (iso, tz) => new Intl.DateTimeFormat('zh-CN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const md = (iso, tz) => new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'numeric', day: 'numeric' }).format(new Date(iso));

/** 把一个人的针按"诊所当地日期"分组：[{ key, person_id, day, doses }]，组内按时间排 */
export function groupDosesByDay(doses) {
  const map = new Map();
  for (const d of [...doses].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))) {
    const day = d.on_date || md(d.starts_at, d.timezone);
    const key = `${d.person_id || 0}|${day}`;
    if (!map.has(key)) map.set(key, { key, person_id: d.person_id || null, day, doses: [] });
    map.get(key).doses.push(d);
  }
  return [...map.values()];
}

/** 一天的用药清单：同一时间的药合成一行。每行：当地时间（北京时间） 打 A、B */
export function dayLines(doses) {
  const slots = new Map();
  for (const d of doses) {
    const k = new Date(d.starts_at).getTime();
    if (!slots.has(k)) slots.set(k, []);
    slots.get(k).push(d);
  }
  return [...slots.values()].map((ds, i) => {
    const d0 = ds[0];
    const bj = d0.timezone === 'Asia/Shanghai' ? '' : `（北京 ${md(d0.starts_at, 'Asia/Shanghai')} ${hm(d0.starts_at, 'Asia/Shanghai')}）`;
    const what = ds.map((d) => doseWhat(d)).join('；');
    return `${i + 1}. ${hm(d0.starts_at, d0.timezone)}${bj} ${what}`;
  });
}

/** 一个人一天的微信提醒（一条） */
export function dayReminderText(doses, person) {
  if (doses.length === 1) return reminderText(doses[0], person);
  const d0 = doses[0];
  const notes = [...new Set(doses.map((d) => d.notes).filter(Boolean))];
  return [`【美麒麟提醒】${person.name_zh}您好，${md(d0.starts_at, d0.timezone)}（${TZ_LABEL[d0.timezone] || '当地'}时间）的用药一共 ${doses.length} 项：`,
    ...dayLines(doses), ...notes.map((n) => `注意：${n}`), '每次完成后回复"已打"，有任何问题随时联系我们。'].join('\n');
}

/** "一键复制"：一个人一天的用药 */
export function dayCopyText(doses, person) {
  const d0 = doses[0];
  const notes = [...new Set(doses.map((d) => d.notes).filter(Boolean))];
  return [`${person?.name_zh ? `${person.name_zh} ` : ''}${md(d0.starts_at, d0.timezone)}（${TZ_LABEL[d0.timezone] || '当地'}时间）用药：`,
    ...dayLines(doses), ...notes.map((n) => `注意：${n}`), '打完请拍照或录视频上传（客户门户或发给客服），我们会记录。'].join('\n');
}
