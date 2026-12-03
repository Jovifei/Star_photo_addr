# 2026-10-01 Candidate weather evidence and scoring repair

- [x] Read the latest `LOCAL_CODEX_HANDOFF.md`, `tasks/todo.md`, and merged `main@7a572b5`; production `/healthz` reports `buildRevision=bd23a7c442e1`.
- [x] Trace the screenshot's “数据不足” state through candidate request, raw forecast, freshness/model gates, night scoring, and both candidate surfaces.
- [x] Preserve same-model raw cloud/precipitation/wind evidence and source timestamp when score is withheld; show the exact night-field blocker and keep score/rank null.
- [x] Keep the raster/cloud model and candidate scoring model separate; use one explicit candidate score model across the cards and table, with Best Match as the default and selectable alternatives.
- [x] Add unit and browser regressions for partial ICON visibility, fresh complete Best Match, stale data, source provenance, score withholding, and selected-point row coverage.
- [x] Run focused regressions, `npm run check`, production build, and `git diff --check` before creating a commit.
- [x] After confirming supplier cooldown and cache state, run one bounded production candidate batch; require `sourceFetchedAt`, `stale=false`, matching model, complete night fields, and non-null scores for the table to pass.
- [x] Commit the verified product tip and push branch; GitHub PR #41 is open for exact-SHA review.
- [ ] Send the current PR head and handoff to the existing remote ChatGPT conversation, resolve any review findings, and discuss technical direction.
- [ ] Merge and deploy only after remote review and a fresh post-deploy page/data acceptance; retain rollback image and snapshot volume.

## Review

- Base: `main@7a572b538caad9a881066cdd8c301a161c1523d1`; isolated branch: `codex/candidate-weather-evidence-20261001`.
- Baseline production: app and worker image `deploy-bd23a7c442e1`; `/healthz` build revision matches. `/api/data-status` last reported weather source available at `2026-10-01T09:00:12Z`; this is provider-health evidence only, not candidate-score acceptance.
- Architecture finding: `CloudState.model` intentionally excludes `best_match` for the raster/map contract. Candidate scores will use a separate shared model state and must retain same-model identity across the cards and matrix.
- Local gates: `npm run check` PASS — lint, typecheck, 68 test files / 399 tests, production build; `git diff --check` PASS. Candidate projection/client 9/9 focused unit tests; data-state presentation desktop 4 passed / 1 project skip; candidate data path on mobile 1 passed and desktop 1 passed; v1.0.23 history 1 passed.
- Production data: no active quota marker at `2026-10-01T10:04Z`; production `/healthz` remains buildRevision `bd23a7c442e1`. One bounded Best Match response for seven public catalog points around the screenshot's named areas yielded `sourceFetchedAt=2026-10-01T10:08:25.354Z`, `stale=false`, and 7/7 valid night scores under the local scoring code. A follow-up `cache_only=1` read returned HTTP 200, memory cache, Best Match, and `stale=false`; no second supplier request was made. The exact browser-local saved coordinates remain unverified until post-deploy page acceptance.
- Screenshot regression remains open until the page presents useful same-model raw weather and a valid score where the provider supplies every required field.

# 2026-09-29 P5-B CloudSea Evidence IA

- [x] 接收远端 P5-B 长期方案，基线锁定 `47779d74b6fe1d160bc2d68c90b9712101b1de33`，Fireglow/P5-A 不再修改。
- [x] 创建隔离分支 `codex/cloudsea-evidence-ia-v2-20260929`，Owner 脏 `main` 保持不动。
- [x] 先补 RED：unknown-only、pressure unavailable、pressure partial + selected score、mobile 主结论和 stale/total failure。
- [x] 仅在 CloudSea 页面内修正 evidence presentation、unknown/threshold 文案和桌面/移动信息层级。
- [x] 将地图永久色阶、全局 evidence notice、列表卡片低频字段和 Field Blueprint 按方案渐进披露。
- [x] 运行 CloudSea focused gates、既有 unit/integration、`npm run check`、`git diff --check`。
- [x] 提交、推送并交回远端独立审核；按审核结果修复后再进入后续阶段。

## Review

远端已返回 `DONE`，产品/测试最终 tip 为 `27510270edbff21cbc5fe997c0bacc436bf3ea29`。本地证据为 `npm run check` PASS（65/379）、P5-B 专项 4 PASS / 4 skips、CloudSea pressure 4 PASS、unknown-only 1 PASS、threshold 2 PASS、request-order 1 PASS、day3 1 PASS、mobile map-first `/cloudsea` 1 PASS、unit/integration 41 PASS、三日 winning/stale scope 2 PASS；Full Chromium、cross-browser、device、CI、production 为 `NOT_RUN`。当前只需提交 docs-only handoff close。

# 2026-09-29 P5-A Fireglow 专题 IA 与视觉减噪

- [x] 接收远端 GPT 的 P5 长期路线与 P5-A/P5-B 顺序边界；基线锁定 `21d07ef1f72e3e307cd6f2880f3c1552939ee830`。
- [x] 在隔离 worktree 创建 `codex/fireglow-topic-ia-v2-20260929`，Owner 脏 `main` 保持不动。
- [x] 保留 Fireglow 空快照、stale fallback、phase-empty 与 threshold-empty 真值，修正专题呈现层优先级。
- [x] 将桌面色阶/长口径和详情低频 Field Blueprint 改为默认收起的原生 disclosure。
- [x] 补齐 Fireglow 专题 IA 的桌面/移动 RED→GREEN 回归。
- [x] 运行 focused gates、`npm run check`、`git diff --check`，审阅 diff 与禁止文件边界。
- [x] 按远端复审修正移动 threshold-empty 文案并补齐 72/60/40 → 100 的桌面/移动回归。
- [x] 提交、推送并交回远端独立审核；按审核结果修复后再进入 P5-B。

## Review

远端复审 `DONE`：产品/测试最终 tip `156c31ec209352328c829df55dd38f432e8197dc`；移动 threshold-empty、HTTP 200 空快照、stale/phase 分离、桌面/详情 disclosure 和 Owner/CloudSea 边界均通过。`npm run check` 通过 65 个 Vitest 文件 / 379 项，P5-A 专项 4 PASS / 4 skips；Fireglow integrity 8 PASS / 6 skips；mobile map-first `/fireglow` 1 PASS。Full Chromium、cross-browser、真实设备、CI、production 保持 `NOT_RUN`。当前只需提交 docs-only handoff tip，随后进入 P5-B 远端规划。

# 2026-09-23 手机内容密度与信息层级修复

- [x] 识别一加 7 Pro（384 CSS px 估算宽度）；ADB 打开网页被自动审批拒绝，截图当前为其他应用，真机网站验证待完成。
- [x] 生产浏览器 384px 复现：云海 header 239px，地图 y=347px；旧 nth-child 日期规则强制换行。
- [x] 统一轻量导航、单行当前日期/时段、可展开模型说明；手机与平板采用不同网格。
- [x] 检查 320/384/390/430/768/1024 与横屏，查看完整应用截图，测试展开、切页、滚动、焦点。
- [x] 真正复现抽屉正文382px横溢出；新增失败断言后修复隐式网格列，同一用例PASS。
- [x] 完成静态门禁和响应式回归，记录结果及真机边界。
- [ ] 手机浏览器实际访问、滑动与旋转：ADB打开被拒绝，等待手动打开预览。
- [ ] CI中pane.scrollWidth多22px已由截图确认来自表格的预期横向滚动；断言现检查抽屉/pane/card可视边界，推送后完整CI待通过。

Review：368项测试、lint/typecheck/build通过；Firefox/WebKit 4/4。全量Chromium首轮161通过/67跳过/2旧滚动距离断言失败；核实平板最大滚动57/50px并适配断言后，手机专项15通过/1设备跳过。独立只读复查无明确新增回归。详见 `docs/ui-audit/2026-09-23-mobile-density.md`；候选尚未部署，不声称已在连接手机完成网站验收。

# 2026-09-23 再审、发布与生产验收

- [x] 用户授权再次审核、测试后推送、合并、部署；全程不改写 Owner 的脏 main 工作树。
- [x] 核实 `origin/main@3334e0c`、祖先关系及 Owner 脏工作区；全程在独立 worktree 操作。
- [x] 独立审查发现并修复云海覆盖、火烧云日期/阶段、海拔空值、modal 语义、摘要计数与版本记录问题。
- [x] 为前五项添加红测并确认当前实现失败；开始按根因逐项修复。
- [x] 修复并验证 5 项产品/可访问性问题及复审新增覆盖边界。
- [x] `npm run check`：63 files / 368 tests，lint、typecheck、build PASS。
- [x] Chromium 全量：230 total / 163 passed / 67 project-device skips / 0 failed；Firefox/WebKit：4 passed。
- [x] 真实 provider smoke：Open-Meteo 四模型、压力层、geocode、AQI、NASA GIBS、NOAA Kp、VIIRS 全 PASS；生产依赖审计 0 vulnerabilities。
- [x] 按 bugfix 发布假设更新为 v1.0.19；同步 package/lock、root/docs changelog、应用内历史与 README 版本语义。
- [x] 独立最终复审确认指定缺陷均已关闭。
- [x] 推送 release 分支并创建 PR #33；当前 head 为 `09d6e940`。
- [ ] 等待 GitHub CI 全绿后合并。首轮全量 E2E 在 35 分钟 job timeout 被取消（不是断言失败）；已将 E2E job 上限提高到 45 分钟，需推送后重跑并检查完整结果。
- [ ] 在隔离 worktree 验证合并后 main，按 ECS 手动流程部署并核验 app/worker、healthz、data-status、数据源与四个页面。

边界：不在 `E:\project\Star_photo_addr` 覆盖现有未提交修改；不强推；不删快照卷；公网部署仅在主线和 CI 门禁通过后执行。

# 2026-09-23 定位海拔来源与缺失值修复

- [x] 复核用户原始八图并确认“我的位置 0m”未证明是实测海拔。
- [x] 用单元测试复现缺失值伪装 0m、海平面真实 0m 被覆盖、描述性地名误借山峰海拔三个缺陷。
- [x] 修正海拔解析为来源优先、精确目录名称匹配；未知保持 null，并移除坐标近邻代填。
- [x] 将当前位置、地图取样、候选点、天气重试路径的 0 sentinel 改为 unknown；0m 本身仍可显示。
- [x] 海拔解析/格式化单元测试：11 项通过。
- [x] 重建 standalone 后复跑桌面和手机海拔 E2E（2/2）。第一次旧产物的失败未计入当前源码验收。
- [x] 全量静态门禁：62 files / 365 tests、lint、typecheck、build。
- [x] 完整 Chromium：153 passed / 61 project skips / 0 failed；Firefox/WebKit：4 passed。
- [x] 更正此前八图证据阻塞和过期测试结论，写入审计追记与 bug 根因/防重犯 lesson。
- [x] 提交到隔离本地分支；不推送、不合并、不部署，等待 Owner 审核。

Review：未提供设备海拔时 UI 显示“海拔待核验”；明确海平面来源 0m 不丢失；地图取样不借用附近目录海拔。静态、全量 Chromium 与跨浏览器门禁通过。真实手机/平板验收与发布仍需 Owner 后续审核。

# 2026-09-20 发布后四页面浏览器回归与线上数据复核

- [x] 在已部署运行时代码上重新运行 ESLint、TypeScript、Vitest 与生产构建。
- [x] 运行 Chromium 桌面/移动全量 E2E，并覆盖 375/768/1024/1440 宽度与手机横屏。
- [x] 运行 Firefox 桌面与 WebKit 手机跨浏览器冒烟。
- [x] 修正日期按钮紧凑格式与火烧云无有效评分错误态的过期 E2E 契约。
- [x] 复核生产版本、容器健康、火烧云三日与云海三日有效业务数据。

## Review

- Static gates: 60 个测试文件 / 352 项 Vitest、ESLint、TypeScript、生产构建全部通过。
- Browser gates: Chromium `126 passed / 42 skipped / 0 failed`；Firefox/WebKit `4/4`。
- Layout coverage: 主工作台四档宽度无页面级横向溢出；手机横屏不恢复桌面浮窗；云海/火烧云详情使用不压缩卡片的底部对话框。
- Production baseline: `buildRevision=822b85a`，app/worker 均 healthy；火烧云三天均有有效排行；云海三天压力层均 `54/54` 且存在有效评分。
- Boundary: 浏览器设备模拟验证通过；真实 iPhone/Android 仍保持 `MANUAL/PENDING`，由 Jovi 最终验收。

# 2026-09-19 云海后日数据恢复与日期可读性

- [x] 复现后日压力层请求失败、降级缓存和三日总览请求覆盖。
- [x] 补充后日/三日/日期标签及每个云海字段的回归测试并先观察 RED。
- [x] 将截图中的云海详情卡片重叠纳入 320–1280px 逐卡片几何回归，并确认长逆温文案不裁切。
- [x] 修复 provider 并发与降级缓存边界，保持数据不足时 fail-closed。
- [x] 运行云海专项测试、完整静态检查、完整 E2E 和真实上游接口验收。
- [x] 仅在上述证据通过后提交并重新部署 exact SHA。

## Review

- Root cause: 生产基线允许详情 Flex 卡片收缩，弱断言未发现内容裁切；云海客户端又并发请求三天并隐式使用 `icon`，其后日压力层为 `0/54`，降级响应还会进入 30 分钟缓存。
- Repair: 部署将包含 `flex: 0 0 auto` 的详情卡片布局；日期请求串行、单日期压力批次最多并发 2、单次 12 秒超时并退避重试；降级快照不进入新鲜缓存，客户端对部分结果重试并保留可用部分；云海明确使用三天均为 `54/54` 的 GFS。
- Verification: `npm run check` 59 文件 / 346 项通过；Chromium E2E `125 passed / 41 skipped / 0 failed`；Firefox/WebKit `4/4`；真实 GFS 2026-09-19、20、21 均 `54/54`、failed `0`。
- Report: `docs/engineering-change-log/2026-09-19-cloudsea-day3-mobile-layout.md`。
- Authorization: Jovi 已明确要求修复并逐项测试后再提供测试报告。
- Publication: 运行时代码已部署为 `822b85a`，app/worker 健康，后续测试契约提交不改变运行时行为。

# 2026-09-10 UI 统一与专题排行门槛

- [x] 将主页默认图层改为云量预报 + 光污染参考，实况时间轴只在用户主动选择时出现并保持收起。
- [x] 统一顶部控件顺序/边框：评分时间 → B1–B4 → 推荐门槛 → 仅显示推荐地点；B1–B4 与对应推荐分数门槛一一联动。
- [x] 为火烧云与云海排行新增 0–100 分门槛滑块，列表只显示达到门槛的地点，并保留数据不足语义。
- [x] 补充桌面/移动 E2E 与纯函数测试，运行完整门禁和视觉检查。
- [x] 更新 v1.0.12 版本记录、工程日志、项目跟踪和 Obsidian 镜像 DryRun；按映射状态报告同步结果。

## Review

- Scope: 只调整首屏/专题排行筛选呈现与状态联动，不改变天气 Provider、评分算法或地点目录。
- Baseline: `main@a66ad049dfd6`，当前 v1.0.11 已部署；本轮已合并为 `main@d64009276db0`（v1.0.12）。
- Verification: `npm run check` 52 个测试文件 / 304 项通过；`npm run test:e2e` 110 passed / 34 skipped / 0 failed；`npm run test:live` PASS；`npm audit --omit=dev --audit-level=high` 0 vulnerabilities。
- Remaining: 无；Obsidian 实际镜像受项目映射缺失阻断，已完成 DryRun 并保留 `NO_PROJECT_MEMORY` 记录。
- Publication: `main@1e550cdc5a15` 已部署；生产 app/worker healthy，公网 `/healthz` 和 `check:data-sources` 通过。

# 2026-09-10 项目知识文档与 Obsidian 同步

- [x] 读取当前源码、README、部署/测试/跟踪文档，确认 v1.0.11 制造与发布事实。
- [x] 新增 `docs/README.md`、项目制造与交付流程文档、文档地图；补充低内存部署经验与证据边界。
- [x] 将当前主线、测试、发布和剩余 MANUAL/BLOCKED 项目同步到 tracking/testing 文档。
- [x] 运行 `codex-memory` 文档镜像 DryRun；若项目映射缺失，保留 `NO_PROJECT_MEMORY`/`MEMORY_SYNC_BLOCKED`，不创建新 Vault 项目。
- [x] 执行链接/路径/敏感内容/Markdown 校验，审阅 diff 并提交文档变更。

## Review

- Scope: 只更新项目知识文档和文档索引，不改应用源码、评分算法、数据源或生产配置。
- Baseline: `main@a66ad049dfd6`，v1.0.11 已部署。

# v1.0.11 顶部直接筛选控件纠正（2026-09-09）

- [x] 先补充顶部直接控件回归：四档参考 B1–B4、评分时间滑块、推荐门槛滑块均默认可见，命令栏不再包含评分设置展开面板。
- [x] 将 B1–B4 参考档位及含义（极暗 / 自然暗夜 / 乡村夜空 / 乡村-郊区过渡）与两个滑块放入顶部命令栏，复用现有状态与 LocalStorage。
- [x] 移除命令栏里的完整 `ObservingMapControl` 展开面板和地图重复的 Bortle 筛选条，保留右侧/移动端详细面板作为低频检查入口。
- [x] 完成窄屏堆叠、1280/1440 单行、键盘与无水平溢出回归；更新 v1.0.11 版本、Changelog、工程记录和 lessons。
- [x] 运行完整本地门禁，提交 `codex:` commit，推送分支并合并 `main`，按部署文档上线后完成公网验收。

## Review

- Plan: `tasks/plans/2026-09-09-direct-commandbar-filters.md`。
- Baseline: `main@fed0565dbe9ff3c978a383663e800f73e77ef92a`，当前生产 v1.0.10。
- Scope: 只调整首屏命令栏筛选呈现与响应式布局；评分算法、天气数据、点位目录和状态持久化契约不变。
- Verification: `npm run check`（51 文件 / 302 测试）通过；完整 E2E `106 passed / 34 skipped / 0 failed`；命令栏 focused `5 passed`；live sources 与生产依赖审计通过。
- Publication: `codex/direct-commandbar-filters-20260909` 与 `codex/direct-bortle-labels-20260909` 均已推送；最终 `main@db830ee834ca` 已部署到 `/opt/star-photo`，app/worker healthy。
- Public acceptance: `https://photo.joviluma.com/healthz` 返回 v1.0.11 / `db830ee834ca`；公网数据源检查通过，页面截图确认顶部单行控件与四档 Bortle 文案完整可读。

# v1.0.10 命令栏评分设置前置（2026-09-09）

- [x] 确认 `main@d288eac` 干净基线和截图对应的现有评分设置。
- [x] 采用“摘要 + 可展开设置”方案，避免把多个滑块与四档复选框硬挤进单行。
- [x] 先补充命令栏评分设置的桌面/移动端 E2E 回归并观察 RED。
- [x] 在“我的位置”后增加评分设置入口，复用现有 `ObservingMapControl` 状态与数据逻辑。
- [x] 调整展开面板的层级、响应式布局和无障碍焦点。
- [x] 更新版本至 v1.0.10、Changelog、工程记录和测试门禁。
- [ ] 推送 `codex/` 分支、等待 CI、合并 `main`，按部署文档部署并完成公网验收。

## Review

- Plan: `tasks/plans/2026-09-09-recommendation-settings-commandbar.md`。
- Baseline: `main@d288eac46eeaa90e8bb52dbdd1472c245259c30c`，v1.0.9 已部署。
- Scope: 只前置评分设置入口与展示，不改变评分算法、地点目录、数据源和 LocalStorage 契约。

# v1.0.9 顶部推荐地点筛选开关（2026-09-09）

- [x] 确认 v1.0.8 `main` 干净基线，并定位已有推荐门槛状态与地图过滤契约。
- [x] 创建 `codex/recommended-only-filter-20260909` 分支。
- [x] 先补充顶部命令栏开关的桌面/移动端回归测试并观察 RED。
- [x] 将“仅显示达到推荐门槛的地点”放到“我的位置”后，并保持现有筛选状态单一来源。
- [x] 调整窄屏布局、无障碍语义和相关文档/版本记录为 v1.0.9。
- [x] 运行 focused/full gates、审阅 diff 并确认无回归。
- [ ] 推送 `codex/` 分支、等待 CI、合并到 `main`，按部署文档上线并完成公网验证。

