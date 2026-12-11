// 数据库适配：线上用 Postgres（DATABASE_URL），本地 / 演示用 PGlite（嵌入式 Postgres，同一份 SQL）。
// 对外只暴露 query / one / many / tx / migrate，业务代码不关心底下是哪个。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let driver; // { query(sql, params) -> {rows}, tx(fn), close() }

async function connect() {
  if (driver) return driver;
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    // bigint / numeric 以字符串返回会让前端很难用；这个系统的 id 和金额都在安全整数范围内
    pg.types.setTypeParser(20, (v) => Number(v));
    pg.types.setTypeParser(1700, (v) => Number(v)); // numeric（BMI）
    pg.types.setTypeParser(1082, (v) => v);         // date 保持 'YYYY-MM-DD'
    const pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
      // Vercel 每个函数实例各开自己的连接：开小一点，用数据库的连接池地址（Neon 的 -pooler 地址）
      max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: 10_000 });
    driver = {
      query: (sql, params) => pool.query(sql, params),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn({ query: (s, p) => client.query(s, p) });
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite, types } = await import('@electric-sql/pglite');
    fs.mkdirSync(config.dataDir, { recursive: true });
    const db = new PGlite(path.join(config.dataDir, 'pgdata'), {
      parsers: { [types.INT8]: (v) => Number(v), [types.NUMERIC]: (v) => Number(v), [types.DATE]: (v) => v },
    });
    await db.waitReady;
    driver = {
      query: (sql, params) => db.query(sql, params),
      tx: (fn) => db.transaction((t) => fn({ query: (s, p) => t.query(s, p), exec: (s) => t.exec(s) })),
      close: () => db.close(),
    };
  }
  return driver;
}

/** 在当前连接或事务上执行 SQL。所有业务函数都接受可选的 `q`（事务句柄）。 */
export async function query(sql, params = [], q) {
  const d = q || (await connect());
  return d.query(sql, params);
}
export const many = async (sql, params, q) => (await query(sql, params, q)).rows;
export const one = async (sql, params, q) => (await query(sql, params, q)).rows[0] || null;

/** 事务：fn 收到一个 q，传给 query/one/many 即可在同一事务里执行。 */
export async function tx(fn) {
  const d = await connect();
  return d.tx(fn);
}

/** 按文件名顺序执行 migrations/ 下还没执行过的 SQL。 */
export async function migrate() {
  const d = await connect();
  await d.tx(async (t) => {
    await t.query('SELECT pg_advisory_xact_lock(727401)');
    await t.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())`);
  });
  const done = new Set((await d.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const dir = path.join(here, 'migrations');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const ran = await d.tx(async (t) => {
      // 几个实例同时冷启动（Vercel）时只让一个跑：拿锁后再看一次有没有人跑过
      await t.query('SELECT pg_advisory_xact_lock(727401)');
      if ((await t.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f])).rows.length) return false;
      if (t.exec) await t.exec(sql); // PGlite: 多语句用 exec
      else await t.query(sql);   // pg: 无参数时可以一次执行多条
      await t.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
      return true;
    });
    if (ran) console.log(`[db] migrated ${f}`);
  }
}

export async function close() {
  if (driver) await driver.close();
  driver = undefined;
}
