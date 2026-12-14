/* 名字对照（上帝视角和像素小城共用一份）：把界面上的内部代号换成人看得懂的中文。
 *
 *   公司代码 / 机构编号 / 账户号（CUFE-A、eng-a、ENG-A、HY-CASH…） → 这次运行里公司现在的中文名
 *   文件编号（company-statement:north:1、catalog:10-kline-1m…）      → 文件自己的标题，没有就按编号生成一句中文
 *   人的编号 / 证券账户（household-046、HOUSEHOLD-046）              → 名字
 *   动作名、状态码、字段名（board.vote、CANCELLED、promisedAt…）       → 中文
 *   「EXP」：内核作者给所有虚构参数加的标记（实验设定、虚构），展示时去掉或说成“虚构的实验设定”
 *
 * 只换展示，不改数据；提示词和模型原话的“原始”区仍然一字不改。
 * 用法：const N = NAMES.make({ companies, govDocs, townCos, people, docs, aliases, orgs, dayMs, terms });  N.disp(文字)
 * 公司名、停业与否都从这次运行的数据里认（章程标题、经营公司名单、像素小城的机构表），这里只放兜底的旧名字。
 */
(function () {
  'use strict';

  // 动作名 → 中文（原来在 app.js 里，现在两边共用）
  const TOOL = { 'role.wait': '等待', 'role.reading.start': '读资料', 'role.reading.cancel': '放下资料', 'role.library.search': '翻资料目录', 'role.history.lookup': '查往来记录', 'personal.order.limit': '挂限价单', 'personal.order.market': '市价单',
    'personal.order.cancel': '撤单', 'personal.account.open': '开证券账户', 'household.pay': '办家庭服务', 'platform.post': '广场发帖', 'platform.correct': '更正帖子', 'social.send': '发私信', 'media.subscription.join': '订阅刊物',
    'media.subscription.leave': '退订刊物', 'media.story.propose': '报选题', 'media.story.submit': '交稿', 'media.story.review': '审稿', 'media.story.publish': '发稿', 'interview.invite': '约采访', 'interview.respond': '答复采访', 'interview.speak': '采访发言',
    'interview.siteVisit': '现场采访', 'board.convene': '召集董事会', 'board.conveneAppointment': '召集任命会议', 'board.attend': '出席董事会', 'board.addMaterial': '提交会议材料', 'board.proposeBudget': '提预算案',
    'board.proposeAppointment': '提名经理', 'board.vote': '表决', 'board.implement': '执行决议', 'belief.assert': '立下判断', 'forecast.publish': '发布预测', 'role.research.submit': '提交研究', 'role.target.set': '设持仓目标',
    'role.risk.review': '风控审核', 'role.target.review': '风控审核目标', 'role.target.confirm': '确认交易目标', 'role.child.submit': '下子单', 'group.post': '群里发言', 'group.join': '入群',
    'hydro.act': '水电经营', 'operations.act': '工厂经营', 'aged.act': '酒厂经营', 'resource.act': '煤矿和火电', 'digital.act': 'AI 服务经营', 'engineering.sign': '签工程合同', 'engineering.startWork': '开工',
    'engineering.requestAcceptance': '申请验收', 'engineering.invoice': '开票', 'engineering.requestPayment': '催款', 'engineering.recover': '追收欠款', 'engineering.paySupplier': '付分包款', 'labor.publish': '发招工启事',
    'periodic.prepare': '提交期末报告', 'periodic.score': '给期末报告打分', 'periodic.approve': '批准发布报告', 'periodic.authorize': '签发发布授权', 'periodic.publish': '对外发布报告',
    'bank.loan.request': '申请贷款', 'bank.loan.accept': '接受贷款', 'bank.loan.approve': '批贷款', 'bank.loan.repay': '还贷款', 'bank.loan.payInterest': '付利息', 'bank.loan.impair': '计提坏账准备', 'bank.loan.writeOff': '核销坏账',
    'bank.cash.deposit': '存进银行', 'bank.cash.withdraw': '从银行取钱', 'bank.cash.move': '银行转账', 'bank.crisis.act': '银行风险处置', 'issuer.dividend.convene': '召集分红会议', 'issuer.dividend.propose': '提分红方案', 'issuer.dividend.authorize': '授权分红',
    'issuer.dividend.announce': '公告分红', 'issuer.dividend.amend': '修改分红方案', 'dividend.claim.impair': '分红债权减值' };

  // 状态码、字段名、产品和客户（前半段照像素小城 config/city.config.js 的 terms；像素小城那边新加的会在运行时合并进来）
  const WORDS = {
    promisedAt: '承诺交付时间', expiresAt: '到期时间', dueAt: '到期日', completesAt: '完工时间', matureAtPeriod: '熟成期',
    reserved: '已预留', available: '可用', remaining: '剩余', remainingCapacityUnits: '剩余产能', capacityThisPeriod: '本期产能',
    matureWarehouseUnits: '已熟成库存', immatureUnits: '未熟成库存', producedAtPeriod: '生产期', acceptedUnits: '验收数量', agingPeriods: '账龄',
    shipmentId: '发货单', receivableId: '应收单', remainingBudget: '剩余预算', receivable: '应收款', receivables: '应收款', settlement: '结算',
    plantFuel: '电厂存煤', mineCoal: '矿上存煤', 'working-capital': '营运资金', cap: '上限', budget: '预算', lines: '预算行', period: '期', Period: '期',
    turbines: '机组', turbine: '机组', outage: '停机', tranche: '一批', units: '件', dispatch: '调度',
    PRODUCTION_LABOR: '生产人工', PROCUREMENT: '采购', DELIVERY_WINDOW: '交货窗口', COLLECT: '催收', SHIP: '发货', DELIVER: '交货',
    DISPATCH_FLOW: '调度水流', DISPATCH_OUTPUT: '调度出力', SERVICE_CAPACITY: '服务容量', BLOCKED: '受阻', NO_CHANNEL_STOCK: '渠道没货',
    CUSTOMER_CASH_SHORT: '客户没钱', PILOT: '试运营', BEGIN_PILOT: '启动试运营', ID_REUSED: '编号重复', MINE_CAPACITY: '矿井产能',
    VALIDATION: '验证', BUDGET_EXCEEDED: '超出预算', CAPACITY_EXCEEDED: '超出产能', DEMAND_EXCEEDED: '超出需求', ACTIVE: '进行中',
    MAINTENANCE: '检修', RECEIVE_RAW: '收原料', ORDER_RAW: '订原料', ORDER_MATERIAL: '订材料', CLOSED: '已关闭', OPEN: '未结', COMPLETED: '已完成',
    NOT_COMPLETED: '未完成', NOT_CERTIFIED: '未认证', REQUEST_CERT: '申请认证', PERIOD_NOT_ENDED: '本期还没结束', SELL_COAL: '卖煤',
    START_BATCH: '开一批', PRODUCE: '生产', PAY_FIXED: '付固定费用', SET_PRICE: '定价', MARK_OVERDUE: '标记逾期', SIGN_CONTRACT: '签合同',
    BEGIN_EXTRACTION: '开采', TRANSFER_TO_PLANT: '运煤去电厂', BEGIN_POWER: '开始发电', RWA: '风险资产', LCR: '流动性覆盖率', BOM: '物料清单',
    'MAT-A': '原料A', 'MAT-E': '原料E', 'MAT-F': '原料F', 'MAT-P': '常用药', 'NEW-P': '创新药', Gen1: '第一代', gen1: '第一代',
    'utility-x': '药店诊所', 'utility-new': '等新药的病人', 'auto-oem': '电器厂', 'seam-a': '煤层A', 'seam-b': '煤层B', 'AGED-CH': '酒类渠道',
    // 委托、回执、会议的状态
    STARTED: '已开始', ACCEPTED: '已受理', CANCELLED: '已撤单', CANCELED: '已撤单', REJECTED: '被拒', FILLED: '全部成交', PARTIALLY_FILLED: '部分成交', PARTIAL: '部分成交',
    BUY: '买入', SELL: '卖出', LIMIT: '限价', YES: '赞成', ABSTAIN: '弃权', OK: '成功', PENDING: '待处理', PENDING_REVIEW: '待审核', APPROVED: '已批准', FINISHED: '已结束',
    NOT_AUTHORIZED: '没有授权', NOT_ADOPTED: '没有通过', ADOPTED: '已通过', SESSION_CLOSED: '已休市', BUDGET_NOT_SET: '预算还没定', INSUFFICIENT_CASH: '现金不够',
    EXCHANGE_CANCEL_V1: '交易所撤单', EXCHANGE_EXPIRY_V1: '到期作废', EXCHANGE_ORDER_V1: '交易所委托', START_EXPANSION: '开始扩产', EXPIRED: '已过期', EXPANSION: '扩产',
    EXECUTE_ORDER: '执行委托', CASH_SOLVENCY: '现金偿付能力', OPERATING_COMMITMENT: '经营承诺', RISK: '风险', BUDGET: '预算', MANAGER_APPOINTMENT: '任命经理',
    DELIVERED_POWER: '已交付电量', DELIVERED_REVENUE: '已交付收入', RECEIVABLES: '应收款', OVERDUE: '逾期', PAID: '已付', UNPAID: '未付', DRAFT: '草稿', PUBLISHED: '已发布',
    TimeoutError: '模型超时', 'timed out': '超时',
    // 参数名（模型原话里常夹着）
    quantity: '数量', contractId: '合同', amount: '金额', productId: '产品', customerId: '客户', unitPrice: '单价', category: '类别', evidenceId: '证据', score: '分数',
    sourceRef: '来源', asOf: '截至', generation: '代次', dimension: '维度', trialId: '试验', seamId: '煤层', quantityKg: '千克数', companyPartyId: '公司', personPartyId: '人',
    jobId: '作业', docId: '文件', outputKw: '出力（千瓦）', productsOnHand: '现有产品', materialId: '原料', orderId: '委托', orderRef: '委托', accountId: '账户', limitPrice: '限价',
    cubicMetresPerHour: '立方米每小时', APPOINT: '任命', CANCEL_CONTRACT: '取消合同', BEGIN_VALIDATION: '开始验证', APPROVE_COMMERCIAL: '批准商业化', WRITE_OFF: '核销', TERMINATE: '终止', SELL_RESIDUAL: '卖掉残值',
    startWork: '开工', trancheIndex: '批次号', FULFILLED: '已履约', delivered: '已交付', 'CONTRACT-NEW-1': '新合同 1', 'resource-seam-a': '煤层A', 'resource-seam-b': '煤层B', 'fund-a': '综合资产管理机构',
  };
  // 单据编号：正则 → 中文名（后面接编号最后一段数字），照像素小城的 terms.ids
  const IDS = [
    ['\\bbatch-\\d+\\b', '批次'], ['\\bc-auto-(?:p\\d+g?\\d*-)?\\d+\\b', '合同'], ['\\bctr-[a-z0-9]+(?:-[a-z0-9]+)*-\\d+\\b', '合同'],
    ['\\brcv-[a-z]+-\\d+-p\\d+\\b', '应收单'], ['\\bdemand-[a-z]+-\\d+\\b', '需求单'], ['\\bship-\\d+\\b', '发货单'], ['\\border-\\d+\\b', '订单'],
    ['\\bwork-[A-Za-z0-9]+-t\\d+\\b', '工单'], ['\\brev-[a-z]+-\\d+\\b', '收入单'], ['\\btranche\\d+\\b', '第几批'], ['\\bjob-[a-z]+-\\d+\\b', '作业'], ['\\braw-\\d+\\b', '原料批'],
  ];
  // 公司经营现金账户（像素小城适配器里的同一张表）和几个特别账户
  const CASH = { hydro: 'HY-CASH', north: 'RSV-NORTH', 'eng-a': 'ENG-A', 'digital-company': 'digital-company-cash', 'aged-company': 'aged-company-cash', resources: 'RES-CASH',
    'mfg-tech': 'MFG-TECH-CASH', 'mfg-versa': 'MFG-VERSA-CASH', 'mfg-struct': 'MFG-STRUCT-CASH', pharma: 'RND-PHARMA' };
  const SPECIAL = { 'RESIDENT-SERVICES': '镇集市', 'ACC-FUND': '综合资产管理机构', 'EXCHANGE-FEES': '交易所', 'TOWN-OUTSIDE': '镇外', 'HY-GRID': '电网' };
  // 兜底的公司名（数据里认不出来时用；镇内循环开局里 mfg-versa 改叫循证医药，靠章程标题自动认出来）
  const BASE = { AGED: ['aged-company', '岚醴酒业'], BNK1: ['north', '澜衡银行'], 'CUFE-A': ['eng-a', '栖构工程'], DIGITAL: ['digital-company', '云岫数智'], HY1: ['hydro', '清峦水电'],
    MS1: ['mfg-struct', '衡储能源'], MT1: ['mfg-tech', '澄曜光联'], MV1: ['mfg-versa', '砺晶新材'], PH1: ['pharma', '循证医药'], RESOURCE: ['resources', '朔川资源'] };
  const FACT = { DELIVERED_POWER: '已交付电量', RECEIVABLES: '应收款', DELIVERED_REVENUE: '已交付收入', CASH: '现金', INVENTORY: '库存', CONTRACTS: '合同' };
  // 被拒原因（世界回执里的 reason）→ 中文。有的同一个代码在不同动作下意思不同，见 reason()
  const REASON = {
    BUDGET_NOT_SET: '这一期没有批下来的预算', NOT_COMPLETED: '还没完成', NOT_ADOPTED: '议案没有通过', NOT_AUTHORIZED: '没有权限',
    SESSION_CLOSED: '已休市，交易所不收单', INSUFFICIENT_CASH: '现金不够', INSUFFICIENT_POSITION: '持股不够', INSUFFICIENT_SHARES: '持股不够',
    TERMINAL_ORDER: '这张单已经成交或撤掉了，撤不了', NO_LIQUIDITY: '对面没有挂单，市价单成交不了', PRICE_LIMIT: '超出涨跌停范围', PRICE_OUT_OF_BAND: '超出涨跌停范围',
    BUYER_CANNOT_PAY: '买方付不起钱', CUSTOMER_PRODUCT_MISMATCH: '客户要的不是这种产品', BUDGET_EXCEEDED: '超出预算', CAPACITY_EXCEEDED: '超出产能', DEMAND_EXCEEDED: '超出客户需求',
    MINE_CAPACITY: '超出矿井产能', TRANSPORT_CAPACITY: '超出运力', COAL_SHORT: '煤不够', INVALID_QUANTITY: '数量填得不对', ID_REUSED: '编号重复了', VALIDATION: '参数没通过检查',
    EXCHANGE_CANCEL_V1: '撤单', EXCHANGE_EXPIRY_V1: '到期作废', PERIOD_NOT_ENDED: '本期还没结束', NOT_CERTIFIED: '还没拿到认证', CUSTOMER_CASH_SHORT: '客户没钱',
    NO_CHANNEL_STOCK: '渠道没货', BLOCKED: '受阻', DUPLICATE: '重复提交', ALREADY_DONE: '已经办过了', NOT_FOUND: '找不到对象', NOT_MEMBER: '不是这个会的成员', QUORUM_NOT_MET: '到会人数不够',
    RECUSED: '需要回避', LOAN_LIMIT: '超出贷款额度', NOT_OPEN: '还没开始', CLOSED: '已经结束',
  };
  // 同一个代码在不同动作下的说法
  const REASON_BY_TOOL = {
    'BUDGET_NOT_SET|engineering.startWork': '这一期没有批下来的预算（开工时期号填错了）',
    'NOT_COMPLETED|engineering.requestAcceptance': '活还没干完，不能申请验收',
    'NOT_ADOPTED|board.implement': '已有董事办好了实施手续，这次重复了',
    'NOT_AUTHORIZED|role.reading.start': '这份资料他没有权限看，或者编号不存在',
  };
  const reason = (code, tool) => code == null ? '' : REASON_BY_TOOL[code + '|' + tool] || REASON[code] || WORDS[code] || '其他原因';
  Object.keys(REASON).forEach(k => { if (WORDS[k] == null) WORDS[k] = REASON[k]; });
  const EXP_NOTE = '提示词里的 EXP 表示“实验设定、虚构”，是内核作者加的标记。';

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const L = '(?<![A-Za-z0-9_\\-.])', R = '(?![A-Za-z0-9_\\-])';

  // 「EXP」：虚构设定的标记。名字里的直接去掉，句子里的换成“虚构的实验设定”，纯套话整句删掉
  function stripExp(s) {
    if (!s || s.indexOf('EXP') < 0) return s;
    return s
      .replace(/实验开局公开资料\s*EXP[；;]?\s*不是真实公司披露[。.]?\s*/g, '')
      .replace(/[（(]\s*EXP\s*[）)]/g, '')
      .replace(/(?<![A-Za-z_])EXP\s+(?=[一-鿿])/g, '')
      .replace(/(?:为|是|属于)\s*EXP\s*实验设定/g, '为虚构的实验设定')
      .replace(/(?<![A-Za-z_])EXP\s*实验设定/g, '虚构的实验设定')
      .replace(/(?:为|是)\s*EXP(?![A-Za-z_])/g, '为虚构的实验设定')
      .replace(/(?<![A-Za-z_])EXP(?![A-Za-z_])/g, '虚构设定');
  }
  // 名字里的套话：项目业主授权代表 → 项目业主代表；A1机会 → A1 项目机会
  const tidyName = s => stripExp(s).replace(/项目业主授权代表/g, '项目业主代表').replace(/：([A-Z]\d)机会/g, '：$1 项目机会').replace(/\s{2,}/g, ' ').trim();

  function make(o) {
    o = o || {};
    const DAY = o.dayMs || 86400000;
    const co = {};          // issuer → {issuer, sym, name, halted}
    const bySym = {};
    const add = (issuer, sym, name, halted) => { const c = co[issuer] = co[issuer] || { issuer }; if (sym) { c.sym = sym; bySym[sym] = c; } if (name) c.name = name; if (halted != null) c.halted = !!halted; return c; };
    (o.companies || []).forEach(c => add(c.issuer, c.symbol, null, null));
    // 章程标题「循证研究所（已停止经营）：开局章程与候选人（EXP）」→ 名字和停业
    (o.govDocs || []).forEach(d => { const m = /^company-governance:([^:]+):/.exec(d.docId || ''); if (!m) return; const head = String(d.title || '').split('：')[0];
      add(m[1], null, head.replace(/（[^）]*）/g, '').trim() || null, /停止经营|停业|不经营/.test(head)); });
    // 像素小城的机构表（已经认好名字和停业）
    (o.orgs || []).forEach(x => { if (x.kind === 'company') add(x.id, x.symbol, tidyName(x.name || ''), !!x.stopped); });
    // 小镇开局的经营公司名单：名单里有的就是在经营的，名单外有股票的公司就是停业
    if (o.townCos && o.townCos.length) {
      const live = {}; o.townCos.forEach(c => { live[c.id] = 1; add(c.id, c.sym, c.name, false); if (c.cashAcct) CASH[c.id] = c.cashAcct; });
      Object.values(co).forEach(c => { if (!live[c.issuer] && c.sym) c.halted = true; });
    }
    Object.keys(BASE).forEach(sym => { const [iss, nm] = BASE[sym]; if (bySym[sym] || co[iss]) { const c = bySym[sym] || co[iss]; if (!c.name) c.name = nm; if (!c.sym) { c.sym = sym; bySym[sym] = c; } } });
    if (!Object.keys(co).length) Object.keys(BASE).forEach(sym => add(BASE[sym][0], sym, BASE[sym][1], false));

    const words = Object.assign({}, WORDS, (o.terms && o.terms.words) || {});
    const ids = IDS.concat((o.terms && o.terms.ids) || []);
    const names = {};      // 代号 → 中文名（公司、人、账户、动作）
    Object.values(co).forEach(c => {
      const nm = c.name || c.issuer;
      names[c.issuer] = nm; if (c.sym) names[c.sym] = nm;
      if (CASH[c.issuer]) names[CASH[c.issuer]] = nm;
      if (c.sym === 'CUFE-A') { names.CUFE = nm; names.cufe = nm; }
    });
    Object.assign(names, SPECIAL);
    const aliases = Object.assign({}, o.aliases || {});
    // 别名：人物资料里还写着公司的旧名字（例如镇内循环开局里的「砺晶新材」其实是现在的循证医药）
    (o.orgs || []).forEach(x => (x.aliases || []).forEach(a => { if (a && x.name && a !== x.name) aliases[a] = tidyName(x.name); }));
    const people = {};
    (o.people || []).forEach(p => { if (!p || !p.id) return; people[p.id] = p.name || p.id; const m = /^household-(\d+)$/.exec(p.id); if (m) names['HOUSEHOLD-' + m[1]] = p.name; if (p.account) names[p.account] = p.name; });
    Object.keys(people).forEach(id => { if (people[id] && people[id] !== id) names[id] = people[id]; });
    Object.keys(TOOL).forEach(k => { names[k] = TOOL[k]; });
    const docs = {}; (o.docs || []).forEach(d => { if (d && d.docId && d.title) docs[d.docId] = tidyName(d.title); });

    const coName = id => names[id] || (co[id] && co[id].name) || null;
    const issuers = Object.keys(co).sort((a, b) => b.length - a.length).map(esc).join('|') || '~~';
    // 文件编号 → 中文标题
    function docTitle(id) {
      if (docs[id]) return docs[id];
      let m;
      const c = x => coName(x) || x;
      if ((m = /^company-statement:([^:]+):(\d+)/.exec(id))) return c(m[1]) + ' · 第 ' + m[2] + ' 期经营报告';
      if ((m = /^company-governance:([^:]+)/.exec(id))) return c(m[1]) + ' · 开局章程';
      if ((m = /^role-evidence:([^:]+):(\d+)/.exec(id))) return c(m[1]) + ' · 经理候选人材料 ' + m[2];
      if ((m = /^role-context/.exec(id))) return '岗位说明';
      if ((m = /^periodic-meeting:([^:]+):(\d+)/.exec(id))) return c(m[1]) + ' · 第 ' + m[2] + ' 期报告会议';
      if ((m = /^periodic-material:([^:]+):(\d+)/.exec(id))) return c(m[1]) + ' · 第 ' + m[2] + ' 期报告材料';
      if ((m = /^periodic-draft:([^:]+):(\d+)/.exec(id))) return c(m[1]) + ' · 第 ' + m[2] + ' 期报告草稿';
      if ((m = /^issuer-fact:([A-Z_]+):([^:]+)/.exec(id))) return c(m[2]) + ' · ' + (FACT[m[1]] || words[m[1]] || '经营数据');
      if ((m = /^issuer-fact:([^:]+)/.exec(id))) return c(m[1]) + ' · 经营数据';
      if ((m = /^catalog:\d+-kline-(\d+)([mhd])/.exec(id))) return 'K 线资料（' + m[1] + ' ' + ({ m: '分钟', h: '小时', d: '天' }[m[2]]) + '）';
      if ((m = /^catalog:/.exec(id))) return '资料目录';
      if ((m = /^dividend-public:(?:div-)?(.+?)-dividend-(\d+)/.exec(id))) return c(m[1]) + ' · 第 ' + m[2] + ' 次分红公告';
      if ((m = /^cert:utility-new/.exec(id))) return '创新药认证';
      if ((m = /^cert:/.exec(id))) return '认证文件';
      if ((m = /^account:(.+)$/.exec(id))) return (names[m[1]] || m[1]) + ' 的账户';
      if ((m = /^resident-life:\d+:(\w+)/.exec(id))) return { wage: '工资', living: '生活开销', bill: '账单', service: '家庭服务' }[m[1]] || '居民生活账';
      if (/^engineering-opportunity/.test(id)) return '工程项目机会';
      if (/^engineering/.test(id)) return '工程单据';
      if (/^media-public|^story/.test(id)) return '媒体稿件';
      if (/^PDOC-PPOST|^PPOST/.test(id)) return '广场帖子';
      if (/^fund-mandate/.test(id)) return '基金委托书';
      if (/^contact/.test(id)) return '联系方式';
      if (/^social/.test(id)) return '私信';
      if (/^(?:person-)?decision|^dec:/.test(id)) return '一次决定';
      return null;
    }
    const DOCID = /(?<![A-Za-z0-9_\-:])([A-Za-z][A-Za-z0-9_\-]*(?::[A-Za-z0-9_.\-\/]+)+)/g;
    const keys = Object.keys(Object.assign({}, words, names)).filter(k => k && !/^\d+$/.test(k)).sort((a, b) => b.length - a.length);
    const WORD = keys.length ? new RegExp(L + '(' + keys.map(esc).join('|') + ')' + R, 'g') : null;
    const ALIAS = Object.keys(aliases).length ? new RegExp(Object.keys(aliases).sort((a, b) => b.length - a.length).map(esc).join('|'), 'g') : null;
    const SPECIAL_IDS = [
      [new RegExp(L + '(' + issuers + ')-budget-\\d+-(\\d+)' + R, 'g'), (m, a, n) => coName(a) + '预算案' + n],
      [new RegExp(L + '(' + issuers + ')-appoint-\\d+-(\\d+)' + R, 'g'), (m, a) => coName(a) + '经理任命案'],
      [new RegExp(L + '(?:div-)?(' + issuers + ')-dividend-(\\d+)' + R, 'g'), (m, a, n) => coName(a) + '第 ' + n + ' 次分红'],
      [/(?<![A-Za-z0-9_\-])recv-contract-([a-z])-(\d+)(?![A-Za-z0-9_\-])/g, (m, a, n) => '合同 ' + a.toUpperCase() + '-' + n + ' 的应收款'],
      [/(?<![A-Za-z0-9_\-])contract-([a-z])-(\d+)(?![A-Za-z0-9_\-])/g, (m, a, n) => '合同 ' + a.toUpperCase() + '-' + n],
      [/(?<![A-Za-z0-9_\-])PDOC-PPOST-\d+(?![A-Za-z0-9_\-:])/g, () => '广场帖子'],
    ].concat(ids.map(([re, nm]) => [new RegExp(re, 'g'), m => { const num = (m.match(/(\d+)(?!.*\d)/) || [])[1]; return nm + (num ? String(+num) : ''); }]));
    const cache = new Map();
    const hm = v => { const d = Math.floor(v / DAY), r = v - d * DAY; return '第' + (d + 1) + '天 ' + String(Math.floor(r / 3600000)).padStart(2, '0') + ':' + String(Math.floor(r / 60000) % 60).padStart(2, '0'); };

    function disp(s) {
      if (s == null) return '';
      s = String(s);
      if (!/[A-Za-z]|\d{9}/.test(s) && !(ALIAS && ALIAS.test(s))) { if (ALIAS) ALIAS.lastIndex = 0; return s; }
      if (ALIAS) ALIAS.lastIndex = 0;
      const hit = cache.get(s); if (hit != null) return hit;
      let t = stripExp(s);
      t = t.replace(DOCID, (m, id, off, all) => { const ti = docTitle(id); if (!ti) return m; return all[off - 1] === '《' ? ti : '《' + ti + '》'; });
      for (const [re, fn] of SPECIAL_IDS) t = t.replace(re, fn);
      if (WORD) t = t.replace(WORD, k => words[k] != null ? words[k] : names[k]);
      if (ALIAS) t = t.replace(ALIAS, a => aliases[a]);
      t = t.replace(/(?<![A-Za-z0-9_\-])(?:household|HOUSEHOLD)-0*(\d+)(?![A-Za-z0-9_\-])/g, '第 $1 户居民');     // 名册里没有的住户
      t = t.replace(/项目业主授权代表/g, '项目业主代表').replace(/：([A-Z]\d)机会/g, '：$1 项目机会');
      // 世界毫秒（10 位以上的数）→ 第几天几点
      t = t.replace(/(?<![\d,.])(\d{10,11})(?![\d,.])/g, (m, n) => { const v = +n; return v > 4e10 ? m : hm(v); });
      if (cache.size > 30000) cache.clear();
      cache.set(s, t);
      return t;
    }
    return {
      disp, docTitle: id => docTitle(id) || id, tidyName, stripExp,
      company: code => coName(code) || code,
      halted: code => { const c = bySym[code] || co[code]; return !!(c && c.halted); },
      haltedList: () => Object.values(co).filter(c => c.halted && c.sym).map(c => ({ sym: c.sym, issuer: c.issuer, name: c.name || c.issuer })),
      companies: co, TOOL, EXP_NOTE, reason,
    };
  }

  window.NAMES = { make, TOOL, WORDS, REASON, reason, stripExp, tidyName, EXP_NOTE };
})();
