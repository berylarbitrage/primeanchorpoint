// 用药说明的规则解析：没配 AI 时用，也是在线演示用的那一份。只认常见的英文写法，比如
//   12/14 - 12/17: Gonal-F 225 IU subcutaneous at 8:00 PM
//   12/16 7:30 AM: Monitoring ultrasound + bloodwork
//   Dec 21 9:30 PM: Trigger – Ovidrel 250 mcg
//   Please start Cetrotide 0.25 mg SC every morning at 7am from Dec 20 to Dec 22.（散文写法，按句子拆）
//   Estrace 2 mg orally twice daily from 1/5 to 1/10（一天两次 → 早晚两条）
// 认不出的行放进 warnings，让人自己补。输出格式和 AI 解析一样：{ summary_zh, items, warnings }

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const DATE = String.raw`(?:(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?|(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?))`;
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|(\d{1,2}):(\d{2})`;
const APPT = /(ultrasound|monitoring|bloodwork|blood work|retrieval|transfer|appointment|visit|consult|scan|labs?\b|beta)/i;
const ORAL = /(oral|tablet|pill|capsule|by mouth|\bpo\b|estrace|letrozole|clomid|doxycycline|medrol|prenatal)/i;
const PATCH = /(patch)/i;
const INJECT = /(inject|subcutaneous|\bsubq\b|\bsc\b|\bim\b|intramuscular|gonal|follistim|menopur|cetrotide|ganirelix|lupron|ovidrel|novarel|pregnyl|hcg|trigger|progesterone in oil|\bpio\b|omnitrope)/i;
const DOSE = /(\d+(?:\.\d+)?\s*(?:iu|mg|mcg|µg|ml|cc|units?|tabs?|tablets?))\b/i;
const ROUTE = /(subcutaneous(?:ly)?|subq|\bsc\b|intramuscular(?:ly)?|\bim\b|oral(?:ly)?|vaginal(?:ly)?|by mouth|patch)/i;

function toDate(m, i, year) {
  // m: 正则结果；i: 日期组的起始下标（数字格式 3 组 + 英文月份 3 组）
  let mo; let d; let y;
  if (m[i]) { mo = +m[i]; d = +m[i + 1]; y = m[i + 2] ? +m[i + 2] : null; } else { mo = MONTHS[m[i + 3].toLowerCase().slice(0, 3)]; d = +m[i + 4]; y = m[i + 5] ? +m[i + 5] : null; }
  if (y && y < 100) y += 2000;
  return { y: y || year, mo, d };
}
const fmtTime = (m) => {
  if (!m) return null;
  if (m[3]) { let h = +m[1] % 12; if (m[3].toLowerCase() === 'pm') h += 12; return `${pad(h)}:${pad(m[2] || 0)}`; }
  return `${pad(+m[4])}:${m[5]}`;
};

/** text：说明原文；today：'YYYY-MM-DD'（没写年份时：早于今天 60 天以上的算明年） */
export function parseInstructionRules(text, today) {
  const [ty, tm, td] = today.split('-').map(Number);
  const now = Date.UTC(ty, tm - 1, td);
  const startYear = (String(text).match(/\b(20\d{2})\b/) || [])[1];
  const items = [];
  const warnings = [];
  const lineRe = new RegExp(String.raw`^\s*(?:[-•*]\s*)?(?:day\s*\d+\s*[:\-–]?\s*)?${DATE}(?:\s*(?:-|–|to|through|thru)\s*${DATE})?\s*[,:\-–]?\s*(.*)$`, 'i');
  // 散文写法："Please start Cetrotide 0.25 mg every morning at 7am from Dec 20 to Dec 22."
  const proseRe = new RegExp(String.raw`\b(?:(?:starting|beginning|from|on|for)\s+)?${DATE}(?:\s*(?:-|–|to|through|thru|until)\s*${DATE})?`, 'i');
  const yearHint = startYear ? +startYear : ty;
  const add = (m, rest, line) => {
    const a = toDate(m, 1, yearHint);
    const b = m[7] || m[10] ? toDate(m, 7, a.y) : a;
    const tm2 = rest.match(new RegExp(TIME, 'i'));
    let time = fmtTime(tm2);
    rest = rest.replace(new RegExp(String.raw`\b(at|@)?\s*(${TIME})`, 'i'), '');
    // 一天两次：拆成早晚两针
    const twice = /\b(twice (a )?day|twice daily|bid|b\.i\.d\.|every 12 hours)\b/i.test(rest);
    const part = (rest.match(/\bevery\s+(morning|evening|night)\b|\bin the (morning|evening)\b|\b(?:at\s+)?(bedtime)\b/i) || []).slice(1).find(Boolean);
    let guess = null;
    if (!time && !twice && part) { time = { morning: '08:00', evening: '20:00', night: '21:00', bedtime: '21:00' }[part.toLowerCase()]; guess = `原文只写"${part}"，时间是估的，请向诊所确认`; }
    rest = rest.replace(/\b(please|kindly|you will|you should|she will|patient (should|will))\b/gi, '')
      .replace(/\b(start(ing)?|begin(ning)?|continue|take|use|inject)\b/gi, '')
      .replace(/\b(every\s+(morning|evening|night|day)|in the (morning|evening)|at bedtime|bedtime|once (a )?day|daily|nightly|twice (a )?day|twice daily|bid|b\.i\.d\.|every 12 hours)\b/gi, '')
      .replace(/\s{2,}/g, ' ').trim().replace(/^[:\-–,]\s*/, '').replace(/[.,;:\s]+$/, '');
    if (!rest) { warnings.push(`有日期没内容：${line}`); return; }
    const note = (rest.match(/\(([^)]*)\)/) || [])[1] || guess;
    const main = rest.replace(/\([^)]*\)/g, '').trim();
    const dose = (main.match(DOSE) || [])[1] || null;
    const route = (main.match(ROUTE) || [])[1] || null;
    const kind = APPT.test(main) && !DOSE.test(main) ? 'appointment' : PATCH.test(main) ? 'patch' : ORAL.test(main) ? 'oral' : INJECT.test(main) ? 'injection' : DOSE.test(main) ? 'injection' : 'other';
    let drug = main.replace(DOSE, '').replace(ROUTE, '').replace(/\b(sc|subq|im)\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[,;–\-]\s*$/, '').trim();
    if (/^trigger\b/i.test(drug)) drug = drug.replace(/^trigger\s*(?:shot)?\s*(?:with|[–\-:])?\s*/i, '').trim() + '（夜针 trigger）';
    // 年份：没写年的日期，早于今天 60 天以上视为明年
    let start = Date.UTC(a.y, a.mo - 1, a.d);
    let end = Date.UTC(b.y, b.mo - 1, b.d);
    if (!m[3] && !m[6] && !startYear && start < now - 60 * 864e5) { start = Date.UTC(a.y + 1, a.mo - 1, a.d); end = Date.UTC(b.y + 1, b.mo - 1, b.d); }
    if (end < start || end - start > 60 * 864e5) { warnings.push(`日期范围看不懂：${line}`); return; }
    if (twice) warnings.push(`"一天两次"按早 08:00、晚 20:00 拆成两条，请按诊所要求改时间：${line}`);
    for (let t = start; t <= end; t += 864e5) {
      const dt = new Date(t);
      const date = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
      for (const at of twice ? ['08:00', '20:00'] : [time]) items.push({ date, time: at, kind, drug: drug || main, dose, route, notes_zh: note });
    }
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(lineRe);
    if (m) { add(m, m[13] || '', line); continue; }
    // 不是"日期开头"的行：拆成句子，每句里找日期
    let found = false;
    for (const sentence of line.split(/(?<=[.;!])\s+(?=[A-Z])|;\s*/)) {
      const p = sentence.match(proseRe);
      if (!p) continue;
      found = true;
      // 把 proseRe 的分组对齐成 lineRe 的样子（下标 1..12 是两个日期）
      const mm = [p[0], ...p.slice(1, 13)];
      add(mm, sentence.replace(p[0], ' '), sentence.trim());
    }
    if (!found && /\d+\s*(iu|mg|mcg)/i.test(line)) warnings.push(`没认出日期：${line}`);
  }
  items.sort((x, y) => (x.date + (x.time || '99')).localeCompare(y.date + (y.time || '99')));
  const drugs = [...new Set(items.filter((x) => x.kind !== 'appointment').map((x) => x.drug))];
  const appts = items.filter((x) => x.kind === 'appointment').length;
  return {
    summary_zh: items.length
      ? `共 ${items.length} 条：${drugs.length} 种药（${drugs.slice(0, 4).join('、')}${drugs.length > 4 ? '…' : ''}），${appts} 次就诊；${items[0].date} 到 ${items.at(-1).date}`
      : '没有识别出带日期的用药或就诊安排',
    items, warnings,
  };
}
