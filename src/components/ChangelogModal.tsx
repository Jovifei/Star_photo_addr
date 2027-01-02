"use client";

import "./deferred-panels.css";

import { useEffect } from "react";
import { X, History, Sparkles, ShieldCheck, Mountain, Layers, CloudSun } from "lucide-react";
import { APP_VERSION_LABEL } from "@/lib/appVersion";

interface ChangelogModalProps {
  open: boolean;
  onClose: () => void;
}

const VERSIONS = [
  {
    version: APP_VERSION_LABEL, date: "2027-01-02", tag: "卫星云层趋势", current: true,
    highlights: [
      { icon: CloudSun, title: "华东 22 个地点的卫星趋势试验", desc: "在云图实况中查看向日葵 9 号连续观测和未来三小时推算。缺资料时仍可查看常规天气。" },
      { icon: Layers, title: "云海、火烧云与夜间预报", desc: "短时预算冲突排队处理。火烧云前台提前续取，夜间多日数据按时刻分别缓存。" },
    ],
  },
  {
    version: "v1.0.35", date: "2026-11-22", tag: "地图图层重试", current: false,
    highlights: [
      { icon: Layers, title: "地图加载成功后再清除提示", desc: "地图重试时保留加载失败提示，替换瓦片成功加载后才清除。原有天气仍可查看。" },
    ],
  },
  {
    version: "v1.0.34", date: "2026-11-04", tag: "云海辐射谷雾定标", current: false,
    highlights: [
      { icon: Mountain, title: "识别局地辐射谷雾云海", desc: "模式低云量低但高空晴朗、微风、近地高湿且低层逆温在山顶下方时，准确识别谷底云海并给出推荐，避免低分漏报。" },
    ],
  },
  {
    version: "v1.0.33", date: "2026-11-03", tag: "云海降级与火烧云状态", current: false,
    highlights: [
      { icon: ShieldCheck, title: "部分数据不再反复重取", desc: "覆盖不全时 30 秒内沿用同一结果并标注较早数据，避免每次打开都重新请求整批天气；手动刷新不受影响。" },
      { icon: CloudSun, title: "限流时仍保留真实数据", desc: "上游完全失败时改用最近一次部分真实数据并标注较早，不再整页显示无数据。" },
      { icon: Layers, title: "火烧云有雨不再当成缺数据", desc: "降水排除、无晨昏窗口与真正数据不足分开显示；有雨时仍给出真实云量、能见度和降水，不补零、不排进评分榜。" },
    ],
  },
  {
    version: "v1.0.32", date: "2026-11-01", tag: "云海机位修正", current: false,
    highlights: [
      { icon: Mountain, title: "修正六个山峰坐标", desc: "天气与云海指数按山峰位置重新获取，旧坐标的数据不再用于当前机位。" },
      { icon: ShieldCheck, title: "减少重复天气请求", desc: "共用覆盖范围一致的天气数据；压力层部分不可用时仍提示并支持手动更新。" },
    ],
  },
  {
    version: "v1.0.31", date: "2026-11-01", tag: "云海预报提示", current: false,
    highlights: [
      { icon: Mountain, title: "说明局地谷雾可能被遗漏", desc: "模式低云偏少时提示结合实况；云海条件指数仍不是发生概率。" },
    ],
  },
  {
    version: "v1.0.30", date: "2026-11-01", tag: "火烧云来源刷新", current: false,
    highlights: [
      { icon: CloudSun, title: "及时刷新火烧云来源", desc: "来源超过有效时限时重新获取；刷新失败仍提示旧数据，不发布不可靠评分。" },
    ],
  },
  {
    version: "v1.0.29", date: "2026-10-28", tag: "天气来源与云海质量", current: false,
    highlights: [
      { icon: ShieldCheck, title: "按地点核对数据状态", desc: "火烧云详情按日期、地点与晨晚窗口显示来源状态；批次降级和三日覆盖不足仍会提醒。" },
      { icon: CloudSun, title: "默认使用最佳匹配天气", desc: "新会话使用 Best Match；仍可选择 ICON，评分字段不足时继续暂缓评分。" },
      { icon: Mountain, title: "逐时核对云海压力层", desc: "异常压力层只影响对应时次；数据不足时保留真实天气并说明覆盖情况。" },
    ],
  },
  {
    version: "v1.0.28", date: "2026-10-26", tag: "云海来源与保守评分", current: false,
    highlights: [
      { icon: Mountain, title: "按原生地形核对云层", desc: "分开记录地面与压力网格海拔，检查山顶附近的有效压力层及云顶范围；层位不清楚时暂缓评分。" },
      { icon: ShieldCheck, title: "收紧云上高分资格", desc: "湿润空气不再直接当作晴空上界，旧评分缓存失效；条件指数仍不代表经过实拍校准的发生概率。" },
    ],
  },
  {
    version: "v1.0.27", date: "2026-10-04", tag: "候选天气失败恢复", current: false,
    highlights: [{ icon: CloudSun, title: "冷却结束后恢复候选天气", desc: "临时失败后按冷却期限补一次普通请求，成功后清除错误；仍失败则停止自动重试，保留缺失和过期说明。" }],
  },
  {
    version: "v1.0.26",
    date: "2026-10-03",
    tag: "跨午夜预报时次恢复",
    current: false,
    highlights: [
      { icon: CloudSun, title: "凌晨保留昨晚的预报时次", desc: "点位预报包含前一天的模型时次，避免凌晨查看今夜窗口时丢失昨晚数据；缺失或过期时仍暂缓评分。" },
    ],
  },
  {
    version: "v1.0.25",
    date: "2026-10-02",
    tag: "紧凑日期工具栏",
    current: false,
    highlights: [
      { icon: Layers, title: "选项按内容宽度排列", desc: "日期、晨晚时段与刷新组成紧凑工具栏，不再把日期按钮拉伸铺满宽屏；保持直接可选。" },
    ],
  },
  {
    version: "v1.0.24",
    date: "2026-10-02",
    tag: "日期与时段直接选择",
    current: false,
    highlights: [
      { icon: CloudSun, title: "顶部直接选择日期和晨晚时段", desc: "火烧云与云海的全部日期、时段选项常驻顶部，点击直接切换，不再先打开调整弹层。" },
      { icon: Layers, title: "手机两行紧凑工具栏", desc: "时段与日期分两行显示，保留统一导航和触摸尺寸，工具栏正常占位，不覆盖地图。" },
    ],
  },
  {
    version: "v1.0.23",
    date: "2026-10-01",
    tag: "候选天气数据与评分",
    current: false,
    highlights: [
      {
        icon: CloudSun,
        title: "评分暂缓时仍保留原始天气",
        desc: "候选卡片和星空窗口表显示有效云量、降水、风速、源时间与缺失字段；缺项时继续不发布评分。",
      },
      {
        icon: Layers,
        title: "候选天气一次批量读取",
        desc: "候选评分默认采用最佳匹配点位预报，与地图栅格模型分开标识，多个候选点共用一批天气请求。",
      },
    ],
  },
  {
    version: "v1.0.22",
    date: "2026-09-27",
    tag: "手机首屏稳定性",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "跨日期打开无水合错误",
        desc: "首页与暗夜选址以一致的首屏时钟加载，再更新到当前日期和时次。",
      },
      {
        icon: Layers,
        title: "手机面板首屏稳定",
        desc: "响应式导航和侧栏在加载时保持一致，手机与桌面的地图控件照常可用。",
      },
    ],
  },
  {
    version: "v1.0.21",
    date: "2026-09-27",
    tag: "手机地图主页与底部数据面板",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "地图手势默认可用",
        desc: "手机上单指拖动地图、双指缩放、点空白位置选择坐标；缩放按钮仍可使用。",
      },
      {
        icon: CloudSun,
        title: "四个入口共享三态数据面板",
        desc: "收起时保留地点与条件结论，展开后阅读关键参数和逐小时证据，完整态列出详情与来源。",
      },
      {
        icon: Mountain,
        title: "手机和平板布局分开适配",
        desc: "竖屏用底部面板，短横屏和平板横向屏用地图加侧栏；火烧云与云海空白点位会标出附近目录地点。",
      },
    ],
  },
  {
    version: "v1.0.20",
    date: "2026-09-24",
    tag: "短高宽屏仪表盘密度",
    current: false,
    highlights: [
      { icon: Layers, title: "短高屏控制区更紧凑", desc: "云海和火烧云的导航、日期与阶段控制为地图留出更多首屏高度。" },
      { icon: CloudSun, title: "日期与选中状态更清楚", desc: "今日、明日、后日和三日范围保留日期/周几，当前选项用紧凑下划线强调。" },
      { icon: Mountain, title: "紧凑但保留可操作性", desc: "控制点击目标保持 48px、文字不低于 13px，并覆盖键盘焦点与页面溢出回归。" },
    ],
  },
  {
    version: "v1.0.19",
    date: "2026-09-23",
    tag: "移动端与数据完整性",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "手机与平板内容流更清晰",
        desc: "详情与地图手势按设备视口工作；纵向滚动、地图重试和抽屉焦点行为分别验证。",
      },
      {
        icon: CloudSun,
        title: "预测数据缺失会明确降级",
        desc: "云海地面/压力覆盖、火烧云日期与晨昏时段分别检查；未知数据不再伪装成完整排行。",
      },
      {
        icon: Mountain,
        title: "海拔未知不再显示 0m",
        desc: "缺失或空白海拔保持待核验；有明确来源的海平面 0m 仍会如实保留。",
      },
    ],
  },
  {
    version: "v1.0.18",
    date: "2026-09-14",
    tag: "跨午夜验证稳定性",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "凌晨仍覆盖完整观测夜",
        desc: "00:00–05:00 的验证预报以正在进行的前一晚为起点，保留 20:00–05:00 的完整评分窗口。",
      },
      {
        icon: CloudSun,
        title: "验证夹具不改生产口径",
        desc: "本次只修正 E2E 合成数据的日期边界，生产评分、天气来源和完整性门槛保持不变。",
      },
    ],
  },
  {
    version: "v1.0.17",
    date: "2026-09-13",
    tag: "时间轴数据质量标签纠正",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "缺失预报显示数据不足",
        desc: "天气源不可用时，时间轴不会再把“暂无有效预报”同时标成“数据质量：可用”；stale/降级仍禁止推荐。",
      },
      {
        icon: CloudSun,
        title: "来源、时间、质量一致",
        desc: "当原始抓取时间未提供或请求返回错误时，页面明确保留缺失状态，不用客户端时间或默认值伪造新鲜度。",
      },
      {
        icon: Layers,
        title: "新增真实浏览器回归",
        desc: "覆盖 HTTP 502 无有效预报场景，确保首屏时间轴和数据卡的质量标签与实际输入一致。",
      },
    ],
  },
  {
    version: "v1.0.16",
    date: "2026-09-13",
    tag: "Worker stale 语义纠正",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "HTTP 200 也会核验 stale",
        desc: "worker 同时检查快照 stale、完整性版本和原始抓取时间；过期或身份不完整的响应明确记录为数据过期，不再误报 fresh。",
      },
      {
        icon: CloudSun,
        title: "限流后停止专题预热",
        desc: "观测快照不可用时跳过火烧云预热并延长退避，避免 Open-Meteo 429 后继续制造请求压力。",
      },
      {
        icon: Layers,
        title: "缺少源时间直接不足",
        desc: "没有有效 sourceFetchedAt 时不写空字符串，快照保持 fail-closed，页面显示数据不足而不是伪造更新时间。",
      },
    ],
  },
  {
    version: "v1.0.15",
    date: "2026-09-13",
    tag: "观星数据完整性 P0 修复",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "过期高分不再进入推荐",
        desc: "缺少完整身份、stale、超龄、未来时间或批次结构不一致的天气与观测快照统一显示数据过期/不足，不再把旧 94 分当作当前建议。",
      },
      {
        icon: CloudSun,
        title: "地图、候选、详情评分同源",
        desc: "同一地点、模型和时次使用共享小时评分；总云与低/中/高云采用保守输入，并明确当前时次分、整晚窗口分和数据不足原因。",
      },
      {
        icon: Layers,
        title: "请求与来源身份可复核",
        desc: "按地点/模型共享请求并限制并发，尊重 429 冷却；页面展示模型、网格坐标、海拔来源、原始抓取时间和 stale/缺失字段。",
      },
    ],
  },
  {
    version: "v1.0.14",
    date: "2026-09-10",
    tag: "省级网红观星地点扩充",
    current: false,
    highlights: [
      {
        icon: Mountain,
        title: "目录扩展到 282 个省级候选",
        desc: "按公开观星指南、政府/文旅资料和地图 POI 交叉核对，新增山地、海岸、草原、营地和高原摄影点，补入天津蓟州九山顶后覆盖 31 个省级行政区。",
      },
      {
        icon: CloudSun,
        title: "首页精选与视野候选更充足",
        desc: "默认精选从 11 个扩展为 17 个，当前视野候选上限从 12 个调整为 20 个；用户已经保存的自定义候选保持不变。",
      },
      {
        icon: ShieldCheck,
        title: "资料边界与安全提示同步",
        desc: "新增点位的 Bortle 只作目录参考，坐标可能是景区范围近似点；夜间开放、票务、保护区、防火、海况和道路条件仍需出发前核验。",
      },
    ],
  },
  {
    version: "v1.0.13",
    date: "2026-09-10",
    tag: "本地点位搜索修复",
    current: false,
    highlights: [
      {
        icon: Mountain,
        title: "太子尖等网红机位可直接搜索",
        desc: "搜索优先匹配本地观星点位目录；即使远端地理编码没有山峰结果，也能显示临安太子尖等已收录地点。",
      },
      {
        icon: CloudSun,
        title: "城市搜索继续使用远端地理编码",
        desc: "本地目录没有命中时继续查询 Open-Meteo，全球城市与目录机位共用同一个搜索入口。",
      },
      {
        icon: ShieldCheck,
        title: "搜索结果回归测试",
        desc: "补充 API、单元和桌面/移动浏览器回归，保证本地点位命中、远端空结果和异常边界都有明确行为。",
      },
    ],
  },
  {
    version: "v1.0.12",
    date: "2026-09-10",
    tag: "统一评分筛选与默认图层",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "B1–B4 与评分门槛联动",
        desc: "B1 极暗 ≥85、B2 自然暗夜 ≥70、B3 乡村夜空 ≥55、B4 乡村/郊区过渡 ≥50，点击档位会同步推荐门槛。",
      },
      {
        icon: CloudSun,
        title: "统一顶部顺序",
        desc: "评分时间 → 暗空参考 → 推荐门槛 → 仅显示推荐地点；四组控件统一边框高度，桌面端紧凑同排。",
      },
      {
        icon: ShieldCheck,
        title: "专题排行分数筛选",
        desc: "火烧云和云海排行增加 0–100 分滑块，只显示 score ≥ 门槛的地点；主页默认云量预报 + 光污染参考，实况需主动选择。",
      },
    ],
  },
  {
    version: "v1.0.11",
    date: "2026-09-09",
    tag: "顶部直接筛选控件",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "B1–B4 直接筛选",
        desc: "顶部状态栏直接显示 B1 极暗、B2 自然暗夜、B3 乡村夜空、B4 乡村/郊区过渡，点击即可筛选目录点位。",
      },
      {
        icon: CloudSun,
        title: "评分时间滑块",
        desc: "评分时间滑块直接位于顶部，调整后地图点位评分跟随同一预报时次。",
      },
      {
        icon: ShieldCheck,
        title: "推荐门槛保持可见",
        desc: "推荐分数门槛滑块与“仅显示达到推荐门槛的地点”开关同处顶部；移除命令栏里的大面板。",
      },
    ],
  },
  {
    version: "v1.0.10",
    date: "2026-09-09",
    tag: "命令栏评分设置",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "评分设置前置",
        desc: "在“我的位置”后的命令栏增加“评分设置”折叠入口，进入页面即可打开完整评分筛选。",
      },
      {
        icon: CloudSun,
        title: "门槛与时次可调",
        desc: "顶部设置复用推荐门槛滑块、评分时次滑窗和当前显示/达标数量，保持地图评分同一时次。",
      },
      {
        icon: ShieldCheck,
        title: "四档筛选完整保留",
        desc: "85–100、70–84、55–69、0–54 四档复选框在展开面板中保持可用，并沿用原有偏好与无障碍语义。",
      },
    ],
  },
  {
    version: "v1.0.9",
    date: "2026-09-09",
    tag: "推荐地点筛选入口",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "首屏推荐地点筛选",
        desc: "将“仅显示达到推荐门槛的地点”放到顶部命令栏，紧跟“我的位置”，进入页面即可切换地图点位。",
      },
      {
        icon: CloudSun,
        title: "评分过滤保持一致",
        desc: "开关继续沿用右侧推荐门槛、评分档位与当前时次，立即同步地图 marker、显示数量和视口推荐。",
      },
      {
        icon: ShieldCheck,
        title: "偏好持久化与窄屏适配",
        desc: "保留现有 LocalStorage 偏好与无障碍复选框语义，并为手机命令栏增加换行布局，避免横向溢出。",
      },
    ],
  },
  {
    version: "v1.0.8",
    date: "2026-09-09",
    tag: "热门摄影地点扩展",
    current: false,
    highlights: [
      {
        icon: Mountain,
        title: "舟山海岛机位扩展",
        desc: "新增朱家尖大青山猫跳、东极岛庙子湖、枸杞岛山海奇观、嵊山岛东崖绝壁与花鸟岛前坑顶 5 个海岛摄影候选。",
      },
      {
        icon: CloudSun,
        title: "银河与晚霞边界",
        desc: "按公开观星、文旅与地图 POI 资料记录银河、日出、日落和海岸构图方向；不把目录 Bortle 当作现场暗空测量。",
      },
      {
        icon: Layers,
        title: "默认精选更实用",
        desc: "首页默认候选从 10 个扩展为 11 个，加入大青山猫跳并保留候选加入空间；保留用户 LocalStorage 候选。",
      },
      {
        icon: ShieldCheck,
        title: "海岛出行边界",
        desc: "候选说明补充船期、海况、潮汐、夜间开放、清场、灯光和绝壁/步道风险，出发前需核对景区与客运公告。",
      },
    ],
  },
  {
    version: "v1.0.7",
    date: "2026-09-09",
    tag: "舟山海岛机位扩展",
    current: false,
    highlights: [
      {
        icon: Mountain,
        title: "云海点位扩展",
        desc: "CloudSea 新增 10 个有公开景区资料支持的山顶、梯田与云海观景点，压力层接口仍按同一契约计算。",
      },
      {
        icon: CloudSun,
        title: "晚霞与星空选址扩展",
        desc: "补充东山岛、霞浦东壁、涠洲岛、东极岛、四姑娘山、元阳与景迈山等热门摄影候选。",
      },
      {
        icon: Layers,
        title: "默认精选更实用",
        desc: "首页默认候选从 4 个扩展为 10 个，保留用户 LocalStorage 候选，不把目录 Bortle 当作实时测量。",
      },
      {
        icon: ShieldCheck,
        title: "夜间时次选择稳定",
        desc: "矩阵选中评分窗口之前但属于当前夜间的时次时，不再被当前小时自动回弹。",
      },
      {
        icon: ShieldCheck,
        title: "生产依赖已加固",
        desc: "升级 Next.js、sharp 与传递依赖，生产依赖审计不再报告高风险漏洞。",
      },
    ],
  },
  {
    version: "v1.0.6",
    date: "2026-09-08",
    tag: "生产验收一致性 Hotfix",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "版本来源统一",
        desc: "顶栏、健康接口和版本记录统一读取 package.json 的唯一版本源。",
      },
      {
        icon: CloudSun,
        title: "无数据语义收口",
        desc: "CloudSea 与 Fireglow 的无数据点位使用独立 muted 状态，不再视觉上冒充最低条件等级。",
      },
      {
        icon: Layers,
        title: "边界请求 fail-closed",
        desc: "移除不可靠的 DataV 自动行政边界 fallback，并同步生产数据源与 CloudSea pressure-level 文档。",
      },
    ],
  },
  {
    version: "v1.0.5",
    date: "2026-09-06",
    tag: "发布完整性与数据真实性修复",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "数据真实性优先",
        desc: "删除云海人工天气兜底，修复 AIFS 模型映射、跨地点天气缓存借用和火烧云快照年龄；关键数据缺失时明确降级。",
      },
      {
        icon: CloudSun,
        title: "云海条件指数 Beta",
        desc: "使用真实 Open-Meteo 相对湿度，将未校准的概率语义降级为条件指数；云底与云顶来自 pressure-level model profile，并明确标注为模式推导。",
      },
      {
        icon: Layers,
        title: "发布门禁恢复",
        desc: "更新高风险传递依赖并恢复生产依赖审计，补齐云海、火烧云与缓存来源的回归测试。",
      },
    ],
  },
  {
    version: "v1.0.4",
    date: "2026-09-06",
    tag: "统一工作台契约与版本追踪修复",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "统一工作台回归契约",
        desc: "E2E 覆盖已迁移到当前「地点详情 / 图层与偏好」检查器、移动端地图工具抽屉、Planner 兼容跳转与暗夜选址 B1–B4 筛选条。",
      },
      {
        icon: ShieldCheck,
        title: "版本与部署状态可追溯",
        desc: "健康接口在生产环境直接读取应用包版本，顶栏版本徽标、锁文件和部署构建版本保持一致。",
      },
      {
        icon: CloudSun,
        title: "降级与重试回归稳定",
        desc: "天气 HTTP 429 的故障注入按目标地点隔离，并验证人工重试后恢复真实逐小时数据。",
      },
    ],
  },
  {
    version: "v1.0.3",
    date: "2026-09-06",
    tag: "火烧云与云海专属摄影地点详情舱",
    current: false,
    highlights: [
      {
        icon: Sparkles,
        title: "高山剖面标尺图与暮光全光谱色轴",
        desc: "彻底告别纯文字罗列！云海详情舱内置「山峰峰顶 vs 预估云顶/云底」立体剖面示意图与落差引线；火烧云详情舱配备金色时刻/蓝色时刻横向光谱色谱时间轴，直观锁定最佳摄影窗口。",
      },
      {
        icon: Mountain,
        title: "360° 罗盘微仪表盘与成海指示条",
        desc: "独家内置 SVG 动态罗经微仪表盘，精准旋转指向日出/日落实地地平方位角；集成水汽充沛度、层位落差度与风力聚海度三维微指示条，一眼洞悉成海气象条件。",
      },
      {
        icon: Layers,
        title: "便当盒（Bento Grid）摄影速查方案",
        desc: "重构实拍机位长文为模块化速查卡片：推荐机位胶囊、广角/长焦镜头搭配、GND/ND滤镜参数、最佳窗口与撤机时机提醒，告别阅读负担。",
      },
    ],
  },
  {
    version: "v1.0.2",
    date: "2026-09-05",
    tag: "观星计划全景整合与导航精简",
    current: false,
    highlights: [
      {
        icon: Sparkles,
        title: "精简顶栏导航为 4 大核心支柱",
        desc: "彻底剔除功能重合的「观星计划」独立栏目，精简导航为「今夜观测 | 暗夜选址 | 火烧云 | 云海」，访问 /planner 自动平滑重定向至主工作台。",
      },
      {
        icon: CloudSun,
        title: "逐小时天气与云量走势图",
        desc: "地点详情舱集成高分辨率走势图，直观展现总云量、低云、降水概率与阵风走势，并提供快捷时次切换芯片。",
      },
      {
        icon: Layers,
        title: "日月与银河核心高度轨迹图",
        desc: "可视化呈现整夜太阳、月亮与银河中心的高度角轨迹曲线，精确掌握暗夜窗口与天体升落时刻。",
      },
      {
        icon: Mountain,
        title: "高山低云垂直剖面与海拔层位分析",
        desc: "联动高空气压层推导各高度云层厚度，自动研判站点与云层的“云上/云中/云下”层位关系，精准辅助高山云海与星空选址。",
      },
      {
        icon: ShieldCheck,
        title: "地图悬浮开关纯化与开屏默认治理",
        desc: "彻底移除地图中央多余的「星空/云海」切换药丸，仅保留「云图/光污染」；进入「今夜观测」默认恒定为星空云量图层，进入「暗夜选址」恒定呈现光污染底图，杜绝状态串扰。",
      },
    ],
  },
  {
    version: "v1.0.1",
    date: "2026-09-05",
    tag: "候选7天排行与详情舱",
    current: false,
    highlights: [
      {
        icon: Sparkles,
        title: "候选地点 · 7天分数动态排行榜",
        desc: "左侧边栏升级为 7 天卡片式动态排行榜，支持顶部横向切换各夜次并自动降序重排，展示金银铜名次徽章、天气指标与 7 天微缩胶囊条。",
      },
      {
        icon: ShieldCheck,
        title: "右侧设置面板去重与纯化",
        desc: "彻底移除右侧设置面板中重复的云图/光污染与星空/云海悬浮开关，纯化为「地点详情舱」与「图层与偏好」两大专业面板。",
      },
      {
        icon: Mountain,
        title: "地点详情舱与逐小时气象矩阵",
        desc: "点击地图或搜索任一地点，右侧集中呈现最佳连续可用窗口、月相照度、暗夜时长、银河最高高度角与逐小时气象详情。",
      },
      {
        icon: Layers,
        title: "一键加入候选与双向联动闭环",
        desc: "右侧提供显眼的「+ 加入候选对比」主按钮，一键收纳地点至左侧 7 天排行榜参与综合排序，支持本地持久化保存。",
      },
    ],
  },
  {
    version: "v1.0.0",
    date: "2026-09-05",
    tag: "里程碑正式版",
    current: false,
    highlights: [
      {
        icon: Sparkles,
        title: "深空双倒角悬浮舱体统一",
        desc: "火烧云与云海工作台全面统一对齐为「深空观测站·双倒角悬浮舱体」设计规范（四周留白、14px 倒角微青微光边框、柔和环境光阴影）。",
      },
      {
        icon: ShieldCheck,
        title: "快照装甲保护与抗限流雪崩",
        desc: "服务端引入快照覆盖防劣化校验，上游 429 时坚决保护离线有效快照；前端移除自动静默重刷，彻底消除全站数据变灰。",
      },
      {
        icon: Mountain,
        title: "名山海拔推导与近邻气象保底",
        desc: "内置太子尖(1557m)、牵牛岗(1490m)、天荒坪(980m)、牛背山(3660m)等高程词典与 120km 空间近邻容灾，修复海拔0m与429报错。",
      },
      {
        icon: Layers,
        title: "星空窗口表格粘性固定",
        desc: "表格首列地点名 Sticky 粘性固定，横向滚屏绝不裁切地名，无数据点位优雅保底显示。",
      },
      {
        icon: CloudSun,
        title: "UI 重叠与裁切修复",
        desc: "解除地图顶部药丸工具栏与提示横幅空间重叠，修复云海图例左侧文字裁切，移除多余暗框。",
      },
    ],
  },
  {
    version: "v0.3.1",
    date: "2026-08-30",
    tag: "观测评分系统",
    current: false,
    highlights: [
      {
        icon: Layers,
        title: "242处核心景点气象预报",
        desc: "集成全国星空胜地与暗夜公园逐小时气象与多模式评分预测。",
      },
      {
        icon: Sparkles,
        title: "云海局地光晕模型",
        desc: "优化云海概率余弦衰减光晕，消除平原大色块。",
      },
    ],
  },
  {
    version: "v0.2.0",
    date: "2026-08-20",
    tag: "暗夜与光污染",
    current: false,
    highlights: [
      {
        icon: ShieldCheck,
        title: "波特尔与天顶亮度模型",
        desc: "引入 MPSAS 与 Bortle 等级先验推算模型，支持夜光环境评估。",
      },
    ],
  },
  {
    version: "v0.1.0",
    date: "2026-08-10",
    tag: "初始原型构建",
    current: false,
    highlights: [
      {
        icon: Sparkles,
        title: "星空观测规划器立项",
        desc: "搭建 Next.js 全栈框架与 Leaflet 专业天文观测底图交互底座。",
      },
    ],
  },
];

