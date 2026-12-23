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

## 火烧云全目录试验

只在独立目录执行第 2 步，额外传 `--all-fireglow`，与 `--tile` 互斥。试验与默认区域刷新使用不同的输入文件、空状态目录和端口。云海与火烧云共用一份起报和资源预算。每个火烧云点只取低中高云量及降水，不能用页面上的目录行数代替实际覆盖。

第 3 步验证火烧云目录、格点和两日逐时必需值。核对回执中的 `fireglowScope=catalogue`、目录数量及哈希。启动第 4 步预览时省略备用端口和写入目录。只读预览逐站核验来源与时次，快照的 `X-Star-Fireglow-Scope` 为 `catalogue`，批号以 `catalogue-` 开头。可写启动会拒绝此试验批。不得据此替换默认区域刷新、托管来源或开启自动切源。