## Review

- Plan: `tasks/plans/2026-09-09-recommended-only-filter.md`。
- Baseline: `main@a578dab65e22e3cbe823d0f1f79f56bf53c58f0f`，v1.0.8 已部署。
- Scope: 顶部入口与既有推荐过滤状态的 UI 接线；不改评分算法、点位数据和数据源契约。

# v1.0.8 Zhoushan island photography-location expansion (2026-09-09)

- [x] Complete source-backed candidate research and deduplicate existing `东极岛东福山`.
- [x] Add five Zhoushan/Shengsi general catalog locations with conservative reference metadata.
- [x] Expand the default shortlist with representative sea-island photography spots without overwriting user-owned candidates.
- [x] Bump version records, changelogs, engineering log, tests and dynamic counts.
- [x] Run focused tests, full local gates, live/data-source checks and browser acceptance.
- [ ] Push the `codex/` branch, wait for CI, merge to `main`, deploy and verify the public domain.

## Review

- Plan: `tasks/plans/2026-09-09-zhoushan-location-expansion.md`.
- Baseline: `main@21051b7409e34ec5ef578e7b27a2233a08723e90`, already deployed as v1.0.7.
- Scope: curated location data and release records only; no score/provider contract changes.
- Verification: focused unit 23/23; `npm run check` 51 files / 302 tests PASS; `npm run test:live` PASS; local data-source probe PASS; Chromium E2E 102 passed / 34 skipped / 0 failed; npm audit 0 vulnerabilities.
- The first E2E run used a stale standalone build and exposed a candidate-cap false failure; after rebuilding from current v1.0.8 source, the isolated 2/2 test and full suite passed.

# v1.0.7 curated location expansion (2026-09-09)

- [x] Confirm clean `main@5900bd8` and audit catalog/CloudSea entry points.
- [x] Research public, source-backed popular destinations and record caveats.
- [x] Add 10 general photography locations, 10 CloudSea locations, and expand the default shortlist to 10.
- [x] Synchronize dynamic catalog counts and regression fixtures.
- [x] Fix the rolling score-window clamp so a selected night-matrix hour is preserved.
- [x] Apply the non-force dependency security update and verify production audit is clean.
- [x] Increase only slow-CI E2E condition-wait budgets after reproducing the timeout root cause.
- [x] Align the remaining initial cloud-canvas gate with the same 30-second condition wait.
- [x] Align the initial visible-marker gate with the same 30-second condition wait.
- [x] Run full local gates, live smoke, and local E2E.
- [ ] Publish `codex/location-expansion-20260909` and wait for CI before merge/deploy.

## Review

- Plan: `tasks/plans/2026-09-09-location-expansion.md`.
- Research record: `docs/engineering-change-log/2026-09-09-location-expansion-v1.0.7.md`.
- Source-backed candidates are recommendations only; Bortle remains reference metadata and no score algorithm changes are planned.
- Verification: `npm run check` PASS; `npm run test:live` PASS; `npm run check:data-sources` PASS on local standalone; Chromium E2E `102 passed / 34 skipped / 0 failed`.

# v1.0.6 production hotfix (2026-09-08)

- [x] Confirm clean `main` and exact `origin/main@cee9dde` baseline.
- [x] Create `fix/v1.0.6-production-hotfix-20260908` from the baseline.
- [x] Add RED regression coverage for version consistency, unknown markers, and DataV fallback.
- [x] Implement only the scoped hotfix changes and align docs/changelog.
- [x] Run local gates, live smoke, and permitted local E2E (`102 passed / 34 skipped / 0 failed`).
- [ ] Push branch, open PR, wait for all five CI gates, and merge.
- [ ] Deploy merged `main` and complete production API/page/network verification.

## Review

- Plan: `tasks/plans/2026-09-08-v1.0.6-production-hotfix.md`.
- Baseline evidence: local and remote `main` both equal `cee9dde09ed7a4d6e8736dc2ea020b244d49cd95`; worktree was clean before branching.

# v1.0.4 release and main integration (2026-09-06)

- [x] Bump package and lock metadata from 1.0.3 to 1.0.4.
- [x] Add the v1.0.4 Keep a Changelog entry and in-app version record.
- [x] Verify release gates after the version update.
- [x] Fast-forward merge the codex branch into `main`, push `main`, and redeploy the exact main SHA.

## Review

- [x] `main@20393b15bcd5` merged and pushed; ECS `main` and public `/healthz` report `20393b15bcd5` / `1.0.4`.
- [x] Public `/`, `/cloudsea`, `/fireglow` return HTTP 200; data-source probe is healthy; worker snapshot logs are fresh.

# E2E contract and health version metadata (2026-09-06)

- [x] Add a regression test proving `/healthz` falls back to the package version outside an npm lifecycle.
- [x] Migrate desktop E2E helpers and assertions to the two-tab unified inspector while preserving the mobile tool drawer contract.
- [x] Replace retired Planner-page coverage with compatibility-redirect and unified-workspace assertions.
- [x] Replace retired score-panel coverage with the sites-workspace B1-B4 filter contract.
- [x] Make the health route read the package version as its fallback.
- [x] Run targeted RED/GREEN tests, `npm run check`, and the full E2E suite on an isolated port.

## Review

- [x] `healthzRoute.test.ts` RED (`1.0.0` received) then GREEN (`1.0.3` received).
- [x] `npm run check`: lint, TypeScript, 43 Vitest files / 244 tests, and Next.js production build pass.
- [x] `PORT=3187 npm run test:e2e`: 99 passed / 31 project-specific skips / 0 failed.
- [x] Review the final diff and commit only this work package.

# Cloudsea workspace deployment (2026-09-04)

- [x] Verify cloudsea feature state on `main`: dedicated `/cloudsea` workspace (map + ranked sidebar), 5-tab nav, theme-switch navigation fix, 44 sites, retry/loading hardening (`5e83b4d`, `f6d7c24`, `c1b6e9f`).
- [x] Local gates: `npm run check` PASS; full E2E 66 passed / 29 skipped by design / 0 failed (PORT=3101); cloudsea unit 9/9.
- [x] ECS deploy `c1b6e9f772b8`: pull ff-only, `.env` BUILD_REVISION updated, worker stopped + 2G temp swap for the build, compose rebuild, containers healthy.
- [x] Verification: public `/healthz` → `c1b6e9f772b8`; `https://photo.joviluma.com/cloudsea` → 200; local standalone cold API 200 (~10s for 44-site fan-out); worker observing snapshot `gfs 7d fresh` + fireglow prewarm loop running.
- [x] Cleanup: temp swapfile removed; server back to 2G swap.

Version record: deployed build `c1b6e9f772b8` (main) on 2026-09-04, superseding `5e83b4ddebc9` (2026-09-03).

Known follow-ups (not blockers): cloudsea has no E2E coverage yet (unit-only); cloudsea API has no `refresh=1` force channel or worker prewarm (44-site cold start ≈ 10s); local→ECS network is intermittently flaky (SSH/HTTPS timeouts that recover on retry).

# UI information architecture batch 0 (2026-08-29)

- [x] Replace the watermarked anonymous CARTO default with one configurable basemap boundary and a zero-config OSM fallback.
- [x] Deduplicate candidate locations by stable coordinate identity across Store, deep links and Planner.
- [x] Stop Planner deep links from silently persisting a candidate.
- [x] Repair blocker-only copy, Planner empty copy and header chip wrapping.
- [x] Remove the duplicate fixed nearby-ranking overlay; keep one in-flow 10/50/100/200 km control.
- [x] Add unit/E2E regression coverage and engineering change record.
- [x] Complete local quality, E2E, and production visual review on 2026-08-30.
- [ ] Mark PR #15 ready after GitHub Actions on the close-out SHA are green. Do not merge.
- [x] Close batch-0 regressions found in 2026-08-30 review: candidate persist clobber, 44px targets, landscape nearby grid, ranking-pool identity.

# Website clone: stargazing-finder-dark (2026-08-12)

## Full product integrity fixes (2026-08-26)

- [x] Confirm current `main@bc8a964` and preserve user-owned mobile landscape edits.
- [x] Write and run RED tests for Bortle multi-select, nearest-site fallback, and satellite refresh preservation.
- [x] Finish production implementation and browser regression coverage for score semantics, cloud degradation, nearby recommendations, and Fireglow geometry.
- [x] Run local quality gates and publish one unified change to `main`.
- [x] Rebuild the ECS `star-photo` Compose project and verify HTTP health/build revision.

### Review (2026-08-29 verification pass)

- `main@85bc933` 与 origin/main 一致；`npm run check`（lint/typecheck/单测/构建）与 `npm run test:e2e`（70 passed, 10 skipped by design）全绿。
- ECS `/opt/star-photo` 运行镜像确认由 85bc933 构建；`.env` 补 `BUILD_REVISION=85bc9336cdf8` 后重建，公网 `/healthz` 返回真实版本号。
- 线上 `check:data-sources` 全部 available（weather/satellite/light-pollution），Himawari 143 帧，预报 48 小时；worker healthy 且完成 gfs 7d 刷新。
- 运维注意：ECS 仅 1.8GiB 内存，构建期间曾触发 OOM kill；本次通过「先停 worker + 临时 2G swapfile」完成重建，结束后已清理。后续部署建议沿用该顺序。

### Review

- RED confirmed before implementation: missing Bortle helper, nearest fallback, and satellite preservation behavior each failed for the intended reason.
- Targeted unit tests now pass; full browser and deployment evidence remain outstanding until the implementation is complete.

- [x] Install and read the `clone-website` skill from `JCodesMore/ai-website-cloner-template`.
- [x] Capture desktop/mobile reference screenshots and extract the target page behavior/topology.
- [x] Build the isolated `/stargazing-finder-dark` route without replacing existing product routes.
- [x] Implement the map/filter/list interactions, responsive layout, and route-scoped visual system.
- [x] Verify the clone with desktop/mobile browser checks, `npm run check`, and existing E2E coverage.

## Review

- Clone skill installed at `C:\Users\Admin\.codex\skills\clone-website` from `JCodesMore/ai-website-cloner-template` (`master`, `3040f9c`).
- Target reconnaissance and screenshots are stored under `docs/research/stargazing-finder-dark-com-a038da11/root-8a5edab2/` and `docs/design-references/stargazing-finder-dark-com-a038da11/root-8a5edab2/`.
- New surface is isolated at `/stargazing-finder-dark`; existing `/`, `/planner`, `/sites`, and `/viirs` product routes were not replaced.
- Browser acceptance: PASS at 1440×1000 and 390×844 — 18 markers, search 2→18, legend resize, photo/visual mode switch, marker detail open/close, VIIRS toggle, no page overflow, no console errors.
- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 108 tests, and Next 16.3.0 production build.
- `npm run test:e2e` on an isolated 3101 server: PARTIAL — 8 passed, 4 failed, 2 skipped. The failures are existing dynamic-date/matrix assertions on the original product (`8月9日` fixture drift and current-hour selection reset); no clone-route test failed because the clone route is outside the existing suite.
- Boundary: the clone uses the project-owned recommendation records and CARTO dark basemap with a route-scoped VIIRS-style demo presentation; it does not copy the target site's backend, analytics, or private/proprietary raster service.

# Branch consolidation correction

- [x] Compare every visible development branch by tree, ancestry, and unique commits
- [x] Select the latest complete product tree and define the single surviving branch topology
- [x] Consolidate the required branches without losing unique work
- [x] Re-run relevant validation and verify local/remote branch refs

## Review

- Latest complete product tree: local `main@6645856`; it is tree-identical to local `codex/product-integration-final@62387c9`.
- Surviving branch: `main` (current remote default). The accidental parallel `master` and all historical development refs will be merged as ancestry, then removed.
- `feature/20260807/local-run-finalization` is stale and polluted with agent/OpenSpec runtime files; preserve its commits as ancestry but do not apply its tree over the current product.
- Pre-publication `npm run check`: PASS — lint 0 errors (3 existing warnings), typecheck PASS, 12/12 Vitest files and 95/95 tests PASS, Next production build PASS.
- Consolidation commit: `b7976fa merge: consolidate repository history into main`; all former branch tips are reachable from its merge parents.
- Removed 10 superseded remote branch refs and 4 local branch refs after ancestry verification. Remote and local branch lists now contain only `main`.

## Hourly matrix and satellite integration (2026-08-09)

- [x] Establish the implementation branch and capture the current baseline.
- [x] Fix the fixed 3100 local runtime, app-identity health check, E2E isolation, and Docker port/configuration.
- [x] Upgrade Next.js to 16.3.0 and re-run the production dependency audit.
- [x] Unify forecast access behind same-origin APIs, add model selection, null-safe fields, metadata, retries, and source gateways.
- [x] Fix planner query bridging so missing coordinates never become `0,0`.
- [x] Replace the visible cloud slider with the shared ten-hour hourly forecast matrix and ISO active time.
- [x] Add mutually-exclusive numerical cloud, satellite cloud, and satellite night-light layers with source status.
- [x] Run unit, API, component, E2E, live-data, Docker, and responsive overflow verification.

### Review

- Implementation branch: `codex/hourly-satellite-integration`.
- `npm run check`: PASS — lint, typecheck, 13 Vitest files / 99 tests, Next 16.3.0 build.
- `npm run test:live`: PASS — 2 Open-Meteo locations, 48 surface hours, 10 pressure levels, including wind direction.
- `npm run test:e2e`: PASS — 7 passed, 1 skipped (desktop-only responsive loop under the mobile project); desktop and mobile matrix/planner/satellite checks passed.
- `npm audit --omit=dev`: PASS — 0 high / 0 critical production vulnerabilities.
- `docker compose build`: PASS; `APP_PORT=3100 docker compose up -d`: PASS; `/healthz` identifies `star-weather-planner`, and the container became healthy.
- `scripts/start-local.ps1 -Port 3101 -NoBrowser -SmokeTest`: PASS; startup probe identifies `star-weather-planner` and cleans up the temporary dev process.
- Satellite live probes: Himawari returned 145 ten-minute observation frames; VIIRS night-light returned the nearest available date after local-date fallback.

## Map-first hourly panel refinement (2026-08-09)

- [x] Move the hourly panel outside the map viewport so it cannot obscure the primary map.
- [x] Add default collapsed state, bounded expanded height, independent vertical scroll, and horizontal-only matrix scrolling.
- [x] Normalize table typography, row height, summary cards, control touch targets, and dark-theme tokens.
- [x] Verify desktop and mobile behavior with E2E plus a real expanded-state screenshot review.

### Review

- `npm run check`: PASS — lint, typecheck, 13 Vitest files / 99 tests, Next 16.3.0 build.
- `PORT=3101 npm run test:e2e`: PASS — 7 passed, 1 skipped; matrix expansion and map viewport assertions passed on desktop and mobile.
- Screenshot review at 1440×1000: expanded map viewport 513px high; forecast panel 420px bounded with an internal scroll region.

## Tonight-first home outlook and satellite refresh (2026-08-09)

- [x] Replace the fixed 8/12 home night with the current local night and current/future forecast hour.
- [x] Make the primary map headline describe tonight's cloud change, with astronomy events as auxiliary context.
- [x] Add a reviewed latest-events list containing the Perseids, the August total solar eclipse, and the August partial lunar eclipse.
- [x] Refresh satellite observations on mode change, map viewport changes, and a ten-minute timer; disable browser response caching.
- [x] Show the selected satellite observation timestamp and a degraded state when no night-light frame is available.
- [x] Run the full check, E2E, Docker health probe, and final screenshot review.

### Review

- `npm run check`: PASS — lint, typecheck, 14 Vitest files / 104 tests, Next 16.3.0 build.
- `PORT=3101 npm run test:e2e`: PASS — 7 passed, 1 skipped; desktop/mobile homepage, planner, satellite entry, and overflow checks passed.
- `docker compose up --build -d`: PASS — container healthy on 3100; `/healthz` returned app identity `star-weather-planner` version `0.3.1`.
- Screenshot review at 1440×1000: PASS — primary map remains visible, event context is bounded at top-left, and the hourly panel stays below the map.

## Map, sidebar, date, and cloud rendering correction (2026-08-09)

- [x] Repair desktop observation panel control rail and mobile drawer behavior.
- [x] Fix planner typography scope, heading line-height, and repeated event presentation.
- [x] Make current-hour and tonight selection state explicit and remove stale home query state.
- [x] Replace IDW/additive cloud rendering with null-safe total-cloud/layer rendering.
- [x] Separate forecast, Himawari observation, and Black Marble baseline modes.
- [x] Add build revision visibility and complete browser, API, responsive, and live-data verification.

### Review

- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 106 tests, Next 16.3.0 production build.
- `npm run test:live`: PASS — Open-Meteo returned 2 locations, 48 surface hours, and 10 pressure levels with wind direction.
- `npm run test:e2e`: PASS — 7 passed, 1 skipped (desktop-only responsive loop under the mobile project); desktop/mobile matrix, planner, satellite, and overflow checks passed.
- `npm audit --omit=dev`: PASS — 0 production vulnerabilities.
- `docker compose up --build -d`: PASS — 3100 container healthy; `/healthz` returned `star-weather-planner`, version `0.3.1`, build revision `local`, `Cache-Control: no-store`.
- Live API probes: best_match/icon/gfs/aifs all returned 200 with model-isolated metadata; Himawari returned 145 observation frames and Black Marble returned one 2016 baseline frame. The first Himawari probe transiently timed out, and the immediate retry succeeded.
- Browser geometry: 1440px panel left edge and control-rail right edge both measured at `x=864`; 375px collapsed map/timeline measured `642px/64px`, expanded `470.85px/235.48px` (map ratio `66.66%`). Planner 54px heading line-height measured `60.48px`; stale home `night` was removed and the page remained on 8/9 tonight.

## Satellite workstation repeat repair (2026-08-09)

- [x] Use the ui-ux-pro-max rules to keep the map-first dark data workspace, semantic colors, keyboard targets, and reduced-motion-safe interactions consistent.
- [x] Repair the detail panel drag race so trusted pointer drag changes the rendered width in both directions and persists the result.
- [x] Keep the cloud control panel values inside their bounded container and expose a 0–100% legend with numeric ticks.
- [x] Keep forecast controls, timeline cards, canvas time, and selected-point forecast values on the same ISO hour.
- [x] Restore a selected point's single-location forecast after localStorage hydration and pass the requested model through planner deep links.
- [x] Add explicit Enter/Space selection for matrix cells so keyboard acceptance is deterministic.
- [x] Align planner E2E URL/expectations with the current shared shell while preserving manual deep-link verification.

### Review

- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 106 tests, Next 16.3.0 production build.
- `npm run test:live`: PASS — Open-Meteo returned 2 locations, 48 surface hours, and 10 pressure levels.
- Browser desktop: PASS — default satellite mode loaded NASA GIBS Himawari AHI Band 13; forecast playback advanced the timeline, card, control value, and Canvas from 21:00 to 04:00; cloud control had no measured overflow.
- Detail panel: PASS — trusted drag measured 560→420px and 420→622px, with matching `aria-valuenow` and localStorage persistence.
- Browser mobile: PASS — emulated 375×900 had document width 375px, no page-level horizontal overflow, no desktop resizer, and a 112px timeline cap.
- Cross-product: PASS — planner deep link preserved 牵牛岗, 8/9 night, GFS, 21:00, and forecast-cloud; returning home intentionally removed the legacy `night` query while preserving the shared state.
- `npm run test:e2e`: PARTIAL — 5 passed, 2 planner cases reached the browser's intermittent “This page couldn’t load” state, and 1 mobile responsive loop skipped by design. The same planner deep link passed in the live browser; no full-green claim is made.

## Cloud workstation and cross-product unification (2026-08-09)

- [x] Default the map to Himawari observed cloud frames with a separate 24-hour observation timeline.
- [x] Add an independent 72-hour forecast timeline with visible cloud legend, forecast wind vectors and precipitation overlay.
- [x] Make satellite playback, forecast playback, data cards and map layers advance from the same time-domain state.
- [x] Move side-panel width ownership to the workspace parent and verify real pointer drag changes the rendered width.
- [x] Fix cloud-control numeric overflow and make map controls avoid an open detail panel.
- [x] Share location, night, model, time and cache state between 逐星 and 星野决策 while preserving both routes.
- [x] Run unit, browser, live-data, responsive and Docker acceptance checks.

### Review

