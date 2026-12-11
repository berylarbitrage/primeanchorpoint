// 第一次启动、数据库里还没有员工时放什么：
// - 本地 / 自己的服务器（不在 Vercel 上）：放演示数据（和以前一样）
// - Vercel：默认不放演示数据（演示账号的密码是公开的）。设 SEED_DEMO=1 才放（只给预览环境用）；
//   设了 ADMIN_USERNAME + ADMIN_PASSWORD 就只建这一个管理员，其他员工由他在"员工"里邀请
import { one, tx } from './db/index.js';
import { hashPassword } from './auth.js';

export async function bootstrap() {
  if (await one('SELECT 1 FROM users LIMIT 1')) return 'existing';
  const onVercel = Boolean(process.env.VERCEL);
  if (!onVercel || process.env.SEED_DEMO === '1') {
    await (await import('./db/seed.js')).seed();
    return 'demo';
  }
  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!username || password.length < 10) {
    console.warn('[bootstrap] 数据库里还没有员工：请设 ADMIN_USERNAME 和 ADMIN_PASSWORD（至少 10 位）后重新部署，或预览环境设 SEED_DEMO=1');
    return 'empty';
  }
  // 几个实例同时冷启动时只建一次
  const made = await tx(async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(727402)');
    if (await one('SELECT 1 FROM users LIMIT 1', [], q)) return false;
    await one(`INSERT INTO users(username, display_name, email, role, permissions, password_hash, activated_at)
               VALUES ($1, $2, $3, 'admin', '{}', $4, now()) ON CONFLICT (username) DO NOTHING RETURNING id`,
    [username, process.env.ADMIN_NAME || username, process.env.ADMIN_EMAIL || null, hashPassword(password)], q);
    return true;
  });
  if (!made) return 'existing';
  console.log(`[bootstrap] 建了第一个管理员：${username}`);
  return 'admin';
}
