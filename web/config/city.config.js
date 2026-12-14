/* 像素小城 · 城市配置
 *
 * 这是画面和“世界”之间的第二个接口（第一个是 data/ 里的 town-feed/1 数据）。
 * 世界改了（加公司、改名、换行业、加职业），在这里改，不用动 js/ 里的代码：
 *   - orgs        哪个机构住哪块地、用什么楼（键 = feed 里 orgs 的 id）
 *   - guessStyle  feed 里出现了这里没写的公司：按名字里的关键词挑楼型，放进 spareLots 里下一块空地
 *   - jobs        居民的职业 → 白天去哪（feed 里 people.job）
 *   - acts        经营动作 → 画面效果（feed 里 think.act / think.tool）
 *   - looks       人物分组 → 衣服颜色（feed 里 people.group）
 * 坐标单位都是“格”。地图 60×60，x 往右下、y 往左下；x+y 越大越靠近镜头。
 */
window.CITY_CONFIG = {
  seed: 20261208,
  map: { w: 60, h: 60 },

  // ---------- 地形 ----------
  water: [
    { x: 14, y: 0, w: 3, h: 60 },        // 清峦河
    { x: 10, y: 0, w: 7, h: 4 },         // 上游水库
  ],
  roads: [                               // 都是 2 格宽；压在水上的自动画成桥
    { x: 18, y: 0, w: 2, h: 60 }, { x: 30, y: 0, w: 2, h: 60 }, { x: 42, y: 0, w: 2, h: 60 }, { x: 54, y: 0, w: 2, h: 60 },
    { x: 18, y: 10, w: 42, h: 2 }, { x: 0, y: 22, w: 60, h: 2 }, { x: 18, y: 34, w: 42, h: 2 }, { x: 0, y: 46, w: 60, h: 2 },
    { x: 6, y: 10, w: 2, h: 50 }, { x: 0, y: 34, w: 14, h: 2 },
  ],
  hills: [                               // 背后的山（z 是高度，像素）
    { x: 0, y: 0, w: 6, h: 9, z: 46, rock: true }, { x: 0, y: 0, w: 4, h: 5, z: 78, rock: true },
    { x: 6, y: 0, w: 4, h: 4, z: 30 }, { x: 0, y: 0, w: 2, h: 3, z: 104, rock: true, snow: true },
    { x: 8, y: 0, w: 2, h: 2, z: 52, rock: true },
  ],
  plazas: [                              // 铺装广场（不是人行道也不是草地）
    { x: 33, y: 29, w: 8, h: 4 }, { x: 25, y: 29, w: 4, h: 4 }, { x: 45, y: 28, w: 4, h: 5 },
  ],
  parks: [{ x: 33, y: 37, w: 8, h: 8, pond: { x: 35, y: 39, w: 3, h: 3 } }],
  fields: [{ x: 0, y: 49, w: 5, h: 11, crop: 'sorghum' }, { x: 9, y: 54, w: 5, h: 6, crop: 'sorghum' }],

  // ---------- 机构住哪 ----------
  // style 是楼型（见 js/art.js 的 BUILDERS）。h 是楼高（像素），不写用楼型默认。
  orgs: {
    'digital-company': { lot: { x: 33, y: 25, w: 4, h: 4 }, style: 'tower-ai', h: 196 },
    'north':           { lot: { x: 21, y: 25, w: 4, h: 4 }, style: 'tower-bank', h: 128 },
    'mfg-tech':        { lot: { x: 45, y: 25, w: 3, h: 3 }, style: 'tower-tech', h: 150,
                         extras: [{ lot: { x: 45, y: 13, w: 8, h: 7 }, style: 'fab' }] },
    'exchange':        { lot: { x: 35, y: 29, w: 6, h: 3 }, style: 'exchange' },
    'fund':            { lot: { x: 26, y: 25, w: 3, h: 3 }, style: 'tower-fund', h: 112 },
    'hydro':           { lot: { x: 9, y: 5, w: 4, h: 4 }, style: 'hydro',
                         extras: [{ lot: { x: 13, y: 3, w: 4, h: 2 }, style: 'dam' }] },
    'resources':       { lot: { x: 0, y: 12, w: 5, h: 8 }, style: 'mine' },
    'aged-company':    { lot: { x: 0, y: 25, w: 5, h: 8 }, style: 'distillery',
                         extras: [{ lot: { x: 9, y: 25, w: 5, h: 8 }, style: 'jar-yard' }] },
    'mfg-versa':       { lot: { x: 33, y: 13, w: 8, h: 8 }, style: 'factory-pharma' },
    'pharma':          { lot: { x: 34, y: 2, w: 6, h: 5 }, style: 'lab' },
    'mfg-struct':      { lot: { x: 45, y: 1, w: 8, h: 7 }, style: 'factory-battery' },
    'eng-a':           { lot: { x: 21, y: 1, w: 8, h: 8 }, style: 'depot',
                         extras: [{ lot: { x: 45, y: 50, w: 5, h: 5 }, style: 'construction' }] },
    'market':          { lot: { x: 21, y: 13, w: 8, h: 8 }, style: 'market' },
    // 媒体、机构类的 org 很多、每家人少：都住进传媒大厦 / 写字楼
    '@media':          { lot: { x: 49, y: 29, w: 4, h: 3 }, style: 'media' },
    '@agency':         { lot: { x: 57, y: 13, w: 3, h: 4 }, style: 'office', h: 70 },
    '@customer':       { same: '@agency' },
  },
  // 公共场所（居民白天去的地方）
  places: {
    school:  { lot: { x: 21, y: 50, w: 6, h: 4 }, style: 'school', name: '镇小学' },
    clinic:  { lot: { x: 33, y: 50, w: 4, h: 3 }, style: 'clinic', name: '社区医院' },
    office:  { same: '@agency', name: '综合写字楼' },
    park:    { park: 0, name: '中央公园' },
    library: { lot: { x: 21, y: 55, w: 3, h: 3 }, style: 'library', name: '图书馆' },
  },
  // feed 里出现了上面没写的公司：放进这些空地（和住宅区重叠没关系，先放公司，住宅避开）
  spareLots: [{ x: 57, y: 1, w: 3, h: 4 }, { x: 57, y: 18, w: 3, h: 3 }, { x: 21, y: 37, w: 4, h: 4 }, { x: 45, y: 37, w: 4, h: 4 }],
  guessStyle: [
    [/数智|智能|AI|云/, 'tower-ai'], [/银行/, 'tower-bank'], [/光联|芯|科技|电子/, 'tower-tech'],
    [/医药|药/, 'factory-pharma'], [/水电|电力/, 'hydro'], [/资源|矿|煤/, 'mine'], [/酒/, 'distillery'],
    [/工程|建/, 'depot'], [/能源|储能|新材|制造/, 'factory-battery'], [/.*/, 'office'],
  ],

  // ---------- 住宅区（自动排楼） ----------
  residential: [
    { x: 57, y: 25, w: 3, h: 8, kind: 'tower' },
    { x: 21, y: 37, w: 8, h: 8, kind: 'slab' }, { x: 45, y: 37, w: 8, h: 8, kind: 'mixed' },
    { x: 57, y: 37, w: 3, h: 8, kind: 'tower' }, { x: 25, y: 55, w: 4, h: 5, kind: 'slab' },
    { x: 37, y: 50, w: 4, h: 10, kind: 'slab' }, { x: 33, y: 54, w: 4, h: 6, kind: 'slab' },
    { x: 50, y: 49, w: 3, h: 11, kind: 'tower' }, { x: 45, y: 56, w: 5, h: 4, kind: 'slab' },
    { x: 57, y: 49, w: 3, h: 11, kind: 'tower' }, { x: 21, y: 30, w: 4, h: 3, kind: 'slab' },
    { x: 9, y: 37, w: 5, h: 8, kind: 'villa' }, { x: 0, y: 37, w: 5, h: 8, kind: 'villa' },
    { x: 9, y: 49, w: 5, h: 4, kind: 'villa' },
  ],
  // 谁住哪类房子（按分组）。没写的分组住普通住宅。
  homes: { director: 'villa', fund: 'tower', manager: 'tower', official: 'tower', investor: 'any' },

  // ---------- 职业 → 白天去哪 ----------
  // place: 公共场所名 / '@employer'（雇主的楼）/ 'roam'（走街串户）/ 'drive'（开车跑）/ 'park'
  jobs: {
    '护士': 'clinic', '社区医生': 'clinic', '药店店员': 'clinic',
    '小学教师': 'school', '幼儿园老师': 'school', '图书管理员': 'library',
    '杂货店店主': 'market', '菜市场摊主': 'market', '餐馆厨师': 'market', '理发师': 'market', '裁缝': 'market',
    '代账会计': 'office', '电工': 'roam', '木工': 'roam', '修车师傅': 'market', '家政服务员': 'roam',
    '出租车司机': 'drive', '公交司机': 'drive', '快递员': 'drive', '邮递员': 'roam',
    '退休工人': 'park', '全职个人投资者': 'investor',
  },

  // ---------- 经营动作 → 画面效果 ----------
  // 效果名见 js/render.js 的 FX。没写的动作只冒想法气泡。
  acts: {
    PRODUCE: 'smoke', START_BATCH: 'smoke', BEGIN_EXTRACTION: 'smoke', BEGIN_POWER: 'spark', BEGIN_PILOT: 'spark',
    DISPATCH_OUTPUT: 'power', DISPATCH_FLOW: 'power', TRANSFER_TO_PLANT: 'truck-out',
    SHIP: 'truck-out', DELIVER: 'truck-out', SELL_COAL: 'truck-out',
    ORDER_MATERIAL: 'truck-in', ORDER_RAW: 'truck-in', RECEIVE_RAW: 'truck-in',
    COLLECT: 'coin-in', PAY_FIXED: 'coin-out', SIGN_CONTRACT: 'paper', SET_PRICE: 'tag',
    MAINTENANCE: 'wrench', MARK_OVERDUE: 'alert',
  },
  tools: {
    'engineering.startWork': 'crane', 'engineering.sign': 'paper', 'engineering.invoice': 'paper',
    'engineering.paySupplier': 'coin-out', 'engineering.recover': 'coin-in', 'engineering.requestAcceptance': 'paper',
    'bank.loan.approve': 'coin-out', 'bank.loan.impair': 'alert', 'bank.loan.writeOff': 'alert', 'bank.crisis.act': 'alert',
    'board.convene': 'bell', 'board.vote': 'vote', 'board.implement': 'stamp', 'periodic.publish': 'paper',
    'platform.post': 'paper',
  },

  // ---------- 人物分组 → 衣服 ----------
  looks: {
    director: { shirt: ['#2d3142', '#3a3f55', '#24283a'], accent: '#e8e4da', label: '董事' },
    manager:  { shirt: ['#3b6ea8', '#2f5f96'], accent: '#e8e4da', label: '经理' },
    investor: { shirt: ['#d9a33b', '#c9573f', '#7b5ea7', '#3f9a8a', '#e07a5f'], accent: null, label: '全职投资者' },
    resident: { shirt: ['#8fb3c9', '#c9a27e', '#9bb07a', '#d8c8a8', '#b98aa0', '#7a9cc6', '#c7826b'], accent: null, label: '居民' },
    worker:   { shirt: ['#e8873a', '#e3b23c'], accent: '#f2f2e6', label: '公司员工' },
    media:    { shirt: ['#c0392b', '#a83a52'], accent: '#f4e3c3', label: '媒体' },
    fund:     { shirt: ['#1f3b5a'], accent: '#d8b45a', label: '基金' },
    official: { shirt: ['#5a6b52'], accent: '#e8e4da', label: '机构' },
    system:   { shirt: ['#777777'], accent: null, label: '系统' },
  },

  // 演示一打开的画面（片头动画的最后一帧要和它一致）：第几小时、镜头对准哪一格、抬高多少像素、缩放（屏幕像素/世界像素）
  opening: { hour: 7.66, cam: [30, 30, 20], zoomCss: 1.5 },
  // 片头：视频部的成片放到 intro/opening.mp4 就会自动用它；文件不在时用下面三行字的简版
  // 默认播放 1080p。网址加 ?intro=4k 时，优先尝试包内的 4K 视频。
  // 网页优先播 intro/hls/ 的自适应清晰度版（540p–4K，按网速和屏幕自动挑；浏览器支持 HEVC 就用码率减半的 HEVC 那套）；不支持或出错再用下面的 mp4
  intro: { hls: 'intro/hls/master.m3u8', hlsHevc: 'intro/hls/master-hevc.m3u8', sources: [
    { src: 'intro/opening_4k.mp4', type: 'video/mp4; codecs="hvc1.2.4.L153.B0"' },
    { src: 'intro/opening.mp4', type: 'video/mp4; codecs="avc1.64002A"' },
  ] },
  // 楼名后面的行业小字（按楼型）
  sectorTags: { 'tower-ai': 'AI', 'tower-bank': '银行', 'tower-tech': '芯片', 'tower-fund': '基金', exchange: '', hydro: '水电', mine: '煤矿', distillery: '酒业',
    'factory-pharma': '医药', 'factory-battery': '储能', lab: '研发', depot: '工程', market: '', media: '媒体', office: '' },

  // 装饰车流（没有人开的车，只为街上有生气；可关）
  ambientCars: 16,
};

