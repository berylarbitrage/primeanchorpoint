# MeQilin 内部门户：框架、数据库与代码规划

对应设计文档《MeQilin 内部门户设计：ivf.meqilin 与 donor.meqilin》。这份写的是"怎么做"。

## 1. 先定的几个原则

| 原则 | 为什么 |
|---|---|
| **一个后台、一个数据库，两个入口** | 同一个捐卵周期两边都要看，分开做迟早对不上。都在 `ivf.meiqilin.com`，`/ivf` 是客户、`/donor` 是捐献者，侧栏切换（`donor.meiqilin.com` 是招募网站，另一个服务） |
| **流程是数据，不是代码** | 4 份 SOP 以后会改。流程写成模板（JSON），存进数据库并带版本号；改 SOP = 改模板 |
| **人和周期分开** | 一个捐献者可以捐多次，所以有「捐献者」和「捐献周期」两张表；一个客户可以有多个案例，所以有「客户」和「案例」两张表 |
| **每件事只录一次** | 两边共享的 6 个步骤只有一边能改，另一边是镜像，自动同步 |
| **国内打得开** | 不用 Google 登录、Google 字体、国外 CDN；前端不依赖任何外部资源，翻墙断线也能用 |
| **敏感数据按医疗标准处理** | 文件私有存储 + 临时签名链接、敏感文件查看留痕、全部改动写操作日志 |
| **别再写成一个 5 万行的文件** | 按业务模块拆目录，每个文件只管一件事 |

## 2. 技术选型

| 层 | 选择 | 理由 |
|---|---|---|
| 运行环境 | **Node.js 22** | 和现有 Prime Anchorpoint 系统一样，部署方式、Railway、R2 都能复用 |
| Web 框架 | **Express 5** | 简单、稳定；这个系统的复杂度在业务规则，不在框架 |
| 数据库 | **PostgreSQL 16** | 关系很多（客户→案例→步骤→文件，捐献者→周期→库存），需要外键、事务、约束；模板和设置用 `jsonb` 存，兼顾灵活 |
| 本地/演示数据库 | **PGlite**（嵌在 Node 里的 Postgres） | 同一份 SQL，不用装数据库就能跑；线上设置 `DATABASE_URL` 就切到真 Postgres |
| 数据访问 | 手写 SQL + 小封装（`db.query` / `db.tx`） | 表结构就是文档，规则写在 SQL 约束里；不引入 ORM 的迁移和魔法 |
| 文件存储 | **私有对象存储**（Cloudflare R2 或 AWS S3），本地开发存磁盘 | 文件不进数据库，只存元数据；下载走后端校验权限 + 留痕 |
| 前端 | 原生 JS（ES Modules）单页应用，无构建步骤 | 不依赖 npm 前端生态和 CDN，国内稳定；页面以表格、清单、表单为主，不需要重框架 |
| 登录 | 自建账号 + 密码（scrypt）+ 会话 Cookie；第一期上线前加 TOTP 两步验证 | 不用 Google 登录（国内问题） |
| 部署 | Railway：1 个 Web 服务 + 1 个 Postgres；两个子域名都指向这个服务 | 和现有系统一样 |

**为什么不选 Next.js / Supabase / 低代码？** Next.js 的服务端渲染和构建链对这个内部系统没有收益，反而多一层复杂度；Supabase 的登录和存储在国内不稳；低代码平台做不了"两边联动 + 流程模板引擎 + 关卡"这种规则。

**HIPAA 提醒**：如果律师确认适用，数据库和文件存储要换成能签 BAA 的服务（如 AWS RDS + S3，或 Aptible），代码不用改。

## 3. 数据库设计

完整建表语句：`src/db/migrations/001_init.sql`。

### 3.1 表一览

