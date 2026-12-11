// 门户邀请 / 重设密码的文字：微信一段、邮件一封。按这个人的语言写：会中文用中文，主要语言是西班牙语用西班牙语，其他用英文。
import { langsOf, prefersChinese } from '../../public/js/intl.js';

const DAYS = 7;

/** p: { name_zh, name_en, cn_last, cn_first, languages|language }；inv: { url, expires_at, reset }；kind: client | donor */
export function inviteText(p, inv, kind = 'client') {
  const lang = prefersChinese(p) ? 'zh' : langsOf(p)[0] === 'es' ? 'es' : 'en';
  const donor = kind === 'donor';
  const locale = { zh: 'zh-CN', es: 'es-MX', en: 'en-US' }[lang];
  const until = new Date(inv.expires_at).toLocaleDateString(locale, { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' });
  if (lang === 'zh') {
    const name = p.name_zh || `${p.cn_last || ''}${p.cn_first || ''}` || p.name_en;
    const portal = donor ? '捐献者门户' : '客户门户';
    const what = inv.reset ? `重新设置您的${portal}密码`
      : donor ? '开通您的美麒麟捐献者门户（查看进度、要做的事、打针日历、预约和视频通话，上传文件）' : '开通您的美麒麟客户门户（查看进度、打针日历、上传打针照片和文件）';
    const body = `${name}您好：\n\n请点下面的链接${what}：\n${inv.url}\n\n链接 ${DAYS} 天内有效（到 ${until}），只能用一次。如果不是您本人申请，请忽略并联系我们。\n\n美麒麟${donor ? '捐献者团队' : '客服'}`;
    return { subject: `美麒麟${portal}：${inv.reset ? '重设密码' : '开通邀请'}`, body, wechat: `${name}您好，请点链接${what}：${inv.url}（${DAYS} 天内有效，只能用一次）` };
  }
  const name = p.name_en || p.legal_name || p.name_zh;
  if (lang === 'es') {
    const portal = donor ? 'portal de donantes' : 'portal de clientes';
    const what = inv.reset ? `restablecer su contraseña del ${portal} de MeQilin` : `activar su ${portal} de MeQilin`;
    const body = `Hola ${name}:\n\nUse el siguiente enlace para ${what}:\n${inv.url}\n\nEl enlace funciona una sola vez y vence en ${DAYS} días (${until}). Si usted no lo solicitó, ignore este mensaje y avísenos.\n\nEquipo MeQilin`;
    return { subject: `MeQilin: ${inv.reset ? 'restablecer contraseña' : 'invitación al portal'}`, body, wechat: `Hola ${name}, use este enlace para ${what}: ${inv.url} (válido ${DAYS} días, un solo uso)` };
  }
  const portal = donor ? 'donor portal' : 'client portal';
  const what = inv.reset ? `reset your MeQilin ${portal} password`
    : donor ? 'set up your MeQilin donor portal (progress, to-dos, medication calendar, appointments and video calls, uploads)' : 'set up your MeQilin client portal (progress, injection calendar, photo / video uploads)';
  const body = `Hi ${name},\n\nPlease use the link below to ${what}:\n${inv.url}\n\nThe link works once and expires in ${DAYS} days (${until}). If you did not expect this, please ignore it and let us know.\n\nMeQilin ${donor ? 'Donor Team' : 'Care Team'}`;
  return { subject: `MeQilin ${portal}: ${inv.reset ? 'reset your password' : 'your invitation'}`, body, wechat: `Hi ${name}, please use this link to ${what}: ${inv.url} (valid ${DAYS} days, one use)` };
}