/* ---------- 原话里的内部代号 → 中文 ----------
 * 只用于气泡和动态列表的显示；点开详情能看到一字未改的原话。世界加了新代号往这里加。 */
window.CITY_CONFIG.terms = {
  words: {
    // 字段名
    promisedAt: '承诺交付时间', expiresAt: '到期时间', dueAt: '到期日', completesAt: '完工时间', matureAtPeriod: '熟成期',
    reserved: '已预留', available: '可用', remaining: '剩余', remainingCapacityUnits: '剩余产能', capacityThisPeriod: '本期产能',
    matureWarehouseUnits: '已熟成库存', immatureUnits: '未熟成库存', producedAtPeriod: '生产期', acceptedUnits: '验收数量', agingPeriods: '账龄',
    shipmentId: '发货单', receivableId: '应收单', remainingBudget: '剩余预算', receivable: '应收款', receivables: '应收款', settlement: '结算',
    plantFuel: '电厂存煤', mineCoal: '矿上存煤', 'working-capital': '营运资金', cap: '上限', budget: '预算', lines: '预算行', period: '期', Period: '期',
    turbines: '机组', turbine: '机组', outage: '停机', tranche: '一批', units: '件', dispatch: '调度',
    // 动作、状态
    PRODUCTION_LABOR: '生产人工', PROCUREMENT: '采购', DELIVERY_WINDOW: '交货窗口', COLLECT: '催收', SHIP: '发货', DELIVER: '交货',
    DISPATCH_FLOW: '调度水流', DISPATCH_OUTPUT: '调度出力', SERVICE_CAPACITY: '服务容量', BLOCKED: '受阻', NO_CHANNEL_STOCK: '渠道没货',
    CUSTOMER_CASH_SHORT: '客户没钱', PILOT: '试运营', BEGIN_PILOT: '启动试运营', ID_REUSED: '编号重复', MINE_CAPACITY: '矿井产能',
    VALIDATION: '验证', BUDGET_EXCEEDED: '超出预算', CAPACITY_EXCEEDED: '超出产能', DEMAND_EXCEEDED: '超出需求', ACTIVE: '进行中',
    MAINTENANCE: '检修', RECEIVE_RAW: '收原料', ORDER_RAW: '订原料', ORDER_MATERIAL: '订材料', CLOSED: '已关闭', OPEN: '未结', COMPLETED: '已完成',
    NOT_COMPLETED: '未完成', NOT_CERTIFIED: '未认证', REQUEST_CERT: '申请认证', PERIOD_NOT_ENDED: '本期还没结束', SELL_COAL: '卖煤',
    START_BATCH: '开一批', PRODUCE: '生产', PAY_FIXED: '付固定费用', SET_PRICE: '定价', MARK_OVERDUE: '标记逾期', SIGN_CONTRACT: '签合同',
    BEGIN_EXTRACTION: '开采', TRANSFER_TO_PLANT: '运煤去电厂', BEGIN_POWER: '开始发电', RWA: '风险资产', LCR: '流动性覆盖率', BOM: '物料清单',
    // 产品、客户
    'MAT-A': '原料A', 'MAT-E': '原料E', 'MAT-F': '原料F', 'MAT-P': '常用药', 'NEW-P': '创新药', Gen1: '第一代', gen1: '第一代',
    'utility-x': '药店诊所', 'utility-new': '等新药的病人', 'auto-oem': '电器厂', 'seam-a': '煤层A', 'seam-b': '煤层B', 'AGED-CH': '酒类渠道',
  },
  // 单据编号：正则 → 中文名（后面接编号的最后一段数字）
  ids: [
    ['\\bbatch-\\d+\\b', '批次'], ['\\bc-auto-(?:p\\d+-)?\\d+\\b', '合同'], ['\\bctr-[a-z0-9]+(?:-[a-z0-9]+)*-\\d+\\b', '合同'],
    ['\\brcv-[a-z]+-\\d+-p\\d+\\b', '应收单'], ['\\bdemand-[a-z]+-\\d+\\b', '需求单'], ['\\bship-\\d+\\b', '发货单'], ['\\border-\\d+\\b', '订单'],
    ['\\bwork-[A-Za-z0-9]+-t\\d+\\b', '工单'], ['\\brev-[a-z]+-\\d+\\b', '收入单'], ['\\btranche\\d+\\b', '第几批'], ['\\bjob-[a-z]+-\\d+\\b', '作业'],
  ],
};
