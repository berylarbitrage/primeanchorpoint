// 文件存储适配：本地 / 演示存磁盘（DATA_DIR/files）；线上（Vercel 这类没有持久磁盘的地方）存 Cloudflare R2 或任何 S3 兼容的对象存储。
// 配了 R2_BUCKET、R2_ENDPOINT、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY 就用对象存储；R2_PREFIX 可选（两个网站共用一个桶时分开放），
// 不填就用 STORAGE_PREFIX_DEFAULT（这个网站的名字）。
// 对外只有 put / putFile / get / stream / remove，业务代码不关心底下是哪种。
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const STORAGE_PREFIX_DEFAULT = 'meqilin';
const r2 = {
  bucket: process.env.R2_BUCKET || '',
  endpoint: process.env.R2_ENDPOINT || '',
  accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  region: process.env.R2_REGION || 'auto',
  prefix: (process.env.R2_PREFIX ?? STORAGE_PREFIX_DEFAULT).replace(/^\/+|\/+$/g, ''),
};
const remote = Boolean(r2.bucket && r2.endpoint && r2.accessKeyId && r2.secretAccessKey);
export const storageMode = remote ? 'r2' : 'disk';

const dir = () => path.join(config.dataDir, 'files');
const local = (key) => {
  const p = path.resolve(dir(), key);
  if (!p.startsWith(path.resolve(dir()) + path.sep)) throw Object.assign(new Error('bad storage key'), { status: 400 });
  return p;
};
const objectKey = (key) => (r2.prefix ? `${r2.prefix}/${key}` : key);

let s3; // 第一次用到才加载 SDK
async function client() {
  if (s3) return s3;
  const sdk = await import('@aws-sdk/client-s3');
  s3 = { sdk, c: new sdk.S3Client({ region: r2.region, endpoint: r2.endpoint, forcePathStyle: true, credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey } }) };
  return s3;
}
const missing = (e) => e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;

export const storage = {
  get mode() { return storageMode; },
  async put(key, buf, mime) {
    if (!remote) { const p = local(key); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); return; }
    const { sdk, c } = await client();
    await c.send(new sdk.PutObjectCommand({ Bucket: r2.bucket, Key: objectKey(key), Body: buf, ContentType: mime || undefined }));
  },
  /** 大文件（录像）：从临时文件过去，不整个读进内存 */
  async putFile(key, src, mime) {
    if (!remote) {
      const p = local(key); fs.mkdirSync(path.dirname(p), { recursive: true });
      try { fs.renameSync(src, p); } catch { fs.copyFileSync(src, p); fs.rmSync(src, { force: true }); }
      return;
    }
    const { sdk, c } = await client();
    await c.send(new sdk.PutObjectCommand({ Bucket: r2.bucket, Key: objectKey(key), Body: fs.createReadStream(src), ContentLength: fs.statSync(src).size, ContentType: mime || undefined }));
    fs.rmSync(src, { force: true });
  },
  /** 整个读出来（Buffer）；没有就 null */
  async get(key) {
    if (!remote) { try { return fs.readFileSync(local(key)); } catch { return null; } }
    const { sdk, c } = await client();
    try {
      const r = await c.send(new sdk.GetObjectCommand({ Bucket: r2.bucket, Key: objectKey(key) }));
      return Buffer.from(await r.Body.transformToByteArray());
    } catch (e) { if (missing(e)) return null; throw e; }
  },
  /** 下载用的流；没有就 null */
  async stream(key) {
    if (!remote) { const p = local(key); return fs.existsSync(p) ? fs.createReadStream(p) : null; }
    const { sdk, c } = await client();
    try { return (await c.send(new sdk.GetObjectCommand({ Bucket: r2.bucket, Key: objectKey(key) }))).Body; } catch (e) { if (missing(e)) return null; throw e; }
  },
  async remove(keys) {
    for (const k of keys.filter(Boolean)) {
      if (!remote) { fs.rmSync(local(k), { force: true }); continue; }
      const { sdk, c } = await client();
      await c.send(new sdk.DeleteObjectCommand({ Bucket: r2.bucket, Key: objectKey(k) })).catch((e) => { if (!missing(e)) throw e; });
    }
  },
};
