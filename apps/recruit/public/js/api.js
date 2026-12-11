// 和后端说话。在线演示版（demo/api.js）用同样的接口，在浏览器里模拟后端。
async function request(method, url, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${url}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.detail = data.detail;
    throw err;
  }
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  put: (u, b = {}) => request('PUT', u, b),
  patch: (u, b = {}) => request('PATCH', u, b),
  del: (u, b) => request('DELETE', u, b),
  upload: (u, form) => request('POST', u, form),
};
/** 文件地址（演示版换成 data: / blob 地址） */
export const fileUrl = (id) => (window.RECRUIT_DEMO ? window.RECRUIT_DEMO.fileUrl(id) : `/api/files/${id}`);