- `npm run check`: PASS after the final app changes — ESLint, TypeScript, 14 Vitest files / 106 tests, Next 16.3.0 production build.
- `npm run test:live`: PASS — Open-Meteo returned 2 locations, 48 surface hours, and 10 pressure levels with wind direction.
- `docker compose build`: PASS; `APP_PORT=3110 docker compose up -d` and `/healthz` PASS with `star-weather-planner`, version `0.3.1`, build revision `local`.
- Browser verification at 1440px and 375px: PASS — Himawari tile URLs changed during playback, forecast canvas/data card changed during playback, 375px document width had no horizontal overflow, and the expanded timeline stayed bounded.
- Side-panel verification: PASS — trusted drag changed the rendered panel from about 577px to 420px and persisted `perseids-side-panel-width-v1=420`; keyboard focus/ArrowLeft also changed the rendered width.
- Cross-product verification: PASS — planner deep link displayed the specified `取样点 35.1802, 110.4785`, tonight 8/9, and the shared model/time/overlay links; the planner showed the ten-hour detail matrix.
- E2E: PARTIAL — updated desktop suite reached 3/4 passing (satellite default/forecast matrix, mutually-exclusive layer modes, and overflow); the planner test remains flaky because the browser restores to “This page couldn’t load” after the initial hero render. Manual browser validation of the same planner route passed, so this remains a test-environment blocker rather than a claimed full-green gate.

## Matrix data availability and vertical interaction correction (2026-08-09)

- [x] Verify why the expanded matrix renders weather parameters as `—` and keep forecast data tied to the selected ISO hour/location.
- [x] Add an intentional vertical scroll region for the expanded matrix while preserving horizontal hour scrolling and the sticky indicator column/header.
- [x] Keep missing upstream fields as `—`, but expose a clear loading/degraded explanation instead of an apparently empty matrix.
- [x] Add regression coverage for populated parameters, missing fields, vertical scroll, and horizontal matrix scrolling.

### Review

- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 107 tests, Next 16.3.0 production build.
- `npm run test:live`: PASS — Open-Meteo returned 2 locations, 48 surface hours, and 10 pressure levels.
- Root cause: grid fallback aggregated only cloud fields; temperature, dew point, precipitation, visibility, wind speed, and wind direction were discarded.
- Browser desktop: PASS — matrix scroll region measured `clientHeight=220`, `scrollHeight=670`; setting `scrollTop=180` moved the parameter view.
- Browser mobile: PASS — at 375px, matrix measured `198×346` with `scrollHeight=670` and `scrollWidth=960`; both `scrollTop=150` and `scrollLeft=180` moved while document width stayed 375px.
- Data rule: current ICON response returns visibility `null`; visibility and moon height/illumination remain `—` instead of being fabricated.

## Planner detail drawer missing-hour guard (2026-08-09)

- [x] Trace the `formatHour(undefined)` crash from the detail drawer's pressure profile section.
- [x] Make planner time formatting null-safe and retain an explicit `—` empty marker.
- [x] Add regression coverage for missing, malformed, and valid provider times.

### Review

- `formatHour` now safely handles `undefined`, `null`, short strings, and malformed hour segments without hiding valid `HH:mm` values.
- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 108 tests, Next 16.3.0 production build.
- Browser planner deep link: PASS — detail drawer opened with an empty-hour evaluation, rendered the explicit empty state, and produced no console errors.

## Hydration, sampling data, timeline, and detail drawer audit (2026-08-09)

- [x] Read the Next.js hydration guidance and capture the server/client determinism rule.
- [x] Dispatch a read-only sub-agent audit for hydration, sampling-point refresh, legend semantics, hourly range, and detail-drawer resizing.
- [x] Make the initial navigation href/time deterministic across SSR and client hydration.
- [x] Trace selected sampling-point forecast refreshes and keep location, model, and ISO time synchronized.
- [x] Explain every numeric cloud value with channel, percent unit, model, forecast time, and source metadata.
- [x] Extend the visible hourly weather range without breaking the fixed tonight matrix.
- [x] Make the planner detail drawer resize from its real left edge in both directions and persist the width.
- [x] Run check, build, targeted browser checks, and responsive overflow verification.

### Review

- Next.js hydration guidance: PASS — first-render navigation is deterministic; browser state is restored after hydration.
- Read-only sub-agent audit: PASS — Peirce (`019fe701-3222-7612-8e23-4ed5a1a38928`) reviewed hydration, sampling, legend, timeline, and drawer behavior; no edits were delegated.
- Sampling/legend: PASS — selected model is propagated through point and grid requests; cloud values are labeled as Open-Meteo cloud-cover percentages with channel, model, time, and source.
- Timeline: PASS — forecast rail covers current through 72 hours; fixed 20:00–05:00 matrix remains ten columns; the E2E fixture is anchored to 2026-08-09 so selected matrix hours cannot be reset by stale test data.
- Detail drawer: PASS — desktop trusted pointer drag changes the rendered width in both directions and persists across reload; mobile uses the bottom drawer without desktop resize controls.
- `npm run check`: PASS — ESLint, TypeScript, 14 Vitest files / 108 tests, Next 16.3.0 production build.
- `npm run test:e2e`: PASS — desktop 7/7 and mobile 5/5 passed; 2 mobile-inapplicable cases skipped by design; 0 failures.
- `http://127.0.0.1:3100/healthz`: PASS — `star-weather-planner`, version `0.3.1`, build revision `local`.

## 地点详情范围选择与数据源配置说明 (2026-08-09)

- [x] 核对 Open-Meteo、NASA GIBS、天地图 Token 和 Bortle/SQM 的实际配置状态。
- [x] 在详情页增加今日、3 天、5 天、7 天范围选择。
- [x] 让未来夜次卡片、评分、逐小时天气、天文轨迹、云层剖面和小时矩阵同步选中夜次。
- [x] 增加配置说明折叠面板，并明确可选 Token 与未安装授权资源的边界。
- [x] 修复右侧详情恢复按钮遮挡地图图层控制的问题。
- [x] 完成静态检查和浏览器范围切换验收。

### Review

- `npm run check`: PASS — ESLint、TypeScript、14 个 Vitest 文件 / 108 个测试、Next 生产构建。
- 规划详情 E2E: PASS — 7 天显示 7 个未来夜次，点击第 3 夜后详情状态和小时矩阵同步切换。
- 图层配置 E2E: PASS — 详情恢复按钮避让后，卫星实况、云量预报和夜光基准可连续切换。
- 配置结论: Open-Meteo 与 NASA GIBS 无需用户 Token；天地图 Token 可选；Bortle/SQM 需要授权本地资源，当前保持未安装。

## 星野决策多夜趋势与逐星共享状态修正 (2026-08-10)

- [x] 复现“3/5/7 天标签改变但图表不变”，确认旧实现只扩大夜次卡数量。
- [x] 增加多夜趋势图，展示星空分、平均总云量与连续窗口，并随范围改变真实数据集。
- [x] 保留单夜逐小时下钻，明确当前夜晚与小时，避免把多夜和单夜语义混在一张图里。
- [x] 将详情夜晚、小时、模型与地点同步回逐星共享会话和导航链接。
- [x] 统一刷新时间、陈旧状态、语义颜色、44px 交互目标和图表数值说明。
- [x] 完成 targeted E2E、完整 check、全量 E2E 和响应式浏览器复核。

### Review

- 根因修复：范围按钮现在驱动 1/3/5/7 夜趋势图的数据集合；单夜逐小时图只负责当前夜下钻，不再用同一张图混淆两个时间尺度。
- 跨产品状态：点击夜次或小时后，地点、夜晚、模型、预报时次和预报图层写回共享会话，逐星导航链接同步更新。
- `npm run check`: PASS — ESLint、TypeScript、14 个 Vitest 文件 / 108 个测试、Next 16.3.0 生产构建。
- 定向 E2E: PASS — 1→7 夜使趋势图 `data-night-count` 和图表键变化；第三夜及具体小时使单夜图和逐星 URL 状态变化。
- `npm run test:e2e`（PORT=3101，避免干扰已运行的 3100 服务）: PASS — 桌面 7/7、手机 5/5，2 项移动端不适用测试按设计跳过；0 失败。
- 子 Agent 只读复核：无 P0；指出深链地点优先级、无数据夜晚旧时次残留和移动详情几何测试缺口，均已修正或补充定向 E2E。
- 最终定向 E2E: PASS — 多夜数据联动与 375/768/1024/1440 深链详情抽屉几何验收 2/2 通过。
- `npm run test:live`: PASS — Open-Meteo 返回 2 个地点、48 个地面小时和 10 个气压层。
- `http://127.0.0.1:3100/healthz`: PASS — `star-weather-planner` 0.3.1，build revision `local`。

## 观星地点查询站点完整复刻与数据补全（2026-08-12，最新）

- [x] 将 `/stargazing-finder-dark` 地点快照扩展为 242 个稳定地点，默认 Bortle 3 显示 222 个，Bortle 4 显示 242 个。
- [x] 保存目标站 35 个省级边界为本地 GeoJSON，并统一地图、筛选、详情、复查和导出的地点数据源。
- [x] 移除访问量字段、接口、弹窗、统计逻辑和分析脚本，不把非业务统计带入复刻。
- [x] 新增同源 `/api/stargazing-finder/weather?date=YYYY-MM-DD`，按地点批量请求 Open-Meteo，返回 33 小时序列、状态、陈旧标记和空值。
- [x] 接入目标站 VIIRS 2023 WMTS，失败时降级 CARTO 暗色底图；地图明确显示光污染底图来源，不误称云图或实时天气。
- [x] 完成 Bortle、标签模式、VIIRS 开关、观星/摄影、地点搜索、今晚及未来 4 天、复查和 Excel 兼容导出。
- [x] 完成地点详情底部工作台：评分、风险、33 小时图表/表格、夜间高亮、风雨标记、上下拖动和内部横向/纵向滚动。
- [x] 用同一评分/风险/空值规则驱动地图标记、详情、复查和导出；缺失数据显示 `—` 或“暂无天气数据”。
- [x] 更新观星快照单测、动态上海日期 E2E 断言和 ui-ux-pro-max 设计系统文档。

### Review

- `npm run check`: PASS — ESLint、TypeScript、15 个 Vitest 文件 / 113 个测试、Next 16.3.0 生产构建。
- `PORT=3101 npm run test:e2e`: PASS — 12 passed、2 个移动端不适用用例按设计跳过；首次失败的旧 `8月9日` 硬编码断言已改为 Asia/Shanghai 动态日期后全绿。
- 浏览器桌面 1440×900: PASS — 默认摄影模式、无访问量内容、Bortle 3 地点标记 222、Bortle 4 地点标记 242、详情面板 520→673px 真实拖动、复查弹窗和 `.xls` 下载。
- 浏览器移动 390×844: PASS — 地点标记 222、页面宽度 390/390，打开 33 小时详情后仍无页面级横向溢出。
- API: PASS — `/healthz` 返回 `star-weather-planner`、`0.3.1`、`local`；天气接口返回 242 个地点和 33 个小时；非法日期返回 400。
- 数据语义: PASS — Open-Meteo 天气、darkmap.cn/IUCN/中国绿发会/VIIRS 地点来源、CARTO 降级状态均在界面标注；访问量和 Cloudflare 分析不接入。

## 地图信息降噪与跨产品合并方案（2026-08-12）

- [x] 删除地图永久天气详情，地点标记只保留名称；雨量、云量、评级和风险统一放入点击后的地点详情。
- [x] 从地点查询头部删除作者与版本号展示。
- [x] 对照目标站当前公开页面，记录已覆盖、主动排除和下一步细节，避免把“核心功能覆盖”误报为“逐像素完全复制”。
- [x] 新增 `/integration-plan` 方案页，展示三入口职责、共享观测会话、功能审计和分阶段合并路径。
- [x] 在地点查询页增加进入合并方案的入口，保留 `/`、`/planner`、`/stargazing-finder-dark` 原有深链。

### Review

- 浏览器复核目标站：确认其业务表面包括地图/VIIRS、Bortle、标签、摄影/肉眼、搜索、日期、详情、复查和导出；访问量属于按需求排除项。
- 当前实现结论：核心业务功能已覆盖；目标站搜索弹窗微交互和原生 `.xlsx` 工作簿属于下一步，不伪装成已经完全一致。

## 地点名称标签最终收敛（2026-08-12）

- [x] 保留筛选范围内每个地点的常驻名称标签，例如“牵牛岗”“太子尖”。
- [x] 删除地点标签旁的天气详情、下雨时刻、评级说明、风险说明和警告徽标。
- [x] 保留小型颜色点作为空间定位和当前评级的轻量语义，完整数据仍只在点击详情中展示。

## 中国观星地图与星野决策统一闭环（2026-08-13）

- [x] 建立共享 `ObservingSite` 适配器、推荐评分类型和 1/3/5/7 天 `/api/observing/snapshot` 接口。
- [x] 地图默认卫星云图，并提供光污染、综合决策三种互斥模式；保留 242 个地点，默认 Bortle 1–3 为 222 个。
- [x] 地图常驻点位收敛为名称 + 评分点，天气/雨量/风险详情只进入选中地点抽屉。
- [x] 候选清单限制 12 个并持久化完整共享候选，跨 `/` 与 `/planner` 保持地点、模型、夜晚和时次。
- [x] 决策页范围切换真正改变共享快照天数、夜晚列和评分索引，矩阵/夜间轨/排行卡绑定对应夜晚。
- [x] 增加快照磁盘缓存、原子写入和 30 分钟 worker，失败时回退陈旧快照并标记降级。
- [x] 按 `sites-building` 能力路径完成生产构建和 Chrome 浏览器回归；修复移动端矩阵点击与首帧保护竞争。

## 全国地图标签、评分筛选与刷新修复（2026-08-13）

- [x] 删除全国地图 222 个地点的永久白色 Tooltip，常态只保留评分点，选中地点才显示名称。
- [x] 将蓝/青、绿、黄、红四个评分档位改为真实复选筛选，并持久化用户选择。
- [x] 缩小左上筛选面板和评分点，避免控件与地图内容互相遮挡。
- [x] 云量/卫星错误改为可理解的本地服务提示，增加云图重试按钮，切层时取消旧请求。
- [x] 修复观星快照共享请求被某一个已离开的浏览器请求中止的问题。
- [x] 为 VIIRS 图层增加 tileerror 降级状态；本地未配置的 World Atlas 继续明确显示为未配置，不发起 404 请求。
- [x] 增加 E2E：验证无密集永久文字气泡、评分复选会实际减少点位。

### Review

- `npm.cmd run lint`: PASS。
- `npm.cmd run typecheck`: PASS。
- `npm.cmd run test:unit`: PASS，16 个测试文件 / 119 个测试。
- `npm.cmd run build`: PASS，Next 16.3.0 生产构建。
- 浏览器现场（3100）：PASS，地图不再出现 222 个白色详情气泡；取消“优先”后点位由 222 降至 205；综合决策显示当前时次、云量百分比、色阶和 72 小时轨道；375px 评分筛选可真实点击。
- `npm.cmd run test:e2e`: PASS，16 passed、2 skipped（移动端不适用的桌面拖宽与桌面断点循环）。
- `npm.cmd run test:live`: PASS，Open-Meteo 返回 2 个地点、48 小时地面数据和 10 个气压层。
- 端口诊断：`3100/healthz` 为 `star-weather-planner`；`3190` 当前无监听，直接访问会失败，不能误判为页面刷新 bug。

### Review

- `npm.cmd run lint`: PASS。
- `npm.cmd run typecheck`: PASS。
- `npm.cmd run test:unit`: PASS，15 个测试文件 / 114 个测试。
- `npm.cmd run build`: PASS，Next 16.3.0 生产构建，`/api/observing/snapshot` 与 worker 脚本已纳入产物路径。
- Chrome E2E targeted: PASS，默认卫星、卫星帧播放、预报/光污染互斥、规划器共享网关、真实侧栏拖宽持久化、375/768/1024/1440 无页面横向溢出。
- Chrome E2E full: PARTIAL，桌面 7 项和移动端其余业务项通过；修复后的移动端矩阵用例已单独复测 PASS。Playwright 生产服务器子进程在全量结束阶段未自动退出，需后续清理测试 runner 生命周期，不能据此声明全量命令为完整绿灯。
- `http://127.0.0.1:3100/healthz`: PASS，应用标识 `star-weather-planner`、版本 `0.3.1`、构建修订 `local`。

## 评分时间滑窗与档位数量联动（2026-08-13）

- [x] 在地图筛选面板增加当前至未来 72 小时的评分时间滑窗，并显示“现在 / 明天 / 后天”参照。
- [x] 将推荐门槛数量、四档评分数量、当前显示数量绑定到选中的 ISO 预报时次。
- [x] 为每个时次使用独立快照缓存键与 `focusScores`，切换时间时不复用上一时次结果。
- [x] 让地图评分点、档位勾选和时间滑窗共用同一份时次评分数据。
- [x] 增加动态 E2E mock 和单测，验证 24/48 小时切换会真实改变评分分布。

### Review

- 评分语义：分数来自 Open-Meteo 数值预报的选定小时；卫星云图仍是独立的历史观测时间域，不被包装成未来评分。
- 加载或失败时显示 `—`，不把上一小时的统计伪装成当前时次；地图点在新快照返回前保持空间点位但不使用旧颜色。
- 旧请求中止或晚到失败不会覆盖新时次的可用状态；评分面板与点位层都用请求代次保护异步结果。
# 夜间发布候选审计与收敛（2026-08-13）

- [x] 修复 Playwright 生产服务器的进程生命周期，确保全量 E2E 正常退出并返回真实状态码。
- [x] 补充“地图加入候选 → 星野决策保留候选”的跨页面闭环验收。
- [x] 将 README 与 `/integration-plan` 从旧三入口方案更新为当前两页产品闭环和真实完成状态。
- [x] 复核生产依赖安全公告、真实数据链、Docker web/worker 构建及健康状态。
- [x] 汇总 Luna Max 独立审计发现，修复 P0/P1 问题并记录最终发布候选结论。

### Review

- `npm.cmd run check`: PASS — ESLint、TypeScript、16 个 Vitest 文件 / 119 个测试、Next 16.3.0 生产构建。
- `npm.cmd run test:e2e`: PASS — 14 passed、2 skipped（移动端不适用的桌面拖宽与桌面断点循环）；新增地图候选跨页闭环在 desktop/mobile 均通过，runner exit 0 且 3187 无遗留监听。
- `npm.cmd run test:live`: PASS — Open-Meteo 返回 2 个地点、48 小时地面数据和 10 个气压层。
- `npm.cmd audit --omit=dev`: PASS — 0 high / 0 critical；Docker 缓存中的旧安装提示不代表当前锁文件审计结果。
- Docker：PASS — `APP_PORT=3190 docker compose up --build -d` 后 Web 与 worker 均 healthy；worker 输出 `2026-08-13 icon 7d fresh`。
- NASA GIBS 现场探针：PASS — Himawari AHI Band 13 返回 143 个唯一真实观测帧，覆盖 24 小时；能力清单中的缺帧被保留，不再机械伪造 145 帧。
- Luna Max 独立审计后已修复：缺失云量仍评分、候选模型缓存串用、批量响应复制首地点、损坏快照浅校验、临时文件碰撞和空值显示为 0。其余架构增强（评分加入月亮权重、VIIRS tileerror 状态联动、worker 重叠锁）进入下一阶段，不阻塞当前可验收功能。
- 阶段说明：README 与 `/integration-plan` 已从旧“三入口/下一步共享 session”更新为当前“观星地图 + 星野决策”两页闭环，旧地址仅保留兼容重定向。
- Obsidian：`codex-memory load` 返回 `NO_PROJECT_MEMORY`，本轮未凭空创建知识库项目；仓库文档、当前树和测试作为阶段事实来源。
## 未知海拔地点评测崩溃修复（2026-08-13）

- [x] 复现地图取点 `elevation: null` 传入 Astronomy Engine 导致 `Value is not a finite number: null`。
- [x] 在共享首页与规划器天文计算边界加入海平面几何兜底，保留地点原始未知海拔，不伪造显示或评分来源。
- [x] 增加共享评分与规划器评分回归测试，覆盖未知海拔地点。
- [x] 通过真实浏览器地图取点评测、控制台错误检查、完整 `npm run check` 与独立 3110 端口 E2E。

### Review

