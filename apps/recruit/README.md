# 美麒麟捐献者招募网站（MeQilin Donor Program）

捐卵 / 捐精招募：**公开网站**（英文）+ **申请人门户**（英文）+ **招募后台**（中文）。风格和美麒麟内部门户一样（深墨绿 + 香槟金 + 暖白，衬线标题），和美麒麟**双向同步**。

```bash
npm install
npm start               # http://localhost:4300（第一次启动自动建库、放演示数据）
npm run seed            # 清空演示数据重来
npm test                # 全流程 + 和美麒麟真实对接（需要 ../meqilin 装好依赖）
```

| 地址 | 是什么 | 演示账号 |
|---|---|---|
| `/` | 网站：首页、Egg donors、Sperm donors、FAQ、Refer、About、Contact、Privacy、Terms | |
| `/apply` | 预审向导（3 步，约 5 分钟） | |
| `/login` → `/portal` | 申请人门户 | `maya.demo@example.com` / `meqilin-demo-2026` |
| `/admin` | 招募后台 | `owner@` `admin@` `coord@` `viewer@meqilin.example` / `meqilin-demo-2026` |

## 流程

1. **预审**（`/apply`）：捐卵 / 捐精；姓名、生日、地区；身高体重（自动算 BMI）、吸烟、月经、学历、学校、以前捐过没有；3–5 张照片 + 可选视频；邮箱 6 位验证码；短信同意；条款。18 岁以下不收；同一邮箱 24 小时内只能交一次；有隐藏栏挡机器人；`?ref=推荐码` 记 30 天。
   **不会自动拒绝**：按标准（捐卵 20–29 岁、BMI 18–25、不吸烟、月经规律；捐精 20–34 岁、BMI < 27、身高 ≥ 5'8"；都要在读大学或以上）只给团队一个"符合 / 不符合"的提示。
2. **后台决定**：等你决定 → **进入下一步**（发建账号链接，14 天）/ **拒绝**（可选模板、可不发信）。第一次发消息会把"新预审"改成"已联系"。
3. **完整申请**（门户）：6 部分（个人背景、学历职业、外貌、个人病史、家族病史、生育健康），选"是"会追问"请说明"，捐卵 / 捐精题目不一样；自动保存，"完成"时检查必填。照片（3–5）、童年照、视频、录音；证件报告（可选）；签名（两项声明 + 全名）；提交后锁定，团队收到通知。
4. **完整申请待审** → **批准进入筛查**（发批准信）→ 可匹配 → 已匹配 → 已完成；也可以手动改状态。
5. **提醒**：收到链接没建账号，第 3、9 天提醒；建了账号没交，第 3、5、7 天提醒；团队每天一封早报。后台"发今天的提醒"可以手动跑。

后台还有：阶段计数、提醒横幅（没回的消息、搁置的预审、同步失败）、筛选（搜索、类型、状态、是否符合、州、推荐）、分页、CSV 导出（不含病史，防公式注入）、消息（模板、附件、未读 / 不用回）、笔记、时间线（状态变化 + 发过的邮件）、团队（所有者 / 管理员 / 协调员 / 只读，权限矩阵）、推荐人（推荐的人完成捐献奖励 $500）、发件记录、删除申请人全部数据（CCPA）。

## 和美麒麟对接

同一个共享密钥，两个方向都用 HMAC 签名：`x-gbc-timestamp`（秒）+ `x-gbc-signature: sha256=hex(HMAC_SHA256(密钥, "时间戳.原始body"))`，5 分钟内有效。

| 方向 | 什么时候 | 接口 |
|---|---|---|
| 招募网站 → 美麒麟 | 交预审、每次改状态、交完整申请 | `POST {MEQILIN_URL}/api/integrations/gbc/applications`：申请人资料 + 状态 + 完整申请里的去身份化档案（眼睛、头发、血型、族裔、专业、职业、自我介绍）。美麒麟建 / 更新捐献者档案，回传编号（如 `E-US-0312`）显示在招募后台 |
| 美麒麟 → 招募网站 | 美麒麟那边捐献者状态变了 | `POST {SITE_URL}/api/integrations/meqilin/donors`：Aspirant→筛查中，Candidate→可匹配，Active Donor→已匹配，Retired→已完成，Disqualified→已拒绝。只往前走；招募网站这边已经拒绝 / 退出的不会被重新打开；这边改了不再推回去 |

推送先写发件箱（和业务同一个事务），提交后马上发；失败按 1、5、30、120、720 分钟重试，后台详情页能看到同步状态、手动"现在同步"。

## 配置

| 环境变量 | 说明 |
|---|---|
| `PORT` | 默认 4300 |
| `DATABASE_URL` | Postgres；不设就用本地 PGlite（`data/pgdata`） |
| `DATA_DIR` | 本地数据（数据库、上传的文件、本地发件箱），默认 `data/` |
| `SITE_URL` | 邮件里链接用的域名，比如 `https://donor.meqilin.com` |
| `SMTP_URL` / `MAIL_FROM` | 发邮件；不设就写进 `data/outbox/*.eml`，后台"发件记录"能看，验证码会直接显示在页面上（只在这种模式下） |
| `MEQILIN_URL` / `MEQILIN_SYNC_SECRET` | 美麒麟地址和共享密钥（美麒麟那边对应的环境变量是 `GBC_SITE_URL` / `GBC_SYNC_SECRET`） |

## 代码

```
server.js                 入口；createApp() 给测试用
src/auth.js               会话、密码规则（10–72 位、字母 + 数字、不含邮箱）、设置链接、限流
src/routes/public.js      验证码、预审、推荐、联系
src/routes/portal.js      申请人门户
src/routes/admin.js       后台
src/routes/integrations.js 美麒麟推来的状态
src/domain/sync.js        推给美麒麟（发件箱、签名、重试）
src/domain/reminders.js   每天的提醒和团队早报
public/js/constants.js    状态、阶段、决定、角色、模板（前后端共用）
public/js/eligibility.js  预审标准
public/js/full-app.js     完整申请的题目、条件题、检查、给美麒麟的档案
public/js/views/*         网站 / 门户 / 后台
demo/                     在线演示版（浏览器里模拟后端）
```

> 对接用的内部名字（接口路径 `/api/integrations/gbc/...`、签名头 `x-gbc-*`、美麒麟的 `GBC_*` 环境变量、数据库里的 `gbc_*` 列）沿用早期代号，不出现在页面上；改名要两边一起改，所以保留。
