// 小镇经营页：公司先经营几十天、后开市的运行（导出时有 town.js）。
// 数字全部来自 town.js（账本里每天 24:00 的公司账、系统生成的期末报告）和 run.js（每一次决定、模型原话），界面只做选择和画图。
// 键盘：1–8 选公司，0 回总览；← → 前后一天（Shift 一周）。
(function () {
  'use strict';
  const T = window.TOWN;
  const ZH = { DISPATCH_FLOW: '调度放水', DISPATCH_OUTPUT: '调出力', COLLECT: '收款', MAINTENANCE: '检修', ORDER_MATERIAL: '订料', START_BATCH: '开工生产', SIGN_CONTRACT: '签约',
    DELIVER: '交货', CANCEL_CONTRACT: '取消合同', MARK_OVERDUE: '标记逾期', REQUEST_CERT: '送认证', ORDER_RAW: '订原料', RECEIVE_RAW: '收原料', PRODUCE: '投产', SHIP: '发货给渠道', SET_PRICE: '定价',
    BEGIN_EXTRACTION: '开采', SELL_COAL: '卖煤', BEGIN_POWER: '发电', TRANSFER_TO_PLANT: '送煤进电厂', BEGIN_PILOT: '开始试点', BEGIN_VALIDATION: '开始验证', APPROVE_COMMERCIAL: '商用审批', TERMINATE: '终止合同',
    PAY_FIXED: '付固定开销', SELL_RESIDUAL: '卖掉剩余资产', WRITE_OFF: '核销坏账', START_EXPANSION: '扩产', CLOSE_PERIOD: '关账' };
  const BANKZH = { LOAN_STATE: '贷款状态', LOAN_IMPAIR: '计提坏账准备', LOAN_APPROVE: '批贷款', LOAN_WRITE_OFF: '核销坏账', LOAN_REPAY: '还贷款', LOAN_PAY_INTEREST: '付利息', LOAN_ACCRUE: '计息', DEPOSIT: '存款',
    WITHDRAW: '取款', FACILITY_PAY: '额度付款', LOAN_REQUEST: '申请贷款', LOAN_ACCEPT: '接受贷款' };
  const LOANST = { DRAWN: '已放款', CLOSED: '已结清', APPROVED: '已批', REQUESTED: '已申请', WRITTEN_OFF: '已核销' };
  const DIM = { OPERATING_COMMITMENT: '答应的事办到没', CASH_SOLVENCY: '现金够不够', RISK: '风险小不小' };
  const TOPIC = { MANAGER_APPOINTMENT: '任免经理', BUDGET: '经营预算', OPERATING_REVIEW: '期末审阅', DIVIDEND_AUTHORIZATION: '分红', DEBT_WAIVER: '豁免欠款', COMMERCIALIZATION_APPROVAL: '商业化审批',
    RESOURCE_CESSATION: '停产', RESOURCE_PRIMARY_OFFER: '认购要约', DIGITAL_CESSATION: '停止新业务' };
  const MSTATUS = { CONVENED: '已召集', MATERIALS_FROZEN: '材料已冻结', REVIEWED: '审阅完成', VOTING: '表决中', ADOPTED: '已通过', REJECTED: '没通过', ADJOURNED_NO_QUORUM: '人不够延期', IMPLEMENTED: '通过并执行', IMPLEMENTATION_FAILED: '通过但执行失败' };
  const PHASE = { PROPOSED: '已提方案', AUTHORIZED: '董事会已授权', REGISTERED: '股权登记完成', EX_BOOKED: '已除息', SETTLED: '已付钱', CANCELLED: '已撤销' };
  const CAT = ['全部', '经营', '董事会', '期末报告', '银行', '分红', '阅读'];
  // 报告里的数字用大白话标出来；没列出的键不显示（原文按钮里都有）
  const FIG = [['companyCash', '经营现金'], ['经营现金', '经营现金'], ['现金', '现金'], ['RESERVE', '准备金'], ['银行存款', '存在银行的钱'], ['revenue', '累计收入'], ['累计收入', '累计收入'], ['累计外部收入', '累计收入（镇外和居民）'],
    ['cogs', '累计销售成本'], ['serviceCogs', '累计服务成本'], ['累计销售成本', '累计销售成本'], ['累计成本', '累计成本'], ['receivable', '应收未收'], ['receivables', '应收未收'], ['应收', '应收未收'], ['质保应收', '质保金（应收）'],
    ['应付', '应付未付'], ['借款本金', '欠银行的本金'], ['原材料', '原材料'], ['成品', '库存成品'], ['inventoryCost', '存货成本'], ['矿端煤', '矿上的煤'], ['厂内燃料', '电厂里的煤'], ['发电', '发电（度）'], ['交付', '交给电网（度）'],
    ['运维', '运维开销'], ['费用', '固定开销'], ['fixedAccrued', '固定开销'], ['fixedExpense', '固定开销'], ['累计期间费用', '累计固定开销'], ['折旧', '折旧'], ['pilotExpense', '试点花费'], ['amortization', '摊销'],
    ['producedUnits', '投产（件）'], ['matureWarehouseUnits', '库里熟成的酒（件）'], ['soldUnits', '卖出（件）'], ['profit', '利润'], ['INT.INC', '利息收入'], ['IMPAIR', '计提的坏账准备'],
    ['资产', '资产'], ['A', '资产'], ['assets', '资产'], ['负债', '负债'], ['L', '负债'], ['liabilities', '负债'], ['权益', '权益'], ['E', '权益'], ['equity', '权益']];
  const fmt = v => v == null || isNaN(v) ? '—' : (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : (Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }));
  const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v));

  function actionText(d) {
    const t = d.tool || '', a = d.args || {}, g = a.arguments || a.fields || {};
    if (/^(hydro|aged|resource|digital|operations)\.act$/.test(t)) {
      const act = a.action === 'aged.act' ? (g.action || '') : a.action, z = ZH[act] || act || '';
      const n = x => x == null ? '' : String(x);
      const bits = [];
      if (g.quantity != null) bits.push(n(g.quantity) + ' 件'); if (g.units != null) bits.push(n(g.units) + ' 件'); if (g.quantityUnits != null) bits.push(n(g.quantityUnits) + ' 份');
      if (g.unitPrice != null) bits.push('单价 ' + g.unitPrice); if (g.quantityKg != null) bits.push(n(g.quantityKg) + ' 公斤'); if (g.mwh != null) bits.push(n(g.mwh) + ' 兆瓦时');
      if (g.cubicMetresPerHour != null) bits.push('每小时 ' + g.cubicMetresPerHour + ' 立方米'); if (g.outputKw != null) bits.push(g.outputKw + ' 千瓦'); if (g.amount != null) bits.push(g.amount + ' 元');
      if (g.priceCents != null) bits.push('每件 ' + (g.priceCents / 100) + ' 元'); if (g.amountCents != null && +g.amountCents) bits.push((g.amountCents / 100) + ' 元'); if (g.materialId) bits.push(g.materialId);
      if (g.contractId && !bits.length) bits.push('合同 ' + g.contractId); if (g.receivableId && act === 'COLLECT') bits.push(g.receivableId);
      return z + (bits.length ? ' ' + bits.join('，') : '');
    }
    if (/^engineering\./.test(t) || t === 'labor.publish') return [a.contractId ? '合同 ' + a.contractId : '', a.units ? a.units + ' 个工日' : '', a.amount ? a.amount + ' 元' : '', a.wage ? '日薪 ' + a.wage + ' 元' : '', a.trancheIndex != null ? '第 ' + (a.trancheIndex + 1) + ' 批' : ''].filter(Boolean).join('，');
    if (/^periodic\./.test(t)) { const co = coName(a.companyPartyId); const sc = (a.metrics || []).map(m => +m.score); return co + ' 第 ' + a.period + ' 期' + (sc.length ? ' · 平均 ' + Math.round(sc.reduce((x, y) => x + y, 0) / sc.length) + ' 分' : ''); }
    if (/^bank\./.test(t)) return [a.loanId ? '贷款 ' + a.loanId : '', a.borrower ? coName(a.borrower) : '', a.amount != null ? fmt(+a.amount) + ' 元' : ''].filter(Boolean).join(' · ');
    if (t === 'board.proposeBudget') { const by = {}; (a.lines || []).forEach(l => { (by[l.period] = by[l.period] || []).push((l.category === 'PROCUREMENT' ? '采购 ' : l.category === 'PRODUCTION_LABOR' ? '人工 ' : l.category + ' ') + fmt(+l.amount)); }); return coName(a.companyPartyId) + ' · 预算 ' + Object.keys(by).map(p => '第' + p + '期 ' + by[p].join('、')).join('；'); }
    if (/dividend/.test(t)) { const dd = x => '第' + (Math.floor(+x / 86400000) + 1) + '天';
      return coName(a.companyPartyId) + (a.perShare != null ? ' · 每股 ' + (+a.perShare) + ' 元' : '') + (a.recordAtMillis ? '，登记日 ' + dd(a.recordAtMillis) : '') + (a.exAtMillis ? '，除息 ' + dd(a.exAtMillis) : '') + (a.payAtMillis ? '，付款 ' + dd(a.payAtMillis) : '') + (a.opensAt ? ' · ' + dd(a.opensAt) + '开会' : ''); }
    return null;
  }
  function coName(id) { const c = T && T.cos.find(x => x.id === id); return c ? c.name : (window.APP && window.APP.COMPANY_BY_ID[id]) || id || ''; }
  window.TOWNVIEW = { render() {}, key() {}, actionText };
  if (!T) return;

  let A = null, $root = null, S = null;
  const V = { co: 'all', ff: '全部', rp: {} }, K = { left: '', mid: '', right: '' };
  let CO, DEC_T, DEC_BY, P2C, EVENTS, IDX, firstOrderT, hover = null;
  const DAYMS = 86400000;
  const css = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  const h = (...x) => A.h(...x);
  const dayLabel = t => '第 ' + (Math.floor(t / DAYMS) + 1) + ' 天';
  const when = t => dayLabel(t) + ' ' + A.hms(t).slice(0, 5);

  function init() {
    A = window.APP; S = A.S; $root = document.getElementById('town');
    CO = {}; T.cos.forEach((c, i) => { CO[c.id] = Object.assign({ i }, c); });
    IDX = d => Math.max(0, Math.min(T.days.length - 1, T.days.indexOf(d) >= 0 ? T.days.indexOf(d) : (d < T.days[0] ? 0 : T.days.length - 1)));
    P2C = {}; A.DEC.forEach(d => { if (d.co && CO[d.co] && !P2C[d.person]) P2C[d.person] = d.co; });
    const isCoPerson = d => d.co && CO[d.co] && (/director|manager|-mgr|-d\d|^bank-|^eng-/.test(d.person) || /^(periodic|board|bank|hydro|aged|resource|digital|operations|engineering|labor|issuer)\./.test(d.tool || ''));
    DEC_T = A.DEC.filter(isCoPerson); DEC_BY = {}; T.cos.forEach(c => { DEC_BY[c.id] = DEC_T.filter(d => d.co === c.id); });
    firstOrderT = A.HAS_MARKET ? Math.min((A.R.orders[0] || {}).t || Infinity, (A.R.trades[0] || {}).t || Infinity) : null;
    // 图下面的事件：期末报告、银行、分红、董事会
    EVENTS = {}; T.cos.forEach(c => { EVENTS[c.id] = []; });
    T.reports.forEach(r => { if (r.missed) return; if (r.preparedAt) EVENTS[r.co].push({ t: r.preparedAt, k: 'rp', txt: '第 ' + r.period + ' 期报告交给董事会' }); if (r.publishedAt) EVENTS[r.co].push({ t: r.publishedAt, k: 'rp2', txt: '第 ' + r.period + ' 期报告对外发布' }); });
    T.bankActions.forEach(b => { if (b.accepted === false || b.kind === 'LOAN_ACCRUE') return; const txt = b.kind === 'LOAN_STATE' ? '贷款 ' + b.loan + ' ' + (LOANST[b.status] || b.status) + (b.drawn != null ? '，还欠 ' + fmt(b.drawn) + ' 元' : '') : (BANKZH[b.kind] || b.kind) + (b.receipt && /amount=([\d.]+)/.test(b.receipt) ? ' ' + fmt(+b.receipt.match(/amount=([\d.]+)/)[1]) + ' 元' : '') + (b.customer && b.customer !== 'north' ? ' · ' + coName(b.customer) : '');
      if (CO[b.customer] && b.customer !== 'north') EVENTS[b.customer].push({ t: b.t, k: 'bank', txt }); EVENTS.north.push({ t: b.t, k: 'bank', txt }); });
    (T.dividends.steps || []).forEach(s => { const sc = T.dividends.schemes.find(x => x.schemeId === s.scheme) || {}; const c = T.cos.find(x => x.sym === sc.symbol); if (c) EVENTS[c.id].push({ t: s.t, k: 'div', txt: '分红：' + (PHASE[s.phase] || s.phase) + (sc.perShare ? '（每股 ' + sc.perShare + ' 元）' : '') }); });
    Object.keys(T.boards).forEach(cid => (T.boards[cid].meetings || []).forEach(m => { if (EVENTS[cid] && m.createdAt != null) EVENTS[cid].push({ t: m.closesAt || m.createdAt, k: 'board', txt: '董事会：' + (TOPIC[m.topic] || '议题') + ' ' + (MSTATUS[m.status] || m.status || '') + (m.lines && m.lines.length ? '（' + m.lines.map(l => '第' + l.period + '期' + (l.category === 'PROCUREMENT' ? '采购' : '人工') + '上限 ' + fmt(+l.amount)).join('、') + '）' : '') + (m.appoint ? ' ' + A.nameOf(m.appoint) : '') + (m.div && m.div.perShare ? ' 每股 ' + (+m.div.perShare) + ' 元' : '') }); }));
    Object.values(EVENTS).forEach(a => a.sort((x, y) => x.t - y.t));
    const q = new URLSearchParams(location.search); if (q.get('co') && (CO[q.get('co')] || q.get('co') === 'all')) V.co = q.get('co'); if (q.get('ff')) V.ff = q.get('ff');
    $root.replaceChildren(h('section', { class: 'tv-left' }, h('div', { class: 'hd' }, h('span', null, '七家公司和一家银行'), h('b', { id: 'tv-lnote' })), h('div', { class: 'tv-scroll', id: 'tv-list' }), h('div', { class: 'town-sum', id: 'tv-sum' })),
      h('section', { class: 'tv-mid' }, h('div', { class: 'tv-head', id: 'tv-head' }), h('div', { class: 'tv-body', id: 'tv-body' })),
      h('section', { class: 'tv-right' }, h('div', { class: 'hd' }, h('span', { id: 'tv-rt' }, '经理和董事做了什么'), h('b', { id: 'tv-rnote' })), h('div', { id: 'tv-board' }), h('div', { class: 'filter', id: 'tv-ff' }), h('div', { class: 'feed', id: 'tv-feed' })));
  }

  const curDay = () => Math.floor(Math.max(S.t, 0) / DAYMS);
  // 显示“最近一个过完的日子”的收盘账（和右边的决定流对得上）；拖到运行最后一刻时显示停下那一刻的账
  const cur = () => S.t >= A.T1 ? T.days.length - 1 : IDX(Math.max(T.days[0], curDay() - 1));
  const ser = (cid, k) => (T.series[cid] || {})[k] || null;
  const SER = cid => cid === 'north'
    ? [['cash', '准备金', '--s-cash'], ['dep', '客户存款', '--s-rev'], ['loan', '贷款余额', '--s-ar'], ['wo', '已核销的贷款', '--s-loan', 1]]
    : [['cash', '经营现金', '--s-cash'], ['rev', '累计收入', '--s-rev'], ['ar', '应收未收', '--s-ar'], ['loan', '欠银行的本金', '--s-loan', 1]];
  const shown = cid => SER(cid).filter(s => { const v = ser(cid, s[0]); return v && (!s[3] || v.some(x => x)); });

  // ---------- 左：公司目录 ----------
  function renderLeft() {
    const i = cur(), key = [i, V.co, document.documentElement.dataset.theme].join('|'); if (key === K.left) return; K.left = key;
    const list = document.getElementById('tv-list'), top = list.scrollTop; list.replaceChildren();
    list.append(h('div', { class: 'co-row' + (V.co === 'all' ? ' on' : ''), onclick: () => pick('all') }, h('div', { class: 'co-stamp all' }, '总'), h('div', { class: 'co-name' }, h('b', null, '全镇总览'), h('small', null, '八家的现金、期末报告、开市后的股价')), h('div', { class: 'co-fig' }, h('small', null, '按 0'))));
    T.cos.forEach((c, n) => {
      const cs = ser(c.id, 'cash'), v = cs[i], v0 = cs[0], ar = (ser(c.id, 'ar') || [])[i], ln = (ser(c.id, 'loan') || [])[i];
      const rps = T.reports.filter(r => r.co === c.id && !r.missed && (r.publishedAt || Infinity) <= S.t);
      const cv = h('canvas', { class: 'co-spark' });
      list.append(h('div', { class: 'co-row' + (V.co === c.id ? ' on' : ''), onclick: () => pick(c.id), title: '按 ' + (n + 1) },
        h('div', { class: 'co-stamp' }, c.name[0]), h('div', { class: 'co-name' }, h('b', null, c.name), h('small', null, c.biz)),
        h('div', { class: 'co-fig' }, h('b', { class: 'num' }, fmt(v)), h('small', { class: 'num' }, c.id === 'north' ? '准备金' : '现金 · 比开局 ' + (v0 ? ((v / v0 - 1) * 100 >= 0 ? '+' : '−') + Math.abs((v / v0 - 1) * 100).toFixed(0) + '%' : '—'))),
        cv, h('div', { class: 'co-tags' }, c.id !== 'north' && ar ? h('span', { class: 'mini-tag' }, '应收 ' + fmt(ar)) : null, c.id !== 'north' && ln ? h('span', { class: 'mini-tag warn' }, '欠银行 ' + fmt(ln)) : null,
          c.id === 'north' && ln ? h('span', { class: 'mini-tag' }, '贷出 ' + fmt(ln)) : null, rps.length ? h('span', { class: 'mini-tag good' }, '已发布 ' + rps.length + ' 期报告') : null)));
      spark(cv, cs, i, 334, 22);
    });
    list.scrollTop = top;
    const tw = T.town, o0 = tw.outside[0];
    document.getElementById('tv-sum').replaceChildren(h('h4', null, '全镇的钱 · ' + dayLabel(T.days[i] * DAYMS) + '收盘'),
      row('全镇住户手里的钱', tw.hh[i], tw.hh[i] - tw.hh[0]), row('镇集市（发工资、收账单）', tw.market[i], tw.market[i] - tw.market[0]),
      row('镇外流进来的钱（累计）', o0 - tw.outside[i], null), row('基金的现金', tw.fund[i], tw.fund[i] - tw.fund[0]));
    document.getElementById('tv-lnote').textContent = dayLabel(T.days[i] * DAYMS) + '收盘';
  }
  const row = (l, v, d) => h('div', { class: 'ts-row' }, h('span', null, l), h('span', null, h('b', { class: 'num' }, fmt(v)), d != null ? h('small', { class: 'num dim' }, '  ' + sgn(d)) : null));
  function spark(cv, a, i, W, H) {
    const r = devicePixelRatio || 1; cv.width = W * r; cv.height = H * r; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0);
    const lo = Math.min(...a), hi = Math.max(...a), X = j => 1 + j / Math.max(1, a.length - 1) * (W - 2), Y = v => H - 3 - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * (H - 6);
    c.lineWidth = 1.5; c.lineJoin = 'round'; c.strokeStyle = css('--line'); c.beginPath(); a.forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke();
    c.strokeStyle = css('--s-cash'); c.beginPath(); a.slice(0, i + 1).forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke();
    c.fillStyle = css('--s-cash'); c.beginPath(); c.arc(X(i), Y(a[i]), 2.5, 0, 6.283); c.fill();
  }
  function pick(cid) { V.co = cid; K.left = K.mid = K.right = ''; hover = null; render(); const b = document.getElementById('tv-body'); if (b) b.scrollTop = 0; }

  // ---------- 中：一家公司的账 ----------
  function renderMid() {
    const i = cur(), key = [i, V.co, V.rp[V.co], Math.floor(S.t / 600000), document.documentElement.dataset.theme].join('|'); if (key === K.mid) return; K.mid = key;
    const body = document.getElementById('tv-body'), top = body.scrollTop;
    if (V.co === 'all') overview(i); else company(V.co, i);
    body.scrollTop = top;
  }
  function company(cid, i) {
    const c = CO[cid], b = T.boards[cid] || {}, mgr = A.P[c.manager];
    document.getElementById('tv-head').replaceChildren(h('h1', null, c.name, h('small', null, c.biz)),
      h('div', { class: 'who' }, '经理 ', mgr ? h('a', { onclick: () => A.openPerson(mgr) }, mgr.name) : '—', mgr ? A.badge(mgr.model) : null, h('span', { class: 'dim' }, '·'), '董事长 ', b.chair && A.P[b.chair] ? h('a', { onclick: () => A.openPerson(A.P[b.chair]) }, A.P[b.chair].name) : '—',
        h('span', { class: 'dim' }, '· 数字是' + dayLabel(T.days[i] * DAYMS) + ' 24:00 账本上的余额' + (i === T.days.length - 1 ? '（最后一天是运行停下的那一刻）' : ''))));
    const body = document.getElementById('tv-body'); body.replaceChildren();
    const ss = shown(cid);
    body.append(h('div', { class: 'sec-t' }, '账上的钱怎么变', h('b', null, '全程 ' + T.days.length + ' 天'), h('div', { class: 'legend' }, ss.map(s => h('span', null, h('i', { class: s[3] ? 'dash' : '', style: { borderTopColor: css(s[2]) } }), s[1])))));
    const wrap = h('div', { class: 'chart-wrap' }), cv = h('canvas'), tip = h('div', { class: 'tip', hidden: '' }); wrap.append(cv, tip); body.append(wrap);
    drawChart(cv, tip, cid, i);
    // 这一天的五个数
    const ks = cid === 'north' ? [['cash', '准备金', '--s-cash'], ['dep', '客户存款', '--s-rev'], ['loan', '贷款余额', '--s-ar'], ['ar', '计提的坏账准备', null], ['rev', '累计利息等收入', null]]
      : [['cash', '经营现金', '--s-cash'], ['rev', '累计收入', '--s-rev'], ['ar', '应收未收', '--s-ar'], ['loan', '欠银行的本金', '--s-loan', 1], ['dep', '存在银行的钱', null]];
    const j = Math.max(0, i - 7);
    body.append(h('div', { class: 'kpis', style: { marginTop: '12px' } }, ks.map(([k, l, col, dash]) => { const a = ser(cid, k) || []; return h('div', { class: 'kpi' }, h('div', { class: 'l' }, col ? h('i', { class: dash ? 'dash' : '', style: { borderTopColor: css(col) } }) : null, l), h('div', { class: 'v num' }, fmt(a[i])), h('div', { class: 'd num' }, i ? '比 ' + (i - j) + ' 天前 ' + sgn((a[i] || 0) - (a[j] || 0)) : '开局')); })));
    if (cid === 'hydro' && ser(cid, 'units')) body.append(h('div', { class: 'note' }, '水电的收入 = 交给电网的电（到此刻 ' + fmt(ser(cid, 'units')[i]) + ' 度）× 合同电价；应收 = 收入 − 已经收回的钱。'));
    if (cid === 'north') body.append(h('div', { class: 'note' }, '银行这一页：准备金是银行自己账上的钱，客户存款是各家公司存进来的钱（银行欠它们的），贷款余额是还挂在账上的贷款本金；核销以后银行账上就没有了，但借款公司自己的报告里仍然记着欠款。'));
    reportsBlock(body, cid);
    bankBlock(body, cid);
    if (cid === 'north' && window.MX && window.MX.mortgageCard()) { body.append(h('div', { class: 'sec-t' }, '房贷与银行', h('b', null, '居民的老房贷、银行收回的本金、计提的减值'))); body.append(window.MX.mortgageCard()); }
    if (cid !== 'north' && cid !== 'eng-a') dividendBlock(body, cid);
    if (window.MX) { body.append(h('div', { class: 'sec-t' }, '被拒原因', h('b', null, '世界不接受的动作，按原因数（到此刻）'))); body.append(window.MX.rejects(cid)); }
  }
  function drawChart(cv, tip, cid, i) {
    const W = 824, H = 318, r = devicePixelRatio || 1; cv.width = W * r; cv.height = H * r; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0);
    const ss = shown(cid), N = T.days.length, m = { l: 64, r: 92, t: 12, b: 62 }, PW = W - m.l - m.r, PH = H - m.t - m.b;
    let lo = 0, hi = 1; ss.forEach(s => ser(cid, s[0]).forEach(v => { if (v < lo) lo = v; if (v > hi) hi = v; }));
    const step = niceStep((hi - lo) / 5); hi = Math.ceil(hi / step) * step; lo = Math.floor(lo / step) * step;
    const X = j => m.l + (N > 1 ? j / (N - 1) : 0.5) * PW, Y = v => m.t + PH * (1 - (v - lo) / (hi - lo)), font = sz => sz + 'px InterV, "PingFang SC", sans-serif';
    c.font = font(11.5); c.textBaseline = 'middle';
    for (let v = lo; v <= hi + step / 2; v += step) { c.strokeStyle = css(Math.abs(v) < step / 2 ? '--line' : '--line-2'); c.lineWidth = 1; c.beginPath(); c.moveTo(m.l, Y(v)); c.lineTo(W - m.r, Y(v)); c.stroke(); c.fillStyle = css('--ink-3'); c.textAlign = 'right'; c.fillText(fmt(v), m.l - 8, Y(v)); }
    c.textAlign = 'center'; const tick = N > 80 ? 14 : N > 40 ? 7 : N > 14 ? 5 : 1;
    for (let j = 0; j < N; j += tick) { c.fillStyle = css('--ink-3'); c.fillText('第' + (T.days[j] + 1) + '天', X(j), H - m.b + 14); }
    // 开市那天
    if (firstOrderT != null && isFinite(firstOrderT)) { const jj = IDX(Math.floor(firstOrderT / DAYMS)); c.strokeStyle = css('--ink-3'); c.setLineDash([2, 4]); c.beginPath(); c.moveTo(X(jj), m.t); c.lineTo(X(jj), H - m.b); c.stroke(); c.setLineDash([]); c.fillStyle = css('--ink-2'); c.textAlign = 'right'; c.fillText('开市', X(jj) - 5, m.t + 8); }
    // 每条线：全程淡淡一条，到此刻为止实线
    ss.forEach(s => { const a = ser(cid, s[0]); c.lineJoin = 'round'; c.lineWidth = 2; c.setLineDash(s[3] ? [5, 4] : []);
      c.strokeStyle = css(s[2]); c.globalAlpha = 0.22; c.beginPath(); a.forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke();
      c.globalAlpha = 1; c.beginPath(); a.slice(0, i + 1).forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke(); c.setLineDash([]);
      c.fillStyle = css(s[2]); c.strokeStyle = css('--bg'); c.beginPath(); c.arc(X(i), Y(a[i]), 4.5, 0, 6.283); c.fill(); c.lineWidth = 2; c.stroke(); });
    // 线尾直接标名字（避开重叠）
    const tags = ss.map(s => ({ s, y: Y(ser(cid, s[0])[i]) })).sort((a, b) => b.y - a.y);           // 从下往上排，挤在一起的往上让
    tags.forEach((t, k) => { t.y = Math.min(t.y, H - m.b - 6); if (k && tags[k - 1].y - t.y < 15) t.y = tags[k - 1].y - 15; });
    c.textAlign = 'left'; c.font = font(12); tags.forEach(t => { c.fillStyle = css('--ink-2'); c.fillText(t.s[1], Math.min(X(i) + 9, W - m.r + 6), t.y); });
    // 此刻
    c.strokeStyle = css('--ink-2'); c.lineWidth = 1; c.beginPath(); c.moveTo(X(i), m.t); c.lineTo(X(i), H - m.b + 4); c.stroke();
    // 事件带：◆ 期末报告（实心=已发布） ● 银行 ▲ 董事会 ★ 分红
    const ey = H - m.b + 38; c.font = font(11.5); c.fillStyle = css('--ink-3'); c.textAlign = 'right'; c.fillText('大事', m.l - 8, ey);
    const evs = EVENTS[cid] || [];
    evs.forEach(e => { const j = IDX(Math.floor(e.t / DAYMS)), x = X(j), past = e.t <= S.t; c.globalAlpha = past ? 1 : 0.3; glyph(c, e.k, x, ey + (e.k === 'board' ? -9 : e.k === 'bank' ? 9 : 0)); c.globalAlpha = 1; });
    c.textAlign = 'left'; c.fillStyle = css('--ink-3'); c.font = font(11); c.fillText('◆ 期末报告　● 银行　▲ 董事会　★ 分红', W - m.r - 214, H - 6);
    if (hover && hover.cid === cid) { const x = X(hover.i); c.strokeStyle = css('--ink-3'); c.setLineDash([3, 3]); c.beginPath(); c.moveTo(x, m.t); c.lineTo(x, H - m.b); c.stroke(); c.setLineDash([]); ss.forEach(s => { c.fillStyle = css(s[2]); c.beginPath(); c.arc(x, Y(ser(cid, s[0])[hover.i]), 3.5, 0, 6.283); c.fill(); }); }
    const at = e => { const rc = cv.getBoundingClientRect(), k = rc.width / W, x = (e.clientX - rc.left) / k; const j = Math.round((x - m.l) / PW * (N - 1)); return j >= 0 && j < N ? j : null; };
    cv.onmousemove = e => { const j = at(e); if (j == null) { cv.onmouseleave(); return; } if (!hover || hover.i !== j) { hover = { cid, i: j }; drawChart(cv, tip, cid, i); } };
    cv.onmouseleave = () => { if (hover) { hover = null; drawChart(cv, tip, cid, i); } };
    if (!hover || hover.cid !== cid) tip.hidden = true;
    cv.onclick = e => { const j = at(e); if (j != null) A.seek(Math.min(A.T1, (T.days[j] + 1) * DAYMS + 60000)); };
    if (hover && hover.cid === cid) {
      const j = hover.i, d = T.days[j], dayEv = evs.filter(e => Math.floor(e.t / DAYMS) === d);
      tip.hidden = false; tip.replaceChildren(h('div', { class: 'tt' }, '第 ' + (d + 1) + ' 天收盘' + (j === N - 1 ? '（运行停在这里）' : '') + ' · 点一下跳到这天'), ss.map(s => h('div', { class: 'r' }, h('i', { class: s[3] ? 'dash' : '', style: { borderTopColor: css(s[2]) } }), h('span', null, s[1]), h('b', { class: 'num' }, fmt(ser(cid, s[0])[j]) + ' 元'))),
        dayEv.length ? h('div', { class: 'ev' }, dayEv.slice(0, 5).map(e => h('div', null, e.txt))) : null);
      const x = X(j); tip.style.left = (x > W * 0.6 ? x - 14 - 300 : x + 14) + 'px'; tip.style.top = '16px';
    }
  }
  function glyph(c, k, x, y) {
    c.beginPath();
    if (k === 'rp' || k === 'rp2') { c.moveTo(x, y - 6); c.lineTo(x + 6, y); c.lineTo(x, y + 6); c.lineTo(x - 6, y); c.closePath(); c.strokeStyle = css('--seal-red'); c.lineWidth = 1.6; if (k === 'rp2') { c.fillStyle = css('--seal-red'); c.fill(); } else { c.fillStyle = css('--bg'); c.fill(); } c.stroke(); }
    else if (k === 'bank') { c.arc(x, y, 4, 0, 6.283); c.fillStyle = css('--s-loan'); c.fill(); }
    else if (k === 'board') { c.moveTo(x, y - 5); c.lineTo(x + 5, y + 4); c.lineTo(x - 5, y + 4); c.closePath(); c.fillStyle = css('--accent'); c.fill(); }
    else if (k === 'div') { c.font = '13px sans-serif'; c.fillStyle = css('--s-rev'); c.textAlign = 'center'; c.fillText('★', x, y); }
  }
  function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9)))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

  function reportsBlock(body, cid) {
    const all = T.reports.filter(r => r.co === cid && !r.missed), vis = all.filter(r => (r.capturedAt || 0) <= S.t);
    body.append(h('div', { class: 'sec-t' }, '期末报告', h('b', null, all.length ? '每 30 天关一次账，系统按账本生成报告，董事打分、批准后经理对外发布' : '这次运行还没到第一次关账'),
      vis.length > 1 ? h('div', { class: 'rp-tabs', style: { marginLeft: 'auto' } }, vis.map(r => h('button', { class: 'chip' + (sel(vis).period === r.period ? ' on' : ''), onclick: () => { V.rp[cid] = r.period; K.mid = ''; renderMid(); } }, '第 ' + r.period + ' 期'))) : null));
    if (!vis.length) { body.append(h('div', { class: 'box dim' }, all.length ? '第一期在第 ' + Math.round(all[0].capturedAt / DAYMS) + ' 天 24:00 关账；拖到那之后就能看到。' : '到运行停下时还没有关过账。')); return; }
    const r = sel(vis), t = S.t, ok = x => x != null && x <= t;
    const ballots = r.ballots.filter(b => ok(b.t)), apprs = r.approvals.filter(a => ok(a.t));
    const steps = [['关账', r.capturedAt, '第 ' + Math.round(r.capturedAt / DAYMS) + ' 天 24:00'], ['经理提交', r.preparedAt, r.preparedAt ? when(r.preparedAt) : '还没交'], ['董事打分', ballots.length ? ballots[ballots.length - 1].t : null, ballots.length + ' / 5 位'],
      ['董事批准', apprs.length >= 3 ? apprs[2].t : null, apprs.length + ' 位批准'], ['签发授权', r.authorizedAt, ok(r.authorizedAt) ? when(r.authorizedAt) : '—'], ['对外发布', r.publishedAt, ok(r.publishedAt) ? when(r.publishedAt) + (r.late ? '（晚了）' : '') : '还没发']];
    const fig = r.fig || {}, used = new Set(), rows = [];
    FIG.forEach(([k, l]) => { if (fig[k] != null && !used.has(l)) { used.add(l); rows.push([l, fig[k]]); } });
    Object.keys(fig).filter(k => /^DEPOSIT-/.test(k) && fig[k]).forEach(k => rows.push([coName(k.slice(8)) + '存在这里的钱', fig[k]]));
    Object.keys(fig).filter(k => /^本期/.test(k)).forEach(k => rows.push([k.replace(/（.*?）/, ''), fig[k]]));
    const chk = (T.reportCheck || []).filter(x => x.co === cid && x.period === r.period), good = chk.length && chk.every(x => x.ok);
    const box = h('div', { class: 'rp' }, h('div', { class: 'stamp' + (ok(r.publishedAt) ? '' : ' pending') }, ok(r.publishedAt) ? '已发布' : '审阅中'),
      h('div', { style: { fontSize: '15px', fontWeight: 650, marginBottom: '10px' } }, c2(cid) + ' 第 ' + r.period + ' 期报告', h('span', { class: 'dim', style: { fontWeight: 400, fontSize: '12.5px', marginLeft: '10px' } }, '截至第 ' + Math.round(r.capturedAt / DAYMS) + ' 天 24:00')),
      h('div', { class: 'rp-flow' }, steps.map(s => h('div', { class: 'st' + (ok(s[1]) ? ' done' : '') }, h('b', null, s[0]), s[2]))),
      ok(r.preparedAt) ? h('div', { class: 'rp-grid' }, rows.map(x => h('div', { class: 'fig' }, h('span', null, x[0]), h('b', { class: 'num' }, fmt(x[1]))))) : h('div', { class: 'dim', style: { fontSize: '13px' } }, '账已经关了，经理还没把报告交给董事会。'),
      h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', marginTop: '10px' } }, ok(r.preparedAt) ? h('button', { class: 'chip', onclick: () => openReport(r) }, '看报告原文') : null,
        chk.length ? h('span', { class: 'dim', style: { fontSize: '12px' } }, good ? '✓ 报告里的现金、收入、应收、借款和上面每天的账一分不差（核了 ' + chk.length + ' 个数）' : '有 ' + chk.filter(x => !x.ok).length + ' 个数和每天的账对不上') : null),
      ballots.length ? h('div', { class: 'votes' }, ballots.map(b => voteRow(b, r))) : null);
    body.append(box);
  }
  const sel = vis => vis.find(r => r.period === V.rp[V.co]) || vis[vis.length - 1];
  const c2 = cid => CO[cid].name;
  function voteRow(b, r) {
    const p = A.P[b.person] || {}, d = A.DEC.find(x => x.person === b.person && x.tool === 'periodic.score' && x.args && x.args.period === r.period);
    return h('div', { class: 'vote', onclick: () => d && A.openDecision(d), title: d ? '看他打分时看到了什么、模型原话' : '' }, h('div', { class: 'nm' }, p.name || b.person, h('small', null, roleOf(b.person))),
      h('div', null, h('div', { class: 'bars' }, Object.keys(DIM).map(k => h('div', { class: 'bar3' }, DIM[k] + ' ' + (b.scores[k] != null ? b.scores[k] : '—'), h('div', { class: 'tr' }, h('div', { style: { width: (b.scores[k] || 0) + '%' } }))))), h('div', { class: 'say' }, '“' + (b.say || '') + '”')));
  }
  function roleOf(pid) { const cid = P2C[pid]; if (!cid) return ''; if (pid === CO[cid].manager) return '经理'; return (T.boards[cid] || {}).chair === pid ? '董事长' : '董事'; }
  function openReport(r) {
    A.openDrawer('rp' + r.co + r.period, h('div', null, h('h2', null, c2(r.co) + ' 第 ' + r.period + ' 期报告'), h('p', null, '系统按第 ' + Math.round(r.capturedAt / DAYMS) + ' 天 24:00 的账本生成，' + (r.preparedBy ? A.nameOf(r.preparedBy) + ' 于' + when(r.preparedAt) + '交给董事会' : '') + (r.publishedAt ? '，' + when(r.publishedAt) + '对外发布' : ''))),
      [A.step(1, '报告原文（系统生成，没有人改过）', h('div', { class: 'box' }, h('pre', null, r.body))),
       A.step(2, '董事怎么看（' + r.ballots.length + ' 位打了分）', h('div', null, r.ballots.map(b => h('div', { class: 'box' }, h('b', null, A.nameOf(b.person)), h('span', { class: 'dim' }, '　' + when(b.t) + '　' + Object.keys(DIM).map(k => DIM[k] + ' ' + b.scores[k]).join('　')), h('div', { style: { marginTop: '6px' } }, b.say)))))]);
  }
  function bankBlock(body, cid) {
    const acts = T.bankActions.filter(b => b.t <= S.t && (cid === 'north' || b.customer === cid) && b.kind !== 'LOAN_ACCRUE');
    if (!acts.length && cid !== 'north') return;
    body.append(h('div', { class: 'sec-t' }, cid === 'north' ? '银行做过的每件事' : '和银行打的交道', h('b', null, acts.length + ' 条，含被拒的')));
    if (!acts.length) { body.append(h('div', { class: 'box dim' }, '到此刻还没有。')); return; }
    body.append(h('div', { class: 'box' }, h('table', { class: 't' }, h('tr', null, ['时间', '谁', '事项', '对象', '结果'].map(x => h('th', null, x))),
      acts.slice(-40).reverse().map(b => h('tr', null, h('td', { class: 'num' }, when(b.t)), h('td', null, b.person ? A.nameOf(b.person) : (b.approvedBy ? '批准人 ' + A.nameOf(b.approvedBy) : '系统')),
        h('td', null, b.kind === 'LOAN_STATE' ? '贷款 ' + b.loan + '（' + (b.purpose || '') + '）' : BANKZH[b.kind] || b.kind), h('td', null, coName(b.customer)),
        h('td', { class: b.accepted === false ? 'dim' : '' }, b.kind === 'LOAN_STATE' ? (LOANST[b.status] || b.status) + '，本金 ' + fmt(b.amount) + '，未还 ' + fmt(b.drawn) : b.accepted === false ? '被拒：' + (A.NM ? A.NM.reason(b.reason, 'bank') : (b.reason || '')) : (b.receipt || '').replace(/accepted=true;reason=ACCEPTED;?/, '').replace(/;/g, '，') || '办成'))))));
  }
  function dividendBlock(body, cid) {
    const sym = CO[cid].sym, sch = T.dividends.schemes.filter(s => s.symbol === sym), pays = T.dividends.payments;
    body.append(h('div', { class: 'sec-t' }, '现金分红', h('b', null, '召集董事会 → 表决 → 授权 → 公告 → 登记 → 除息 → 付钱')));
    if (!sch.length) { body.append(h('div', { class: 'box dim' }, '这次运行里这家公司没有提过分红方案。')); return; }
    sch.forEach(s => { const steps = (T.dividends.steps || []).filter(x => x.scheme === s.schemeId && x.t <= S.t), pd = pays.filter(p => p.schemeId === s.schemeId && p.atMillis <= S.t);
      body.append(h('div', { class: 'box' }, h('div', { class: 'div-row' }, h('b', null, '每股 ' + s.perShare + ' 元'), h('span', null, PHASE[(steps[steps.length - 1] || {}).phase] || '还没提出')),
        h('div', { class: 'div-row' }, h('span', null, '登记日 ' + dayLabel(s.recordAtMillis) + ' · 除息日 ' + dayLabel(s.exAtMillis) + ' · 付款日 ' + dayLabel(s.payAtMillis)), h('span', null, pd.length ? '已付 ' + fmt(pd.reduce((a, p) => a + +p.amount, 0)) + ' 元' : '')),
        steps.length ? h('div', { class: 'tl' }, steps.map(x => h('div', { class: 'it' }, h('div', { class: 'tm num' }, when(x.t)), h('div', { class: 'tx' }, PHASE[x.phase] || x.phase)))) : null)); });
  }

  // ---------- 中：总览 ----------
  function overview(i) {
    document.getElementById('tv-head').replaceChildren(h('h1', null, '全镇总览', h('small', null, '七家经营公司 + 一家银行 · ' + dayLabel(T.days[i] * DAYMS) + '收盘')),
      h('div', { class: 'who' }, h('span', { class: 'dim' }, T.note + '每家公司的线都在同一条时间轴上；点一张小图进入那家公司。')));
    const body = document.getElementById('tv-body'); body.replaceChildren();
    body.append(h('div', { class: 'sec-t' }, '各家的现金和累计收入', h('div', { class: 'legend' }, h('span', null, h('i', { style: { borderTopColor: css('--s-cash') } }), '现金'), h('span', null, h('i', { style: { borderTopColor: css('--s-rev') } }), '累计收入（银行：客户存款）'))));
    const grid = h('div', { class: 'multi' }); body.append(grid);
    T.cos.forEach(c => { const cv = h('canvas'); grid.append(h('div', { class: 'mcard', onclick: () => pick(c.id) }, h('div', { class: 't' }, h('b', null, c.name), h('span', { class: 'v num' }, fmt(ser(c.id, 'cash')[i]))), cv));
      mini(cv, [ser(c.id, 'cash'), ser(c.id, c.id === 'north' ? 'dep' : 'rev')], i); });
    // 期末报告一览
    const per = [...new Set(T.reports.filter(r => !r.missed).map(r => r.period))].sort((a, b) => a - b);
    body.append(h('div', { class: 'sec-t' }, '期末报告一览', h('b', null, per.length ? '格子里是发布的日子和董事打的平均分；点格子看报告' : '这次运行还没到第一次关账')));
    if (per.length) body.append(h('table', { class: 'rm' }, h('tr', null, h('th', null, '公司'), per.map(p => h('th', null, '第 ' + p + ' 期'))), T.cos.map(c => h('tr', null, h('td', null, c.name), per.map(p => {
      const r = T.reports.find(x => x.co === c.id && x.period === p && !x.missed); if (!r || (r.capturedAt || 0) > S.t) return h('td', { class: 'dim' }, r ? '还没关账' : '—');
      const bs = r.ballots.filter(b => b.t <= S.t), sc = bs.flatMap(b => Object.values(b.scores).map(Number)), avg = sc.length ? Math.round(sc.reduce((a, b) => a + b, 0) / sc.length) : null;
      return h('td', { class: 'c', onclick: () => { V.rp[c.id] = p; pick(c.id); } }, (r.publishedAt || Infinity) <= S.t ? h('span', null, '✓ ' + dayLabel(r.publishedAt) + '发布') : h('span', { class: 'dim' }, r.preparedAt && r.preparedAt <= S.t ? '董事审阅中' : '等经理提交'), avg != null ? h('span', { class: 'dim' }, ' · ' + avg + ' 分') : null); })))));
    // 开市以后的股价
    if (A.HAS_MARKET) {
      const open = firstOrderT <= S.t;
      body.append(h('div', { class: 'sec-t' }, '股市', h('b', null, open ? '第 ' + (Math.floor(firstOrderT / DAYMS) + 1) + ' 天开市 · 点一只股票去看盘口和每笔成交' : '第 ' + (Math.floor(firstOrderT / DAYMS) + 1) + ' 天开市，现在还没开')));
      if (open) body.append(h('div', { class: 'mkt' }, A.SYMS.map(s => { const lt = A.lastTrade(s, S.t), ref = A.REF[s], chg = lt ? (lt.price / ref - 1) * 100 : null;
        return h('div', { onclick: () => { A.S.sym = s; A.setView('market'); } }, (A.COMPANY[s] || [s])[0], h('b', { class: 'num ' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') }, lt ? lt.price.toFixed(2) : '—'), h('span', { class: 'dim num' }, chg == null ? '还没成交' : '比开盘参考价 ' + (chg >= 0 ? '+' : '−') + Math.abs(chg).toFixed(1) + '%')); })));
    }
    const dv = T.dividends.schemes; body.append(h('div', { class: 'sec-t' }, '现金分红', h('b', null, dv.length ? dv.length + ' 个方案' : '这次运行里还没有公司提过分红方案')));
    if (dv.length) body.append(h('div', { class: 'box' }, dv.map(s => h('div', { class: 'div-row' }, h('span', null, ((T.cos.find(c => c.sym === s.symbol) || {}).name || s.symbol) + ' 每股 ' + s.perShare + ' 元'), h('span', null, PHASE[s.phase] || s.phase)))));
    if (T.check) body.append(h('div', { class: 'note' }, '核对：每天的余额和运行时每天记下的账户快照（accounts.jsonl）对了 ' + T.check.n + ' 个数' + (T.check.exact != null ? '（' + T.check.exact + ' 个一分不差）' : '') + '；期末报告里的数和每天的账对了 ' + (T.reportCheck || []).length + ' 个，' + ((T.reportCheck || []).every(x => x.ok) ? '全部一致。' : '有对不上的。') + (T.check.maxAbsDiff > 0.01 ? '快照是运行中途取的，同一毫秒里钱刚从一个户转到另一个户时会差一点（最大 ' + fmt(T.check.maxAbsDiff) + ' 元，两边合计不变）。' : '')));
  }
  function mini(cv, arrs, i) {
    const W = 380, H = 74, r = devicePixelRatio || 1; cv.width = W * r; cv.height = H * r; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0);
    const all = arrs.flat().filter(v => v != null), lo = Math.min(0, ...all), hi = Math.max(1, ...all), N = arrs[0].length, X = j => 2 + j / Math.max(1, N - 1) * (W - 4), Y = v => H - 4 - (v - lo) / (hi - lo) * (H - 10);
    c.strokeStyle = css('--line-2'); c.lineWidth = 1; c.beginPath(); c.moveTo(0, Y(0)); c.lineTo(W, Y(0)); c.stroke();
    ['--s-cash', '--s-rev'].forEach((col, k) => { const a = arrs[k]; if (!a) return; c.strokeStyle = css(col); c.lineWidth = 1.8; c.lineJoin = 'round'; c.globalAlpha = 0.22; c.beginPath(); a.forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke(); c.globalAlpha = 1; c.beginPath(); a.slice(0, i + 1).forEach((v, j) => j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v))); c.stroke(); });
    c.strokeStyle = css('--ink-3'); c.beginPath(); c.moveTo(X(i), 0); c.lineTo(X(i), H); c.stroke();
  }

  // ---------- 右：董事会和决定流 ----------
  function category(d) {
    const t = d.tool || '';
    if (/^periodic\./.test(t)) return '期末报告'; if (/dividend/.test(t) || /DIVIDEND|dividend/.test(d.meeting || '') || ((d.args || {}).topic || '') === 'DIVIDEND') return '分红';
    if (/^board\./.test(t) || t === 'platform.post') return '董事会'; if (/^bank\./.test(t)) return '银行'; if (/^role\.(reading|library)/.test(t)) return '阅读'; if (t === 'role.wait') return '等待';
    if (/^personal\./.test(t)) return '交易'; return '经营';
  }
  function renderRight() {
    const arr = V.co === 'all' ? DEC_T : DEC_BY[V.co] || [], n = A.upto(arr, S.t), key = [V.co, V.ff, n, document.documentElement.dataset.theme, S.sel].join('|'); if (key === K.right) return; K.right = key;
    document.getElementById('tv-rt').textContent = V.co === 'all' ? '经理和董事做了什么（全部公司）' : CO[V.co].name + '的经理和董事做了什么';
    // 董事会
    const bx = document.getElementById('tv-board'); bx.replaceChildren();
    if (V.co !== 'all') {
      const b = T.boards[V.co] || {}, mgr = CO[V.co].manager;
      bx.append(h('div', { class: 'board' }, [mgr].concat(b.seats || []).filter(Boolean).map(pid => A.P[pid] ? h('button', { class: 'chip', onclick: () => A.openPerson(A.P[pid]) }, A.P[pid].name + ' · ' + (pid === mgr ? '经理' : pid === b.chair ? '董事长' : '董事')) : null)));
      const ms = (b.meetings || []).filter(m => (m.createdAt || 0) <= S.t);
      if (ms.length) bx.append(h('div', { class: 'mt-list' }, ms.slice().reverse().map(m => { const v = Object.values(m.votes || {}), y = v.filter(x => x === 'YES').length, no = v.filter(x => x === 'NO').length, ab = v.filter(x => x === 'ABSTAIN').length, done = (m.closesAt || 0) <= S.t;
        return h('div', { class: 'mt' }, h('span', { class: 'tm num' }, when(m.createdAt)), h('span', null, h('b', null, TOPIC[m.topic] || m.id), (m.lines || []).length ? h('span', { class: 'dim' }, ' · ' + m.lines.map(l => '第' + l.period + '期' + (l.category === 'PROCUREMENT' ? '采购' : '人工') + '上限 ' + fmt(+l.amount)).join('、')) : null, m.appoint ? h('span', { class: 'dim' }, ' · ' + (m.appointAction === 'APPOINT' ? '任命 ' : '') + A.nameOf(m.appoint)) : null, m.div && m.div.perShare ? h('span', { class: 'dim' }, ' · 每股 ' + (+m.div.perShare) + ' 元') : null), h('span', null, (done ? (MSTATUS[m.status] || m.status || '') : '进行中') + (v.length ? ' · 赞成 ' + y + (no ? ' 反对 ' + no : '') + (ab ? ' 弃权 ' + ab : '') : ''))); })));
    }
    const ff = document.getElementById('tv-ff'); ff.replaceChildren(...CAT.map(k => h('button', { class: 'chip' + (V.ff === k ? ' on' : ''), onclick: () => { V.ff = k; K.right = ''; renderRight(); } }, k)));
    const box = document.getElementById('tv-feed'); box.replaceChildren(); let shown = 0, total = 0;
    for (let j = n - 1; j >= 0; j--) {
      const d = arr[j], cat = category(d); if (cat === '等待' || (V.ff !== '全部' && cat !== V.ff) || (V.ff === '全部' && cat === '阅读')) continue; total++;
      if (shown >= 80) continue;
      const p = A.P[d.person] || {}, rep = (d.reports || []).slice(-1)[0], bad = rep && rep.accepted === false;
      box.append(h('div', { class: 'card' + (S.sel === 'd' + d.n ? ' on' : ''), onclick: () => A.openDecision(d) },
        h('div', { class: 'tm num' }, dayLabel(d.t).replace(' 天', '天').replace('第 ', '第'), h('br'), A.hms(d.t).slice(0, 5)),
        h('div', { class: 'who' }, V.co === 'all' ? h('span', { class: 'co-tag' }, CO[d.co].name) : null, A.nameOf(d.person), h('small', null, roleOf(d.person)), A.badge(d.model), d.mode === 'secretary' ? h('span', { class: 'tag' }, '秘书代办') : null),
        h('div', { class: 'act' }, h('span', { class: 'tag' + (cat === '期末报告' || cat === '董事会' ? ' say' : '') }, A.TOOL[d.tool] || d.tool || '出错'), actionText(d) || (d.tool && /^board\./.test(d.tool) ? boardText(d) : ''), bad ? h('span', { class: 'tag bad', title: rep.reason || '' }, '被拒：' + (A.NM ? A.NM.reason(rep.reason, d.tool) : (rep.reason || ''))) : null),
        h('div', { class: 'why say3' }, d.basis || d.error || '')));
      shown++;
    }
    if (!shown) box.append(h('div', { class: 'empty' }, '到这一刻还没有这类动作。'));
    document.getElementById('tv-rnote').textContent = total + ' 次' + (total > shown ? '，显示最近 ' + shown : '');
  }
  function boardText(d) { const a = d.args || {}; return [a.topic ? TOPIC[a.topic] || a.topic : '', a.personPartyId ? '提名 ' + A.nameOf(a.personPartyId) : '', a.vote ? ({ YES: '赞成', NO: '反对', ABSTAIN: '弃权' }[a.vote] || a.vote) : '', a.recused ? '申报回避' : ''].filter(Boolean).join(' · '); }

  function render() { if (!A) init(); renderLeft(); renderMid(); renderRight(); }
  function key(k) { if (k === '0') pick('all'); else if (T.cos[+k - 1]) pick(T.cos[+k - 1].id); }
  window.TOWNVIEW = { render, key, actionText };
})();