- 根因：地图点击点和部分地理搜索结果的海拔为 `null`，被直接传给 `new Astronomy.Observer(...)`。
- 修复：`src/lib/astronomy.ts` 与 `src/features/planner/lib/astronomy.js` 只在计算边界将非有限海拔归一到 `0`；地点对象仍保留 `null`，界面继续显示未知/模型地形语义。
- 定向回归：2 个测试文件、11 个测试通过。
- 完整检查：`npm run check` 通过，16 个 Vitest 文件 / 121 个测试、Lint、TypeScript、Next 16.3.0 构建均通过。
- E2E：独立 `PORT=3110` 运行，桌面 9/9、移动端 7/7 通过，2 个移动端不适用用例按设计跳过。
- 浏览器现场：`/planner` 地图直接点击生成“地图选点 30.643, 119.309”，完成评分与天气渲染；控制台错误 0。
# WorkspaceShell display architecture close-out (2026-08-30)

- [x] Audit the interrupted `refactor/ui-workspace-shell-v1` implementation against the local plan and current `main`.
- [x] Close the inspector lazy-mount/focus, mobile drawer, Fireglow shell/palette, Planner geometry, and migrated E2E gaps.
- [x] Pass the full Chromium suite with the current working tree (90 passed, 18 skipped by project, 0 failed).
- [x] Fix the production visual-smoke regression where direct Planner map entry leaked Leaflet tiles outside the map viewport, and lock it with E2E coverage.
- [x] Install the required Firefox/WebKit runtimes in the approved download directory and pass cross-browser smoke tests (4 passed).
- [x] Re-run `npm run check`, inspect the current production UI at desktop/mobile sizes, and record final evidence.
- [x] Commit and push the completed branch, then open PR #16 against `main` without merging it.
- [x] Close the CI-only WebKit source-dialog focus-loop failure and rerun PR checks.

## Review

- `npm run check`: PASS — ESLint, TypeScript, 40 Vitest files / 231 tests, Next.js 16.3 production build.
- `npm run test:e2e`: PASS — 91 passed, 19 project-specific skips, 0 failed in 2.2 minutes.
- Local `npm run test:e2e:cross-browser`: PASS — Firefox desktop and WebKit mobile, 4 passed, 0 failed. The CI-only WebKit Shift+Tab race was fixed at the dialog capture boundary and also passed 6 repeated focus-loop runs.
- Production visual smoke: PASS — 24 desktop/tablet/phone/landscape states, all with zero page overflow, zero CARTO requests, and zero duplicate nearby panels.
- Visual smoke found and closed one extra defect through RED/GREEN: direct Planner map entry lacked Leaflet CSS and leaked tiles; the final Planner map overflow is 0.
- Integration boundary: push this branch and create a PR against `main`; do not merge without Jovi's explicit approval.

# Adjustable inspector and hourly lift (2026-08-30)

- [x] Use the approved A layout: desktop evidence rail defaults to 360px, supports pointer/keyboard/preset adjustment, and keeps the map in flow.
- [x] Re-space the decision summary with a 12/16/20px type hierarchy and grouped evidence rows.
- [x] Automatically raise the hourly forecast for every newly selected location; retain an explicit 44px control and keep it unobscured on mobile.
- [x] Keep static VIIRS night-light reference collapsed and free of misleading hourly-forecast controls.
- [x] Add RED/GREEN browser coverage for width defaults, left/right drag, keyboard/preset alternatives, text metrics, selection expansion, static-reference semantics, and mobile lift geometry.
- [x] Pass local check, full Chromium E2E, Firefox/WebKit smoke, and visual review.
- [ ] Commit/push the exact UI change, await PR #16 CI, then deploy that exact SHA to ECS without merging the PR.

## Review

- `npm run check`: PASS — ESLint, TypeScript, 40 Vitest files / 231 tests, production build.
- `npm run test:e2e`: PASS — 95 passed, 23 project-specific skips, 0 failed.
- `npm run test:e2e:cross-browser`: PASS — Firefox desktop plus WebKit mobile, 4 passed.
- Visual review: PASS at 1440×1000, 390×844 and 844×390. Desktop inspector defaults to 360px; mobile control remains inside the timeline; static night-light mode has no false hourly expansion.
- Source dialog focus recovery: PASS — Chromium core 4/4, Firefox/WebKit core 4/4, and Firefox/WebKit focus-loop repeat 8/8.

# Data refresh and map controls follow-up (2026-08-30)

- [x] Diagnose local/public API, browser requests, fireglow phase behavior, worker scope, asset flags, and deployment state.
- [x] Write the evidence-first repair plan at `docs/superpowers/plans/2026-08-30-data-refresh-and-map-controls.md` (local ignored plan; do not depend on GitHub visibility).
- [ ] Get Jovi's approval for the follow-up plan before changing source code.
# 2026-09-10 搜索“太子尖”空结果排查

- [x] 复现搜索输入、候选列表和 API 请求，确认断点位置。
- [x] 对比可搜索城市/已有点位与“太子尖”的匹配数据，形成单一根因假设。
- [x] 先补充失败回归测试，再做最小范围修复。
- [x] 运行 lint/typecheck/单元与搜索专项 E2E，更新工程记录和 lessons。

## Review

- Scope: 仅修复地点搜索无法命中已有点位的问题，不调整评分、地图图层或地点目录。
- Baseline: `main@1f61690`，生产 v1.0.12 已部署；本轮已合并为 `main@14ad3a49cf1`（v1.0.13）。
- Evidence: `https://photo.joviluma.com/api/geocode?q=太子尖&count=8&language=zh` 返回 `{"results":[]}`；同接口搜索“杭州”返回 2 条；本地 `catalog.json` 包含 `finder-232-location / 临安太子尖`。
- Hypothesis: 搜索链路只代理 Open-Meteo，未把本地观星点目录作为候选；山峰/网红机位不在 GeoNames 时因此必然空结果。
- Verification: `npm run check` 53 个测试文件 / 306 项通过；`npm run test:e2e` 112 passed / 34 skipped / 0 failed；`npm run test:live` PASS；`npm audit --omit=dev --audit-level=high` 0 vulnerabilities。
- Remaining: 无；分支已 push、main 已合并、生产已部署，公网搜索和健康检查通过。
- Publication: `main@14ad3a49cf1` 已上线；`/api/geocode?q=太子尖` 返回“临安太子尖”，app/worker healthy。
# 2026-09-10 省级网红观星地点扩充

- [x] 按省份检索公开来源，整理适合银河/暗夜、晚霞和云海的候选机位，记录来源与安全边界。
- [x] 与现有 257 个观星目录、CloudSea 专用目录和 11 个默认候选去重，确定新增目录点与默认候选点。
- [x] 先补充目录/候选数量与字段回归测试，再实现最小数据变更。
- [x] 运行数据校验、lint/typecheck/单元/E2E，更新 v1.0.14 版本记录、工程日志和项目文档。
- [x] 按授权流程提交 `codex/` 分支、合并 main、部署并做公网健康与页面验收。

## Review

- Scope: 只扩充有公开来源的摄影/观星地点和默认候选入口；不改评分算法、天气 Provider、地图图层或推荐门槛。
- Baseline: `main@7651302`，生产 v1.0.13 已部署。
- Evidence: 通用目录 282 条、31 个省级行政区、B1 37 / B2 180 / B3 21 / B4 44；默认精选 17 条；`npm run check` 53 个测试文件 / 308 项通过；Chromium E2E 112 passed / 34 skipped / 0 failed；`npm run test:live` 和生产依赖审计通过。
- Boundary: 新增点位是公开资料交叉核对的候选参考，坐标/海拔可能为 POI 或景区范围近似；夜间开放、保护区、票务、道路、海况、高反和防火仍需人工确认。
- Evidence update: 省级覆盖断言补齐后最终 `npm run check` 为 53 个测试文件 / 308 项通过；`main@39338495db0d` 已 push、生产构建 revision 为 `39338495db0d`，ECS app/worker healthy，公网 `/healthz`、`/api/data-status`、`check:data-sources` 和浏览器页面验收通过。
- Remaining: 无本轮代码/部署剩余项；真机、性能、授权暗夜栅格和现场科学校准仍按测试台账保持 MANUAL/BLOCKED/DEFERRED。
# 2026-09-13 生产观星指数与全数据源审计

- [x] 复现“网页 94 分、现场低/中层云较多”的评分输入、时间和地点上下文。
- [x] 审查 Open-Meteo 各模型/总云/低云/中云/高云/降水/能见度字段映射与评分门禁。
- [x] 审查 forecast、observing snapshot、worker、客户端缓存、强刷冷却和 stale 降级的时效性。
- [x] 审查 NASA GIBS/Himawari、VIIRS、NOAA Kp、AQI、pressure-level、geocode 与 `/api/data-status` 来源边界。
- [x] 核对 ECS 容器、构建 revision、日志、快照卷和公网 API 是否与当前 `main` 一致。
- [x] 汇总证据、风险分级和修复计划；本轮不在未确认根因前修改评分算法或部署代码。

## Review

- Evidence: 生产复现 `2026-09-12T21:00` 的 `finder-088-location / 利川星斗山` 返回 `stale=true + score=94 + cloud=8`；同地点同时间多模型总云量 8–100；ECS 日志出现 Open-Meteo 429；候选页单次访问约 164 个 forecast 请求。
- Evidence: 生产 v1.0.14/build `39338495db0d`，app/worker healthy、worker 重启 0；数据源 API 连通和字段探测通过，但这不等于单点预报准确。
- Findings: P0 为请求风暴、超龄磁盘 forecast fallback、stale 高分仍显示、地图评分忽略分层云；P1 为双评分链、乐观缺失值、worker/首页模型键不一致、provider 时间/网格元数据不足、健康探测覆盖不足。
- Next: 等 Jovi 确认后另开 `codex/` 分支实施 P0 失败测试与最小修复；修复前不调整生产评分或删除快照。

# 2026-09-13 观星数据完整性 P0 接收与收敛

- [x] 接收 `codex/data-source-integrity-audit-20260913` 候选，核对祖先关系、依赖版本与交接边界。
- [x] 在 Node24 下运行新增完整性测试与 `npm run check`，记录第一个真实失败和最小修复。
- [x] 修复选中地点 store 的 metadata/stale/model/sourceFetchedAt 传播与模型切换隔离。
- [x] 统一同地点同模型同时次的核心小时评分输入与可见 `scoreBasis/scoreTime/aggregation` 契约。
- [x] 补齐 store、cloudGrid、observing snapshot、worker 的请求去重、批量校验、时间轴和故障冷却。
- [x] 完成 React/Playwright 回归；未执行项明确标记 `NOT_RUN`，不以隔离检查代替真实验证。
- [x] 完成本地完整门禁、真实数据源冒烟、依赖审计和 PR #29 的五项 GitHub CI；开始准备 v1.0.15 发布记录。
- [ ] 版本提交推送后重新通过最终 CI，再合并 `main`、按部署手册上线并完成公网四工作区验收。

## Review

- 接收基线：候选 `ee313b9d1da61a177fbd07f152283cc262b17408` 已核对为当前审计分支 HEAD 的祖先。
- 代码证据：Node24、定向完整性 22 项、全量 Vitest 58 文件/337 项、lint、typecheck、Next 构建均通过；P0 React/Chromium 故障注入与候选并发回归通过。
- 浏览器门禁：完整 Chromium `118 passed / 36 designed skips / 0 failed`；Firefox/WebKit `4 passed / 0 failed`；P0 stale94、低云61、候选并发/模型切换/429 冷却和云图强刷回归均通过。
- GitHub CI：PR #29 的 `quality`、`live-data-smoke`、`container-smoke`、`e2e`、`cross-browser-smoke` 全部成功；版本提交后的最终 CI 仍需重新执行。
- 准确率校准、生产部署和最终 main SHA 仍保持阻断；版本记录已先写明未校准边界，不把代码绿灯写成现场预报准确。

# 2026-09-13 Worker stale 语义纠正

- [x] 复现生产 HTTP 200 stale 快照被 worker 误记为 fresh、且空 `sourceFetchedAt` 的问题。
- [x] 让 worker 核验 stale/integrity/sourceFetchedAt，stale 时跳过专题预热并退避；快照缺少源时间时省略字段。
- [x] 增加 worker stale 合同测试并完成 Node 语法、P0 定向测试；版本记录升级为 v1.0.16。
- [ ] 重新通过最终 CI、合并本 hotfix、按回滚保护部署并完成公网天气配额恢复后的验收。

## Review

- 生产复现：`v1.0.15 / 0e25bb1961bf` 的 worker 日志为 `fresh`，对应快照为 `stale: true`、`sourceFetchedAt` 缺失；天气探针 HTTP 429。
- 当前部署仍保留 `v1.0.15 / 0e25bb1961bf` 回滚镜像，active snapshot volume 未删除；本 hotfix 尚未合并或部署。

# 2026-09-13 时间轴数据质量标签纠正

- [x] 复现生产时间轴“暂无有效预报/原始抓取未提供”与“数据质量：可用”并存的问题。
- [x] 让质量标签按 stale、无有效预报、匹配可用预报三态显示，并补充 HTTP 502 真实浏览器回归；版本升级为 v1.0.17。
- [ ] 重新通过最终 CI、合并本 hotfix、按当前回滚镜像部署并完成公网复核。

## Review

- 生产基线：v1.0.16 / 106155b9cf3a；天气探针仍为 Open-Meteo HTTP 429，其他数据源状态保持明确。
- 本分支只改时间轴质量文案与测试，不放宽天气完整性门槛、不伪造数据恢复。

# 2026-09-14 跨午夜验证稳定性

- [x] 复现凌晨 00:00–05:00 低云 61 E2E 门禁因 fixture 日期锚点错误而落到“数据不足”。
- [x] 让 E2E 合成预报按当前进行中的观测夜起点生成完整 20:00–05:00 时间轴。
- [x] 逐个运行 52 个 unit 文件与 6 个 integration 文件；专项桌面/移动回归通过。
- [ ] 完成最终全量 E2E、跨浏览器、CI、合并和生产部署后，回填发布证据。

## Review

- 根因：上海时间凌晨仍属于前一晚观测夜，静态按当天 00:00 起始会漏掉 20:00–23:00。
- 变更边界：仅测试夹具和版本记录；生产评分、天气 Provider、完整性门槛保持不变。
# 2026-09-21 手机/平板纵向滚动与顶部精简

- [x] 读取 UI 规范，实际查看手机/平板布局并定位 viewport 锁定和筛选过高。
- [x] 默认折叠筛选，页头随文档滚动，地图触摸模式可切换，时间轴分行。
- [x] 静态、352 项测试、生产构建与相关桌面/移动回归。
- [ ] 提交并部署后核对生产布局。
- [ ] 真机滑动：ADB 打开网页被自动审批拒绝，保留 NOT_RUN。
# 2026-09-22 数据恢复与交互收尾

- [x] 核对本地候选 772487d 和 Owner 脏工作区；读取移动专项规范。
- [x] 修复瓦片错误按图层/瓦片恢复，增加重试及恢复回归。
- [x] 火烧云逐日请求结果独立处理，刷新失败旧数据在地图/排行/详情一致标记。
- [x] 取消云海过时请求的后续重试，校验响应日期和模型。
- [x] 添加不改变布局的点击反馈，尊重 reduced-motion。
- [x] 当前候选 check、故障恢复 E2E、跨浏览器与截图审查；记录实际未完成项。

Review：62 文件/362 项测试、lint/typecheck/build 通过；212项 Chromium 全量最后一次149通过/61条件跳过/2条对齐测试失败，改成中心对齐断言后2项复跑通过。Firefox/WebKit 4通过。八张原图已读、ScoreRing未知值与城市标签避让补齐，详见 `docs/ui-audit/2026-09-22-recovery-and-original-screenshots.md`。

边界：仅本地验证和提交，等待 Jovi 审核；不合并、不部署。评分公式保持原有科学口径。

## 2026-09-24 短高宽屏仪表盘密度

- [x] 以已发布 `main@b2517427`（v1.0.19）为基线，隔离在 `codex/widescreen-dashboard-density-20260924`；不碰 Owner 主工作区。
- [x] 为 1200px 以上、520px 以下短高视口压缩云海/火烧云页头与选择控件，保留日期、阶段、导航语义。
- [x] 添加 1653×413 云海/火烧云响应式回归，覆盖页头占高、地图可视高度、横向溢出、阶段/日期/刷新间距、日期选中态和说明折叠。
- [x] 重建后检查两页实际截图；复核焦点、按钮尺寸和完整日期文案。
- [x] 完成代码门禁与短高/手机/平板回归，记录 PASS / NOT_RUN。
- [x] 生成供 Jovi 检视的候选与结果；物理手机验收只在浏览器能实际打开时报告，不以模拟视口代替。

### Review

- 本轮开始时仅有 `src/app/mobile-document-scroll.css` 与 `tests/e2e/responsive-layout.spec.ts` 两项源码差异；`git diff --check` 通过。
- `npm run check`：PASS — ESLint、TypeScript、63 个 Vitest 文件 / 368 项测试、Next.js 16.3.4 生产构建。
- `responsive-layout.spec.ts`：PASS — 5 passed / 5 按项目条件跳过；1653×413 桌面短高屏覆盖云海、火烧云日期完整性、阶段/日期/刷新间距、地图区域、横向溢出、键盘焦点、13px 控件文字及 48px 点击目标；手机主页与两类详情抽屉回归通过。
- 两页浏览器截图已逐张目视核验，天气/瓦片使用 E2E 合成 fixture，不是实时数据验收。
- 真机手机浏览：NOT_RUN — 当前桌面连接设备的浏览器启动受策略阻止；未声称真机通过。
- PR #35 已创建，远端分支内容 SHA 经逐 blob 对齐；CI run #312 首轮 quality/live-data/cross-browser/container 均 PASS。
- 首轮 Chromium 全量 162 passed / 68 skipped / 2 failed；两项都复现同一版本历史测试回归（v1.0.19 写死、且未保留为历史条目）。本地改为读取当前 package version、补回 v1.0.19 历史卡后，专项桌面/手机测试 2/2 PASS；完整 PR CI 重跑待完成。
- 生产 `https://photo.joviluma.com/healthz` 实测仍为 v1.0.19 / `b25174276f997dd3a3c16eddf7c10600857fa35a`；PR 未合并、候选未部署。
- 独立复核子任务未在等待窗口内返回；已完成人工逐文件复核，不记为独立审查通过。

## 2026-09-26 手机地图主页与底部数据面板

- [x] 对齐生产 `main@1db11f3` 的文件树，在隔离分支实施并保留 Owner 脏工作区。
- [x] 复现四入口手机截图与默认地图手势被禁用、顶部占高和工具栏遮挡。
- [x] 恢复地图默认拖动、双指/双击与按钮缩放、点选；移除旧“移动地图”模式，按面板避让控件。
- [x] 四入口共用地图主页、紧凑搜索日期栏/底部导航/三态面板；短横屏和横向平板适配侧栏。
- [x] 专题空白处显示坐标和附近目录地点，明确目录指数不代表任意坐标；三日排行逐行标记高分所属日期。
- [x] 覆盖真实触摸/面板手势、键盘焦点、旋转、200%文字模拟、完整应用截图、数据缺失状态和旧流程测试。
- [x] Node 24 全仓门禁、Chromium 248 项与 Firefox/WebKit 6 项本地验证通过；live smoke 与生产依赖 audit 通过。
- [ ] 推送 PR 并等待 GitHub CI；绿灯后合并 `main`，按 ECS 低内存步骤部署并核对公网身份/数据源/页面。
- [x] 物理手机浏览器启动被执行策略拦截，记录 `NOT_RUN`；设备端验证留给发布后 Jovi 检查。

### Review

- 基线 390×844：品牌、导航和筛选叠占多行；三个共享地图禁用手机地图手势；专题排行排在画布后方。原截图为 fixture 证据，云海当时数据/瓦片未能由首屏截图确认。
- 最终 `npm run check`：PASS — 64 个 Vitest 文件 / 370 项测试、lint、TypeScript、Next production build。
- Chromium E2E：PASS — 248 项，172 passed / 76 项适用性 skipped / 0 failed；Firefox/WebKit：PASS — 6/6。
- `npm run test:live`：PASS — 9 个 required 数据源与 1 个 optional VIIRS 瓦片；生产依赖 audit：0 vulnerabilities。
- 手势验证：四入口 +/- 改 zoom、单指改中心、双指 pinch 改 zoom；专题空白点列附近目录点，面板拖动后首击不丢失。地图平移没有新增评分请求。
- 截图：`tmp/mobile-content-flow-capture/` 覆盖手机、平板、横屏与桌面；瓦片等待绘制，天气/专题数据使用 fixture。已目视检查 390×844 与 812×375 首屏和附近点面板。
- 真机：NOT_RUN — 当前桌面策略拒绝启动 Android 浏览器访问本地候选；临时 `adb reverse` 已撤销。公网部署后的实体设备验收仍由 Jovi 执行。
- 剩余门禁：GitHub PR CI、main 合并、ECS 发布和公网 `/healthz`/`api/data-status`/浏览器验收。

