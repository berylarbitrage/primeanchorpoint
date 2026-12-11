// Zoom：开会（自动云录像）、校验回调签名、下载文字记录、把 WebVTT 转成好读的文字。
// 需要 Zoom 后台：Server-to-Server OAuth 应用（权限 meeting:write、cloud_recording:read），
// 订阅事件 recording.completed 和 recording.transcript_completed，回调地址 https://你的域名/api/zoom/webhook；
// 账号设置里打开"云录像"和"音频转文字（Audio transcript）"。
import crypto from 'node:crypto';
import { config } from '../config.js';

let cached = null;
async function accessToken() {
  if (cached && cached.exp > Date.now() + 60e3) return cached.token;
  const z = config.zoom;
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(z.accountId)}`, {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${z.clientId}:${z.clientSecret}`).toString('base64')}` },
  });
  if (!r.ok) throw new Error(`Zoom 登录失败（${r.status}），请检查 ZOOM_ACCOUNT_ID / CLIENT_ID / CLIENT_SECRET`);
  const j = await r.json();
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

/** 开一个 Zoom 会议，自动云录像。返回 { zoom_id, join_url, start_url, passcode } */
export async function createZoomMeeting({ topic, starts_at, duration_min, timezone }) {
  const r = await fetch(`https://api.zoom.us/v2/users/${encodeURIComponent(config.zoom.user)}/meetings`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: topic.slice(0, 200), type: 2, start_time: new Date(starts_at).toISOString().replace(/\.\d{3}Z$/, 'Z'), duration: duration_min, timezone,
      settings: { auto_recording: 'cloud', waiting_room: true, join_before_host: false },
    }),
  });
  if (!r.ok) throw new Error(`Zoom 开会失败（${r.status}）：${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return { zoom_id: String(j.id), join_url: j.join_url, start_url: j.start_url, passcode: j.password || null };
}

const hmac = (msg) => crypto.createHmac('sha256', config.zoom.webhookSecret).update(msg).digest('hex');

/** 回调签名：x-zm-signature = v0=HMAC(secret, "v0:{timestamp}:{原始 body}")，时间戳 5 分钟内 */
export function verifyZoomSignature(raw, headers) {
  if (!config.zoom.webhookSecret) return false;
  const ts = headers['x-zm-request-timestamp'];
  const sig = String(headers['x-zm-signature'] || '');
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const want = `v0=${hmac(`v0:${ts}:${raw}`)}`;
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}

/** Zoom 验证回调地址时发 endpoint.url_validation，要原样回 plainToken 和它的 HMAC */
export const urlValidation = (plainToken) => ({ plainToken, encryptedToken: hmac(plainToken) });

/** 下载录像文件（文字记录 VTT、聊天 TXT）：用回调里给的 download_token */
export async function downloadRecordingFile(url, downloadToken) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${downloadToken || await accessToken()}` }, redirect: 'follow' });
  if (!r.ok) throw new Error(`下载 Zoom 文件失败（${r.status}）`);
  return r.text();
}

/**
 * WebVTT → 好读的文字：每段 "[00:01:02] 说话人：内容"，同一个人连着说的合成一段。
 * 不是 VTT（比如客服直接贴的文字）原样返回。
 */
export { vttToText } from '../../public/js/vtt.js';
