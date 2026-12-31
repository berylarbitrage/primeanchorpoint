// 官网域名 + 搜索引擎收录规则
//   官网 (公开页面)  → https://primeanchorworkforce.com, 搜索引擎只收录这个域名
//   内部工具 / 登录页 → 留在 primeanchorpoint.com: 登录状态、打卡机、已印的二维码都绑在这个域名上, 全部 noindex
// API、webhook、图片等静态资源两边都不跳: Twilio 等回调和彩信附图跟不上重定向。
const SITE = 'https://primeanchorworkforce.com';
const TOOLS = 'https://primeanchorpoint.com';

// 可以被搜索引擎收录的页面
const INDEXED = new Set(['/', '/privacy', '/terms', '/data-deletion']);
// 也属于官网, 但不收录: 招工页和短信合规页上有登记的公司名 (Prime Anchor Point LLC), 收录了就会被搜到
const PUBLIC = new Set([...INDEXED, '/apply', '/sms-terms', '/sms-consent-proof', '/robots.txt', '/sitemap.xml']);

const ASSET_RE = /\.(png|jpe?g|svg|gif|ico|css|js|webmanifest|woff2?|ttf|mp4|pdf)$/i;
const BOUNCE_COOKIE = 'pa_site_redirect';

function pageOf(p) {
  const s = p.toLowerCase().replace(/\.html$/, '').replace(/\/+$/, '');
  return s === '' || s === '/index' ? '/' : s;
}

function siteDomain(req, res, next) {
  const host = String(req.get('host') || '').toLowerCase().replace(/:\d+$/, '');
  const onSite = /(^|\.)primeanchorworkforce\.com$/.test(host);
  const onTools = /(^|\.)primeanchorpoint\.com$/.test(host);
  const onRender = /\.onrender\.com$/.test(host);
  const page = pageOf(req.path);
  const isPublic = PUBLIC.has(page);
  const isAsset = ASSET_RE.test(req.path);
  const isPage = (req.method === 'GET' || req.method === 'HEAD')
    && !req.path.startsWith('/api/') && req.path !== '/healthz' && !isAsset;

  if (isPage && isPublic && (onTools || onRender)) {
    // 这两个域名以前是反着跳的 (workforce → point, 301), 去过的浏览器会一直记着那条旧跳转,
    // 再跳过去又会被弹回来, 变成死循环。刚跳过又回来的 (带着短时 cookie) 就直接在这边显示页面。
    // 爬虫不带 cookie, 每次都拿到 301。
    if (!String(req.headers.cookie || '').includes(BOUNCE_COOKIE + '=1')) {
      res.set('Cache-Control', 'no-store');
      res.append('Set-Cookie', `${BOUNCE_COOKIE}=1; Max-Age=20; Path=/; HttpOnly; Secure; SameSite=Lax`);
      return res.redirect(301, SITE + req.originalUrl);
    }
  } else if (isPage && !isPublic && (onSite || onRender)) {
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, TOOLS + req.originalUrl);
  }

  const indexable = !onTools && !onRender
    && (INDEXED.has(page) || page === '/robots.txt' || page === '/sitemap.xml' || isAsset);
  if (!indexable) res.set('X-Robots-Tag', 'noindex, nofollow');
  else if (INDEXED.has(page)) res.set('Link', `<${SITE}${page}>; rel="canonical"`);
  next();
}

module.exports = { siteDomain };