## 2026-09-27 v1.0.21 发布门禁

- [x] PR #36 候选提交及隔离工作区已核对；Owner 工作区保留。
- [x] 本地完整代码检查、Chromium、Firefox/WebKit、实时数据及生产依赖检查已通过。
- [ ] 处理 CI 中 Open-Meteo HTTP 429，重新核对当前提交的所有必需检查。
- [ ] 全部检查通过后合并 PR #36，并核对 main SHA。
- [ ] 按生产部署流程更新 ECS，验证公网版本、数据状态和页面。
- [ ] 记录手机真机验证边界与最终发布结果。

## 2026-09-27 首页跨时次 hydration 热修

- [x] 公网 v1.0.21 390×844 浏览器复现：首页和暗夜选址兼容入口出现 React #418；火烧云、云海无同类错误。
- [x] 定位静态预渲染首页与 `StoreProvider` 模块级当前时次初始化的不一致；旧版亦有相同初始化模式。
- [x] 由服务端序列化首屏时间供首次水合使用，挂载后同步真实当前时次，同时保持 URL 指定时次；修复媒体查询首次 DOM 差异。
- [x] 补跨小时/跨日浏览器回归，桌面/手机 2/2；手机地图专项 12/12。
- [ ] 升版 v1.0.22，完成本地完整检查和当前提交 CI 后合并。
- [ ] 复用已核验的 ECS 目标发布，检查 app/worker、数据源、公网页面和资源卷；记录根因及收尾证据。

## 2026-09-27 Mobile Browser Architecture v2

- [x] 读取远端项目聊天、当前 Docs/docs 与项目状态。
- [x] 取得远端阶段方案：`MOBILE-V2-P0` 起步，8 个有限工作包，数据语义保持 fail-closed。
- [x] 创建 `origin/main@5a054fd` 隔离 worktree，Owner 工作区保持未触碰。
- [x] 写入 `MOBILE_BASELINE_MANIFEST.md` 与 `tasks/plans/2026-09-27-mobile-browser-architecture-v2.md`。
- [x] 新增移动架构 RED 契约并运行基线；3 项预期失败，证明 viewport cage 仍存在。
- [ ] 复核 Owner dirty 变更与选定基线的逐文件保留关系。
- [x] 进入 Phase 1：实现 document-scroll contract；先补 RED/GREEN，再继续 sheet 与地图手势。
- [ ] 完成 Node24 全量门禁、截图、多视口、跨浏览器和真实设备边界记录。

### Review

- Status: `P0_RED_BASELINE_RECORDED`。
- Build: `PASS`。
- RED report: `RED_BASELINE_REPORT.md`，3/3 architecture contracts failed as expected on the selected baseline。
- Product code: unchanged in this phase。

## Phase 3 first batch review

- [x] 新增可复用 `src/components/ui/AdaptiveSheet.tsx`。
- [x] 将移动地图工具 drawer 迁移到 AdaptiveSheet；“今晚判断”保持主内容路径。
- [x] typecheck、lint、build、mobile-content-flow 7/7、mobile-map-first 12/12 全部通过。
- [x] 远端 ChatGPT 独立复核：dialog semantics、scroll lock、focus trap/restore、Escape、safe-area、orientation、reduced-motion 全部 PASS。
- [ ] 后续只扩展主页信息架构；Fireglow/CloudSea 详情迁移另立工作包。

## Phase 1 first batch review

- Status: `DOCUMENT_SCROLL_CONTRACT_GREEN`。
- Change: portrait and normal-tablet mobile shells now release the viewport cage; short landscape remains explicitly deferred to its own batch.
- Verification: build `PASS`; `mobile-v2-baseline.spec.ts` `3 passed`; existing `mobile-content-flow.spec.ts` + `mobile-map-first.spec.ts` `19 passed`.
- Scope: no provider, cache, snapshot schema, score, `.env`, production volume, merge, or deployment changes.
# 2026-09-28 P2-B DecisionSummary L2/L3 信息降噪

## Plan

- [x] 接收远端 `c2c_5d1b` 计划，确认 L2 trust reason 保持默认可见，L3 forecast-instance provenance 统一由 `DecisionSummary` 持有。
- [x] 新增 disclosure RED，覆盖移动 390、桌面 1440、展开/收起、单一 provenance owner 和 stale 质量语义。
- [x] 将 `DecisionSummary` 的长 provenance 改为原生 `details`，默认收起；保留 `forecastTrustIssue` 原文和 `ForecastAvailability`。
- [x] 移除 `ObservationDetails` 重复 forecast provenance，不改变评分、候选、暗夜、月光、银河或置信度。
- [x] 完成移动/桌面 P2-B E2E、P0 stale/integrity、workspace/content 回归与 `npm run check`。
- [x] 提交、推送并交给远端复审；不合并、不部署。

## Review

- Package: `MOBILE-V2-P2B-DECISION-PROVENANCE`; base `2c551b4`; branch `codex/mobile-decision-summary-v2-20260928`。
- Protected: `missing != 0`, `stale != fresh`, `partial != available`, HTTP 200 != valid recommendation; P3/P4/P5 remain separate。
# 2026-09-28 P3-A 数据展示状态统一

## Plan

- [x] 接收远端 `c2c_8f4c` 三轴状态计划，确认 Provider Health、Selected Data Validity、Recommendation Eligibility 不合并成 boolean。
- [x] 新增纯 mapper 单测，覆盖 optional provider、partial、stale、withheld、eligible 和 provider/data 解耦。
- [x] 在主页展示当前数据/推荐门禁，在 Provider 面板补充范围声明；不改评分、integrity、store、API。
- [x] 完成 P3A E2E、P0/data-refresh/workspace refresh 回归与 `npm run check`。
- [ ] 提交、推送并交给远端复审；不合并、不部署。

## Review

- Package: `MOBILE-V2-P3A-DATA-PRESENTATION-CONTRACT`; base `952577fa`; branch `codex/data-state-presentation-v2-20260928`。
- Protected: `missing != 0`, `stale != fresh`, `partial != available`, HTTP 200 != valid recommendation; P3-B/P4/P5 remain separate。
# 2026-09-28 P3-B CloudTimeline / ObservingMapControl 状态表层统一

## Plan

- [x] 接收远端 `c2c_b3e8` 计划，确认共享 presentation mapper、各 surface 保留事实 owner。
- [x] 为 hourly data validity 与 map recommendation eligibility 补充纯 mapper 单测和 focused E2E。
- [x] 保留 `data-score-status`、unknown score、`missingNightInputs`、snapshot/integrity 事实；不接入 Provider Health。
- [ ] 提交、推送并交给远端复审；不合并、不部署。

## Review

- Package: `MOBILE-V2-P3B-STATE-SURFACE-ALIGNMENT`; base `7462417`; branch `codex/data-state-surfaces-v2-20260928`。
- Protected: `missing != 0`, `stale != fresh`, `partial != available`, HTTP 200 != valid recommendation; P4/P5 remain separate。
# 2026-09-29 P4-A 地图画布层级与工具减噪

- [x] 从远端 P3-B `90050e710829ea841b3774105506f27dcbf800b8` 建立隔离 worktree。
- [x] 将 MapLegend、MapViewActions、MapBoundaryStatus 收敛到 `MapReferenceTools` 原生 details 披露层。
- [x] 桌面画布移除重复 MapBoundaryStatus 与 MapPanelManager 挂载；保留设置检查器内信息。
- [x] 移动端图层默认只显示 MapLayerBar、BortleControl 和折叠入口，保留 AdaptiveSheet 单一滚动体。
- [x] 新增 `map-chrome-hierarchy.spec.ts`，更新 mobile-panel-dock 的渐进披露断言。
- [x] 运行 ESLint、TypeScript、Vitest、Next build、P4-A focused E2E 与三组地图/工作台回归。
- [x] 按远端复审意见补齐移动 summary `min-height >= 48px`，并在 390×844、812×375 断言实际高度。
- [x] 远端 ChatGPT 独立复审最终 tip `a0a952c74e09fcd3c51abe59dff0a00414352cad` 并返回 DONE。
- [ ] 未运行 full Chromium、cross-browser、真实设备、CI、production；不据此宣称发布完成。

## Review

- Baseline: `origin/codex/data-state-surfaces-v2-20260928@90050e710829ea841b3774105506f27dcbf800b8`。
- Scope: 仅 P4-A 地图 chrome / legend / tool density；P4-B 状态徽章/覆盖层、P4-C marker/label 去重、P5 Fireglow/CloudSea 未混入。
- Static: `npm run check` PASS — 65 Vitest files / 378 tests；lint、typecheck、build PASS。
- Browser: P4-A focused 6 PASS / 6 project skips；map-readability + workspace-shell + mobile-map-first 41 PASS / 25 project skips；0 failed。
- Data boundary: scoring、provider/cache、forecastIntegrity、snapshot/API/store、MapTileStatus/SatelliteLayer loading unchanged。
# 2026-09-29 P4-B 地图渲染状态安全区与徽章减噪

- [ ] 从 P4-A `4c7fc1dc18487e2679cb1eb7428fadeb1041a9d9` 建立隔离 worktree。
- [x] 保留 MapTileStatus/SatelliteLayer 事实 owner 与失败边界，只规划视觉 lane、badge 去重和几何安全区。
- [x] 完成远端 PLAN：tile top-right、satellite bottom-left、移动 rail/data sheet 避让、preserved-frame 单一 badge。
- [x] 新增 safe-zone/geometry E2E，更新 satellite degraded product-integrity contract。
- [x] 运行 `npm run check`、P4-B focused、map-canvas-status、satellite/product-integrity、app satellite regressions。
- [x] 远端 ChatGPT 独立复审最终推送 tip `c208a0b7d0a4419f03deccc51ca7dd67cf8795e6` 并返回 DONE。
- [ ] Full Chromium、cross-browser、真实设备、CI、production 保持 `NOT_RUN`。

## Review

- Baseline: `origin/codex/map-chrome-hierarchy-v2-20260929@4c7fc1dc18487e2679cb1eb7428fadeb1041a9d9`。
- Scope: only MapTileStatus/SatelliteLayer render markup/classes, map status CSS lanes, safe-zone geometry and regression contracts; no P3/data/scoring/provider/cache/snapshot/API/store changes.
- Static: pending final commit; current `npm run check` PASS — 65 Vitest files / 378 tests.
- Browser evidence: safe-zone 3 PASS / 3 project skips; map-canvas-status 5 PASS / 5 project skips; satellite/product-integrity and app satellite regressions PASS.
# 2026-09-29 P4-C Marker / Label Disclosure

- [x] 从 P4-B `8d672172fbeee14f3a4b035935e03bfb4e39e184` 建立隔离 worktree。
- [x] 以 ObservingSitesLayer 作为目录选中 marker owner，抑制重复 SampleMarker，并 pin 被筛选排除的当前目录点位。
- [x] 保持搜索/custom SampleMarker、Leaflet rank Tooltip、spacedLabelIndices 与评分/排名事实不变。
- [x] 新增 marker-label-disclosure E2E 与 labelLayout unit protection。
- [x] 运行 `npm run check`、marker/viewport focused 与 app/map-first/P4-B regressions。
- [x] 远端 ChatGPT 独立复审最终推送 tip `a02aea9711072b9bbd8960dbbc066b1641dbe0ee` 并返回 DONE。
- [ ] Full Chromium、cross-browser、真实设备、CI、production 保持 `NOT_RUN`。

## Review

- Static: `npm run check` PASS — 65 Vitest files / 379 tests。
- Marker focused: 目录/筛选/search 5 PASS / 1 project skip；rank 1 PASS；viewport recommendations 2 PASS。
- Regression: app/map-first/P4-B 31 PASS / 19 project skips。
- Protected: P3/data/scoring/provider/cache/snapshot/API/store、P4-B safe zones、Fireglow/CloudSea P5 未改。

## 2026-10-01 Production data and equal product layout repair — completed
- [x] Trace production failure to daily Open-Meteo HTTP429 and repeated national forecast fanout.
- [x] Persist/coalesce Finder raw batch forecasts with source timestamp preservation and 3h fresh / 6h stale bounds.
- [x] Propagate persisted quota cooldown and longest Retry-After; keep valid cache-only reads available while blocked upstream.
- [x] Unify and verify four product headers on desktop, short desktop and phone sizes.
- [x] Full local check: lint, typecheck, 67 test files / 395 tests and build PASS; header 28 combinations and mobile map-first 12 PASS.
- [x] Merge PR #39 to main at bd23a7c442e18ae5eae449e46d5ed0a10a307c0d and deploy image star-photo-addr:deploy-bd23a7c442e1.
- [x] Verify public build identity, healthy app and worker, shared snapshot volume, current best_match forecast and CloudSea 54/54 surface + 54/54 pressure snapshot.
- [ ] Remote ChatGPT final audit of merged/deployed SHA bd23a7c442e18ae5eae449e46d5ed0a10a307c0d. C2C/UI unavailable during this run; retry through the configured heartbeat.
- [ ] Continue observing Fireglow multi-day freshness; last worker report had current date fresh and later dates stale.

Review: production best_match returned HTTP 200 memory, stale=false, 48/48 finite cloud hours at sourceFetchedAt 2026-10-01T07:59:00Z. CloudSea 2026-10-01 GFS returned fresh snapshot with surface and pressure 54/54, 50 scoreable sites across both phases; morning visible list had 48. Do not label the remote final review DONE until ChatGPT returns its verdict.

# 2026-10-02 Screenshot follow-up — StarWindowTable weather data

- [x] Identify the screenshot surface as `StarWindowTable`, separate from the candidate cards.
- [x] Read production `/healthz`: `bd23a7c442e1` / v1.0.22; v1.0.23 remains unmerged and undeployed.
- [x] Run cache-only reads for the exact selected point from the open page URL; do not request the supplier.
- [x] Read the safe cooldown signal from the cache-only route: generic `Retry-After=60`, no `X-Weather-Limit`; this does not prove the persisted marker's absolute deadline.
- [ ] Obtain authoritative confirmation that the persisted provider cooldown has expired, or receive approval for one live request while that marker remains unverified.
- [ ] Once the provider cooldown is confirmed expired, make one bounded real-weather request for the exact saved candidate set and verify model, `sourceFetchedAt`, `stale`, required night fields, valid score count, and rendered table.
- [x] Add a RED mobile/desktop E2E for a Best Match HTTP 429 and preserve the score-withheld state.
- [x] Surface the sanitized server error and `Retry-After` in `StarWindowTable`; keep freshness/model/score gates unchanged and do not auto-retry.
- [x] Run targeted 429 E2E on mobile and desktop (2/2), `npm run check` (lint, typecheck, 68 test files / 399 tests, Next build), and `git diff --check`.
- [x] Record current evidence and code changes in this local handoff; no commit was made.
- [ ] Commit and request exact-SHA remote review after the real-data check and remote source access are available.
- [ ] Merge and deploy with rollback protection only after remote review and production-data acceptance.

## Review

- Production cache-only evidence for selected point `(31.633617, 120.234375)`: ICON HTTP 200 from memory, `stale=true`, `sourceFetchedAt=2026-10-01T14:17:00.742Z`, 192 hourly rows, cloud/precipitation/wind 189 valid each, visibility 0. Best Match returned 429 `cache-only-miss`; neither request called the supplier.
- Root-cause evidence: screenshot page is still v1.0.22 and scores against ICON, whose exact selected-point cache is stale and lacks visibility. Current deployed page has no Best Match cache for that exact point. This is not proof that the provider is currently cooling down.
- Provider cooldown deadline: absolute persisted `until` `NOT_VERIFIED`; cache-only returned its generic 60-second minimum and no active limit header. No Star Photo server alias exists in the available SSH config.
- One normal Best Match request was rejected by automatic approval review because the cooldown marker was not reliably confirmed expired. No supplier request was dispatched.
- Code audit found the candidate forecast hook silently dropped request failure when no same-model cache exists. The isolated branch now passes the sanitized API error and Retry-After to `StarWindowTable`; local mocked E2E reports the quota reason and keeps score blank.
- Verification: 429 E2E 2/2 (desktop/mobile); `npm run check` PASS (lint, typecheck, 68 files / 399 tests, production build); `git diff --check` PASS. These are code/UI fixtures, not production weather acceptance.
- Remote exact-SHA review: `BLOCKED`; existing ChatGPT conversation could not read the PR compare page or immutable raw files. The follow-up code is uncommitted and has not been sent to GitHub.
- Production live data request: pending Jovi's answer to the async approval question; no request has been dispatched.
- Owner `E:\project\Star_photo_addr` remains untouched and dirty.

# 2026-10-02 Local main refresh and candidate feature integration

- [x] Fetch `origin` refs without pruning; confirm local Owner `main@3334e0c` is 100 commits behind `origin/main@7a572b5` and 0 commits ahead.
- [x] Confirm `origin/codex/candidate-weather-evidence-20261001@768300e` is 3 commits ahead of `origin/main`, with merge base `7a572b5`.
- [x] Create an isolated local integration worktree from `origin/main` and fast-forward the candidate feature branch into it.
- [x] Apply the already-tested local 429 status fix and handoff update; its tracked diff matches the previously verified worktree byte-for-byte; `git diff --check` passes.
- [x] In the integrated worktree, run `npm run check`: lint, typecheck, 68 test files / 399 tests, and Next build PASS.
- [x] In the integrated worktree, run the desktop/mobile 429 E2E on local port 3317: 2/2 PASS; no production/provider calls.
- [x] Preserve Owner dirty `main`; do not reset, stash, or overwrite its files.
- [ ] Push/merge the updated feature to GitHub or deploy only after Jovi's pending production-data decision and exact-SHA remote review gate are resolved.

## Review

- Local integration workspace: `C:\Users\Admin\.codex\worktrees\starphoto-main-refresh-20261002\Star_photo_addr`.
- Branch: `codex/starphoto-main-refresh-20261002`; base `origin/main@7a572b538caad9a881066cdd8c301a161c1523d1`; integrated candidate tip `768300e02956e7437970b28a8f5f2e709aac9573`.
- Candidate feature merge is local fast-forward only. New local error-status edits remain uncommitted; no GitHub PR state changed.
- Integrated-worktree verification after the fast-forward: `npm run check` PASS (68/399 and build), desktop/mobile 429 E2E 2/2 PASS on local port 3317, and `git diff --check` PASS.
- The original Owner checkout remains dirty on `main@3334e0c08f9ab2e481277628ce4ee875e2f1039e`. Its 100-commit lag remains visible there so its uncommitted changes stay protected.
- Production remains `bd23a7c442e1` / v1.0.22; exact-point Best Match cache miss and remote exact-SHA review `BLOCKED` remain release gates.

# 2026-10-02 功能分支归并与原目录同步（当前状态）

本节取代上方同日“Owner 仍落后、不得移动、等待授权”的状态描述；历史记录保留作为过程证据。Jovi 已明确授权推送、功能归并、原目录 main 同步、测试后部署和知识库更新。

