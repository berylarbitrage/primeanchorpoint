// Vercel 入口：所有请求（vercel.json 里重写过来）都进这个函数，交给同一个 Express 应用。
// 第一次请求时建表 / 升级数据库；之后同一个实例里不再重复。
import { createApp, init } from '../server.js';
import { waitUntil } from '@vercel/functions';
import { drainAfter } from '../src/after.js';

const app = createApp();

export default async function handler(req, res) {
  try {
    await init();
  } catch (e) {
    console.error('[init]', e);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Service temporarily unavailable. Please try again shortly.' }));
  }
  res.on('finish', () => waitUntil(drainAfter())); // 回完请求后还要做的（推同步、存录像）
  return app(req, res);
}
