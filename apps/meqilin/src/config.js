import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(process.env.PORT || 4100),
  databaseUrl: process.env.DATABASE_URL || '',            // 空 = 用本地 PGlite
  databaseSsl: process.env.DATABASE_SSL === '1',
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  // 域名 → 门户。本地开发用 /ivf、/donor 路径代替。
  hosts: {
    ivf: (process.env.IVF_HOSTS || 'ivf.meqilin.com').split(','),
    donor: (process.env.DONOR_HOSTS || 'donor.meqilin.com').split(','),
  },
  sessionDays: 7,
  publicDir: path.join(root, 'public'),
};
