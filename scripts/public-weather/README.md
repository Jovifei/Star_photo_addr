# 逐星公开天气手动预览

此命令组从 [Open-Meteo AWS Open Data](https://registry.opendata.aws/open-meteo/) 公开对象按范围读取 GFS。一轮使用相同的已完成起报，取 GFS013 地面和 GFS025 原生地形及 17 层气压。日期按上海时间，输出保留原起报、采集时刻、实际格点、覆盖和缺测。

使用已安装依赖的逐星仓库、已构建的同 SHA standalone 与 Python。Python 依赖为 Python 3.10 以上、omfiles 1.2.0、requests 和 NumPy。

1. 运行 node scripts/public-weather/adapter.mjs catalogue 并指定一个新 JSON 输出文件。缓存生成器复用逐星源码中的目录、气压质量门槛和两专题评分器。
2. 运行 python scripts/public-weather/fetch_public_om.py，传目录 JSON、一个尚不存在的批次文件和两个 --date yyyy-MM-dd。默认采云海全目录，火烧云沿用区域样本。--tile ROW COLUMN 可用于两专题区域诊断。查看目录覆盖、请求数、字节和时间。
3. 运行 node scripts/public-weather/adapter.mjs generate，传真实批次和全新空状态目录。查看 receipt.json 与 pressure-quantization.json。源文件编码确证的 100% 量化上界和原生水域标记按供应商语义归一。其余异常继续由原质量规则处理，原始值保存在输入中。
4. 创建允许更新的构建时设置 NEXT_PUBLIC_STARPHOTO_MANUAL_PUBLIC_WEATHER=1。运行 node scripts/public-weather/manual-om-preview.mjs，传构建后的 standalone、生成的状态目录、scripts/offline-network-guard.cjs 的绝对路径和候选完整 SHA。再传局域网私有地址、外端口、内部端口、备用端口、全新隔离写入目录。以 192.168.0.104 18621 18622 18623 为例，绑定前核实本机地址及端口可用。少传最后两个参数会进入原专读模式。
5. 在云海 GFS 页点“更新数据”。显式同源请求启动一批明后日采集，页面显示 14 个压层时次进度。生成后整批核对目录 ID、两日目标时次、地面与 17 层压力实际完整性、同一起报、来源时刻、原始对象 ETag、原生坐标和地形；全部合格才原子更新 active.json 并读回同一批号。失败、跨上海午夜或整批不合格保留上一批。保留活动批与上一个合格批，单批目录不超过 16 MiB，批次目录最多 4 个且合计不超过 64 MiB。重启同一写入目录时校验并读回最近完成的 active.json。其他读请求缓存专读，自动切源保持关闭。该入口限受信任的局域网。
6. 核对 healthz 实际 SHA、两日晨晚评分和共同地点、选点、来源时刻。记录云海完整与部分覆盖。数据沿用原 30 分钟时效。X-Star-Weather-Mode 标记预览入口，X-Star-Weather-Batch 标记已生效批次。

[数据许可 CC BY 4.0](https://open-meteo.com/en/license) · [对象格式及发布说明](https://github.com/open-meteo/open-data)

### 本机夜间目录试用

手机打开「时间与地点筛选」，点「全部 282 点」恢复全目录。B1 到 B4 是单档预设，默认显示 B1 至 B3。评分时间控制地图目录，地点详情沿用所选地点的观测夜。

1. 用上面的 catalogue 命令导出新目录。运行 `python -B scripts/public-weather/fetch_night_om.py <目录.json> <上海观测夜日期> <新的夜间文件.json>`。日期指当晚 20 时，凌晨仍属前夜。整批采集 282 点和 5×6 概览网格，覆盖首夜 20 时至第四夜次晨 05 时共 82 小时。按起报提前最多 15 小时覆盖白天打开的时次。网格限定在采样范围内，目录外的任意坐标可能缺资料。
2. 同批读取 GFS013、GFS025 及 GEFS025。降水概率保留三小时锚点并用有界三次 Hermite 插值，风由水平分量计算，露点用 Magnus 公式，天气代码由云量、降水、能见度与对流条件推导。评分仍调用原站点与逐时评分函数。每个地面文件独立核对起报和有效时间。旧的云海、火烧云收据缺 `surfaceTimeAxis` 时重新采集。
3. 本机试用构建额外设置 `NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT=1`。启动只读预览时将 `STARPHOTO_MANUAL_NIGHT_FILE` 指向刚取得的夜间文件。选择 `/?model=gfs`。核对原始采集时间、源文件身份，切至参考 B1–B4 查全部 282 点、次日凌晨及 +72h。点开末批地点查看原始天气与窗口。原采集时间起 6 小时失效，过期重采新文件，重启试用入口。匿名请求无采集权限。其他模型独立读取，托管构建关闭本机开关。

## 火烧云全目录试验

只在独立目录执行第 2 步，额外传 `--all-fireglow`，与 `--tile` 互斥。试验与默认区域刷新使用不同的输入文件、空状态目录和端口。云海与火烧云共用一份起报和资源预算。每个火烧云点只取低中高云量及降水，不能用页面上的目录行数代替实际覆盖。

第 3 步验证火烧云目录、格点和两日逐时必需值。核对回执中的 `fireglowScope=catalogue`、目录数量及哈希。启动第 4 步预览时省略备用端口和写入目录。只读预览逐站核验来源与时次，快照的 `X-Star-Fireglow-Scope` 为 `catalogue`，批号以 `catalogue-` 开头。默认可写启动会拒绝此试验批。不得据此替换默认区域刷新、托管来源或开启自动切源。

### 隔离全目录手动预览

另建独立构建，显式设置 NEXT_PUBLIC_STARPHOTO_MANUAL_PUBLIC_WEATHER=1 和 NEXT_PUBLIC_STARPHOTO_FULL_FIREGLOW=1。种子沿用 --all-fireglow 取数和 generate。按第 4 步传入两个后端端口和独立刷新目录，在最后追加 --all-fireglow。只绑定经核对的局域网地址，内部服务留在回环，每个目录只允许一个写入实例。不要复用区域状态或托管额度目录。

- /fireglow?model=gfs 与 /cloudsea?model=gfs 默认开明日，显式日期优先。只有点击更新才发送同源 POST，两个主题共享一批，普通读取不取新数据。成功必须通过两日目录、时次、格点、回执及后端快照读回。完整取数不保证存在晨晚评分。
- 以 node --test scripts/public-weather/*.test.mjs、npx vitest run tests/unit/manualPublicWeather.test.ts 复核。必须额外采集真实批、按键并核批号及每个来源。失败保留指针。跨日后旧批停止服务，仍由用户主动刷新同一进程。仅允许同日、校验通过的上一批通过 STARPHOTO_RESTORE_PREVIOUS=1 手动恢复。
- 退出专用进程即可停止这条本地入口，证据单独保留。不要修改线上服务。

## NOAA 原始 GRIB2 手动直证

此工具在本地只读核对已保存的公开批次。不会写入活动指针、启动预览、触发网页刷新或修改评分。只在明确指定的下载目录缓存 [NOAA GFS 开放档案](https://registry.opendata.aws/noaa-gfs-bdp-pds/)，另在全新目录写出 `pressure.csv` 与 `report.json`。复用同仓 `scripts/research/cloudsea_grib_b.py` 的清单规划与消息校验。除既有 Python 依赖外，仅这个命令需要 ecCodes 及 Python 绑定，本次用 2.51.0。不要安装到生产镜像。

用原始数据交接回执取得预期 SHA256 和 UTC 起报，保留原目录和目录清单。不要拿临时下载结果自己的摘要充当预期值。下例为本次固定证据的 PowerShell 离线复核，运行前需选定上述隔离 Python 环境并位于对应工作树。换一个输出目录即可再次复验。

```powershell
$ev = 'E:/AI_Tools/Codex/tmp/star-standby-20261226'
$dl = 'E:/Claude_allow/Download/Codex/star-standby-20261226'
python -B scripts/public-weather/verify_noaa_pressure.py --offline --input "E:/Claude_allow/Download/Codex/star-20261224-0839/run4.json" --input-sha256 649e4790b17cb41fbbd39082ab79edb149799a1a18892810fc84d77f120c10eb --run 2026-12-24T06:00:00Z --catalogue "$ev/catalogue.json" --archive "$dl/noaa" --report "$ev/replay-run4"
python -B scripts/public-weather/verify_noaa_pressure.py --offline --humidity-only --input "$dl/capture-day.json" --input-sha256 a5ca53f7d24ed823dbf7a9703eaebeecbf6c6e12f61b0c81b1d1f6f9eae216a0 --run 2026-12-26T00:00:00Z --catalogue "$ev/catalogue.json" --archive "$dl/noaa" --report "$ev/replay-humidity"
```

- 只有 `scope=catalogue-pressure` 且 `fullPressurePassed=true` 才通过 54 站全量验收。默认要求原始批与目录 54 个站点标识完全相同，17 个不同层、4 个变量、14 个有效时刻共 51,408 行。`passed` 只反映本次指定范围。`--site` 即使列出全部站点也属于选点核对，`--humidity-only` 只核湿度，两者均不得充当全量结果。
- 指定 `--site cs-taizijian` 可只核对该点，默认核对目录所有站。原始资料是全球格点，单点不会减少同一时层的下载量。需要首次在线取证时才移去 `--offline`，使用全新下载目录，一次完整 14 时次约需 703 MB。本地断网复验缺分段时立即失败。
- 固定 GFS 0.25° 同一网格、起报、有效时刻、层和变量。分取主文件与配套 B 文件，1000 hPa 高度独立取段。逐个复核 GRIB2 内部时标、方向与单位。比较位势高度 HGT 原值，保留 gpm 含义，不转换到几何高度。温度用 K 转 ℃。云量、相对湿度超出 0–100 的原始参考值不可用。
- 先检查绝对误差 ≤ 0.5 / scale + 0.0001，再逐项重演 Float32 量化。要求报告中 `passed=true`、`codeMismatches={}`、对应站点每层恰有 56 个结果。仅湿度核查为 725 和 775 hPa 每层 14 个值，不能算作 17 层验收。核对清单及原始分段的摘要、时间、单位与有效值，不接受少行、重复时次或错位。
- 普通托管 API 缺少明确起报时，即便日期和格点吻合，也不允许把外部读数拼进原快照。只使用整批资格检查已过的手动预览，保留供方原值和纠正台账。
