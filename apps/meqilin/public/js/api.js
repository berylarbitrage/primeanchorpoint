// 和后端说话。门户由路径决定（/ivf 或 /donor），正式域名下后端按 Host 判断。
// 在线演示版（demo/api.js）用同样的接口，在浏览器里模拟后端。
import { portal } from './router.js';

async function request(method, url, body) {
  const opts = { method, headers: { 'X-Portal': portal() }, credentials: 'same-origin' };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${url}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败（${res.status}）`);
    err.status = res.status;
    err.detail = data.detail;
    throw err;
  }
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  patch: (u, b = {}) => request('PATCH', u, b),
  del: (u) => request('DELETE', u),
  upload: (u, form) => request('POST', u, form),
};

/** 打开文件（正式环境：新窗口；敏感文件后端会留痕） */
export function openDocument(href) {
  window.open(href, '_blank');
}
