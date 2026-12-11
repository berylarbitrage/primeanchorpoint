// 回完请求以后再做的事（推同步、存 Zoom 录像……）。
// 本地 / 自己的服务器：下一轮事件循环就做（和以前的 setImmediate 一样）。
// Vercel：函数回完请求可能马上被冻结，所以先排着，api/index.js 在响应发完后用 waitUntil 跑完它们。
const queue = [];
const run = (fn) => Promise.resolve().then(fn).catch((e) => console.warn('[after]', e.message));

export function after(fn) {
  if (process.env.VERCEL) queue.push(fn);
  else setImmediate(() => run(fn));
}

/** Vercel 入口调用：跑完排着的事 */
export function drainAfter() {
  return Promise.all(queue.splice(0).map(run));
}