- [x] 备份原目录 20 个 dirty/untracked 文件及补丁；创建本地保护分支 `codex/owner-preserved-20261002@ef15634ef7de914d6c5ea0a17f1189a666ec5194`。
- [x] 原目录 `E:\project\Star_photo_addr` 的 `main` 已 fast-forward 至 `7a572b538caad9a881066cdd8c301a161c1523d1`，工作树干净，原 100 条落后已消除。
- [x] 隔离集成候选天气证据功能 `768300e` 和错误/Retry-After 可见性修复 `54abd71`。
- [x] 集成生产依赖审计 `7ae6483`（Next 16.3.8）。
- [x] 核对地点扩充、旧 UI、Owner 修改、widescreen 补丁的功能保留或等价性；保存缺失历史文档。
- [x] 读取生产持久化冷却标记：无标记；一次有界真实 Best Match 请求 fresh、stale=false、sourceFetchedAt=2026-10-02T05:23:26.681Z。保存响应后用实际评分函数验证两个观测夜通过，未追加供应商请求。
- [ ] 完成旧模型能力分支中仍缺失的健康、压力层和 worker 校验功能移植；保留当前持久化供应商熔断。
- [ ] 对最终集成提交重跑 lint/typecheck/unit/build 及针对性 E2E。
- [ ] 完成分支祖先归并，推送并合并 GitHub main；再次同步原目录 main。
- [ ] 对合并后的精确 SHA 测试，通过后执行低内存部署，保留回滚镜像和共享快照卷。
- [ ] 核验部署 revision、真实天气评分、候选表和四栏目页面；回传现有远端聊天审核。
- [ ] 核验 Obsidian 映射，安全同步知识库；配置未映射时准确报告，不推断新目录。

Review：此前 `npm run check` 68 文件/399 测试和 429 E2E 2/2 PASS 仅覆盖依赖升级/模型移植前版本。当前整合版本必须重新验证。真实单点评分通过并不等于整套候选表或部署验收。生产仍为 `bd23a7c442e1` / v1.0.22；本次 push、GitHub merge、deploy 均未宣称完成。

## 2026-10-02 Final release gates

- [x] Integrate every functional branch and remote repair9c249d5.
- [x] Final full check72files413tests and built browser10PASS6SKIP; audit0.
- [ ] Merge PR41 and synchronize original main/dependencies.
- [ ] Verify mergedSHA and deploy with rollback.
- [ ] Verify real production data and page; update repository and knowledge receipts.


## 2026-10-02 Completed delivery review

- [x] All functional branch ancestry consolidated; PR41/43 merged.
- [x] Original main/dependencies/build refreshed; clean and synchronized.
- [x] Merged fullcheck72files414tests; combined browser10PASS6SKIP; finaltruthfulreasonE2E1PASS.
- [x] Low-memory deploy4460382 app+worker healthy, oldimages/originalvolume retained.
- [x] Realproduction12rows84scores, selected45, freshBestMatch source06:23:56.895Z.
- [x] Desktop65px/mobile48px equalnavigation; no mobilehorizontaloverflow.
- [x] FilteredObsidian mirror applied; refresh finalreceipt after main sync.
- [ ] Remote successor chat decision pending after existingchat lengthlimit; nextlongphase remainsNOT_RUN.

Finalsource and limitations are in LOCAL_CODEX_HANDOFF.md currentreceipt. No claim that ICONvisibility or localdark-skylicense were restored.


## 2026-10-02 Direct date and phase selection

- [ ] Replace调整/收起 datepopover withpersistent top toolbar inCloudSea/Fireglow.
- [ ] Keepfourpeerheadergeometry; desktopcompactrow/mobiletwo rows,all choicesdirectlyvisible.
- [ ] Verifydate/phase/keyboardinteractions,multiwidth/shortviewport,mapnonoverlap,nooverflow usingfixtures.
- [ ] Fullcheck thenmerge/syncmain; exactrevisiondeploywithrollback.
- [ ] ProductionUI/read-onlyweatheracceptance; updateDocs/knowledge.


## v1.0.24完成

- [x] 直接日期/晨晚选择，移除调整弹层。
- [x] 28组合、6交互组合、12手机手势及72/414完整门禁。
- [x] 合并PR44/45、原目录同步和构建、低内存部署与回滚保护。
- [x] 线上真实控件与手机无空白占位/无覆盖/无横溢验收。
- [x] 交付文档更新；最终同步知识库。


## 紧凑日期工具栏纠正
- [ ] 内容宽度分组、单行文案，取消拉伸和固定分行。
- [ ] 3840/1920桌面宽度上限及320/390自然换行验证。
- [ ] 完整测试、主线合并同步、部署及线上截图复核。


## v1.0.25完成
- [x] 内容尺寸紧凑控件、单行日期、自然换行。
- [x] 72/414、36布局组合、6交互组合验证。
- [x] PR46合并、本地主线同步构建和低内存部署。
- [x] 线上3825px/手机实际尺寸确认，保留回滚和数据卷。
- [x] Docs交付记录更新并同步知识库。


## 2026-10-02 Full Chromium CI closure
- [x] Read exactPR46 run36984744007:11FAIL217PASS122SKIP; otherfourjobsPASS.
- [x] Identify oldpopup/datewording/32vs44px contracts and mixedmodelrequestcounters.
- [x] Targetedstale94/gridrefresh/navigation3PASS after precisecontract migration.
- [ ] Verifyremainingtopiccontracts andentireChromiumsuite.
- [ ] Push testedcontractupdates,verify exactCIterminalstatus beforeclosingfullreleasegate.
- [ ] Syncoriginalmain/docs/knowledge andprojecthub; keepPENDING_REMOTE_PLANNING.


## Full CI finalreview
- [x] ExactPR47headf7e5373 GitHub5jobsSUCCESS; fullChromium228PASS122SKIP0FAIL andcrossbrowser6PASS.
- [x] PR47 merged f98cf45; originalmain clean andsync0/0.
- [x] Tests/docsonly productcodeequalruntimea74f7ee, no productredeploy needed.
- [x] Single boundedfreshBestMatch actualscore45/source10:27:32.143Z verified.
- [ ] PENDING_REMOTE_PLANNING preserved until successorchat decision.


## Oct03 overnightcoverage recovery
- [x] RealfreshAPIstartsOct3T00,ongoingOct2night6/nullscore RED; nextnight10/44.
- [x] Newisolatedworktree attached,branchcodex/overnight-forecast-coverage-20261003;subagentunavailable,parenttakesover.
- [x] Providerpast_days1 +versioncachekey,legacyonlystalefallback(no clear).
- [x] URL/routecache/previousnight focused37PASS; full lint/typecheck72files418tests/buildPASS.
- [ ] Exact GitHub full CI terminal success before merge/deploy.
- [ ] Merge/sync/deployrollback thenboundedreal10hours/score/pageacceptance.
- [ ] Docs/knowledge/Hub;PENDING_REMOTE_PLANNING stays.


## PR48 full CI correction
- [x] CI37068463514:4jobsPASS; Chromium226PASS122SKIP2FAIL at hydration test.
- [x] Root cause test expected today at05:xx but currentNightKey includes hour05; pinned05:30 regression and h23.
- [ ] Focused Chromium desktop/mobile and exact new fullCI before merge/deploy.

## 2026-10-03 v1.0.26 overnight coverage deployment
- PR48 tested head f2b94fcf25a279c0be28cf7bb4271831356b5cf0; full GitHub CI37082826813 terminal SUCCESS. Earlier run37068463514 had two dawn hydration expectation failures; corrected deterministic05:30 regression passed desktop/mobile locally.
- Merge/runtime4527f4d70c997abbe380d741541ef39421c07c0b; original main fast-forwarded and dependencies installed. Deployment build lint/typecheck72files418tests/buildPASS. Image star-photo-addr:deploy-4527f4d70c99, rollback-before-4527f4d70c99 preserved, original star-photo_observing-snapshots volume retained.
- After authoritative NO_COOLDOWN_MARKER, one normal bounded real Best Match response: sourceFetchedAt2026-10-03T03:39:29.63Z, stale=false, firstTime2026-10-02T00:00,360rows. Saved response evaluated by actual projectCandidateNight: Oct2/Oct3 each10hours and numeric score PASS. Previous-day modeled hours are forecasts, not observations. No force/cache clearing/network edits.
- Browser visual acceptance BLOCKED: CUA initialization failed with kernel-assets path missing. API and real scoring verification do not replace page visual acceptance; follow up next available browser session.
- PENDING_REMOTE_PLANNING remains: old remote conversation full; successor decision pending. No remote final DONE claimed.

- [x] PR48 fullCI success; merged, originalmain synced, exactrevision lowmemory deployed.
- [x] Real previous/currentnight10hours and validscore verified.
- [ ] Browser visual acceptance pending CUA runtime repair.
- [ ] Remote successor decision PENDING_REMOTE_PLANNING.

## Oct04 candidate bounded recovery
- [x] Historical429/cache guidance reviewed; production no cooldown,3pointbatch200 and actual page scores visible.
- [x] Fix stranded hook after failure:one normal retry after max(client cooldown,provider cooldown),clear errors on success,cleanup timers.
- [x] Desktop/mobile recovery2PASS; client longcooldown3PASS; priorfullcheck418PASS.
- [ ] v27fullcheck/exactCI,merge/sync/deploy/productionpage receipt.

## 2026-10-04 Final candidate recovery and batch persistence receipt
- Root cause confirmed: failed candidate hook did not recover after cooldown; large coordinate-derived filenames silently failed persistence. The original screenshot request's first network failure reason was not recovered from logs, so it is not labelled a proven429.
- PR50 head d6785fd426eaffb8f98362325f33dfc390301b05 /CI37174401726 all5SUCCESS, Chromium230PASS122SKIP0FAIL. PR51 head4e867ecf2aa03e945de535ddb3e6066e8f3ae898 /CI37175774737 terminalSUCCESS. PR51 merged ee7269f7964603b342411354d0f36ee100654d70; source/scripts/package byte-equal to tested runtimehead4e867ec.
- v1.0.27 runtime4e867ecf2aa03e945de535ddb3e6066e8f3ae898 deployed; image star-photo-addr:deploy-4e867ecf2aa0. App/worker healthy, rollback-before-4e867ecf2aa0 and original star-photo_observing-snapshots volume retained. Original directory main synchronized and matching dependencies installed.
- Local fullcheck72files420tests/lint/typecheck/buildPASS; cache route/integrity23PASS including1/64locations after module restart. Client recovery desktop/mobile2PASS and manual-revision normal retry unitPASS. Source/model/age gates retained.
- Actual production page12rows84numeric score cells,no candidate request errors; BestMatch source2026-10-04T04:17:57.136Z.17-location batch persisted in69-character hash filename,source2026-10-04T04:17:56.820Z,allFresh=true.
- Isolated cold container with network=none,memory192MB,originalvolume read-only: HTTP200,X-Forecast-Cache=cache-only-disk,X-Data-Stale=false,count17,original source2026-10-04T04:17:56.820Z. No provider access. Probe container removed; volume retained.
- Prior guidance exists in2026-10-01-weather-header-repair.md and2026-10-02-branch-consolidation.md; knowledge search found prior429/cooldown cases. Previous single-point-only acceptance did not close whole-page recovery. New regression and receipt correct that gap.
- PENDING_REMOTE_PLANNING preserved: old remote chat full,successor decision pending; no remote finalDONE claimed. ICON missing-visibility and unlicensed dark-sky fields remain explicit missing-data gates, not filled from another model.

- [x] Candidate recovery,large batch persistence,tests,merge,originalmain sync,deployment and realpage/coldcache acceptance.
- [ ] Remote successor decision PENDING_REMOTE_PLANNING.


## 2026-10-03 build dependency boundary
- [x] Reproduce the main production audit failure and verify the shadcn runtime/build boundary.
- [x] Preserve versions, CSS and runtime behavior; classify the CLI chain as development-only.
- [x] Add RED/GREEN dependency boundary regression; full check 73 files / 421 tests and production build pass.
- [x] Production audit zero; actual production install and standalone/trace inspection exclude the CLI chain.
- [x] Independent review passed; development audit eight high entries remain explicitly documented.
- [ ] Push the existing branch and verify exact-commit draft PR full CI.
- [ ] Existing production visual acceptance and PENDING_REMOTE_PLANNING remain open.


## 2026-10-03 source-update timezone consistency
- [x] Complete bounded public-page QA and identify the source-update timezone mismatch.
- [x] Reproduce the timestamp mismatch in a Firefox UTC context before the source fix.
- [x] Share Shanghai-time formatting across the three timestamp surfaces, preserving original ISO evidence and fallback text.
- [x] Add null/midnight/offset unit coverage and three real browser timezone contexts.
- [x] Final aggregate checks74files428tests/build and rebuilt Firefox6/6 passed; independent diff review found no blockers.
- [x] Publish `2c143f72` on the existing branch; exact-head CI37138879197 five jobs SUCCESS (Chromium234PASS122SKIP, Firefox/WebKit12PASS).
- [ ] Keep merge/deployment, physical-device QA and production overnight acceptance separate.


## 2026-10-03 A11Y-AXE-001 initial slice
- [x] Verify documented secondary scope and official dependency metadata; preserve runtime and lock boundaries.
- [x] Add six desktop/mobile fixture checks with whole-document scans, full result attachments and keyboard focus assertions.
- [x] Local lint/types/74 files428 tests/build and production audit zero; test discovery six cases.
- [ ] Independent review and exact-head hosted browser CI; local browser launch BLOCKED, not passed.
- [ ] Retain physical-device, screen-reader, real-imagery and remaining-route boundaries.

## 2026-10-04 Latest-main integration and candidate keyboard repair
- [x] Verify remote main48f5562 and original PR49 head8c53ded; retain all latest recovery/cache changes.
- [x] Diagnose old exact-head CI37141820492: 5 serious nested-interactive failures.
- [x] Separate native candidate selection from date/removal controls; retain full axe gate.
- [ ] Final aggregate checks, independent repair review, exact-head CI and browser/visual acceptance.
- [ ] Continue remaining documented acceptance after this gate; no unauthorized main merge/deploy.

<!-- Preserved append-only Owner notes from main48f5562, originally2026-10-04 -->

## Independent audit request 2026-10-04
- [x] Verify repository/main and latesthandoff baseline.
- [x] Create detailed private local request with addresses, UI/data/cache/deployment/test/doc/route scope and reporting contract.
- [x] Keep private operations addresses excluded from Git and mirror; no businesscode changes or review claims.
- [ ] Independent Agent audit to be initiated by Jovi; NOT_RUN here.

## 2026-10-07 378 postrelease acceptance
- [x] Independent remoteHEAD/tree/parent,currenthealth,app/worker imagehealthy/restart0/originalvolume.
- [x] Actual release receipt read;Owner snapshot9331bd0/zip retained;originalauthorizedbranch synced.
- [ ] Backup/rollback receipts and intact artifacts verified without secrets.
- [ ] Realbrowser/mobile viewport/map/forecast/tooltip/scroll/return/repeat;physicalphone NOT_RUN until available.
- [ ] Keyboard/focus/accessible names/contrast/dynamicmessages;whole-sitea11y not qualified by focusedaxe.
- [ ] Boundedrealweather coverage/source/stale/model/units/elevation/timezone/nightdate/recommendation.
- [ ] Reproduce missingUTC-offset source defect and globaldate hypothesis;remote actualrepaircommit then localtests/CI/evidence return.
- [ ] C2C doctorgreen,oldremotechatfull,successor decision pending.
- [ ] Handoff/hub DEPLOYED_ACCEPTANCE_INCOMPLETE exact378;no duplicate deploy orDraftmerge.

## 2026-10-07 手机重设计（Jovi最新纠正）
- [x] 识别真机OnePlus7Pro Android11；打开浏览器操作被策略拒绝，真机网页NOT_RUN。
- [x] 定位ICON缺字段连带隐藏独立天文事实；手机最终CSS大结论/固定摘要/单列降低密度。
- [x] 写可执行设计 docs/MOBILE_DENSITY_REDESIGN_20261007.md。
- [ ] 远端实际修复提交与交接；本地精确SHA测试和浏览器/真机验证。
- [ ] 通过后发布新候选，保留快照卷/备份/回滚；更新现网与知识库证据。

- [x] 真机首页巴中光雾山选择、展开、上滑已执行：ICON事实存在、缺能见度；完整真机仍PENDING。
- [x] 地图加载语义修复36a9bf9：有效RED/GREEN及84文件477测试/build通过，原分支已同步755a1fe。
- [ ] T1候选2727d8b定向47PASS，但类型检查5处TS2345失败；已回传远端，禁止集成/发布。

- [x] T1候选478e008完整84文件481测试/build通过（首次超时记录保留）；额外请求前显式时间探针失败，候选仍CHANGES_REQUIRED且未集成。
- [x] 审核请求docs/T1_REVIEW_CHANGES_REQUIRED_20261007.md提交53432cf已推送；Hub revision4已上报。
- [ ] 同一远端接力聊天无法加载；恢复后按审核文件修复，再继续compact mobile/A1，不新开任务。

## 2026-10-07 右侧504px现网继续复核
- [x] 实测504×1244首屏、半屏/全展开和内部滚动；原LA页面已返回。
- [x] 火烧云/云海牛背山实网页数据、cache模型与覆盖只读复核，无强制刷新/清缓存。
- [x] 同名牛背山三目录坐标冲突、NavTabs丢点位、派生时间不等于原始抓取已记录78f9858并推送。
- [x] 原Project接力聊天恢复，已回传实际失败请求并要求真实全阶段提交。
- [ ] 等远端实际代码，精确SHA本地测试、浏览器/真机验收；不把计划当已执行。

- [x] 本地作者修复5854a160、交接95fed16已同步原授权分支并推送；Owner两文件哈希一致。
- [x] 完整85文件494测试/lint/types/build、手机31PASS2适用SKIP、真实GFS响应计算1PASS；知识库2槽+4工程文档已验证同步。
- [ ] CI37596735320目前4jobSUCCESS/e2e运行；精确源码已回传原远端接力审核，新候选未部署。

### 2026-10-07 18:00 当前核验补记
- [x] 原目录7e42fe10，产品10e25655已推送，Owner笔记保留。
- [x] 当前496测试/移动35PASS4SKIP/桌面15PASS3SKIP，build/lint/types通过。
- [x] Hub revision6已上报；Obsidian当前进度与Compact工程文档同步。
- [ ] 新精确CI读取阻塞（GitHub连接关闭/API超时），不得假称通过或部署。
- [ ] 远端迭代12请求当前源码审查；本地独立trace确认fetchedAt是上游抓取时间，磁盘读不会洗新时间。跨入口坐标/快照来源时间仍未关闭。

- [x] 远端迭代12已撤回forecast.ts来源时间为假provenance的判定；认可A1与实际modal遮挡修复，CI仍NOT_VERIFIED。迭代13回传setCloud默认explicit、自动调用auto及独立trace位置，等待限定审核。


### 2026-10-07 继续发布计划
- [x] 读取远端迭代13已完成回复：T1/来源时间/API身份闭合，跨产品身份与DST另列待做。
- [x] git ls-remote精确7e42成功；gh未登录、公开GET403限流，分开记录。
- [ ] 当前候选完整388项Chromium验收终态，修复真实失败。
- [ ] 精确7e42低内存打包、原卷一致备份与回滚保留、发布后真实数据/四入口检查。

### 2026-10-07 19:00 发布复核
- [x] 产品5fbf7ba、CI37607724883五任务SUCCESS；账本/校验工具3560063已同步推送，Owner笔记保留。
- [x] 修复覆盖镜像残留导致前端旧版问题；clean-runtime aa57d67d…正式发布，首页/火烧云/云海服务响应与打包HTML匹配。
- [x] app/worker healthy重启0、原卷/378回滚镜像/一致备份保留；真实GFS原值、93分和小屏440px/overflow0、暗夜估算9h通过。
- [x] 回传原Project迭代14；跨入口身份、快照来源时间、DST、真机/读屏仍待后续阶段，不声称最终产品全站验收完成。

- [x] 远端迭代14已实际回复并读取：接受工程发布，来源时间与日期/候选传递闭合；总体科学/设备验收仍未完成。
- [x] Hub revision7、知识库进度及发布工程报告同步成功。
- [ ] 迭代15已请求完整下一阶段方案（身份/来源时间/DST/设备与科学验收），保持5fbf正式版本，禁止虚构远端commit。

### 下一阶段（远端迭代15已回复，16技术修正讨论中，实施NOT_RUN）
- [x] 读取远端发布复审与完整阶段计划，不把建议称为实际commit。
- [ ] 隔离新候选，保留5fbf运行版本和Owner快照。
- [ ] 四产品点位身份：明确来源/范围/坐标，ID不能绕过矛盾坐标；相关跨入口冲突不按名字自动合并。
- [ ] 快照来源时间：供应商来源与缓存/worker传输分别记录，未知观测/起报时刻保持null。
- [ ] 核实官方epoch契约后迁移DST绝对时序，保持URL本地时刻和旧缓存兼容，重复/不存在小时有明确策略。
- [ ] 真机/读屏/科学指标矩阵，实测与fixtures分开。
- [ ] RED/GREEN、完整CI、受冷却约束的真实数据检查、交接和远端审核；通过后按既有授权发布。

