# 逐星公开天气手动预览

此命令组从 [Open-Meteo AWS Open Data](https://registry.opendata.aws/open-meteo/) 公开对象按范围读取 GFS。一轮使用相同的已完成起报，取 GFS013 地面和 GFS025 原生地形及 17 层气压。日期按上海时间，输出保留原起报、采集时刻、实际格点、覆盖和缺测。

使用已安装依赖的逐星仓库、已构建的同 SHA standalone 与 Python。Python 依赖为 Python 3.10 以上、omfiles 1.2.0、requests 和 NumPy。备用源脚本由操作者通过命令行手动运行。

1. 运行 node scripts/public-weather/adapter.mjs catalogue 并指定一个新 JSON 输出文件。缓存生成器复用逐星源码中的目录、气压质量门槛和两专题评分器。
2. 运行 python scripts/public-weather/fetch_public_om.py，按顺序传目录 JSON、一个尚不存在的批次文件和两个 --date yyyy-MM-dd。默认试点云海目录最集中的一个 GFS025 网格块。可以用 --tile ROW COLUMN 指定另一个 20 格点区域，各专题须至少有两个目录地点。查看输出的区域、请求数、字节和时间。
3. 运行 node scripts/public-weather/adapter.mjs generate，传真实批次和全新空状态目录。查看状态目录内的 receipt.json。压力异常值逐格标缺并保留证据，部分覆盖保持可见。
4. 运行 node scripts/public-weather/manual-om-preview.mjs，传构建后的 standalone 路径、状态目录、scripts/offline-network-guard.cjs 的绝对路径和候选完整 SHA。默认在 127.0.0.1:18615，也可以额外给局域网私有地址、外端口和内部端口。云海、火烧云的手动预览读已生成的缓存。需要更新本批时重新执行步骤 2、3，再启动一个使用新状态的预览。
5. 至少核对 healthz 的实际 SHA、两日晨晚每组有效重叠地点、页面选择和来源时刻。记录云海完整与部分覆盖各多少。窗数据依旧按项目 30 分钟有效规则处理。使用 HTTP 头 X-Star-Weather-Mode: manual-open-meteo-s3 核对手动预览入口。

[数据许可 CC BY 4.0](https://open-meteo.com/en/license) · [对象格式及发布说明](https://github.com/open-meteo/open-data)
