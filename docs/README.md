# 逐星工程文档入口

从[项目首页](../README.md#本地开发)启动网站。改代码、排障或发布前先读[工程手册](ENGINEERING_PLAYBOOK.md)。

## 接手开发

| 目标 | 先查什么 | 详细记录 |
| --- | --- | --- |
| 确认基线 | 在当前检出运行 `git status -sb`、`git rev-parse HEAD origin/main`。核对分支和 CI 对应提交 | [按编号查变更](变更记录/) · [早期记录](engineering-change-log/) |
| 排查天气缺数 | 核对模型、起报、采集时间、有效小时、缺失原因和站点 ID。分别统计目录、筛选可见、有效评分 | [整日预算](变更记录/STAR-20261229-100.md) · [逐文件对时](变更记录/STAR-20261231-117.md) · [同坐标点位](变更记录/STAR-20261231-118.md) |
| 检查手机交互 | 四入口置顶。云海和火烧云切明后日、晨晚，点选多处后换日，核对选点、返回位置与动效 | [两日图览](变更记录/STAR-20261231-115.md) · [长列表](变更记录/STAR-20261231-116.md) · [筛选抽屉](变更记录/STAR-20270101-119.md) |
| 测试与发布 | 按候选 SHA 记录本地测试、CI、真机结果。用部署环境的 `/healthz` 核对版本和构建提交 | [验收范围](acceptance/WEB_RELEASE_SCOPE.md) · [离线验证](testing/OFFLINE_E2E.md) · [发布流程](ENGINEERING_PLAYBOOK.md) |

**2027-01-01 候选**　`cb6ccbc` 已提交至 [PR #98](https://github.com/Jovifei/Star_photo_addr/pull/98)。免费备源仅用于本机手选 GFS，自动切源关闭。发布前待手机实测确认。核查导航见[水合回归记录](变更记录/STAR-20270101-121.md)。

## 本地检查

新检出安装依赖后，按[测试说明](testing/TESTING.md)准备 Playwright 浏览器。PowerShell 可用[本地预检](../scripts/local-preflight.ps1)。执行 `npm run check` 验证静态检查、类型、测试和生产构建。布局变更追加离线浏览器回归。完整本地流程见 `npm run check:full`。

四个入口为今夜观测 `/`、暗夜选址 `/sites`、火烧云 `/fireglow`、云海 `/cloudsea`。观测夜按傍晚日期命名，跨至次日 05:00。光污染图层须区分辐亮度、SQM 和 Bortle，保留来源、许可与降级状态。

## 部署与运维

| 文档 | 内容 |
| --- | --- |
| [deployment/ALIYUN_DEPLOYMENT.md](./deployment/ALIYUN_DEPLOYMENT.md) | 阿里云 ECS、Docker Compose、Nginx、HTTPS、发布后检查 |
| [deployment/DEPLOYMENT.md](./deployment/DEPLOYMENT.md) | 通用 VPS 部署与升级 |
| [deployment/OPERATIONS.md](./deployment/OPERATIONS.md) | 配额、缓存、stale、排障 |
| [deployment/ALIYUN_DATA_REFRESH_CHECKLIST.md](./deployment/ALIYUN_DATA_REFRESH_CHECKLIST.md) | TTL、强刷冷却、数据源刷新验收 |
| [testing/TESTING.md](./testing/TESTING.md) | 测试分层与门禁 |
| [testing/OFFLINE_E2E.md](./testing/OFFLINE_E2E.md) | 离线 E2E 运行方式 |
| [testing/TEST_STATUS.md](./testing/TEST_STATUS.md) | 已实施测试与精确结果（含 2026-10 历史快照区） |
| [evidence/](./evidence/) | 验收原始数据（JSON 矩阵、日志、截图），按版本归档 |
| [deployment/DARK_SKY_DATA_SETUP.md](./deployment/DARK_SKY_DATA_SETUP.md) | 本地 Bortle/SQM 资产安装 |

## 数据与视觉规范

| 文档 | 内容 |
| --- | --- |
| [reference/LIGHT_POLLUTION_DATA_DECISION.md](./reference/LIGHT_POLLUTION_DATA_DECISION.md) | VIIRS、World Atlas 与 SQM/Bortle 的语义边界 |
| [reference/PUBLIC_ASSETS_AUDIT.md](./reference/PUBLIC_ASSETS_AUDIT.md) | 公共资源审计与降级路径 |
| [reference/UNIFIED_VISUAL_SYSTEM.md](./reference/UNIFIED_VISUAL_SYSTEM.md) | 主题 token、面板、地图视觉规则 |
| [reference/THEME_SYSTEM.md](./reference/THEME_SYSTEM.md) | 主题系统与可访问性规则 |
| [reference/UI_UX_PRO_MAX_AUDIT.md](./reference/UI_UX_PRO_MAX_AUDIT.md) | UI/UX 审计结论 |
| [reference/PERSEIDS_REFERENCE_AUDIT.md](./reference/PERSEIDS_REFERENCE_AUDIT.md) | 参考站结构分析 |
| [product/WORKSPACE_ARCHITECTURE.md](./product/WORKSPACE_ARCHITECTURE.md) | 四个工作区职责边界 |

## 云海与评分校准（审计）

| 文档 | 内容 |
| --- | --- |
| [handoff-docs/CLOUDSEA_CALIBRATION_HANDOFF_20261103.md](./handoff-docs/CLOUDSEA_CALIBRATION_HANDOFF_20261103.md) | 命中率校准接力与辐射谷雾定标判据 |
| [audits/CLOUDSEA_CONSERVATIVE_HOLDOUT_20261026.md](./audits/CLOUDSEA_CONSERVATIVE_HOLDOUT_20261026.md) | 保守候选独立留出验证 |
| [audits/CLOUDSEA_CALIBRATION_AUDIT_20261023.md](./audits/CLOUDSEA_CALIBRATION_AUDIT_20261023.md) | 评分反例复现与数据能力实测 |
| [audits/ICON_CLOUDSEA_SOURCE_DIAGNOSIS_20261029.md](./audits/ICON_CLOUDSEA_SOURCE_DIAGNOSIS_20261029.md) | ICON 能见度缺失与压力层诊断 |
| [audits/EMPIRICAL_CLOUDSEA_CALIBRATION_20261025.md](./audits/EMPIRICAL_CLOUDSEA_CALIBRATION_20261025.md) | 经验定标方法与边界 |

## 验收与发布记录

| 文档 | 内容 |
| --- | --- |
| [acceptance/CLOUDSEA_ENGINEERING_DELIVERY_20261027.md](./acceptance/CLOUDSEA_ENGINEERING_DELIVERY_20261027.md) | 云海工程交付验收 |
| [acceptance/SCORING_FINAL_DELIVERY_20261024.md](./acceptance/SCORING_FINAL_DELIVERY_20261024.md) | 评分加固最终交付 |
| [acceptance/FIREGLOW_RELEASE_STATUS_20261029.md](./acceptance/FIREGLOW_RELEASE_STATUS_20261029.md) | v1.0.29 发布与回滚记录 |
| [acceptance/FIREGLOW_GATE_RECHECK_20261029.md](./acceptance/FIREGLOW_GATE_RECHECK_20261029.md) | 数据源门禁复核 |
| [history/](./history/) | 各阶段部署与验收报告 |

## 历史交接

根目录的三份旧交接文档已合并或归档。文件去向和恢复方式见 [STAR-20270101-122](变更记录/STAR-20270101-122.md)。

| 文档 | 内容 |
| --- | --- |
| [handoff-docs/CODEX_HANDOFF_MAP_PHASE2.md](./handoff-docs/CODEX_HANDOFF_MAP_PHASE2.md) | Phase2 任务地图（历史） |
| [handoff-docs/HANDOFF_SCORING_FULL_STAGE_20261024.md](./handoff-docs/HANDOFF_SCORING_FULL_STAGE_20261024.md) | 评分加固阶段授权 |
| [handoff-docs/HANDOFF_REMOTE_FULL_STAGE_20261008.md](./handoff-docs/HANDOFF_REMOTE_FULL_STAGE_20261008.md) | 远端阶段授权 |
| [handoff-docs/NEXT_SESSION_PROMPT_20261008.md](./handoff-docs/NEXT_SESSION_PROMPT_20261008.md) | 会话接力提示（历史） |
| [2026-11-03 云海校准交接](history/2026-11-03-v1.0.33-handoff.md) | v1.0.33 上线记录 |
| [2026-10-12 收尾](history/closeout-20261012/STAR_PHOTO_ADDR_CLOSEOUT.md) · [浏览器验收](history/closeout-20261012/E2E_BROWSER_VERIFICATION.md) | 当日测试与截图 |
| [项目跟踪](project-tracking/) · [早期文档地图](reference/02-REF-项目文档地图.md) | 按文内日期查阅，历史授权仅适用于当时任务 |

## 文档维护规则

- 当前源码、实际命令输出和生产健康检查优先于旧计划或聊天记录。
- 每个工作提交在 [变更记录](变更记录/) 留唯一编号、验证与回退步骤。新故障按工程手册补充排障条目和详细证据。
- 文档必须区分静态代码、构建、Mock E2E、真实数据源、生产运行和人工/真机证据；没有执行的保持 `MANUAL`、`BLOCKED` 或 `DEFERRED`。
- 不在文档写入 Token、API Key、私钥、数据库 URI、原始个人位置或完整生产日志。
- `tasks/` 属于过程文件，不是项目知识结论。
- 移动或新增 docs 文件后，必须全仓扫描 `docs/<旧路径>` 引用并修复，同时更新本文件索引。

## 版本索引

[产品更新](../CHANGELOG.md) · [文档变动](CHANGELOG.md) · [制造与交付流程](reference/01-ARC-项目制造与交付流程.md)
