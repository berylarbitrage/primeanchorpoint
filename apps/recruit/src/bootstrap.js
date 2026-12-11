// 第一次启动、数据库里还没有账号时放什么：
// - 本地 / 自己的服务器（不在 Vercel 上）：放演示数据（和以前一样）
// - Vercel：默认不放演示数据（演示账号的密码是公开的）。设 SEED_DEMO=1 才放（只给预览环境用）；
//   设了 ADMIN_EMAIL + ADMIN_PASSWORD 就只建这一个所有者账号，其他团队成员由他在后台"团队"里邀请
import { one, tx } from './db/index.js';
import { hashPassword } from './auth.js';

export async function bootstrap() {
  if (await one('SELECT 1 FROM users LIMIT 1')) return 'existing';
  if (!process.env.VERCEL || process.env.SEED_DEMO === '1') {
    await (await import('./db/seed.js')).seed();
    return 'demo';
  }
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 10) {
    console.warn('[bootstrap] 还没有团队账号：请设 ADMIN_EMAIL 和 ADMIN_PASSWORD（至少 10 位）后重新部署，或预览环境设 SEED_DEMO=1');
    return 'empty';
  }
  // 几个实例同时冷启动时只建一次
  const made = await tx(async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(727402)');
    if (await one('SELECT 1 FROM users LIMIT 1', [], q)) return false;
    await one(`INSERT INTO users(email, first_name, role, password_hash, activated_at) VALUES ($1, $2, 'owner', $3, now()) RETURNING id`,
      [email, process.env.ADMIN_NAME || null, hashPassword(password)], q);
    return true;
  });
  if (!made) return 'existing';
  console.log('[bootstrap] 建了第一个团队账号（所有者）');
  return 'admin';
}