```
员工与权限      users · sessions
机构            organizations（诊所、律所、精子库、蛋库、医院、保险、代母机构）
客户侧(ivf)     clients ─< cases ─< case_surrogate_matches >─ surrogates
                          ├─< embryo_batches ─< transfer_attempts
                          └─< sperm_purchases（从外部精子库采购）
捐献者侧(donor) donors ─1:1─ donor_identities（真实身份，单独一张表）
                donors ─< donor_cycles >─ cases（捐卵+代孕案例关联周期）
                donor_cycles ─< sperm_lots ─< sperm_allocations
流程            workflow_templates（模板 + 版本，jsonb）
                steps（案例/捐献者/周期上的每一步）
共享            documents · document_access_log · communications
                clearances · payments · trust_entries
                appointments · travel · daily_closeouts · audit_log
视图            calendar_events（日程 + 步骤截止 + 付款到期 + 文件到期 + 行程 合成一张）
                trust_balances
```

### 3.2 关键设计决定

1. **主键用自增整数，业务编号单独一列。** `cases.code = 'C0123'`、`donors.code = 'D045'`，由序列生成。对外沟通、文件命名、两边互相引用都用编号；数据库内部用 id。

2. **捐献者身份隔离。** `donors` 只放编号和去身份化资料（目录属性），真名、证件号、电话放在 `donor_identities`。IP 协调员的接口根本不查这张表；客户侧同理，捐献者团队的接口不返回 `clients` 的个人信息。

3. **步骤表是"一张表、三种归属"。** `steps` 有 `case_id / donor_id / donor_cycle_id` 三个可空外键，用 `CHECK` 保证恰好一个有值。比 `owner_type + owner_id` 多态写法好：数据库能做外键约束。`documents` 也一样。

4. **步骤快照模板。** 生成步骤时把模板里这一步的定义（必传文件、关卡、改什么状态）复制到 `steps.def`（jsonb）。之后改模板不影响进行中的案例，满足"模板版本：改模板只影响新建的案例"。

5. **共享步骤：一边是主、一边是镜像。** 镜像步骤 `steps.mirror_of` 指向主步骤。主步骤完成时，在同一个事务里把镜像也标完成。镜像步骤在界面上只读，带 `ivf` / `donor` 标记。

6. **状态用 text + CHECK 约束**（不用 Postgres enum），改 SOP 加状态时只需改约束，不用 `ALTER TYPE`。三套状态机：案例、捐献者、捐献周期，和设计文档的状态图一致。

7. **钱用整数分（cents）存。** `payments`（应收/实收，"项目 + 期数"命名）和 `trust_entries`（信托流水，余额由视图 `trust_balances` 算，不存）。

8. **时间全部 `timestamptz`。** 显示时同时转北京时间和地点所在时区（`organizations.timezone`）。

9. **日历是视图，不是表。** 大部分日程从步骤截止、付款到期、文件到期、行程里"推"出来，只有手动约的电话会议存在 `appointments`。这样数据不会两份对不上。

10. **审计。** 所有写操作通过 `audit()` 写入 `audit_log`（谁、何时、哪张表哪条、改前改后）。敏感文件每次查看/下载写 `document_access_log`。

### 3.3 文件归档规则

- 类别是固定清单（客户 11 类、捐献者 10 类），代码里一份常量 `src/domain/categories.js`，前后端共用。
- 上传时自动改名：`{编号}_{类别}_{说明}_{日期}.{扩展名}`，例如 `C0123_准父母检查_AMH_2026-12-10.pdf`。
- 不确定的先进"待归档"（`documents.status = 'unfiled'`）。
- 每个步骤的 `def.docs` 列出必传文件；`steps-view.js` 一次查完算出缺件清单；必传文件没齐，`completeStep()` 直接拒绝。

### 3.4 诊所邮件与打针日历（migration 003）

