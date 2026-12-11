// 国内客服按北京时间工作，美国诊所按当地时间：所有时间两边都显示。

export const BJ = 'Asia/Shanghai';

/** 北京时间的日期 YYYY-MM-DD（"今天"以北京时间为准） */
export function beijingDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BJ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** 北京时间某天 00:00 和次日 00:00（UTC 时刻） */
export function beijingDayRange(dateStr = beijingDate()) {
  const start = new Date(`${dateStr}T00:00:00+08:00`);
  return [start, new Date(start.getTime() + 864e5)];
}
