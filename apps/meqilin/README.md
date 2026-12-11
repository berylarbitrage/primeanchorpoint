# 美麒麟内部门户（原型）

`ivf.meqilin.com`（客户档案）+ `donor.meqilin.com`（捐献者）：一个后台、一个数据库、两个入口。
设计依据：《MeQilin 内部门户设计：ivf.meqilin 与 donor.meqilin》。框架、数据库和代码规划见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 本地运行

```bash
cd apps/meqilin
npm install
npm run seed     # 建库 + 演示数据（会清空 data/）
npm start        # http://localhost:4100/ivf  和  /donor
npm test         # 流程引擎测试
```

演示账号：`cs / meqilin2026`（国内客服）、`admin / meqilin2026`（管理员，可以强制放行关卡）。

不设 `DATABASE_URL` 时用内嵌的 PGlite（同一份 Postgres SQL），数据在 `data/`。线上设 `DATABASE_URL` 就用真的 Postgres。

## 原型里能做的

- **ivf**：工作台（今日上传清单、本周日程、夜间更新、到期款项、完成今日）、案例看板、新建案例（按模板生成步骤）、案例详情（流程 / 文件 / 沟通记录 / 财务 / 匹配 / 胚胎）、从目录选捐献者、日历、待归档、缺件看板
- **donor**：工作台、招募漏斗、捐献者库、捐献者档案（建档流程）、捐卵 / 捐精周期详情、日历
- **规则**：必传文件没传齐不能完成；关卡没过不能完成（管理员可强制放行，写理由进日志）；两边共享步骤只读镜像、自动同步；验孕阴性自动新建下一次移植；周期结清后捐献者回到可匹配并记 Proven；文件按 `编号_类别_说明_日期` 自动命名；敏感文件下载留痕

## 还没做（第一期上线前要补）

- 两步验证（TOTP）、敏感文件下载水印
- 文件存到 R2 / S3（现在存本地磁盘，接口已经留好）
- 按角色细分权限（现在只有管理员和国内客服两种）
- 4 份 SOP 定稿后替换 `src/templates/modules.js` 里的模板（设计文档列的 12 个问题）
- 重复型步骤自动拆子项（每月月付、多次 B 超）、截止日按关键日期自动计算
- 模板编辑界面（现在改模板是改代码里的 JSON 再升版本）
