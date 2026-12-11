// 路由：正式环境用路径（/ivf/cases/12）；在线演示（window.MQ_DEMO）只能用 #ivf-cases-12。/ 和 /consult 是客户网站。
const HASH = Boolean(window.MQ_DEMO);

export function currentPath() {
  if (!HASH) return location.pathname;
  const h = location.hash.slice(1);
  return h ? `/${h.split('-').join('/')}` : '/'; // 没有 # 就是给客户看的网站首页
}

export const portal = () => (currentPath().startsWith('/donor') ? 'donor' : 'ivf');

/** 跳转。返回 true 表示调用方要自己重新渲染（hash 模式由 hashchange 触发）。 */
export function go(path) {
  if (!HASH) { history.pushState(null, '', path); return true; }
  const h = path.replace(/^\/|\/$/g, '').split('/').join('-');
  if (location.hash.slice(1) === h) return true;
  location.hash = h;
  return false;
}

export function replace(path) {
  if (!HASH) history.replaceState(null, '', path);
  else location.replace(`#${path.replace(/^\/|\/$/g, '').split('/').join('-')}`);
}

export const onChange = (fn) => window.addEventListener(HASH ? 'hashchange' : 'popstate', fn);

// 跳到某一步（工作台点"今日上传"进案例时定位到那一步）
let stepTarget = null;
export const setStepTarget = (id) => { stepTarget = id; };
export const takeStepTarget = () => { const s = stepTarget; stepTarget = null; return s; };