- `clinic_messages`：一封邮件一行，`direction` 区分发出 / 收到，`thread_id` 指向会话第一封。挂在案例、捐献者或周期上（三选一），`org_id` 是诊所。
- 发信的 Reply-To 是 `care+<ref_token>@meiqilin.com`；诊所回信经邮件服务商的 inbound webhook 进 `/api/inbound/email`，先按 token 对，对不上再按主题里的编号 + 发件人是不是这家诊所的联系人对。
- 收到的附件存成 `documents`（`status='unfiled'`，`source_message_id` 记来源），由人归到某一步的必传文件或某个类别，归档时按统一规则改名。
- `instruction_parses`：用药说明的解析草稿（`engine` = claude / rules，`result` 是 JSON）。AI 用 Claude 的结构化输出（zod schema），失败或没配 key 时退回规则解析。草稿必须人工导入。
- `med_doses`：导入后的每一针 / 每次就诊，存诊所当地日期、时间和时区，`starts_at` 换算成绝对时间；`calendar_events` 视图加了 `med` 一类。
- 权限：`mail.send`（给诊所发邮件），上传新附件、归档、解析、导入用 `step.work`，外发敏感文件要 `doc.sensitive`。

### 3.5 家庭成员与微信提醒（migration 004）

- `clients` 是**家庭**，`client_people` 是**成员**（每人一行：称呼、英文名、身份 F/M、微信、电话、邮箱、`remind`、`remind_lead_min`、`wecom_external_userid`）。旧数据按 `name_zh` 里的 `&` 拆成成员，家庭原来的联系方式给第一位。
- `steps`、`documents`、`clinic_messages`、`instruction_parses`、`med_doses` 加 `person_id`（可空 = 全家共用）。
- 模板步骤加 `who`：`F` 给女方、`M` 给男方、`each` 每人一份（诊所知情同意书）；不写 = 全家一份。单人家庭全给这一个人。两个人时步骤名后面加"（郑女士）"，文件标准名也带上人名。
- 诊所邮件选了人时，病人标签用他的英文名；诊所回信和附件跟着原邮件的人走。用药解析默认给邮件的那个人，否则给女方，导入时可以改。
- `wechat_reminders`：每一针 × 人一条（`UNIQUE(dose_id, person_id)`），`send_at = 打针时间 − 提前量`，状态 pending / sent / failed / cancelled，渠道 manual / wecom。针打完、漏打 → 取消；改回待打 → 重新生成；成员关提醒 → 取消还没发的，开提醒 → 给以后的针补上。
- 发送：没配企业微信时 `manual`，工作台列出待发的，客服复制 → 发 → 点"已发"（写一条 wechat 沟通记录）。配了企业微信时每分钟跑一次 `sendDueReminders`，调 `externalcontact/add_msg_template` 建消息，员工在企业微信里确认；失败的退回手动。

### 3.6 国际化编号、拆分姓名、客户门户（migration 005）

- **编号**：`code_counters(prefix, day, last)` 每个前缀每个北京日期一行计数，生成时 `INSERT … ON CONFLICT DO UPDATE … RETURNING` 原子加一（序号不分国家）；编号里的国家取客户 / 捐献者 / 机构自己的国家。旧数据的编号不改，已有文件名保留旧编号。
- **姓名**：`client_people` 加 `cn_last / cn_first / en_first / en_last / prefix`，`name_zh / name_en` 由它们拼出来存一份，方便旧查询和搜索；员工账号的显示名不拆。捐献者身份表、诊所联系人同样拆开。
- **联系方式**：电话存 E.164（`+8613...`），另存 `whatsapp`、`wechat`、`language`；地址存 JSON（country、state、city、line1、line2、postal），`public/js/intl.js` 前后端共用校验。
- **打针凭证**：documents 加 `dose_id`，一针可以挂多个凭证文件（类别 med_proof，自动改名）；上传即把这一针标成已打、取消还没发的提醒。
- **提醒合并**：`wechat_reminders` 仍然一针一行（方便取消、改时间），读出来时按人 + 日期合并，标记"已发"时整天一起标。
- **客户门户**：`client_accounts`（每个家庭成员一个，`person_id` 唯一）、`client_sessions`（cookie `mq_client`，只存 token 的 sha256）。邀请 / 重设密码共用一个一次性 token（sha256 存库，7 天过期，用过即清，重设时踢掉旧登录）。门户接口 `/api/portal/*` 和员工接口完全分开，所有查询按 `person_id` 限定到本人；客户能改的字段是白名单。
- **相关机构**：`relatedOrgs(owner)` 用一条 UNION 查出案例 / 捐献者 / 周期牵涉的所有机构并标角色；发邮件时 `org_id` 必须在启用中，收件人必须是那家的联系人。