### 2026-10-07 Jovi要求远端主导完整阶段
- [x] 恢复原定时检查，每5分钟，未全部验收不能暂停。
- [x] 原接力聊天启用已有GitHub插件，派发完整审核/修复/身份/来源时间/DST/测试/实际commit交接阶段；本地不再替代业务实现。
- [ ] 核实远端实际写入/执行能力和GitHub提交。生成时不重复派任务；能力缺口需要配置而非等待虚构结果。
- [ ] 收到精确远端commit后隔离接收、编译测试部署、GitHub证据回传、远端再审核。

- [x] 远端迭代17实际回复已读取：GitHub读到了35600636/treef4a511b9，现有工具仅fetch/fetch_file/compare/read，无create_branch/create_commit/update_file/update_ref；REMOTE_WRITE_NOT_AVAILABLE，尚无新commit，不能以计划替代实施。
- [ ] 已向Jovi询问仅Jovifei/Star_photo_addr的远端云端执行授权或已有执行入口；待答案前不得创建新云端任务/扩大权限。本地业务实现NOT_RUN。保持5fbf现网与5分钟检查，未变化不重复派发/通知。

### 真正云端执行环境
- [x] 完整Prompt已实际发送并保存在tmp/REMOTE_FULL_STAGE_PROMPT_20261007.md，不是微任务；普通云端聊天6ac63f27缺工具尚未实施。
- [x] 从chatgpt.com/codex/cloud只选择Jovifei/Star_photo_addr启动真实设置任务01a11676-0c76-75f7-890e-a0ba6bcde01e/host durable，已请求Node24与35600636基线依赖/测试。
- [ ] 核实设置实际命令/工作目录与发布条件，完成环境后派发完整实施任务并验证GitHub提交；不能把创建聊天或8秒权限答复当成代码执行。


- [x] 真实环境已发布，仅Star_photo_addr、默认包管理器域名、无机密；main设置420测试/6浏览器通过只作环境能力证据。
- [x] 真正完整实施任务01a11684-3875-717a-8ef4-9562b3d0c01a/host durable已启动，完整原Prompt加正确356基线与迁移/数据/权限约束；每5分钟监控该任务。
- [ ] 等远端实际GitHubcommit及交接，再本地精确接收验证，绝不将已创建/正在思考称为实现完成。

- [x] 真正实施任务21:19–21:22 UI已出现实际命令与编辑：工作区/网络检查、GitHub API确认35600636、相对旧main103个变更文件读取、独立目录恢复源码。git fetch/ls-remote因云端proxy:8080无法连接失败，未改变网络；远端继续走已有GitHub API，未伪造提交。
- [ ] 精确源码树恢复与新依赖资格仍待远端完成；不要把环境main420测试当最新分支496资格。

### 2026-10-07 21:52 远端实际提交接收
- [x] 已确认远端创建Draft PR52并GitHub fetch取得c56ea9ad76b13ce4a9790487a777eb2aa057462f/treef b00b1aaedc17ae1a1d8d0ee76566d627484fdb7a（实际tree以git show为准），父21680f2；49文件785增193删。原目录356与Owner修改保持不变，仅取Git对象。
- [ ] 远端完整Chromium/最新CI/最终handoff仍在执行；本地资格未跑，不合并不部署。云端UI称90文件512测试与16导航测试通过，仅作作者记录。


## 2026-10-08 收尾：仅提交已有工作与待办

Jovi已明确停止本地后续执行，本次只提交并推送现有完成记录、经验与未完成清单。定时继续执行已暂停。本次未运行新测试、未合并PR49/PR52、未部署新候选。远端PR52此前已提交；本地只读取过c56ea9ad，候选本地验收仍未完成。上述历史段落保留为各时刻记录，本段停止要求覆盖此前继续循环的要求。

## 2026-10-08 主线整理验收
- [x] 最新云端e057与历史九tip功能审计和整合
- [x] lint/types/build、516单元、272Chromium、12跨浏览器通过；126适用跳过
- [x] 无引用8张过程截图清理、4旧接收工作树备份后移除
- [x] 原E目录切main并推送同步
- [x] 最新接力说明；Hub独立上报
- BLOCKED：自动审批拒绝原目录生成目录递归清理，保留未删除。

## 2026-10-08 新接力与远端完整阶段

- [x] 读取AGENTS、lessons、指定旧会话和Obsidian项目记录。
- [x] 二次核验E原目录main、origin/main及GitHub服务端均6e534c0；被测95c4597与当前工程文件无差异。
- [x] 完成docs/HANDOFF_REMOTE_FULL_STAGE_20261008.md，含五点接力及一次性完整阶段Prompt。
- [x] Jovi回复“是”，确认本轮远端完整阶段代码修改、测试及分支/PR提交范围。
- [x] 授权文档f167501已推送；复用云端任务01a11684-3875-717a-8ef4-9562b3d0c01a派发完整审核→修复→研究→规划→实施→测试→复核→GitHub提交阶段，页面新消息及“正在思考”已确认。
- [ ] 核实本轮实际命令、编辑和新GitHub提交；思考状态不算实现完成，不重复派发。
- [x] 页面已出现实际命令与本轮实施记录：从f167501建立codex/decision-evidence-20261008；气压DST/旧剖面显示归属缺陷，远端报告3项RED→GREEN与相关34项通过，尚无本轮最终提交；来源记录不等于本地验证。
- [x] GitHub实际Draft PR53/head4e03fae/tree595ae2d已核对并附本会话；CI37808236382尚在运行。
- [x] 两个只读独立审查发现已合并回传PR53 comment6064335323：坐标cache key舍入冲突、Fireglow合法200冷却回退丢失；CHANGES_REQUIRED，等待远端在同一完整阶段修复。
- [x] 08f9320两项源码修复经独立复核关闭；2168a65只修复恢复测试时钟；CI417实际277PASS/126SKIP/1FAIL的移动隐藏节点断言已由c2390b9修复，跨入口14/14为远端来源记录。
- [x] PR53当前精确head c2390b952fa43617ef38ffbbb8d7f133ca18f1f1 / tree4abd9760a5e9f12db68e0ca612ae98240f0c1cd5已与Git对象核对；CI418/37814365990尚在运行。
- [ ] 保护本地接力记录后，在E原目录精确候选分支执行接收验证；Hosted CI作为独立待核验门禁，不混用旧候选结果。
- [x] E原目录已接收011cd379736a4ea50b80ad8e5211207e68a46cc8/treefda8a9ef656058964b985248ec7d47458e1af4e4；原main与接力记录保留，未创建C盘worktree，未代写业务源码。
- [x] 本地npm ci、production audit0；原样完整check最终重跑97文件542测试/lint/types/build PASS。首次单项5000ms超时及定向6PASS日志保留，不改时限或断言。
- [x] c2390b9本地完整Chromium278PASS/126适用SKIP/0FAIL；其src/tests/scripts/依赖/CI/Docker与011cd37无差异。011cd37 Firefox/WebKit12PASS、精确健康revision与三HTML内容门禁3/3PASS。
- [x] 48行本地及生产只读矩阵真实执行：NOT_RUN；本地cache miss429停止，旧生产缺能力声明而不继续请求天气。设备/读屏/科学仍NOT_RUN。
- [x] 011cd37精确CI419/37817174713已独立核对五任务SUCCESS，Chromium278PASS/126SKIP；PR53尚未合并，未部署。
- [x] 本地证据746ad52及非阻断跟进说明d6626ea已推送GitHub；同一远端会话实际完成最终工程审核并在PR53登记验收通过，保留未证实的单项超时原因及NOT_RUN资源门槛。
- [x] 本授权工程阶段结束；不启动新业务阶段、不恢复旧暂停自动循环，不合并、不部署。Hub待处理草案保留，未成功上报。

本轮本地复核文档：docs/LOCAL_PRESSURE_RECEPTION_20261009.md。原目录Owner历史备份保留；临时服务器已由工具管理的前台会话Ctrl+C结束。

## 2026-10-09 Jovi授权最终网页交付

- [x] 明确纠正ChatGPT网页聊天与Codex Cloud入口区别；本次已交付代码继续使用，后续审核回原网页会话。
- [x] 核对PR53最终011cd37、五项CI与本地接收结果；只读核实当前生产5fbf镜像、原快照卷和SSH连接。
- [x] 合并PR53，原E目录归并main并保留所有接收记录；核对GitHub、本地与发布源码。
- [x] 保存生产镜像/配置/卷备份与回滚引用；用精确源码构建干净新镜像，不叠加旧前端内容。
- [x] 隔离镜像启动和前端哈希门禁，通过后应用与worker切换；保留数据、秘密和回滚，不清缓存。
- [x] 正式网页实际版本、四入口桌面/移动布局与交互、真实天气来源/评分/降级、48行只读矩阵及回滚证据验证。
- [ ] 记录最终生产交付、回传原ChatGPT网页聊天审核；Hub上报单独确认，不冒称成功。

授权来源：Jovi本次明确“既然已经测试通过，请你合并部署并且验证。我要最终的交付…最终的网页上交付”。旧“无合并/部署授权”的阶段边界由本次授权取代；真实设备/科学门槛仍不得虚构PASS。
- [ ] 接收精确远端提交，在E原目录验证并回传证据交远端审核。

复核：本次未改业务源码、未跑新测试、未派发新远端实现。已恢复原远端页面；C2C doctor workspace_mismatch与Hub revision WinError10061为本次真实错误。Hub本次未成功上报，不自动重试。旧定时循环不自行恢复，生产部署不在本轮范围。

### 正式网页验证发现及修复计划
- [x] 生产bd0197e健康及三入口HTML哈希一致，原快照卷与备份保留。
- [x] 实际网页17地点/119夜评分加载；发现云图跨时区本地时间比较误拒绝合法epoch轴，最终网页验收仍未通过。
- [x] 修复网格轴校验和统一绝对时次采样，保持选中地点时钟归属；先失败回归，再修复验证。
- [x] 独立检查时间轴消费者，质量检查后发布修复精确SHA并复验四入口。
- ChatGPT普通网页安全连接当前需要账户登录恢复；不新建Codex Cloud任务，不影响已授权的本地部署修复。

- 修复质量：独立检查CloudTimeline消费者，最终lint/types PASS，99文件565测试PASS。精确修复构建和生产复验待执行。

## 2026-10-09 23:23 最新网页交付状态（覆盖旧部署待办）
- [x] 正式域名已直接打开；生产源码7a2202c，应用/worker同镜像healthy，原数据、私有备份及回滚保留。
- [x] 568测试、lint/types/build、21浏览器回归通过；四入口真实UI及移动布局验证，交付报告和截图完成。
- [x] cache-only矩阵实际执行并记录48NOT_RUN，保持科学/设备资格边界。
- [ ] 普通ChatGPT网页最终审核：BLOCKED_LOGIN，需账户登录恢复；不创建Codex Cloud替代。Hub草案未发送，不自动重试。
复核文档：docs/LIVE_WEB_DELIVERY_20261009.md；部署SHA和此后仅证据文档提交分别记录，不把文档tip冒称部署源码。

## 2026-10-23 云海算法/数据校准审查
- [x] 当前工程/远端/部署及Obsidian初核。
- [x] 公式/压力层/时间窗口/页面口径检查和可复现实验。
- [x] 开源算法与官方开放数据实际取样；现场事件回放仍待地点时间。
- [x] 审查报告与明确授权；三项云海算法/UI及回归已修复，未部署。
计划：tasks/plans/2026-10-23-cloudsea-calibration-audit.md。Hub本次revision WinError10061，未上报。

### 2026-10-23 本地修复验收
- [x] 多deck包裹、完整目标小时分母、均分/最佳时次及三日选择全链修复。
- [x] 完整103文件602测试；源码lint；辅助TSC346文件0错误；dev离线浏览器16PASS/14适用SKIP；独立复核无阻断。
- [ ] canonical lint/types/build：既有Owner reports诊断文件阻断，原样保留，不扩大范围改配置。
- [ ] 两次实拍回放/概率校准：缺地点/精确时间/原预测标签，未拟合概率；公开数据能力已实测。
- 本轮未提交/推送/部署；生产仍7a2202c。审查与证据：docs/audits/CLOUDSEA_CALIBRATION_AUDIT_20261023.md，reports/cloudsea-calibration-20261023/。

## 2026-10-23 全仓检查闭环与云海发布（新授权）
- [x] Jovi授权修复扫描范围、完整验证、提交和部署；原报告须保留。
- [ ] canonical check/生产audit/完整生产包浏览器/跨浏览器通过。
- [ ] 原报告哈希一致，提交精确候选并安全同步GitHub/main。
- [ ] 新镜像预检、原卷与回滚备份后切换；正式云海原始数据和计算/页面验证。
计划：tasks/plans/2026-10-23-cloudsea-release.md。

## 2026-10-24 三类评分与来源加固（补充授权）
- [x] 星空、云海、晚霞算法与共同来源独立审查；反例回归及最小修复。
- [x] 安全依赖升级、完整工程与浏览器门禁、原报告哈希一致。
- [x] 精确GitHub提交与生产发布；正式网页三类真实数据和计算验证。
计划：tasks/plans/2026-10-24-score-source-hardening.md。工程计算验证与现场预报命中率分开记录，不能保证每次天气预测命中。

验收：全仓check649PASS、生产audit0，Chromium287PASS/131适用SKIP、Firefox/WebKit12PASS；原始59报告哈希相同。首次失败日志保留，未延长时限或跳过失败用例。最后非法observer输入改为暂缓评分，完整check已验证。当前冻结实现范围，仅推进GitHub、部署及正式数据验算。

### 2026-10-24 最终交付（覆盖上方本轮待发布状态）
- [x] 原E目录接收远端完整C1–C5，PR57合入main864e550；运行源bce9940与其树一致，保留全部原报告。
- [x] 本地107文件657测试/lint/types/build，Chromium290PASS/134适用SKIP、FF/WebKit12PASS；精确bce9940 CI五项SUCCESS。
- [x] 精确Linux镜像预检、原配置/卷一致备份和回滚；正式app/worker同镜像healthy，HTTPS revision和三HTML内容一致。
- [x] 真实GFS54地点108窗口独立Python均分/峰值/最佳时次/层位回算0差异；星空72小时输入与晚霞282地点/453窗口口径验证，旧采集明确标降级。
- [ ] 科学命中率/两次实拍事件回放：缺地点、时刻、当时原预报和独立标签；不能用条件指数冒充概率。真机/读屏另保留NOT_RUN。
- Hub：新交付revision请求连接拒绝，未成功上报，待发JSON保留，不自动重试。
文档：docs/SCORING_FINAL_DELIVERY_20261024.md；结构化回执：docs/evidence/SCORING_FINAL_DELIVERY_20261024.json。

## 2026-10-24 独立观测命中率校准（当前）
- [x] 官方固定起报归档与独立山地观测真实取样及定义核实。
- [x] 冻结连续样本/UTC匹配/缺测/QC和可观测标签，生成实测配对基线。
- [x] 误报漏报、覆盖、留出验证与独立复核；只接受观测能支持的校准。
- [x] 保存可复现程序/数据来源/结果和研究结论，不修改线上分数或部署。
计划：tasks/plans/2026-10-24-empirical-calibration.md。Jovi无法回忆两次实拍，不再追问，不把模糊回忆作为标签。既有657项测试与108窗口回算只证明工程一致性。

### 2026-10-25 实测研究完成，候选未通过
- 九月四站2880小时/2875实测配对；现规则MWN30正例全未高分捕获（15低分、15暂缓）。
- native整份取样候选九月104高分：8命中、82误报、14未知；原RH族无训练真阳性，不强行拟合。
- 新十月1–10日960小时/958配对，候选配置在分析前冻结；MWN34个≥60分全实测遮挡，21个≥80分同样误报；5正例全漏。校准没有改善，候选拒绝，未上线。
- 独立34例原始METAR/UTC复核0差异；完整计数、源SHA、当地晨晚窗口、物理混杂与未解析云顶风险已保存。原规则仍未获得科学资格。
- 文档：docs/audits/EMPIRICAL_CLOUDSEA_CALIBRATION_20261025.md；逐小时CSV：reports/empirical-calibration-20261024/及october/。

## 2026-10-25 来源与垂直分辨率修复（当前，明确实现/条件发布授权）
- [ ] 实测密集低层来源、原生地形与全球覆盖；保护原始下载和旧报告。
- [ ] 失败回归后最小代码修复；同源模型/epoch与云顶不确定性资格。
- [ ] 开发期配对、冻结候选，十月11–20全新留出验证减少漏报/控制高分误报。
- [ ] 科学及完整工程门槛通过后提交部署和正式网页验证；未通过候选不发布。
计划：tasks/plans/2026-10-25-cloudsea-source-resolution-fix.md。

### 2026-10-26 保守方案接续执行
- [x] Jovi选择方案1；候选晴层要求RH≤75%，源码SHA冻结，保留修复前评分与原报告。
- [x] 核对41天/164帧下载回执，现存留出天气输入154/164；中断进程已结束，缺少10个时次。
- [x] 在读取留出分数前独立复核全部视觉标签，原标签保留；复核后3正例/138负例/23未知。来源164份剖面、1094文件核验通过；实时API等价性仍未证明。
- [x] 补齐10个缺失时次到164/164，按机位+UTC一对一配对；TP0/FP0/低分漏报2/正例暂缓1/评分91，无高分，精确率不可估。旧规则同输入7个高分全误报。
- [x] 冻结源码6项SHA匹配；全仓check110文件/682测试、lint/types/build通过；研究52测试通过；云海浏览器19PASS/17既有设备适用SKIP/0FAIL。59旧报告哈希一致。
- [x] 科学门槛NOT_QUALIFIED，拒绝提交部署该候选；保留源码和全部负结果，不继续调参复用同一留出。

Review：docs/audits/CLOUDSEA_CONSERVATIVE_HOLDOUT_20261026.md及camera-holdout-results-20261026.json。独立计数756指标0差异。初次工程失败和浏览器3处旧契约失败日志均保留；修复测试类型及云顶范围断言后通过，没有新增跳过。ChatGPT原网页会话仍显示旧请求连接中断，未收到本轮远端审核；Hub本次fresh revision连接拒绝，待发草案保留，不自动重试。

### 2026-10-26 工程修复部署（最新授权）
- [x] Jovi在知悉独立留出未通过后，明确授权工程改动/测试完成即可部署。历史科学门槛和负结果原样保留。
- [x] v1.0.28；修复真实上游可选temperature全null误拒绝；685测试、完整Chromium290PASS/134适用SKIP、跨浏览器12PASS、audit0及源码审查通过。
- [x] PR58合并3ae02cd，运行870e2d9精确CI五项成功；旁路预检、一致备份、原卷/回滚保留，双服务同镜像healthy。
- [x] 正式四入口HTTPS200、三HTML哈希匹配；真实54地点108窗口回算0差异，桌面/375px手机UI均分13/峰值15一致；压力35/54及异常降级如实显示。
计划：tasks/plans/2026-10-26-cloudsea-conservative-deployment.md。
交付：docs/CLOUDSEA_ENGINEERING_DELIVERY_20261027.md；科学命中率仍未通过，未改写历史结论。真机/读屏器未验收。Hub连接拒绝，待发记录保留，不自动重试。

### 2026-11-01 云海旧快照完整站点核查
- [x] 核对 PR #61 固定基线、原目录、旧资料与项目计划；范围为云海展示统计及缓存资格。
- [x] 失败优先确认：小时数完整但缺状态、状态矛盾或缺质量标记时，候选会高估完整站点；接口还会标 fresh。
- [x] 以明确的 available 状态和压力质量标记核对完整站点，并让缓存门禁核对修正后的统计；保留旧分数展示。
- [x] 重新运行针对性测试、完整 check、Chromium 及 Firefox/WebKit；保留首次 Chromium 失败、trace 和历史报告。
- [x] 修复提交 d66bcbf01af7a263108115082e9bee35bfcba143 已推送 PR #61；托管 CI 41284585434 五项成功，待 Jovi 审核后决定发布。

当前验证：原样 check 115 文件 / 752 测试通过。首次 Chromium 全套 299 通过 / 134 适用跳过 / 1 失败：移动端来源说明中的暗夜选址链接点击后 URL 未切换；原始 trace 与报告保留。该用例单独运行 1 次及重复 5 次通过，根因仍未证实，完整套件需原样重跑。

