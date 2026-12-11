// 和美麒麟内部门户之间"一次登录、两边通用"：一边已经登录的人点链接，带一张签了名的一次性票据跳到另一边，
// 另一边验签后直接登录，不用再输密码。票据 = base64url(JSON) + "." + HMAC_SHA256(共享密钥, "sso." + 前半段)。
// 两边用同一个共享密钥（招募网站 MEQILIN_SYNC_SECRET，美麒麟 RECRUIT_SYNC_SECRET），和数据同步同一个密钥，
// 加 "sso." 前缀和数据推送的签名区分开。票据 2 分钟内有效，只能用一次（nonce 记在内存里，过期就清）。
// 招募网站那边 src/domain/sso.js 是同一份代码（改一边要两边一起改）。
import crypto from 'node:crypto';

export const TICKET_SECONDS = 120;
const used = new Map(); // nonce → 过期时间（毫秒）

const mac = (secret, body) => crypto.createHmac('sha256', secret).update(`sso.${body}`).digest('base64url');

/** 签一张票据。aud：给谁用（recruit-admin / meqilin-staff / donor-portal），防止一种票据被拿去另一个入口用 */
export function signTicket(secret, aud, data) {
  if (!secret) throw new Error('没有共享密钥');
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ ...data, aud, iat: now, exp: now + TICKET_SECONDS, nonce: crypto.randomBytes(12).toString('base64url') })).toString('base64url');
  return `${body}.${mac(secret, body)}`;
}

/** 验票据：签名、用途、有效期、没用过。不对就抛错（错误信息给人看） */
export function readTicket(secret, aud, ticket) {
  const [body, sig] = String(ticket || '').split('.');
  if (!secret || !body || !sig) throw new Error('链接不完整');
  const want = Buffer.from(mac(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new Error('签名不对');
  let d;
  try { d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { throw new Error('链接不完整'); }
  if (d.aud !== aud) throw new Error('链接用错了地方');
  const now = Date.now();
  if (!d.exp || d.exp * 1000 < now) throw new Error('链接过期了（2 分钟内有效），请回去再点一次');
  for (const [n, until] of used) if (until < now) used.delete(n);
  if (!d.nonce || used.has(d.nonce)) throw new Error('这个链接已经用过了，请回去再点一次');
  used.set(d.nonce, d.exp * 1000 + 1000);
  return d;
}

/** 只允许站内相对路径（防止被拿去跳到别的网站） */
export function safePath(p, fallback, prefixes = ['/']) {
  const s = String(p || '');
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\')) return fallback;
  return prefixes.some((x) => s === x || s.startsWith(x.endsWith('/') ? x : `${x}/`) || s.startsWith(`${x}?`)) ? s : fallback;
}