### 3.7 捐献者门户、同步给客户、视频通话、多语言（migration 006）

- **多语言**：clients、client_people、donors、organizations 加 `languages text[]`（第一个是主要语言），`language` 仍存主要语言给旧查询用；诊所联系人 jsonb 里同样加 `languages`。`langPair()` 在 `public/js/validate.js`，前后端共用。
- **捐献者门户**：`client_accounts` 的 `person_id` 改成可空，加 `donor_id`（唯一），CHECK 两者正好有一个。登录、会话、邀请 / 重设链接和客户共用一套；`/api/portal/*` 按账号类型分流，捐献者的查询全部按 `donor_id`（含他的周期）限定，看不到客户是谁、内部备注、补偿以外的财务。界面按捐献者的主要语言显示英文 / 西语 / 中文。
- **直接给本人发邮件**：`clinic_messages.org_id` 改成可空，加 `to_kind`（org / donor / client）。给捐献者发需要"看捐献者真实身份"权限，给客户发需要"看客户联系方式"权限；收件人只能是档案里登记的邮箱。回信照常进待归档。
- **同步给客户**：`client_updates(case_id, source, text, document_id, donor_id, donor_cycle_id, notified)`，客户在门户"进度"里看到。捐献者的文件归档时可以勾"同步给客户"，选这个周期匹配的客户案例（`linkedCases`）；勾了"附上文件"才把文件给客户看（`documents.shared_case_id`），否则客户只看到一句话。可以顺便邮件通知家里登记了邮箱的人。
- **视频通话**：`meetings`（归属案例 / 捐献者 / 周期三选一）。配了 Zoom（Server-to-Server OAuth）就直接开会议并开云录制；Zoom 录完后回调 `/api/zoom/webhook`（验签名），下载文字记录（VTT）和聊天记录，转成"[时间] 说话人：内容"存成文件进沟通记录，配了 AI 再写一段中文摘要。没配 Zoom 时贴会议链接，通话后手动上传 .vtt 或粘贴文字，走同一套保存。会议进总日历"视频通话"一栏。

### 3.8 员工邀请（migration 007）

- `users` 加 `first_name / last_name / email`（邮箱不分大小写唯一），`display_name` 由姓名拼出来（中文姓在前，英文 First Last）。
- `password_hash` 改成可空：管理员不再设初始密码。新建员工时生成一次性链接（`invite_token` 只存 sha256，3 天过期），发到员工邮箱；员工打开 `/join/<链接>` 设密码后直接登录。已开通的员工再发链接就是重设密码，设好后删掉他所有旧会话。
- 改员工资料的接口不接受密码；停用账号时作废没用过的链接并踢下线。登录可以用用户名或邮箱。

### 3.9 录像存档、招募网站对接（migration 008）

- `meetings` 加 `recording_doc_id`（存档的录像文件）、`zoom_uuid`、`zoom_deleted_at`。Zoom 回调先返回，后台把 MP4（没有就 M4A）流式下载到临时文件，算 sha256，存进文件存储（`storage.putFile`，大文件不进内存）；大小和 Zoom 报的一致才调 `DELETE /meetings/{uuid}/recordings?action=trash`。
- 手动上传：`POST /meetings/:id/recording`（multer 落临时目录，2 GB 上限，只收音视频）。
- 和捐献者本人的通话：录像 → 她建档里没做完的 `interview` 步骤的"面试录像"，文字记录 → "面试记录"；`donorOnboarding` 模板的视频面试步骤因此要两样文件。
- `donors` 加 `recruit_application_id`（唯一）、`recruit_status`、`recruit_synced_at`。`POST /api/integrations/recruit/applications` 不走员工登录，HMAC 签名 + 5 分钟时间窗；状态对应表在 `public/js/recruit.js`（前后端共用），只往前推，拒绝 / 退出改 Disqualified。
- donor 门户（`req.portal === 'donor'`）的 `/dashboard`、`/calendar`、`/admin-board` 去掉一切 `case_id` 不为空的东西。