复核结果：完整 Chromium 重跑 300 通过 / 134 既有适用跳过；Firefox/WebKit 14 通过；研究回归 52 通过。保留响应只读回放 54 地点、293 个非法值原字段与数值无差异；316 清洁目标剖面时次和 62 受污染时次不等于现场命中率。GitHub TLS 中断后恢复，修复提交已推送；npm audit 重试为 0 漏洞。正式健康接口多次 TLS 握手失败，尚不能核验生产版本。

托管验收：PR #61 的测试合并提交 43ca3a4ad3ff049887ce5d9eed2684d56d83aead 与候选 d66bcbf 的 tree 同为 823d4f2b6f5432d04c6d408edb07070199cd4599；五个任务成功，Chromium 300 通过 / 134 适用跳过。项目管理台 revision 查询连接被拒，未上报，未自动重试。

### 正式站点连接与 v1.0.29 发布前核查
- [x] 核对 PR #61 最新 head、main 与五项托管检查；保留现有工作区数据和报告。
- [ ] 诊断并修复正式站点 HTTPS 与现有 SSH 入口的间歇连接问题；本轮短暂恢复，但根因未证实。
- [x] 原样执行数据源门禁并只读核实 app/worker、生产卷、历史备份与旧回滚镜像；门禁未通过。
- [ ] 全部门禁通过后合并 PR #61，按授权部署并核验正式页面和云海数据。

Review：正式站点短暂恢复后原样门禁退出 1，默认 ICON 的评分字段缺能见度；Best Match 另行单点检查可用，但不能替代默认门禁。现网仍为 v1.0.28 / 870e2d9；app 与 worker healthy、同镜像，app 有 1 次 OOM 重启记录。现有数据卷存在，10 月 29 日备份 gzip 与 SHA256 校验通过，旧回滚镜像存在；本次新的静态一致性备份未创建。云端 VNC 授权验证失败，已停止该入口尝试；SSH 后来恢复。HTTPS 及 SSH 此前间歇关闭，健康端点恢复后连续三次返回 200，但原因尚未证实。项目管理台 revision 查询连接被拒，未生成事件或自动重试。

### Best Match 默认模型与 v1.0.29 发布
- [x] Jovi 明确授权新会话默认天气模型与健康检查改为 Best Match；ICON 仍可选，评分字段门槛不变。
- [x] 复核默认模型调用链、worker、缓存、显式 ICON 及现有测试；补充失败优先回归并做最小修改。
- [x] 运行完整代码、浏览器、来源及镜像门禁；核实组合 PR 的固定 SHA 与 CI。
- [x] 排查正式连接稳定性和内存，创建不覆盖原数据的一致性备份并验证回滚。
- [x] 所有门禁通过后合并 PR #61、部署同一 app/worker 镜像，检查正式页面和云海数据。

候选提交 4cef6d3b9258436e7f577befc84f6426329aab29：本地 check 115 文件/758 测试、Chromium 304/134 既有跳过、Firefox/WebKit 14、研究 52、audit 0；隔离本地及服务器镜像原样来源门禁通过。公网默认路由间歇超时，绑定有线接口后 SSH 与 HTTPS 各连续三次成功；全机曾 OOM，继续监控。服务器一致性备份进行中，CI 最后一项进行中。

Review：PR61 合并 f1dd74a，正式 v1.0.29 运行 4cef6d3，app/worker 同镜像健康且重启0，正式原样来源门禁通过。实时云海 54 地点压力 30完整/24部分，108 窗口严格多数检查无违例；桌面与390px模拟页面对照真实响应通过。备份 81,744,028 字节，SHA256 5c0779e74a0e199668c9c3b28f2970ce97be644e41fb9f0477f5ff1c8642223c；旧镜像与原卷保留。连接通过绑定有线网卡绕开 FlClash，近期全机 OOM 的长期风险仍待观察；实拍命中率未验证。详情 reports/cloudsea-deployment-20261101/v1.0.29-delivery.md。

### 2026-11-01 命中率与服务器稳定性续查
- [x] 核对现网版本、项目记录、工作区现场及保留资料；保留现有未提交文件。
- [ ] 核查独立视觉观测、固定起报预报及使用许可；冻结新开发/留出分割与原评分基线。
- [ ] 实际配对并计算误报、漏报、高分命中、未知与暂缓；仅在独立留出支持同时改善时才发布评分变更。
- [ ] 查明本站内存高峰及连接故障边界，制定并验证不影响其他项目的数据安全修复。
- [ ] 通过原有工程、来源及科学门禁后备份、提交、部署，并复验正式网页和数据；不覆盖原报告。
- [ ] 尝试使用 Codex with ChatGPT 审视完整方案；若现有连接仍被其他项目占用，保留现场并如实记录。

### 2026-11-01 低云预测局限与观测配对加固
- [x] 限定改动：云海低云文案、桌面和移动端证据组件、旧快照显示兼容、对应回归；不改变评分、来源或门槛。
- [x] 观测配对在缺图或无有效哈希时禁止生成正负标签，并对既有三组开发样本重新校验。
- [ ] 完成目标测试、全仓及浏览器门禁，审查提交范围并验证线上显示；保留原始数据和报告。
- [ ] 汇总真实命中率及科学门槛尚未通过的原因，保留未消费的留出集。

### 2026-11-01 六个云海山峰坐标身份修复
- [x] 交叉核对 OpenStreetMap 山峰节点、当地公开资料和 Copernicus 90 m DEM；保存 54 点初筛结果，不将 DEM 当现场测绘。
- [x] 修正已交叉核对的六处山峰坐标；核查评分、天气网格、地图、详情及深链使用同一位置。
- [x] 版本化云海快照，旧坐标生成的天气及评分不得在新坐标下复用；保留旧原始数据和未受影响的资料。
- [ ] 加回归，原样运行项目及浏览器门禁；再做生产来源预检、同输入差异和现场页面验收。
- [ ] 其余 36 个 DEM 大差异只是待验证候选，逐项找权威机位，不按高程差批量替换坐标。

v1.0.31 Review：PR63 合并 03d6952，运行 31fdfbcd；完整检查 762、Chromium 306/134 适用性跳过、Firefox/WebKit 14、CI 五项通过。首次停写阶段回滚，原因未确认，旧服务恢复；隔离验证后带停写前后检查重试成功。一致备份 84,015,535 字节 SHA256 9e704adaca253542c8e868e906964c5c60bbebb6ac84d32a33165c3bfe3b33f2；旧镜像、卷和全部日志保留。正式火烧云282/282，云海地面54/54、压力32完整/22部分；实页低云风险提示及390px模拟通过。真实云海命中率仍未校准，其他机位仍待核验。

### 2026-11-02 免费额度与云海重复请求
- [x] 确认隔离数据源检查返回每日 429，正式服务无已配置付费密钥；保留原样门禁，未切换 IP 或模型。
- [x] 用真实部分覆盖结构复现客户端在 600 ms 后重复请求；仅对全部压力站点已收到、地面完整且部分压力不可用的非旧快照，避免同轮立即重试。
- [x] 保留未收到站点、地面部分失败、网络错误和用户主动刷新时原有重试或恢复行为；增加浏览器回归。
- [x] 共用观星和火烧云相同覆盖范围、相同模型的原始批次；验证跨午夜、最远预报日、并发及 30 分钟新鲜度。
- [ ] 将后台预热配置回归项目既有的三小时默认，保留按需获取与各评分时效；生产设置须随验证后的部署原子更新并可回滚。
- [x] 运行原有本地工程和浏览器门禁：787 项测试、Chromium 316 通过 / 134 适用跳过、Firefox/WebKit 14 通过。
- [ ] 供应商额度恢复后核验精确候选的原样来源门禁、备份、回滚与生产网页；本晚不自动重试或部署。

Review：PR64 最新 `830a18ee0360a2d8951ddcf2313783f24b25cb31` 已推送，最终 GitHub CI 运行中。六点源码和免费减请求已完成本地验证，正式仍为 v1.0.31；上游 Best Match 预检为每日 429，现网天气只读缓存有旧数据，不能宣称新版本已上线或实拍命中率改善。生产 worker 仍为一小时，三小时示例需在来源恢复、部署验证及回滚准备就绪后实际设置。详见 reports/cloudsea-calibration-stability-20261101/development-evidence.md。

### 2026-11-03 v1.0.32 与 v1.0.33 上线
- [x] v1.0.32（PR64，`830a18ee0360…`，合并 `d2e42ede`）部署并核验：六点机位坐标、评分版本 v4、质量 schema、部分覆盖不再整批重复请求；worker 预热改为三小时。
- [x] 接手远端 PR66 时先核 CI 终态：head `49901d71` 的 Chromium 全套为 failure，新增 `tests/e2e/fireglow-window-status.spec.ts` 在 1440px 组 8/8 超时。
- [x] 本地精确复现同一失败，定位为测试选了桌面不存在的搜索框（`.topic-map-search` 仅在 `<1199px` 显示），只改选择路径、断言不减；修正提交 `97080f73`，本地 16 用例通过。
- [x] PR65 补云海两处真实缺陷：部分快照 30 秒内沿用（`degraded-reuse`，标 `stale`）；上游彻底失败且无完整缓存时回退最近部分真实数据（`degraded-stale-on-error`），不再整页"数据不可用"。
- [x] 合并顺序：PR65 → `e287d02`；PR66 → `af3d94646760…`（tree `9766bfe8`）。main 推送 CI `41577462468` 五项全绿（119 文件 / 802 测试，18m33s）。
- [x] 本地同树复核：`npm run check` 119/802；完整离线 Chromium 332 通过 / 134 既有适用性跳过。
- [x] 隔离预检（不挂生产卷）：healthz 1.0.33 + `af3d94646760…`；`/`、`/fireglow`、`/cloudsea` 三页 HTML 与打包件逐字节一致；`check-data-sources` status ok。
- [x] 切换：停写后零写入者→一致性备份 88,117,245 字节 SHA256 `abc8631a1c03d3da4710b71647c4d509ea5c21db5b2c554e2afe3bdc8253362f`→原子换 env→app→数据门禁→worker→公网复核，全程零回滚。
- [x] 现网核验：app/worker 同为镜像 `3240039532d4…`、healthy、重启 0、限额 512/256 MiB；公网 healthz 1.0.33；火烧云 282/282 available 且来源最新 12 秒；云海第二次请求返回 `degraded-reuse` 并标注"未重复请求上游"；火烧云出现 38 个"降水条件排除"窗口并保留真实云量/能见度/降水且评分为 null；桌面 1180px 与 390px 截图无溢出、无 NaN、无页面错误。
- [x] 大明山同机位真机 390px 现网实测：11-03 晚霞精确显示[降水条件排除]，真实云量 100%/100%/2%、降水 0.5mm、能见度 0.7km、时次 17:00 保留，评分保持 null；11-03 朝霞中烧 64 分；11-04 晚霞降水排除（2.1mm）；截图与 JSON 归档。
- [ ] `degraded-stale-on-error` 分支尚未在现网真实失败中观测到（仅测试覆盖）。
- [ ] 供应商每日额度只是被缓解、未根治；云海实际命中率仍未用独立真值校准，分数仍是条件指数不是概率。

### 2026-11-03 下一阶段：云海命中率独立真值校准
- [x] 读取旧会话 `01a0e1d5-75ef-7ca1-aae1-20350351beb4`、AGENTS.md、Obsidian 记录，提炼五大接力信息。
- [x] 建立完整交接方案文档 `docs/audits/CLOUDSEA_CALIBRATION_HANDOFF_20261103.md`，同步更新 `LOCAL_CODEX_HANDOFF.md`。
- [x] 实测数据定标：在 58 个 GRPK 真实相机标签样本上复现并定位粗网格低云为零导致的漏报（20/20 为 0%），建立物理定标的辐射谷雾判据（召回率从 0% 提升至 30%–60%，精确率保持 100%，FP=0）。
- [x] 代码落地与测试覆盖（PR #67，v1.0.34）：
  - 在 `src/lib/cloudsea.ts` 中实现辐射谷雾分支，要求原生地形海拔、高空晴朗、微风、近地高湿、谷底气柱潮湿（$\ge 70\%$）、逆温层顶低于山顶且峰谷落差 $\ge 300\text{m}$。
  - 增加单元测试 `tests/unit/cloudseaRadiationFog.test.ts`（6 项全通）。
  - 保持云层提取不取地下层与逆温层底保留的物理约束分离，全仓 120 文件 / 808 项测试全部通过，72 项 Python 研究自动化测试全部通过。
  - GitHub CI `41671541834` 五项全绿（含 e2e Chromium 全套）；PR #67 合并至 main（`ad8da14`）。
- [x] 生产部署与现网复核（v1.0.34）：
  - 隔离预检（healthz、三页 HTML 哈希、check-data-sources）全通过。
  - 写入者清零后生成一致性备份 88,117,245 字节（SHA256 `8f96ef7a3c741eb857d8b49194350951a3826364223fc47148b763841040a0db`），原子切换 env，app 与 worker 升级至 v1.0.34（镜像 `92f2e4e76cc7…`，重启 0，内存限额 512/256 MiB）。
  - 现网实测：公网 healthz 响应 1.0.34；四个入口 200；轿子雪山等点位正确检出辐射谷雾；桌面与 390px 截图检查无溢出、无错误。

回滚点：镜像 `star-photo-addr:rollback-before-v1034-3477911`（`3240039532d4…`，v1.0.33），`.env` 换回即回退；原卷、历史报告与全部运行日志保留。

回滚点：镜像 `star-photo-addr:rollback-before-v1033-af3d946`（`6e8694b102d9…`，v1.0.32），`.env` 换回即回退；原卷、历史报告与全部运行日志保留。

### 2026-11-07 docs 目录归类整理与远端审查闭环
- [x] 40+ 根级文档按功能迁入 `docs/reference|deployment|acceptance|history|handoff-docs|testing`（git mv 保历史），新增 `docs/ENGINEERING_PLAYBOOK.md`（发布必做步骤 + E-001~E-013 错误记录 + 排障索引），重写 `docs/README.md` 文档地图；本地 `npm run check` 122 文件 / 821 测试通过（`8e7d3bf`）。
- [x] 远端 ChatGPT 审查闭环（会话"审查修改意见"）：R1 两份私有文件撤出跟踪并保留本地副本（递归忽略规则生效）；R2 八份 d→o 批量损坏文档从父提交 `42300de` 原样恢复；R3 全部失效链接修复（旧地图横幅、根 CHANGELOG、DEPLOYMENT、入口路径）；R4 ALIYUN 三处低内存警告移出代码围栏并删除拆断 compose 命令的空行；R5 E-003/E-006/E-007 证据边界修正、E-001~E-013 各编号恰好一次。
- [x] 撤出的私有指南曾进入 `8c49f4f` 公开历史；未发现有效凭据，按审查建议暂不强推重写历史，暴露范围已记录（E-012）。
- [x] `91d0306`：删除 ALIYUN_DEPLOYMENT 三处空行，逐行验证 122-125 / 303-306 / 318-321 命令连续。
- [ ] 等待远端对 `main@91d0306` 的最终 DONE 结论（回执 5 已发送）。
- [x] Jovi 拍板（B 全删）：gpt_plan、superpowers、qa、design-references、artifacts、handoff、openspec 及根级 4 个历史报告已删除，引用行同步清理；engineering-change-log 因 PLAYBOOK 仍在使用待单独拍板；历史 patch 与 docs/evidence 保留。

### 2026-11-07 仓库与本地数据精简（grill-me 逐题拍板后执行）
- [x] Q1 云海校准原始数据保留到校准完成；tmp 构建工件已删 13 个目录（deploy-*/release-*/offline-e2e），释放约 5.9 GB，tmp 余 5.7 GB。
- [x] Q2=B 全删旧文档并清理引用：`ab089e1`（41 文件 -1274 行：gpt_plan/superpowers/qa/design-references/artifacts/handoff/openspec/根级 4 报告 + 9 处引用修复 + 失效 gitignore 规则）；保留 clone-website 技能指令与 docs/research 史实。
- [x] Q3=B engineering-change-log 删 2026-08/09 共 50 个（`aef95d7`），保留 19 个 10 月记录 + 1 个被 `src/data/observingSites/catalog.json:3397` 溯源引用的 2026-09-10-provincial 文件；引用扫描清零。
- [x] Q4=C 其他项目（matelink/medcial_box/matlab/subject-media）Download 数据全部不动；仅删本轮临时截图。
- [x] Q5=A 移除全部 6 个旧 worktree（含 prunable 元数据清理），删除 5 个已合并本地分支；`48f5562` 确认包含于 main。
- [x] 每步门禁：npm run check exit 0（122 文件 / 821 测试）；hub 上报 revision 13、14 两次成功。
- [ ] 远端 ChatGPT 对 docs 阶段的最终 DONE 结论仍卡住（turn 无输出）；恢复后复核对象已是 `aef95d7`。

## 2026-12-02 原站交互精修本地评审

- [x] 以 0815aca 为开发和对照基线，在独立副本保留原四个入口与地图。
- [x] 在原火烧云、今夜观测候选区接入明后日比较与导航反馈。
- [x] 核对分日排名、跨日共同点分差、缺数与并列，构建并运行两版本。
- [x] 用同份离线天气检查桌面与窄屏实际点击，交付对照入口与画面。
- [x] 把视觉决策和阶段进度回写已映射的项目知识库，复核两份笔记。
- [ ] Jovi 完成本地试用并明确同意部署后，再走仓库发布流程。

### 本地评审记录

候选 18570 与原版 18572 使用同一组本地天气和 Natural Earth 底图。已录制桌面、窄屏对照和点开榜首的交互短片。生产模式构建、1007 项单元测试、12 项桌面与移动浏览器回归均已通过。两份知识库笔记已读回核对。管理台拒绝绑定独立克隆，挂起记录位于本地评审包 evidence/hub-pending.json。待 Jovi 试用和决定部署。

## 2026-12-03 四个主入口回到顶部

- [x] 在 Jovi 的 511px 预览确认导航使用底部固定布局。
- [x] 移动四个入口及对应留位，保留原有尺寸、路由和桌面页头。
- [x] 同一候选端口复核顶部命中、页面切换和地图抽屉，并回写本地评审结论。

评审记录：原 511px 视口导航 y≈1197；本地更新后 y=0–56，搜索框 y=60。五种视口逐页回归及移动 34 项、桌面 2 项专项通过，知识库已回读。项目管理台因独立克隆绑定未登记挂起。

## 2026-12-03 本地候选接入真实天气与云海选址

- [x] 核实真实上游、请求覆盖、评分资格与云海来源。
- [x] 切换本地两套前门默认数据通道和重启配置，隔离样本缓存。
- [x] 在日期与地图之间显示可比较的山峰和缺数原因。
- [x] 通过真实浏览器核对来源、两日排行、移动操作和四入口，记录仍缺的数据。
- [x] 回写项目知识库，等待 Jovi 试用确认后再安排部署。

### 本地验收记录

浏览器从候选入口 18570 经原 API 读回 Open-Meteo GFS。12 月 4 日和 5 日晨间分别有 18/54 和 36/54 座山峰可评分。390px 窗口顶部导航 y=0，比较区 y=237，地图从 y=528 开始。1440px 和 390px 均核对了两日来源与排行，点山名进入该日期的明细；两次浏览器记录均无页面脚本异常。火烧云真实朝霞在 12 月 3–5 日分别有 251、253、237 个正分地点。两页项目知识库已写入并读回。独立克隆未获管理台识别，保留真实身份及失败原因。Jovi 本地试用和生产部署分别等待确认。


## 2026-12-03 追踪云海刷新覆盖退化

- [x] 按实际 API 快照逐地点核对 36 → 10 的数据集和批次，确定显示链路。
- [x] 同日期、同模型在覆盖退化时保护较完整且未超保留期的真实快照，明确回退原因和原采集时间。
- [x] 接口回归覆盖首次部分、退化、重启后的留存、上游恢复及过期边界。
- [ ] 由 Jovi 确认本地试用效果后安排后续发布。

### 本地数据记录

12 月 5 日的 26 个掉榜地点都缺晨间地面天气。第一批地面 54/54、压力层完整 48/54，下一批降为地面 18/54、压力层完整 15/54。两套页面都按接口计算出的有效数展示。21:18 的一次真实请求恢复地面 54/54，晨间有效 35/54，傍晚 28/54。继续按 Jovi 的本地试用门槛管理部署。
