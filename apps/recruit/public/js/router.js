// 路由：正式环境用路径（/admin/applications/ABC）；在线演示（window.RECRUIT_DEMO）用 #admin.applications.ABC（点号代替斜杠）。
const HASH = Boolean(window.RECRUIT_DEMO);

export function currentPath() {
  if (!HASH) return location.pathname.replace(/\/$/, '') || '/';
  const h = location.hash.slice(1).split('?')[0];
  return h ? `/${h.split('.').join('/')}` : '/';
}
export function currentQuery() {
  return new URLSearchParams(HASH ? location.hash.split('?')[1] || '' : location.search);
}
const toHash = (path) => { const [p, qs] = path.split('?'); return p.replace(/^\/|\/$/g, '').split('/').join('.') + (qs ? `?${qs}` : ''); };
/** 跳转。返回 true = 调用方自己重新渲染（hash 模式由 hashchange 触发） */
export function go(path) {
  if (!HASH) { history.pushState(null, '', path); return true; }
  const h = toHash(path);
  if (location.hash.slice(1) === h) return true;
  location.hash = h;
  return false;
}
export function replace(path) {
  if (!HASH) history.replaceState(null, '', path);
  else location.replace(`#${toHash(path)}`);
}
export const onChange = (fn) => window.addEventListener(HASH ? 'hashchange' : 'popstate', fn);
/** 页面里写的链接：正式环境原样；演示版换成 hash */
export const href = (path) => (HASH ? `#${toHash(path)}` : path);
