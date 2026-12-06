// 工资付款清单: 付款方式定了的人, 按发票一键生成「复制就能付」的付款信息; 付完上传截图确认; 每天下载 PDF 看付款情况
// 这里只放纯函数 (算金额 / 拼文字 / 画 PDF), 接口在 server.js

// 数字: 去掉多余的 0 (578 / 1697.9 / 127.16)
function num(n) {
  const x = Math.round((Number(n) || 0) * 100) / 100;
  return String(x);
}
// 2026-11-23 → 11.23
function mmdd(d) {
  const s = String(d || '');
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(5, 7)}.${s.slice(8, 10)}` : '';
}

// 一个人在一张发票上的工资行 → 金额 + 算式 ("$20*40+$30*29.93")
//   填了「实付时薪」(wage_rate) 的按实付算: 正常工时 × 实付 + 加班工时 × 实付 × (加班时薪 / 时薪)
//   没填的按发票行: 时薪 × 正常工时 + 加班时薪 × 加班工时, 金额以行小计 (total) 为准
function itemsAmount(items) {
  let amount = 0;
  const parts = [];
  for (const it of items || []) {
    const total = Number(it.total) || 0;
    const hours = Number(it.hours) || 0;
    const rate = Number(it.rate) || 0;
    const otRate = Number(it.otRate) || 0;
    const ot = Number(it.otHours) || 0;
    const wage = Number(it.wage_rate) || 0;
    if (wage > 0 && hours > 0) {
      const mult = rate > 0 && otRate > 0 ? otRate / rate : 1;
      const reg = it.regHours != null ? Number(it.regHours) || 0 : hours;
      amount += reg * wage + ot * wage * mult;
      if (reg) parts.push(`$${num(wage)}*${num(reg)}`);
      if (ot) parts.push(`$${num(wage * mult)}*${num(ot)}`);
      continue;
    }
    amount += total;
    if (rate > 0) {
      // 正常工时: regHours, 没有就 hours (有的发票 hours 是正常 + 加班, 那就减掉加班); 哪个算出来等于小计用哪个
      const regs = [it.regHours != null ? Number(it.regHours) || 0 : null, hours, ot ? hours - ot : null].filter(v => v != null && v >= 0);
      const otr = otRate || (ot ? null : 0);
      let hit = null;
      for (const reg of regs) {
        const o = otr != null ? otr : (ot ? (total - reg * rate) / ot : 0);
        if (Math.abs(reg * rate + ot * o - total) < 0.02 && o >= 0) { hit = { reg, o }; break; }
      }
      if (hit) {
        if (hit.reg) parts.push(`$${num(rate)}*${num(hit.reg)}`);
        if (ot) parts.push(`$${num(hit.o)}*${num(ot)}`);
        continue;
      }
    }
    if (total) parts.push(`$${num(total)}`);
  }
  amount = Math.round(amount * 100) / 100;
  return { amount, formula: parts.join('+') || `$${num(amount)}` };
}

const METHOD_LABEL = { gusto: 'Gusto', cash: '现金', check: '支票', zelle: 'Zelle', cashapp: 'Cash App', ach: 'ACH', buyout: '买断' };

// 收款方式那几行: 户主名字和工人对不上 (帮别人收) 才写户主
// gusto = { name: Gusto 上的收款人, shared_with: [和谁共用这个 Gusto (几个人发给了同一个人)] }
function methodLines(method, accounts, note, gusto) {
  const out = [];
  const holder = z => (z.name && z.name_match !== 'ok' ? [z.name] : []);
  if (method === 'gusto') {
    out.push('Gusto');
    if (gusto && gusto.name) out.push(`收款人: ${gusto.name}`);
    if (gusto && (gusto.shared_with || []).length) out.push(`和 ${gusto.shared_with.join('、')} 共用 (都发给 ${gusto.name || '同一个人'})`);
  }
  else if (method === 'zelle') for (const z of accounts) out.push(`zelle: ${z.account}`, ...holder(z));
  else if (method === 'cashapp') for (const z of accounts) out.push(`Cash App: ${z.account}`, ...holder(z));
  else if (method === 'ach') {
    for (const z of accounts) {
      out.push('ACH');
      if (z.routing) out.push('Numero de ruta', String(z.routing));
      out.push('Numero de cuenta', String(z.account), ...holder(z));
    }
  } else if (method === 'check') {
    // 支票: 抬头写在支票上, 和工人名字对不上才写出来
    out.push(METHOD_LABEL.check);
    for (const z of accounts) if (z.name && z.name_match !== 'ok') out.push(`抬头: ${z.name}`);
    if (note) out.push(String(note).trim());
  } else if (method === 'cash') {
    out.push(METHOD_LABEL[method]);
    if (note) out.push(String(note).trim());
  }
  return out;
}

// 分两种方式付 → [{ method, amount, part: 1 | 2 }] (主要方式在前; 金额是 0 的不要)
//   {type:'pct', value: X}: 第二种付 X%, 剩下的主要方式
//   {type:'fixed', value: $X, on: 'second' | 'main'}: 固定的那一种每周付 $X (一周有好几张发票的, 前面的发票先用掉),
//     剩下的走另一种。fixedLeft = 这周到这张发票为止还剩多少固定额度 (不传就是整个 $X)
function splitAmount(amount, method, method2, split, fixedLeft) {
  if (!method2 || !split || !(Number(split.value) > 0)) return [{ method, amount, part: 1 }];
  const r2 = n => Math.round(n * 100) / 100;
  let a1, a2;
  if (split.type === 'pct') { a2 = r2(amount * Number(split.value) / 100); a1 = r2(amount - a2); }
  else {
    const f = r2(Math.max(0, Math.min(fixedLeft != null ? fixedLeft : Number(split.value), amount)));
    if (split.on === 'main') { a1 = f; a2 = r2(amount - f); } else { a2 = f; a1 = r2(amount - f); }
  }
  return [{ method, amount: a1, part: 1 }, { method: method2, amount: a2, part: 2 }].filter(p => p.amount > 0);
}

// 复制出去的整段文字 (跟平时手打的格式一样)
// 分两种方式付的 (x.parts 有两段): 金额下面每段写「① $300」再写那种方式的收款信息
function buildText(x) {
  const parts = x.parts && x.parts.length > 1 ? x.parts : null;
  const pay = parts
    ? parts.flatMap((p, i) => [`${'①②③'[i] || i + 1} $${num(p.amount)}`, ...methodLines(p.method, p.accounts || [], x.note, x.gusto)])
    : methodLines(x.method, x.accounts || [], x.note, x.gusto);
  return [
    x.company,
    `${mmdd(x.period_start)}-${mmdd(x.period_end)}`,
    x.invoice_number,
    x.name,
    `${x.formula}=${num(x.amount)}`,
    // 工资调整: 每笔写原因
    ...(x.adjusts || []).map(a => `${a.amount < 0 ? '减' : '加'} $${num(Math.abs(a.amount))}: ${a.note}`),
    ...pay,
  ].filter(s => s != null && String(s).trim() !== '').join('\n');
}

const STATUS_LABEL = { paid: '已付款', generated: '已生成 · 待付款', ready: '可以生成', blocked: '还不能付', skip: '不用付' };

// ── PDF: 按发票列出每个人的付款情况 ──
// data: { title, subtitle, invoices: [{ invoice_number, company, period_start, period_end, rows: [...] }] }
// row: { name, amount, formula, method, account, status, reason, paid_at, paid_by, generated_at, generated_by, proof_buf }
function drawReport(doc, F, data, fmtTime) {
  const L = doc.page.margins.left, R = doc.page.width - doc.page.margins.right, W = R - L;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const COLOR = { paid: '#dcfce7', generated: '#fef3c7', ready: '#e0f2fe', blocked: '#fee2e2', skip: '#f3f4f6' };
  const TXT = { paid: '#166534', generated: '#92400e', ready: '#075985', blocked: '#991b1b', skip: '#6b7280' };
  const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  doc.font(F).fontSize(16).fillColor('#0f4c6b').text(data.title, L, doc.y);
  doc.fontSize(9).fillColor('#6b7280').text(data.subtitle);
  doc.moveDown(0.4);

  // 总数
  const all = data.invoices.flatMap(v => v.rows);
  const sum = st => { const r = all.filter(x => x.status === st); return { n: r.length, amt: r.reduce((t, x) => t + (Number(x.amount) || 0), 0) }; };
  const boxes = [['paid', '已付款'], ['generated', '已生成待付款'], ['ready', '可以生成（还没生成）'], ['blocked', '还不能付']].map(([st, lbl]) => ({ st, lbl, ...sum(st) }));
  const bw = (W - 18) / 4, by = doc.y;
  boxes.forEach((b, i) => {
    const x = L + i * (bw + 6);
    doc.roundedRect(x, by, bw, 38, 6).fill(COLOR[b.st]);
    doc.fillColor(TXT[b.st]).fontSize(8).text(b.lbl, x + 8, by + 6, { width: bw - 16 });
    doc.fontSize(12).text(`${b.n} 人 · ${money(b.amt)}`, x + 8, by + 18, { width: bw - 16 });
  });
  if (data.today) {
    doc.fillColor('#374151').fontSize(9).text(`今天（${data.today.date}）已付：${data.today.n} 笔 · ${money(data.today.amt)}`, L, by + 46);
    doc.y = by + 60;
  } else doc.y = by + 48;

  const cols = [
    { k: 'name', t: '员工', w: 0.17 },
    { k: 'amt', t: '金额', w: 0.17 },
    { k: 'pay', t: '付款方式 / 账号', w: 0.27 },
    { k: 'st', t: '状态', w: 0.13 },
    { k: 'note', t: '付款记录', w: 0.26 },
  ];
  cols.forEach(c => { c.px = Math.floor(W * c.w); });
  const head = () => {
    let x = L;
    const y = doc.y;
    doc.rect(L, y, W, 16).fill('#0f4c6b');
    doc.fillColor('#fff').fontSize(8);
    for (const c of cols) { doc.text(c.t, x + 4, y + 4, { width: c.px - 8 }); x += c.px; }
    doc.y = y + 16;
  };
  const cell = r => ({
    name: r.name,
    amt: `${money(r.amount)}\n${r.formula || ''}`,
    pay: [r.method_text || METHOD_LABEL[r.method] || r.method || '—', r.account].filter(Boolean).join('\n'),
    st: STATUS_LABEL[r.status] || r.status,
    note: [r.status === 'paid' ? `${fmtTime(r.paid_at)} ${r.paid_by || ''} 付${r.proofs ? ` · 截图 ${r.proofs} 张` : ''}`
      : r.status === 'generated' ? `生成 ${fmtTime(r.generated_at)} ${r.generated_by || ''}`
      : r.reason || '', r.note || ''].filter(Boolean).join('\n'),
  });

  for (const v of data.invoices) {
    if (doc.y > bottom() - 70) doc.addPage();
    const paidN = v.rows.filter(r => r.status === 'paid').length;
    const tot = v.rows.reduce((t, r) => t + (Number(r.amount) || 0), 0);
    doc.moveDown(0.5);
    doc.fillColor('#0f172a').fontSize(11).text(`${v.company} · ${v.invoice_number}`, L, doc.y, { continued: true })
      .fillColor('#6b7280').fontSize(9).text(`   ${mmdd(v.period_start)}-${mmdd(v.period_end)} · ${v.rows.length} 人 · ${money(tot)} · 已付 ${paidN}/${v.rows.length}`);
    doc.moveDown(0.2);
    head();
    for (const r of v.rows) {
      const c = cell(r);
      doc.fontSize(8);
      const thumb = r.proof_buf ? 40 : 0;
      let h = 0;
      for (const col of cols) h = Math.max(h, doc.heightOfString(String(c[col.k] || ''), { width: col.px - 8 - (col.k === 'note' ? thumb : 0) }));
      h = Math.max(h + 8, thumb ? thumb + 6 : 0, 16);
      if (doc.y + h > bottom()) { doc.addPage(); head(); }
      const y = doc.y;
      doc.rect(L, y, W, h).fill(COLOR[r.status] || '#fff');
      doc.rect(L, y, W, h).lineWidth(0.4).stroke('#d1d5db');
      let x = L;
      for (const col of cols) {
        doc.fillColor(col.k === 'st' ? (TXT[r.status] || '#111') : '#111827').fontSize(8)
          .text(String(c[col.k] || ''), x + 4, y + 4, { width: col.px - 8 - (col.k === 'note' ? thumb : 0) });
        if (col.k === 'note' && thumb) {
          try { doc.image(r.proof_buf, x + col.px - thumb - 3, y + 3, { fit: [thumb, thumb] }); } catch (e) { /* 图片读不了就不放 */ }
        }
        x += col.px;
      }
      doc.y = y + h;
    }
  }
  if (!data.invoices.length) doc.fillColor('#6b7280').fontSize(10).text('这段时间没有发票', L, doc.y + 10);
}

module.exports = { num, mmdd, itemsAmount, splitAmount, buildText, methodLines, METHOD_LABEL, STATUS_LABEL, drawReport };
