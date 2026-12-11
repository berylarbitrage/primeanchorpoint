// Zoom 导出的文字记录（WEBVTT）转成好读的文字：[时:分:秒] 说话人：内容；同一个人连着说的话并成一段。
// 后端（Zoom 自动回传）和在线演示共用。
export function vttToText(vtt) {
  const src = String(vtt || '').replace(/\r/g, '').trim();
  if (!/^WEBVTT/.test(src)) return src;
  const out = [];
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const at = lines[i].split('-->')[0].trim().replace(/\.\d+$/, '');
    const text = lines.slice(i + 1).join(' ').trim();
    if (!text) continue;
    const m = text.match(/^([^:：]{1,60})[:：]\s*(.*)$/);
    const who = m ? m[1].trim() : '';
    const said = m ? m[2] : text;
    const last = out.at(-1);
    if (last && last.who === who) last.said += ` ${said}`;
    else out.push({ at: at.length === 5 ? `00:${at}` : at, who, said });
  }
  return out.map((x) => `[${x.at}] ${x.who ? `${x.who}：` : ''}${x.said}`).join('\n');
}