## 4. 流程引擎

```
src/templates/modules.js   可复用模块：咨询签约、取卵周期、冻卵、精子、捐卵、胚胎、代孕、移植怀孕、出生回家、结案……
src/templates/index.js     案例类型 = 模块组合（冻卵 / 自卵+代孕 / 捐卵+代孕 / 捐卵者建档 / 捐卵周期 / 捐精周期）
src/domain/workflow.js     instantiate · completeStep · markNA · 关卡 · 镜像同步 · 状态推进 · 循环
```

每一步的定义：

```js
{ key: 'transfer_schedule', stage: 'transfer', name: '移植日程',
  role: 'ip',                                   // 默认负责角色
  docs: [{ cat: 'clinic', label: '移植日程' }],  // 必传文件
  when: { sperm_source: 'donor' },              // 条件：不满足就不生成
  gate: ['medical', 'psych', 'legal', 'funded'],// 关卡：没过不能完成
  sets: { case: 'Matched' },                    // 完成后改状态
  shared: { key: 'egg_retrieval', owner: 'donor' }, // 两边共享
  repeat: 'monthly' }                           // 重复型
```

- **条件步骤**：`when` 和案例设置比对，不适用的步骤不生成。
- **关卡**：`gate` 里的项目从 `clearances` 表和信托余额检查；管理员可强制放行，必须写理由，写进日志。
- **循环**：验孕阴性 → 新建 `transfer_attempts` 第 N 次，从"移植日程"重新生成那几步，旧的保留。
- **不适用**：任何步骤可标 `na`，必须填原因。

## 5. 权限

- 每个请求先按页面路径 `/ivf`、`/donor`（前端带 `X-Portal` 头；配了 `DONOR_HOSTS` 的域名固定是捐献者）确定 `portal`，再按用户角色检查。
- 第一期两个角色：`admin`、`cs`（国内客服，两边都能编辑）。表结构已经按设计文档预留 `ip_coord`、`donor_coord`、`finance`、`readonly`。
- 隐私规则在 SQL 查询层执行（不同角色走不同的查询函数），不是只靠前端隐藏。

## 6. 代码目录

```
apps/meqilin/
  server.js                  入口：Express、分门户、挂路由、静态文件
  src/
    config.js                环境变量
    db/
      index.js               Postgres / PGlite 适配；query、tx、migrate
      migrations/001_init.sql
      seed.js                模板 + 演示数据
    templates/               流程模板（模块 + 组合）
    domain/                  业务规则，不碰 HTTP
      workflow.js            流程引擎
      documents.js           命名、归档、存储适配
      categories.js          文件类别（前后端共用）
      audit.js
      time.js                北京时间 / 当地时间
    routes/                  HTTP 接口，薄薄一层，只做参数校验和权限
      auth.js  dashboard.js  cases.js  donors.js  documents.js  calendar.js  misc.js
    auth.js                  会话、角色、门户校验
  public/                    前端单页
    index.html  css/app.css  js/app.js  js/api.js  js/ui.js  js/views/*.js
  test/                      流程引擎的单元测试
```

规矩：**routes 不写业务规则，domain 不碰 req/res，SQL 只出现在 domain 和 db 里。** 以后加客户登录（第三期），只是加一组新的 routes 和视图，domain 层复用。

## 7. 上线路线

1. 现在：原型，PGlite 本地跑，演示数据。
2. 第一期上线前：接 Railway Postgres + R2；TOTP；把 4 份流程定稿（设计文档里列的 12 个问题）后替换模板；国内实测速度。
3. 第二期：DocuSign、WhatsApp、表单进线索、Google 日历同步——都是在 domain 层加适配器。
