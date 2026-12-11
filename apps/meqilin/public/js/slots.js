// 客户网站能约的顾问时段：后端（src/routes/inquiries.js）和在线演示（demo/api.js）共用。
// 按顾问所在时区排：每天 hours 内、每 step 分钟一段，去掉已排的会议和别的访客选走的时段。

/** 某时区的"墙上时间"转成 UTC 时刻（夏令时也对） */
export function wallToDate(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t;
  };
  let t = guess - off(guess);
  t = guess - off(t);
  return new Date(t);
}

const range = (s, lo, hi) => {
  const m = String(s || '').match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  const a = m ? Number(m[1]) : lo; const b = m ? Number(m[2]) : hi;
  return [Math.max(lo, Math.min(a, hi)), Math.max(lo, Math.min(b, hi))];
};

/**
 * 空闲时段（ISO 字符串，按时间排）。
 * cfg: { tz, hours: '9-21', weekdays: '1-6', step: 30, days: 14, leadHours: 12 }
 * busy: [{ start: Date|iso, minutes }] 已排的会议、访客选走的时段
 */
export function openSlots(cfg, busy = [], now = new Date()) {
  const tz = cfg.tz || 'Asia/Shanghai';
  const step = Math.max(15, Math.min(Number(cfg.step) || 30, 120));
  const [h0, h1] = range(cfg.hours, 0, 24);
  const [w0, w1] = range(cfg.weekdays, 1, 7);
  const days = Math.max(1, Math.min(Number(cfg.days) || 14, 60));
  const earliest = now.getTime() + (Number(cfg.leadHours) || 0) * 3600_000;
  const blocks = busy.map((b) => { const s = new Date(b.start).getTime(); return [s, s + (Number(b.minutes) || step) * 60_000]; });
  const ymd = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' })
    .formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const out = [];
  for (let i = 0; i <= days; i++) {
    const p = ymd(now.getTime() + i * 86400_000);
    if (WD[p.weekday] < w0 || WD[p.weekday] > w1) continue;
    for (let m = h0 * 60; m + step <= h1 * 60; m += step) {
      const s = wallToDate(Number(p.year), Number(p.month), Number(p.day), Math.floor(m / 60), m % 60, tz).getTime();
      const e = s + step * 60_000;
      if (s < earliest) continue;
      if (blocks.some(([a, b]) => s < b && a < e)) continue;
      out.push(new Date(s).toISOString());
    }
  }
  return [...new Set(out)].sort();
}