export default function ChangelogModal({ open, onClose }: ChangelogModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="changelog-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="changelog-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="changelog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="changelog-modal-header">
          <div className="changelog-modal-title-wrap">
            <History size={18} className="changelog-icon" aria-hidden="true" />
            <div>
              <h2 id="changelog-title" className="changelog-modal-title">版本更新记录</h2>
              <span className="changelog-modal-sub">Star Weather Planner 版本历程与演进日志</span>
            </div>
          </div>
          <button
            type="button"
            className="changelog-modal-close"
            onClick={onClose}
            aria-label="关闭更新日志"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="changelog-modal-body">
          {VERSIONS.map((item) => (
            <section key={item.version} className={`changelog-release${item.current ? " is-current" : ""}`}>
              <div className="changelog-release-head">
                <div className="changelog-release-badge">
                  <span className="changelog-version-num">{item.version}</span>
                  {item.current && <span className="changelog-current-pill">当前版本</span>}
                  <span className="changelog-tag-pill">{item.tag}</span>
                </div>
                <time className="changelog-date">{item.date}</time>
              </div>

              <div className="changelog-highlights">
                {item.highlights.map((h, idx) => {
                  const IconComp = h.icon;
                  return (
                    <div key={idx} className="changelog-item">
                      <div className="changelog-item-icon">
                        <IconComp size={14} aria-hidden="true" />
                      </div>
                      <div className="changelog-item-text">
                        <strong>{h.title}</strong>
                        <p>{h.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <div className="changelog-modal-footer">
          <span>详细日志见本地 <code>CHANGELOG.md</code> 文档</span>
          <button type="button" className="changelog-btn-ok" onClick={onClose}>
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}
