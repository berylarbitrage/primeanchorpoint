# 美麒麟内部门户（原型）

`ivf.meqilin.com`（客户档案）+ `donor.meqilin.com`（捐献者）：一个后台、一个数据库、两个入口。
设计依据：《MeQilin 内部门户设计：ivf.meqilin 与 donor.meqilin》。框架、数据库和代码规划见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 本地运行

```bash
cd apps/meqilin
npm install
npm run seed     # 建库 + 演示数据（会清空 data/）
npm start        # http://localhost:4100/ivf  和  /donor
npm test         # 流程引擎、诊所邮件和用药解析的测试
```

演示账号：`cs / meqilin2026`（国内客服）、`cs2 / meqilin2026`（权限少的客服）、`admin / meqilin2026`（管理员：强制放行关卡、给员工勾权限）。

不设 `DATABASE_URL` 时用内嵌的 PGlite（同一份 Postgres SQL），数据在 `data/`。线上设 `DATABASE_URL` 就用真的 Postgres。

### 诊所邮件和 AI 解析（可选配置）

| 环境变量 | 作用 | 不设时 |
|---|---|---|
| `SMTP_URL` | 发信，比如 `smtps://user:pass@smtp.example.com` | 邮件生成后存进 `data/outbox/*.eml`，界面上可以"模拟诊所回信" |
| `MAIL_FROM` | 发件人，默认 `MeQilin Care Team <care@meqilin.com>` | |
| `MAIL_REPLY_DOMAIN` | 回信地址的域名：回信发到 `care+编号@这个域名`，系统据此对上是哪封信 | `meqilin.com` |
| `INBOUND_KEY` | 收信：在邮件服务商（Postmark / SendGrid / Mailgun 的 inbound）把收到的信 POST 到 `/api/inbound/email?key=INBOUND_KEY` | 收信接口关闭 |
| `ANTHROPIC_API_KEY` | 用 Claude 解析用药说明（PDF、图片、邮件正文都能读） | 用规则解析（只认常见英文写法） |
| `MQ_AI=off` | 有 key 也不调 AI | |

不管是 AI 还是规则，解析结果都是**草稿**：人工核对、可改、点"导入"后才进打针日历。

## 原型里能做的

- **ivf**：工作台（今日上传清单、本周日程、夜间更新、到期款项、完成今日）、案例看板、新建案例（按模板生成步骤）、案例详情（流程 / 文件 / 沟通记录 / 财务 / 匹配 / 胚胎）、从目录选捐献者、日历、待归档、缺件看板
- **donor**：工作台、招募漏斗、捐献者库、捐献者档案（建档流程）、捐卵 / 捐精周期详情、日历
- **对接诊所**：每个客户案例、捐献者、捐卵周期对应一家诊所（可以换）；诊所页能看到对应的客户、捐献者和邮件往来
- **诊所邮件**：在案例 / 捐献者 / 周期页直接给诊所发邮件（问进展、要文件、发文件），收件人只能是诊所登记的联系人；要文件时勾这个人还缺的文件，英文邮件自动起草；可附已有文件或从电脑上传
- **来件归档**：诊所回信的附件先进"待归档"，点"归档到…"选哪一步的哪个必传文件（或只选类别），自动按规则改名、算进那一步
- **打针日历**：回信像用药说明就自动解析（配了 AI 用 Claude，否则规则解析）成草稿 → 核对 → 导入；每一针按诊所当地时间进日历，可以勾"已打 / 漏打"
- **规则**：必传文件没传齐不能完成；关卡没过不能完成（管理员可强制放行，写理由进日志）；两边共享步骤只读镜像、自动同步；验孕阴性自动新建下一次移植；周期结清后捐献者回到可匹配并记 Proven；文件按 `编号_类别_说明_日期` 自动命名；敏感文件下载留痕

## 还没做（第一期上线前要补）

- 两步验证（TOTP）、敏感文件下载水印
- 文件存到 R2 / S3（现在存本地磁盘，接口已经留好）
- 4 份 SOP 定稿后替换 `src/templates/modules.js` 里的模板（设计文档列的 12 个问题）
- 重复型步骤自动拆子项（每月月付、多次 B 超）、截止日按关键日期自动计算
- 模板编辑界面（现在改模板是改代码里的 JSON 再升版本）
