// 测试工具：一个带 cookie 的 fetch 客户端、几张小照片、一份完整的预审
import { portraitPng } from '../src/db/seed.js';

export function client(base) {
  let cookie = '';
  async function req(method, url, body) {
    const headers = cookie ? { cookie } : {};
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(`${base}/api${url}`, { method, headers, body: payload });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, body: data, headers: r.headers };
  }
  return { get: (u) => req('GET', u), post: (u, b = {}) => req('POST', u, b), put: (u, b) => req('PUT', u, b), patch: (u, b) => req('PATCH', u, b), del: (u, b) => req('DELETE', u, b) };
}

export function prescreen(extra = {}) {
  return {
    donor_type: 'egg', first_name: 'Tess', last_name: 'Walker', email: 'tess.walker@example.com', phone: '(619) 555-0142', sms_consent: true,
    date_of_birth: '2001-04-12', country: 'US', state: 'CA', zip: '92101', education: "Bachelor's", how_heard: 'Instagram',
    height_in: 66, weight_lb: 130, smoker: false, regular_cycles: true, birth_control: 'Pill', previous_donation: false,
    details: { schools: [{ name: 'UC San Diego', level: "Bachelor's degree" }], occupation: 'Designer', aboutMe: 'Hi!' }, terms: true, ...extra,
  };
}

export function applyForm(data, photos = 3) {
  const fd = new FormData();
  fd.append('data', JSON.stringify(data));
  for (let i = 0; i < photos; i++) fd.append('photos', new Blob([portraitPng(i)], { type: 'image/png' }), `p${i}.png`);
  return fd;
}

/** 走一遍邮箱验证码（本地发件箱模式会把验证码返回来） */
export async function verifyEmail(c, email, purpose = 'apply') {
  const r = await c.post('/email-code', { email, purpose });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  const v = await c.post('/email-code/verify', { email, purpose, code: r.body.dev_code });
  if (v.status !== 200) throw new Error(JSON.stringify(v.body));
}
