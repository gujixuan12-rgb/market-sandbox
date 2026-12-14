/* 看盘要素和个人账户（上帝视角用）。全部从这次运行的导出里算，只看拖动条所在的这一刻（S.t），不偷看后面。
 *   MX.strip(股票)      走势图上面的一行：今开 最高 最低 昨收 振幅 成交量 成交额 / 换手率 总市值 每股净资产 市净率 市盈率 股息
 *   MX.statsTable(股票) 公司档案里的「行情要素」：同上，每一项写清楚怎么算的
 *   MX.account(人)      人物抽屉里的证券账户：总览、持仓、收益曲线、交易统计、当日委托和成交
 *   MX.rejects(公司)    经营页：这家公司被拒的动作，按原因数
 * 依赖 app.js 启动后挂出来的 window.APP。
 */
(function () {
  'use strict';
  const DAY = 86400000, PERIOD = 30 * DAY;
  const A = () => window.APP;
  const f2 = v => v == null || !isFinite(v) ? '—' : v.toFixed(2);
  const pct = (v, sign) => v == null || !isFinite(v) ? '—' : (sign && v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(2) + '%';
  const money = v => { if (v == null || !isFinite(v)) return '—'; const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e8 ? s + (a / 1e8).toFixed(2) + ' 亿' : a >= 1e4 ? s + (a / 1e4).toFixed(2) + ' 万' : s + a.toFixed(2); };
  const signMoney = v => (v > 0 ? '+' : '') + money(v);
  const cls = v => v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : '';
  const PHASE = { PROPOSED: '已提出', AUTHORIZED: '已授权', ANNOUNCED: '已公告', RECORDED: '已登记', REGISTERED: '已登记', EX: '已除息', EX_BOOKED: '已除息', PAID: '已派息', SETTLED: '已派息', CANCELLED: '已取消' };
  // 分红方案（town.js）：导出里没有每个持有人的分红入账，这里按「登记日收盘时的持股 × 每股金额」在派息那一刻记进账户
  function divSchemes() { const D = window.TOWN && window.TOWN.dividends; if (!D) return []; return (D.schemes || []).filter(s => s.phase !== 'CANCELLED').map(s => { const pay = (D.payments || []).find(p => p.schemeId === s.schemeId); return { s, sym: s.symbol, per: +s.perShare, recordAt: s.recordAtMillis, exAt: s.exAtMillis, payAt: pay ? pay.atMillis : null, total: pay ? pay.amount : null, steps: (D.steps || []).filter(x => x.scheme === s.schemeId) }; }); }

  // ---------- 一只股票 ----------
  function equityOf(f) {
    if (!f) return null;
    for (const k of ['权益', 'E', 'equity']) if (f[k] != null) return +f[k];
    if (f['资产'] != null && f['负债'] != null) return f['资产'] - f['负债'];
    if (f.A != null && f.L != null) return f.A - f.L;
    if (f.assets != null && f.liabilities != null) return f.assets - f.liabilities;
    if (f['现金'] != null) return (f['现金'] || 0) + (f['合同资产'] || 0) + (f['应收'] || 0) + (f['质保应收'] || 0) - (f['减值'] || 0) - (f['应付'] || 0);   // 工程公司的报表没有“权益”一栏，按科目加减
    return null;
  }
  function stats(sym, t) {
    const P = A(), R = P.R, co = R.companies.find(c => c.symbol === sym) || {}, shares = +co.shares || 0;
    const all = P.tradesOf[sym] || [], d0 = P.dayOf(t) * DAY, day = all.filter(x => x.t >= d0 && x.t <= t);
    const lt = P.lastTrade(sym, t), pc = P.prevClose(sym, t), last = lt ? lt.price : null, px = last != null ? last : pc;
    const o = { sym, shares, pc, ref: P.REF[sym], last, chg: last != null ? last / pc - 1 : null };
    if (day.length) { o.open = day[0].price; o.high = Math.max(...day.map(x => x.price)); o.low = Math.min(...day.map(x => x.price)); o.amp = (o.high - o.low) / pc; }
    o.vol = day.reduce((a, x) => a + x.qty, 0); o.amt = day.reduce((a, x) => a + x.qty * x.price, 0);
    o.turn = shares ? o.vol / shares : null;
    o.mcap = px * shares;
    o.since = o.ref ? px / o.ref - 1 : null; o.today = day.length > 0;
    const T = window.TOWN;
    if (T && T.reports && co.issuer) {
      const pub = T.reports.filter(r => r.co === co.issuer && !r.missed && r.publishedAt != null && r.publishedAt <= t && r.fig).sort((a, b) => a.period - b.period);
      o.nPub = pub.length;
      const lastR = pub[pub.length - 1], eq = lastR ? equityOf(lastR.fig) : null;
      if (eq != null && shares) { o.bvps = eq / shares; o.pb = px / o.bvps; o.eqPeriod = lastR.period; }
      let annual = null;
      if (pub.length >= 2) {
        const e1 = equityOf(pub[0].fig), en = equityOf(lastR.fig);
        if (e1 != null && en != null) { annual = (en - e1) / (pub.length - 1) * 365 / 30; o.peNote = '按已公布 ' + pub.length + ' 期年化（利润 = 两期之间权益的增加）'; }
      } else if (lastR && lastR.fig.profit != null) { annual = lastR.fig.profit / (lastR.period * 30) * 365; o.peNote = '按已公布 ' + pub.length + ' 期年化（报表里的利润）'; }
      else o.peNote = pub.length ? '只公布了 1 期报告，还算不出利润' : '还没有公布过期末报告';
      if (annual != null) { o.profitY = annual; o.pe = annual > 0 ? o.mcap / annual : null; o.loss = annual <= 0; }
    }
    const D = T && T.dividends;
    if (D) {
      const sc = (D.schemes || []).filter(s => s.symbol === sym).map(s => ({ s, steps: (D.steps || []).filter(x => x.scheme === s.schemeId && x.t <= t) })).filter(x => x.steps.length);
      if (sc.length) { const x = sc[sc.length - 1]; o.div = x.s.perShare; o.exToday = x.s.exAtMillis && Math.floor(x.s.exAtMillis / DAY) === Math.floor(t / DAY); o.divPhase = PHASE[x.steps[x.steps.length - 1].phase] || ''; o.divYield = px ? x.s.perShare / px : null; }
    }
    return o;
  }
  // 参考价说明：有的运行按第一期每股净资产定上市参考价（导出里 ref0 是开局占位价），有的运行开局统一定价
  const REF_NOTE = () => { const P = A(), R = P.R, live = R.companies.filter(c => P.COMPANY[c.symbol]);
    if (live.some(c => c.ref0 != null && c.ref0 !== c.ref)) return '上市参考价 = 第一期每股净资产（开市时交易所给的参考价）：' + live.map(c => P.COMPANY[c.symbol][0] + ' ' + (+c.ref).toFixed(2)).join('、') + '。昨收没有成交时就用它；累计涨跌也和它比。';
    const refs = {}; live.forEach(c => { (refs[c.ref] = refs[c.ref] || []).push(P.COMPANY[c.symbol][0]); });
    const ks = Object.keys(refs).sort((a, b) => refs[b].length - refs[a].length);
    return '参考价是开局时内核给的：' + ks.map(k => (refs[k].length > 2 ? '大多数公司' : refs[k].join('、')) + ' ' + (+k).toFixed(2) + ' 元').join('，') + '。所以刚开市时好几家的价格都在 ' + (+ks[0]).toFixed(0) + ' 元附近、开盘价也常常一样。'; };
  function items(o) {
    const halted = A().NM && A().NM.halted(o.sym);
    if (halted) return [['状态', '停业', '这家公司在这次运行里停业：不经营，股票不能买卖', '']];
    return [
      ['今开', f2(o.open), '今天第一笔成交的价格', cls((o.open || 0) - o.pc)], ['最高', f2(o.high), '今天到此刻的最高成交价', cls((o.high || 0) - o.pc)], ['最低', f2(o.low), '今天到此刻的最低成交价', cls((o.low || 0) - o.pc)],
      [o.exToday ? '昨收（除息）' : '昨收', f2(o.pc), (o.exToday ? '今天是除息日：昨收已经减掉每股分红 ' + f2(o.div) + ' 元（除息参考价）。' : '前一个交易日最后一笔成交价；还没有成交过就用参考价；除息日要减掉每股分红。') + REF_NOTE(), ''],
      ['振幅', o.amp != null ? pct(o.amp) : '—', '（最高 − 最低）÷ 昨收', ''], ['成交量', o.vol ? o.vol.toLocaleString('en-US') + ' 股' : '—', '今天到此刻成交的股数', ''], ['成交额', o.amt ? money(o.amt) : '—', '今天到此刻成交的金额（价格 × 股数）', ''],
      ['换手率', o.turn ? pct(o.turn) : '—', '成交量 ÷ 总股本 ' + o.shares.toLocaleString('en-US') + ' 股（导出里没有流通股数，按总股本算）', ''],
      ['总市值', money(o.mcap), '现价（还没成交就用昨收）× 总股本', ''],
      ['每股净资产', o.bvps != null ? f2(o.bvps) : '—', o.bvps != null ? '第 ' + o.eqPeriod + ' 期经营报告里的权益 ÷ 总股本（点一下打开这份报告）' : '还没有公布过期末报告', '', o.bvps != null ? o.eqPeriod : null],
      ['市净率', o.pb != null ? f2(o.pb) : '—', '现价 ÷ 每股净资产' + (o.bvps != null ? '；净资产来自第 ' + o.eqPeriod + ' 期经营报告（点一下打开）' : ''), '', o.bvps != null ? o.eqPeriod : null],
      ['市盈率', o.loss ? '亏损' : o.pe != null ? f2(o.pe) : '—', '总市值 ÷ 一年的利润。' + (o.peNote || ''), o.loss ? 'down' : ''],
      ['上市以来', pct(o.since, true), '现价和开局参考价 ' + f2(o.ref) + ' 比（不是今天的涨跌；今天的涨跌和昨收比）', cls(o.since || 0)],
      ['股息', o.div != null ? '每股 ' + o.div.toFixed(2) : '—', o.div != null ? '分红方案' + o.divPhase + '；按现价算股息率 ' + pct(o.divYield) : '这次运行里还没有分红方案', ''],
    ];
  }
  function strip(sym) {
    const P = A(), h = P.h, o = stats(sym, P.S.t);
    const iss = (P.R.companies.find(c => c.symbol === sym) || {}).issuer;
    return h('div', { class: 'mx-strip', title: '点一下看每一项是怎么算的', onclick: () => P.openCompany(sym) }, items(o).map(([l, v, tip, c, rp]) => h('div', { title: tip, class: rp ? 'rp' : null, onclick: rp ? e => { e.stopPropagation(); openReport(iss, rp); } : null }, h('span', null, l), h('b', { class: 'num ' + c }, v))));
  }
  function statsTable(sym) {
    const P = A(), h = P.h, o = stats(sym, P.S.t);
    return h('div', { class: 'box' }, h('table', { class: 't mx-t' }, items(o).map(([l, v, tip, c, rp]) => h('tr', null, h('td', null, l), h('td', { class: 'num ' + c }, v), h('td', { class: 'dim' }, tip, rp ? h('a', { style: { marginLeft: '8px', cursor: 'pointer' }, onclick: () => openReport((A().R.companies.find(x => x.symbol === sym) || {}).issuer, rp) }, '看第 ' + rp + ' 期报告 →') : null)))));
  }

  // ---------- 一个人的证券账户 ----------
  // ---------- 账户主体：一个人的个人户，或者基金这种机构户 ----------
  //   { key, name, pid（个人户的主人）, acc（证券账户号）, cash0, hold0（开市那一刻）, persons（这个账户背后做决定的人）, ready }
  //   居民、全职投资者：开局账户写在导出的名册里（account0 / holdings0）
  //   基金账户 ACC-FUND 和基金四岗员工的个人户：名册里没有，从他们最早一次决定时看到的提示词里读（accounts / holdings / holdingCosts）
  const ENTS = {};
  const FUND_ACC = 'ACC-FUND', FUND_NAME = '综合资产管理机构 · 基金账户';
  const fundStaff = () => A().R.people.filter(p => p.kind === '基金四岗');
  const isFundStaff = p => p && p.kind === '基金四岗';
  // 开局账户文件（tools/opening_holdings.py 读开局第 0 帧写的 opening.js）：每个账户的主人、现金、持仓。
  // 有它就用它补齐名册里没有开局账户的人（董事、经理的个人证券户，内部人员的户，基金账户），不用再去翻提示词。
  const OPEN = () => (window.OPENING && window.OPENING.accounts) || null;
  const isFounderAcc = a => /FOUNDER/i.test(a.accountId) || /-founder$/.test(a.owner || '');
  function preOpenCash(acc, t0) { let s = 0; A().R.events.forEach(e => { if (e.type === 'cash' && e.t <= t0 && (e.from === acc || e.to === acc)) s += e.to === acc ? +e.amount : -e.amount; }); return s; }
  function ownerName(o) { const P = A(), p = P.P[o]; if (p) return p.name; const m = /^household-0*(\d+)$/.exec(o || ''); return m ? '第 ' + m[1] + ' 户' : (P.NM ? P.NM.disp(o) : o); }
  function openingOf(owner) { const L = OPEN(); if (!L) return []; return L.filter(a => a.owner === owner && !isFounderAcc(a)).sort((a, b) => (/^HOUSEHOLD/.test(b.accountId) ? 1 : 0) - (/^HOUSEHOLD/.test(a.accountId) ? 1 : 0) || a.accountId.localeCompare(b.accountId)); }
  function entFromOpening(a, p, key, label) {
    const t0 = openT();
    return { key, name: label || (p ? p.name : ownerName(a.owner)), pid: p ? p.id : null, acc: a.accountId, cash0: (a.cash || 0) + preOpenCash(a.accountId, t0),
      hold0: Object.keys(a.holdings || {}).map(s => ({ sym: s, qty: a.holdings[s], cost: A().REF[s] || null })), persons: p ? [p.id] : [], ready: true,
      kind: p ? p.kind : '名册外的账户', style: p && p.style, model: p && p.model, staff: isFundStaff(p), src: { opening: true, acc: a.accountId } };
  }
  function entOf(x) {
    if (x && x.key && x.persons) return x;     // 已经是账户主体
    if ((x === 'fund' || (x && x.key === 'fund')) && !ENTS.fund && OPEN()) { const a = OPEN().find(y => y.accountId === FUND_ACC); if (a) ENTS.fund = Object.assign(entFromOpening(a, null, 'fund', FUND_NAME), { persons: fundStaff().map(p => p.id), kind: '基金账户', model: '', fund: true }); }
    if (x === 'fund' || (x && x.key === 'fund')) return ENTS.fund || (ENTS.fund = { key: 'fund', name: FUND_NAME, pid: null, acc: FUND_ACC, persons: fundStaff().map(p => p.id), ready: false, kind: '基金账户', model: '', fund: true });
    const p = x;
    if (ENTS['p:' + p.id]) return ENTS['p:' + p.id];
    if (p.account0 && p.account0.accountId) return (ENTS['p:' + p.id] = { key: 'p:' + p.id, name: p.name, pid: p.id, acc: p.account0.accountId, cash0: parseFloat(p.account0['现金'] || 0) || 0, hold0: (p.holdings0 || []).map(parseHold).filter(Boolean), persons: [p.id], ready: true, kind: p.kind, style: p.style, model: p.model });
    const oa = openingOf(p.id);
    if (oa.length) return (ENTS['p:' + p.id] = entFromOpening(oa[0], p, 'p:' + p.id));
    if (isFundStaff(p) || A().R.orders.some(o => o.person === p.id && o.account && o.account !== FUND_ACC)) return (ENTS['p:' + p.id] = { key: 'p:' + p.id, name: p.name, pid: p.id, acc: null, persons: [p.id], ready: false, kind: p.kind, style: p.style, model: p.model, staff: isFundStaff(p) });
    return null;
  }
  // 从一段提示词里读账户：现金、持仓、成本
  function parseAccounts(u) {
    const out = { accounts: {}, hold: {}, cost: {}, owned: null, avail: null }; let m;
    if ((m = /"ownedAccounts":\s*\[\s*\{"accountId":\s*"([^"]+)"/.exec(u))) out.owned = m[1];
    if ((m = /"tradingAvailableCash":\s*"([\d.]+)"/.exec(u))) out.avail = +m[1];
    const ra = /\{"accountId":\s*"([^"]+)",\s*"kind":\s*"(\w+)",\s*"cash":\s*"([\d.]+)"/g, rh = /\{"accountId":\s*"([^"]+)",\s*"symbol":\s*"([^"]+)",\s*"quantity":\s*(\d+)/g, rc = /\{"accountId":\s*"([^"]+)",\s*"symbol":\s*"([^"]+)",\s*"averageCost":\s*"([\d.]+)"/g;
    while ((m = ra.exec(u))) out.accounts[m[1]] = { kind: m[2], cash: +m[3] };
    while ((m = rh.exec(u))) (out.hold[m[1]] = out.hold[m[1]] || {})[m[2]] = +m[3];
    while ((m = rc.exec(u))) (out.cost[m[1]] = out.cost[m[1]] || {})[m[2]] = +m[3];
    return out;
  }
  function loadEnt(ent) {
    if (ent.ready) return Promise.resolve(ent);
    if (ent._p) return ent._p;
    const P = A(), t0 = openT();
    const firstTrade = P.R.orders.filter(o => ent.acc ? o.account === ent.acc : o.person === ent.pid).reduce((a, o) => Math.min(a, o.t), Infinity);
    const cands = P.R.decisions.filter(d => ent.persons.includes(d.person) && d.hasPrompt && (window.PROMPT_CHUNK || {})[d.n] != null).sort((a, b) => a.t - b.t || a.n - b.n).slice(0, 12);
    ent._p = (async () => {
      for (const d of cands) {
        const pr = await P.loadPrompt(d.n); if (!pr || !pr.user) continue;
        const a = parseAccounts(pr.user);
        const acc = ent.acc || a.owned || Object.keys(a.accounts).find(k => a.accounts[k].kind === 'PERSONAL');
        if (!acc || (!a.accounts[acc] && (ent.fund || a.avail == null))) continue;
        ent.acc = acc; ent.cash0 = a.accounts[acc] ? a.accounts[acc].cash : a.avail;     // 员工的个人户：提示词里写着他自己的账户号和此刻可用现金
        ent.hold0 = Object.keys(a.hold[acc] || {}).map(s => ({ sym: s, qty: a.hold[acc][s], cost: (a.cost[acc] || {})[s] != null ? a.cost[acc][s] : null })).filter(x => x.qty > 0);
        ent.src = { n: d.n, t: d.t, person: d.person, beforeTrades: d.t <= firstTrade };
        break;
      }
      if (ent.acc == null) { ent.acc = ent.fund ? FUND_ACC : null; ent.cash0 = 0; ent.hold0 = []; ent.src = null; }
      ent.ready = true; return ent;
    })();
    return ent._p;
  }
  const ordersOf = ent => A().R.orders.filter(o => ent.acc && o.account ? o.account === ent.acc : o.person === ent.pid && (!o.account || o.account !== FUND_ACC));
  // 一笔成交是不是这个账户的：看委托单上的账户（交易员替基金下的单记在基金账上，不算他自己的）
  function sideOf(x, ent) {
    const O = A().ORD, bo = O[x.buyOrder], so = O[x.sellOrder];
    const buy = bo && bo.account ? bo.account === ent.acc : x.buyer === ent.pid && !!ent.pid;
    const sell = so && so.account ? so.account === ent.acc : x.seller === ent.pid && !!ent.pid;
    return buy ? 'B' : sell ? 'S' : null;
  }
  function parseHold(x) {
    if (typeof x === 'string') { const m = /^(\S+)\s+(\d+)\s*股.*?成本\s*([\d.]+)/.exec(x) || /^(\S+)\s+(\d+)\s*股/.exec(x); return m ? { sym: m[1], qty: +m[2], cost: m[3] ? +m[3] : null } : null; }
    return x && x.symbol ? { sym: x.symbol, qty: +(x['股数'] || x.qty || 0), cost: x['成本'] != null ? +x['成本'] : null } : null;
  }
  // 开市那一刻（导出里的开局账户就是这一刻的：开市前发的工资、付的账单已经算进去了）
  function openT() { const R = A().R, f = Math.min((R.orders[0] || {}).t || Infinity, (R.trades[0] || {}).t || Infinity); return isFinite(f) ? Math.floor(f / DAY) * DAY + 9.25 * 3600000 : A().T0; }
  function ledger(ent) {
    const P = A(), R = P.R, id = ent.acc, t0 = openT();
    const evs = [];
    R.events.forEach(e => { if (e.type === 'cash' && id && e.t > t0 && (e.from === id || e.to === id)) evs.push({ t: e.t, cash: e.to === id ? +e.amount : -e.amount, what: e.what, kind: flowKind(e, id) }); });
    R.trades.forEach(x => { const s = sideOf(x, ent); if (s) evs.push({ t: x.t, buy: s === 'B', x }); });
    divSchemes().forEach(d => { if (d.payAt == null || d.s.phase !== 'SETTLED') return;
      let q = ((ent.hold0 || []).find(x => x.sym === d.sym) || {}).qty || 0;
      evs.forEach(e => { if (e.x && e.x.symbol === d.sym && e.t <= d.recordAt) q += e.buy ? e.x.qty : -e.x.qty; });
      if (q > 0) evs.push({ t: d.payAt, cash: Math.round(q * d.per * 100) / 100, kind: 'div', what: '分红 ' + d.sym + ' ' + q + ' 股 × ' + d.per, divQty: q, div: d });
    });
    evs.sort((a, b) => a.t - b.t);
    return { t0, cash0: ent.cash0 || 0, hold0: ent.hold0 || [], evs };
  }
  // 分红：说明里写着分红/股息/派息，或者钱是从上市公司的账户打来的
  function flowKind(e, id) {
    const w = String(e.what || ''), other = e.to === id ? e.from : e.to, NM = A().NM;
    if (/分红|股息|派息|dividend/i.test(w)) return 'div';
    if (NM && e.to === id && /-CASH$|^RSV-|^ENG-A$|-cash$/.test(String(other || '')) && NM.company(other) !== other) return 'div';
    if (/工资|wage/i.test(w)) return 'wage';
    if (/账单|开销|bill|living/i.test(w)) return 'bill';
    return 'other';
  }
  function priceAt(sym, t) { const P = A(), lt = P.lastTrade(sym, t); return lt ? lt.price : (P.REF[sym] || 0); }
  // 把账一路记到 t：现金、持仓、成本（加权平均，开市前就有的按开局成本或参考价）、已实现盈亏、每笔卖出的输赢、持有时间（先进先出）
  function replay(L, t) {
    let cash = L.cash0; const pos = {};
    L.hold0.forEach(x => { pos[x.sym] = { qty: x.qty, cost: x.cost != null ? x.cost : (A().REF[x.sym] || 0), lots: [{ t: L.t0, q: x.qty }], bought: 0 }; });
    let wins = 0, closes = 0, holdMs = 0, holdQ = 0, realized = 0; const flow = { wage: 0, bill: 0, other: 0, div: 0 };
    for (const e of L.evs) {
      if (e.t > t) break;
      if (e.cash != null) { cash += e.cash; flow[e.kind || 'other'] += e.cash; continue; }
      const x = e.x, ps = pos[x.symbol] = pos[x.symbol] || { qty: 0, cost: 0, lots: [], bought: 0 };
      if (e.buy) { cash -= x.price * x.qty; ps.cost = (ps.cost * ps.qty + x.price * x.qty) / (ps.qty + x.qty); ps.qty += x.qty; ps.lots.push({ t: x.t, q: x.qty }); if (Math.floor(x.t / DAY) === Math.floor(t / DAY)) ps.bought += x.qty; }
      else {
        cash += x.price * x.qty; realized += (x.price - ps.cost) * x.qty; closes++; if (x.price > ps.cost + 1e-9) wins++;
        let q = x.qty; while (q > 0 && ps.lots.length) { const l = ps.lots[0], k = Math.min(q, l.q); holdMs += k * (x.t - l.t); holdQ += k; l.q -= k; q -= k; if (!l.q) ps.lots.shift(); }
        ps.qty -= x.qty; if (ps.qty <= 0) { ps.qty = 0; }
      }
    }
    let mv = 0; Object.keys(pos).forEach(s => { pos[s].px = priceAt(s, t); pos[s].mv = pos[s].qty * pos[s].px; mv += pos[s].mv; });
    const ext = flow.wage + flow.bill + flow.other;     // 资金进出（不算盈亏）
    return { cash, pos, mv, nw: cash + mv, wins, closes, holdMs, holdQ, realized, flow, ext, base: cash + mv - ext };
  }
  function account(x) {
    const P = A(), h = P.h, ent = entOf(x);
    if (!ent) return null;
    if (!ent.ready) {     // 开局账户要从提示词里读：先占个位，读完再填
      const box = h('div', { class: 'box dim' }, '正在从' + (ent.fund ? '基金员工' : '他') + '最早一次决定看到的提示词里读开市那一刻的账户…');
      loadEnt(ent).then(() => { if (box.isConnected) box.replaceWith(account(ent)); });
      return box;
    }
    const more = x && x.id && !x.key && OPEN() ? extraOf(x) : [];
    if (!more.length) return accountReady(ent);
    return h('div', null, [ent].concat(more).map(e => h('div', { style: { marginBottom: '14px' } }, h('div', { class: 'dim', style: { margin: '0 0 6px', fontSize: '13px' } }, '证券账户 ' + (e.acc || '')), accountReady(e))));
  }
  function accountReady(ent) {
    const P = A(), h = P.h, R = P.R, t = P.S.t;
    const mine = ordersOf(ent);
    if (!ent.acc && !mine.length) return h('div', { class: 'box dim' }, '没有找到这个人的证券账户。');
    const L = ledger(ent);
    if (t < L.t0) return h('div', { class: 'box dim' }, '还没开市。开市那一刻的账户：现金 ' + money(L.cash0) + '，持仓 ' + (L.hold0.map(x => P.COMPANY[x.sym] ? P.COMPANY[x.sym][0] + ' ' + x.qty + ' 股' : '').filter(Boolean).join('、') || '无') + '。');
    const now = replay(L, t), open = replay(L, L.t0), dayStart = replay(L, Math.max(L.t0, P.dayOf(t) * DAY));
    // 冻结：挂着的买单占用的钱；可卖：扣掉挂着的卖单
    let frozen = 0; const sellHeld = {};
    mine.forEach(o => { if (o.t > t || o.accepted === false || o.gone <= t) return; const rem = o.qty - o.fills.reduce((a, f) => a + (f[0] <= t ? f[1] : 0), 0); if (rem <= 0) return; if (o.side === 'BUY' && o.price != null) frozen += rem * o.price; if (o.side === 'SELL') sellHeld[o.symbol] = (sellHeld[o.symbol] || 0) + rem; });
    const pnl = now.base - open.base, dpnl = now.base - dayStart.base, dflow = now.flow.div;
    const kv = (l, v, c, tip) => h('div', { title: tip || '' }, h('span', null, l), h('b', { class: 'num ' + (c || '') }, v));
    const overview = h('div', { class: 'mx-acc' },
      kv('总资产', money(now.nw), '', '现金 + 持仓市值（按此刻最近一笔成交价）'), kv('现金', money(now.cash), '', '不含交易手续费'), kv('可用', money(now.cash - frozen), '', '现金 − 挂着的买单占用'), kv('冻结', money(frozen), '', '挂着、还没成交的买单占用的钱'),
      kv('持仓市值', money(now.mv)), kv('当日盈亏', signMoney(dpnl), cls(dpnl), '今天 00:00（或开市那一刻）以来买卖和股价涨跌带来的盈亏，含分红；工资、账单这些资金进出不算'), kv('累计盈亏', signMoney(pnl), cls(pnl), '开市以来的投资盈亏 = 已实现 + 持仓浮动 + 分红；工资、账单这些资金进出不算（和炒股软件里银证转入转出不算盈亏一样）'), kv('收益率', pct(open.nw ? pnl / open.nw : null, true), cls(pnl), '累计盈亏 ÷ 开市那一刻的总资产 ' + money(open.nw) + '（简单收益率，不按时间加权）'));
    const fl = now.flow, sm = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);
    const flows = h('div', { class: 'mx-flow' }, h('span', { title: '这些钱进出账户，但不是投资赚的或亏的，所以不算进盈亏' }, '资金进出（开市以来）'), h('b', null, '工资 ' + sm(fl.wage)), h('b', null, '账单 ' + sm(fl.bill)), Math.abs(fl.other) > 0.005 ? h('b', null, '其他 ' + sm(fl.other)) : null,
      h('span', { class: 'sep' }, '｜'), h('span', { title: '上市公司派的现金分红，算进累计盈亏' }, '盈亏里含分红'), h('b', { class: cls(dflow) }, sm(dflow)));
    const rows = Object.keys(now.pos).filter(s => now.pos[s].qty > 0).map(s => { const x = now.pos[s], g = (x.px - x.cost) * x.qty;
      return h('tr', null, h('td', null, P.COMPANY[s] ? P.COMPANY[s][0] : P.NM ? P.NM.company(s) : s), h('td', { class: 'num' }, x.qty.toLocaleString('en-US')), h('td', { class: 'num', title: '持仓 − 挂着的卖单' }, Math.max(0, x.qty - (sellHeld[s] || 0)).toLocaleString('en-US')),
        h('td', { class: 'num', title: '加权平均成本：开市前就有的按开局成本（参考价），之后每次买入摊进去；卖出不改成本' }, f2(x.cost)), h('td', { class: 'num ' + cls(x.px - x.cost) }, f2(x.px)), h('td', { class: 'num' }, money(x.mv)),
        h('td', { class: 'num ' + cls(g) }, signMoney(g)), h('td', { class: 'num ' + cls(g) }, pct(x.cost ? x.px / x.cost - 1 : null, true))); });
    const table = rows.length ? h('table', { class: 't mx-t' }, h('tr', null, ['股票', '持仓', '可卖', '成本价', '现价', '市值', '盈亏', '盈亏比例'].map(x => h('th', null, x))), rows) : h('div', { class: 'dim' }, '此刻没有持仓。');
    // 收益曲线
    const N = 120, pts = [], nws = []; for (let i = 0; i <= N; i++) { const tt = L.t0 + (t - L.t0) * i / N, r = replay(L, tt); pts.push([tt, r.base - open.base]); nws.push([tt, r.nw]); }
    const lo = Math.min(...pts.map(x => x[1])), hi = Math.max(...pts.map(x => x[1])), W = 760, H = 110, pad = Math.max(1, (hi - lo) * 0.1);
    const X = tt => (tt - L.t0) / Math.max(1, t - L.t0) * W, Y = v => H - 6 - (v - lo + pad) / (hi - lo + 2 * pad) * (H - 12);
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'mx-curve');
    const base = document.createElementNS(ns, 'line'); base.setAttribute('x1', 0); base.setAttribute('x2', W); base.setAttribute('y1', Y(0)); base.setAttribute('y2', Y(0)); base.setAttribute('class', 'b'); svg.append(base);
    const nlo = Math.min(...nws.map(x => x[1])), nhi = Math.max(...nws.map(x => x[1])), npad = Math.max(1, (nhi - nlo) * 0.1), Y2 = v => H - 6 - (v - nlo + npad) / (nhi - nlo + 2 * npad) * (H - 12);
    const pa = document.createElementNS(ns, 'polyline'); pa.setAttribute('points', nws.map(([a, b]) => X(a).toFixed(1) + ',' + Y2(b).toFixed(1)).join(' ')); pa.setAttribute('class', 'nw'); svg.append(pa);
    const pl = document.createElementNS(ns, 'polyline'); pl.setAttribute('points', pts.map(([a, b]) => X(a).toFixed(1) + ',' + Y(b).toFixed(1)).join(' ')); pl.setAttribute('class', pnl >= 0 ? 'up' : 'down'); svg.append(pl);
    const curve = h('div', null, svg, h('div', { class: 'dim mx-cap' }, '粗线：从开市（第 ' + (P.dayOf(L.t0) + 1) + ' 天 09:15）到此刻的累计投资盈亏（不含工资、账单），虚线是 0；最低 ' + signMoney(lo) + '，最高 ' + signMoney(hi) + '。淡线：总资产（含工资账单，另一套刻度，' + money(nlo) + '–' + money(nhi) + '）。'));
    // 交易统计
    const ords = mine.filter(o => o.t <= t), acc = ords.filter(o => o.accepted !== false), filledO = acc.filter(o => o.fills.some(f => f[0] <= t));
    const canc = new Set(R.cancels.filter(c => c.t <= t).map(c => String(c.id))), nCanc = acc.filter(o => canc.has(String(o.id)) && o.fills.reduce((a, f) => a + (f[0] <= t ? f[1] : 0), 0) < o.qty).length;
    const nTr = R.trades.filter(x => x.t <= t && sideOf(x, ent)).length;
    const st = h('div', { class: 'mx-acc' }, kv('委托', ords.length + ' 张', '', '其中被拒 ' + (ords.length - acc.length) + ' 张'), kv('成交', nTr + ' 笔'), kv('成交率', acc.length ? pct(filledO.length / acc.length) : '—', '', '有成交的委托 ÷ 被受理的委托'),
      kv('撤单率', acc.length ? pct(nCanc / acc.length) : '—', '', '撤掉（没全部成交）的委托 ÷ 被受理的委托'), kv('胜率', now.closes ? pct(now.wins / now.closes) : '—', '', '每一笔卖出：卖价高于当时的持仓成本算赢。共卖出 ' + now.closes + ' 笔'),
      kv('已实现盈亏', signMoney(now.realized), cls(now.realized), '卖出时（卖价 − 持仓成本）× 股数，加起来'), kv('平均持有', now.holdQ ? P.dur(now.holdMs / now.holdQ) : '—', '', '按先进先出配对买入和卖出；开市前就有的股票从开市算起'));
    // 当日委托 / 成交
    const d0 = P.dayOf(t) * DAY;
    const stOf = o => { if (o.accepted === false) return '被拒：' + (P.NM ? P.NM.reason(o.reason, 'personal.order.limit') : o.reason); const fq = o.fills.reduce((a, f) => a + (f[0] <= t ? f[1] : 0), 0); if (fq >= o.qty) return '全部成交'; if (o.gone <= t) return fq ? '部分成交，余下已撤' : (canc.has(String(o.id)) ? '已撤' : '收市作废'); return fq ? '部分成交 ' + fq + ' 股' : '挂着'; };
    const today = ords.filter(o => o.t >= d0);
    const ordT = today.length ? h('table', { class: 't mx-t' }, h('tr', null, ['时间', '方向', '股票', '委托价', '数量', '状态'].map(x => h('th', null, x))), today.slice().reverse().map(o => h('tr', null, h('td', { class: 'num' }, P.hms(o.t).slice(0, 5)), h('td', { class: o.side === 'BUY' ? 'up' : 'down' }, o.side === 'BUY' ? '买入' : '卖出'), h('td', null, P.COMPANY[o.symbol] ? P.COMPANY[o.symbol][0] : o.symbol || ''), h('td', { class: 'num' }, o.price != null ? f2(o.price) : '市价'), h('td', { class: 'num' }, String(o.qty || '')), h('td', null, stOf(o))))) : h('div', { class: 'dim' }, '今天还没有委托。');
    const trs = R.trades.filter(x => x.t >= d0 && x.t <= t && sideOf(x, ent));
    const trT = trs.length ? h('table', { class: 't mx-t' }, h('tr', null, ['时间', '方向', '股票', '成交价', '数量', '金额'].map(x => h('th', null, x))), trs.slice().reverse().map(x => { const b = sideOf(x, ent) === 'B'; return h('tr', null, h('td', { class: 'num' }, P.hms(x.t).slice(0, 5)), h('td', { class: b ? 'up' : 'down' }, b ? '买入' : '卖出'), h('td', null, P.COMPANY[x.symbol] ? P.COMPANY[x.symbol][0] : x.symbol), h('td', { class: 'num' }, f2(x.price)), h('td', { class: 'num' }, String(x.qty)), h('td', { class: 'num' }, money(x.price * x.qty))); })) : h('div', { class: 'dim' }, '今天还没有成交。');
    const src = ent.src ? h('div', { class: 'dim mx-cap' }, '开市那一刻的账户（现金 ' + money(L.cash0) + '，持仓 ' + (L.hold0.map(x => (P.COMPANY[x.sym] ? P.COMPANY[x.sym][0] : x.sym) + ' ' + x.qty + ' 股').join('、') || '无') + '）读自 ' + P.nameOf(ent.src.person) + ' 第 ' + (P.dayOf(ent.src.t) + 1) + ' 天 ' + P.hms(ent.src.t).slice(0, 5) + ' 那次决定看到的提示词' + (ent.src.beforeTrades ? '' : '（注意：那时这个账户已经有过成交）') + '。') : null;
    return h('div', { class: 'mx-wrap' }, h('div', { class: 'box' }, h('h4', null, '账户总览'), overview, flows, src), h('div', { class: 'box' }, h('h4', null, '持仓'), table), h('div', { class: 'box' }, h('h4', null, '收益曲线'), curve),
      h('div', { class: 'box' }, h('h4', null, '交易统计'), st), h('div', { class: 'box' }, h('h4', null, '当日委托'), ordT), h('div', { class: 'box' }, h('h4', null, '当日成交'), trT));
  }

  // ---------- 经营页：被拒原因 ----------
  function rejects(cid) {
    const P = A(), h = P.h, t = P.S.t, by = {};
    P.DEC.forEach(d => { if (d.co !== cid || d.t > t) return; (d.reports || []).forEach(r => { if (r.accepted !== false) return; const k = P.NM ? P.NM.reason(r.reason, d.tool) : r.reason; const x = by[k] = by[k] || { n: 0, tools: {}, last: null, code: r.reason }; x.n++; x.tools[P.TOOL[d.tool] || d.tool] = 1; x.last = d; }); });
    const ks = Object.keys(by).sort((a, b) => by[b].n - by[a].n);
    if (!ks.length) return h('div', { class: 'box dim' }, '到此刻还没有被世界拒绝过的动作。');
    return h('div', { class: 'box' }, h('table', { class: 't' }, h('tr', null, ['被拒原因', '次数', '是哪些动作', '最近一次'].map(x => h('th', null, x))),
      ks.map(k => h('tr', { title: '世界回执里的原因代码：' + by[k].code }, h('td', null, k), h('td', { class: 'num' }, String(by[k].n)), h('td', null, Object.keys(by[k].tools).join('、')),
        h('td', null, h('a', { onclick: () => P.openDecision(by[k].last) }, P.nameOf(by[k].last.person) + ' · 第 ' + (P.dayOf(by[k].last.t) + 1) + ' 天 ' + P.hms(by[k].last.t).slice(0, 5)))))));
  }


  // ---------- 期末经营报告（town.js 的 reports）：发布以后才看得到 ----------
  const FIG = { '资产': '资产', '负债': '负债', '权益': '权益', A: '资产', L: '负债', E: '权益', assets: '资产', liabilities: '负债', equity: '权益',
    companyCash: '公司现金', '现金': '现金', inventoryCost: '存货成本', receivable: '应收款', receivables: '应收款', '应收': '应收款', refundPayable: '应退款', fixedPayable: '应付固定费用',
    revenue: '收入', spoilageLoss: '损耗', fixedAccrued: '累计固定费用', profit: '利润', producedUnits: '生产数量', immatureUnits: '未熟成数量', soldUnits: '卖出数量', spoiledUnits: '坏掉的数量',
    platformNet: '平台净额', payables: '应付款', '应付': '应付款', refundOverdue: '逾期退款', serviceCogs: '服务成本', pilotExpense: '试运营费用', amortization: '摊销', impairment: '减值', '减值': '减值',
    badDebtLoss: '坏账损失', fixedExpense: '固定费用', '合同资产': '合同资产', '质保应收': '质保应收', '累计收入': '累计收入', '累计成本': '累计成本', '合同数': '合同数',
    RESERVE: '准备金', PAIDIN: '实收资本', RETAINED: '留存收益', cet1: '核心一级资本', AT1: '其他一级资本', 'INT.PAYABLE': '应付利息', 'INT.EXP': '利息支出', 'INT.RECV': '应收利息', 'FEE.INC': '手续费收入',
    '发电': '发电量（度）', '交付': '交付电量（度）', '运维': '运维费', '折旧': '折旧', '残余资产': '残余资产', '厂内燃料': '电厂存煤', '在制': '在制品', '原材料': '原材料', '借款本金': '借款本金' };
  const SKIPF = /^(period|capturedAt|期间|截至|validated|balanced|totalCash|worldCash)$/;
  const SCORE = { OPERATING_COMMITMENT: '答应的事办到没', CASH_SOLVENCY: '现金够不够', RISK: '风险小不小' };
  const reportsOf = co => ((window.TOWN && window.TOWN.reports) || []).filter(r => r.co === co && !r.missed).sort((a, b) => a.period - b.period);
  const coNameOf = co => { const P = A(); return P.NM ? P.NM.company(co) : co; };
  const reportTitle = r => coNameOf(r.co) + ' · 第 ' + r.period + ' 期经营报告';
  const isPub = (r, t) => r.publishedAt != null && r.publishedAt <= t;
  function pendingText(r) { const P = A(); return '第 ' + r.period + ' 期报告还没发布（第 ' + Math.round((r.capturedAt || 0) / DAY) + ' 天关账，' + (r.preparedAt != null && r.preparedAt <= P.S.t ? '经理已提交，董事会审批中' : '经理还在准备') + '）'; }
  function figLabel(k) {
    if (FIG[k]) return FIG[k];
    const m = /^(book|impair|dep|DEPOSIT)-(.+)$/.exec(k);
    if (m) return { book: '给', impair: '对', dep: '', DEPOSIT: '' }[m[1]] + coNameOf(m[2].replace(/-(cus|sup|ops)$/, '')) + { book: '的贷款', impair: '贷款计提的减值', dep: '的存款', DEPOSIT: '的存款' }[m[1]] + (/-(cus|sup|ops)$/.test(m[2]) ? '（' + { cus: '客户', sup: '供应商', ops: '经营' }[m[2].slice(-3)] + '）' : '');
    return A().NM ? A().NM.disp(k) : k;
  }
  function openReport(co, period) {
    const P = A(), h = P.h, t = P.S.t, r = reportsOf(co).find(x => x.period === +period);
    if (!r) return;
    if (!isPub(r, t)) { P.openDrawer('rpt' + co + period, h('div', null, h('h2', null, reportTitle(r)), h('p', null, '拖动条在第 ' + (P.dayOf(t) + 1) + ' 天')), [h('div', { class: 'step' }, h('div', { class: 'box dim' }, pendingText(r) + '。拖到第 ' + (P.dayOf(r.publishedAt || r.capturedAt) + 1) + ' 天之后再看。'))]); return; }
    const f = r.fig || {}, keys = Object.keys(f).filter(k => !SKIPF.test(k) && typeof f[k] === 'number' && (f[k] !== 0 || /^(资产|负债|权益|A|L|E)$/.test(k)));
    const seen = new Set(), rows = [];
    keys.forEach(k => { const l = figLabel(k); if (seen.has(l)) return; seen.add(l); rows.push(h('tr', null, h('td', null, l), h('td', { class: 'num' }, Math.abs(f[k]) >= 1000 ? f[k].toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(+f[k].toFixed(4))))); });
    const eq = equityOf(f), sh = ((P.R.companies.find(c => c.issuer === co) || {}).shares) || 0;
    const ballots = (r.ballots || []).filter(b => b.t <= t), apprs = new Set((r.approvals || []).filter(a => a.t <= t).map(a => a.person));
    P.openDrawer('rpt' + co + period, h('div', null, h('h2', null, reportTitle(r)), h('p', null, '截至第 ' + Math.round((r.capturedAt || 0) / DAY) + ' 天 24:00 · 经理 ' + P.nameOf(r.preparedBy) + ' 提交（第 ' + (P.dayOf(r.preparedAt) + 1) + ' 天 ' + P.hms(r.preparedAt).slice(0, 5) + '）· 第 ' + (P.dayOf(r.publishedAt) + 1) + ' 天 ' + P.hms(r.publishedAt).slice(0, 5) + ' 对外发布 · 系统按账本生成，没有人改过数字')), [
      P.step(1, '主要数字', h('div', { class: 'box' }, h('table', { class: 't mx-t' }, rows), eq != null && sh ? h('div', { class: 'dim', style: { marginTop: '8px' } }, '每股净资产 = 权益 ' + eq.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ÷ 总股本 ' + sh.toLocaleString('en-US') + ' = ' + f2(eq / sh) + ' 元') : null)),
      P.step(2, '报告原文', h('div', { class: 'box doc-body' }, r.body || '')),
      P.step(3, '董事打分和批准（' + ballots.length + ' 位打了分，' + apprs.size + ' 位批准发布）', ballots.length ? h('div', null, ballots.map(b => h('div', { class: 'box' },
        h('div', null, h('b', null, P.nameOf(b.person)), h('span', { class: 'dim' }, '　' + (apprs.has(b.person) ? '批准发布' : '没有批准') + '　' + Object.keys(b.scores || {}).map(k => (SCORE[k] || k) + ' ' + b.scores[k]).join('　'))),
        b.say ? h('div', { class: 'quote', style: { marginTop: '6px' } }, b.say) : null))) : h('div', { class: 'box dim' }, '还没有董事打分。')),
    ]);
  }
  function reportList(co) {
    const P = A(), h = P.h, t = P.S.t, L = reportsOf(co).filter(r => (r.capturedAt || 0) <= t);
    if (!L.length) return h('div', { class: 'box dim' }, reportsOf(co).length ? '第一期在第 ' + Math.round(reportsOf(co)[0].capturedAt / DAY) + ' 天 24:00 关账，还没到。' : '这次运行里还没有关过账。');
    return h('div', { class: 'box' }, L.slice().reverse().map(r => isPub(r, t)
      ? h('div', { class: 'd-row', style: { padding: '8px 0' }, onclick: () => openReport(r.co, r.period) }, h('div', { class: 't' }, reportTitle(r)), h('div', { class: 'm' }, '第 ' + (P.dayOf(r.publishedAt) + 1) + ' 天 ' + P.hms(r.publishedAt).slice(0, 5) + ' 发布 · 点开看主要数字、原文和董事打分'))
      : h('div', { class: 'd-row dim', style: { padding: '8px 0' } }, h('div', { class: 't' }, reportTitle(r)), h('div', { class: 'm' }, pendingText(r)))));
  }
  // 「文件、稿件、私信」里当文件列出（只列已经发布的）
  function reportDocs() { return ((window.TOWN && window.TOWN.reports) || []).filter(r => !r.missed && r.publishedAt != null).map(r => ({ report: r, t: r.publishedAt, title: reportTitle(r), body: r.body || '', publisher: r.publisher || r.preparedBy, docId: 'report:' + r.co + ':' + r.period })); }

  // ---------- 一个账户的成绩（数据分析页的排行榜用；和账户面板同一套算法：盈亏不含工资账单、含分红） ----------
  let CANC = null;
  const cancMap = () => CANC || (CANC = (() => { const m = {}; A().R.cancels.forEach(c => { if (m[c.id] == null || c.t < m[c.id]) m[c.id] = c.t; }); return m; })());
  function metrics(ent, t, N) {
    const P = A(), R = P.R;
    if (!ent || !ent.ready) return null;
    const L = ledger(ent);
    const decs = R.decisions.filter(d => ent.persons.includes(d.person) && d.t <= t);
    const dec = { n: decs.length, err: decs.filter(d => d.error).length, fixes: decs.filter(d => d.fixes && d.fixes.length).length, cost: decs.reduce((a, d) => a + (d.cost || 0), 0) };
    if (t < L.t0 || (!ent.acc && !ordersOf(ent).length)) return Object.assign({ ent, ok: false }, { dec });
    const open = replay(L, L.t0), now = replay(L, t), pnl = now.base - open.base;
    let peak = -Infinity, mdd = 0; N = N || 48;
    for (let i = 0; i <= N; i++) { const tt = L.t0 + (t - L.t0) * i / N, e = open.nw + replay(L, tt).base - open.base; if (e > peak) peak = e; if (peak > 0) mdd = Math.max(mdd, (peak - e) / peak); }
    const C = cancMap(), mine = ordersOf(ent).filter(o => o.t <= t), acc = mine.filter(o => o.accepted !== false);
    const filled = acc.filter(o => o.fills.some(f => f[0] <= t)).length, nCanc = acc.filter(o => C[o.id] != null && C[o.id] <= t && o.fills.reduce((a, f) => a + (f[0] <= t ? f[1] : 0), 0) < o.qty).length;
    const trs = R.trades.filter(x => x.t <= t && sideOf(x, ent)), amt = trs.reduce((a, x) => a + x.price * x.qty, 0);
    let days = 0; for (let d = P.dayOf(L.t0); d <= P.dayOf(t); d++) if (d % 7 < 5) days++;
    return { ent, ok: true, pnl, ret: open.nw ? pnl / open.nw : null, nw0: open.nw, nw: now.nw, mdd, orders: mine.length, rejected: mine.length - acc.length, accepted: acc.length, trades: trs.length,
      fillRate: acc.length ? filled / acc.length : null, cancelRate: acc.length ? nCanc / acc.length : null, rejectRate: mine.length ? (mine.length - acc.length) / mine.length : null,
      winRate: now.closes ? now.wins / now.closes : null, closes: now.closes, holdMs: now.holdQ ? now.holdMs / now.holdQ : null, freq: days ? mine.length / days : null, days,
      turnover: open.nw ? amt / open.nw : null, amount: amt, failRate: dec.n ? dec.err / dec.n : null, fixRate: dec.n ? dec.fixes / dec.n : null, cost: dec.cost, costPer: dec.n ? dec.cost / dec.n : null, dec, realized: now.realized, div: now.flow.div };
  }
  // 数据分析页要的全部账户：有证券账户的人 + 基金账户（基金和基金员工的个人户要先读提示词）
  function allEnts() {
    const P = A(), L = [];
    P.R.people.forEach(p => { const e = entOf(p); if (e) L.push(e); });
    if (fundStaff().length) L.push(entOf('fund'));
    extraEnts(L.map(e => e.acc)).forEach(e => L.push(e));
    return L;
  }
  const loadAll = () => Promise.all(allEnts().map(loadEnt));
  // 同一个人的其他账户、名册里没有的人的账户（开局文件里有、上面还没算到的；创始方的户不算）
  function extraEnts(used) {
    const L = OPEN(); if (!L) return [];
    const have = new Set(used.filter(Boolean)), orderAcc = new Set(A().R.orders.map(o => o.account));
    return L.filter(a => !isFounderAcc(a) && !have.has(a.accountId) && (Object.keys(a.holdings || {}).length || orderAcc.has(a.accountId))).map(a => {
      const key = 'a:' + a.accountId; if (ENTS[key]) return ENTS[key];
      const p = A().P[a.owner]; return (ENTS[key] = entFromOpening(a, p, key, (p ? p.name : ownerName(a.owner)) + (p ? '（另一个账户）' : '')));
    });
  }
  const extraOf = p => extraEnts([entOf(p) && entOf(p).acc]).filter(e => e.pid === p.id);


  // ---------- 基金账户 ----------
  const ROLE = { 'role.research.submit': '研究员交研究', 'role.target.set': '投资经理定目标', 'role.target.review': '风控审核', 'role.risk.review': '风控审核', 'role.target.confirm': '投资经理确认', 'role.child.submit': '交易员下子单' };
  function fundFlow() {
    const P = A(), h = P.h, t = P.S.t, ids = fundStaff().map(p => p.id);
    const decs = P.R.decisions.filter(d => ids.includes(d.person) && ROLE[d.tool] && d.t <= t).sort((a, b) => a.t - b.t);
    const res = decs.filter(d => d.tool === 'role.research.submit'), groups = {};
    decs.filter(d => d.tool !== 'role.research.submit').forEach(d => { const a = d.args || {}, k = a.targetId || a.parentId || '（没写目标编号）'; (groups[k] = groups[k] || { id: k, steps: [], sym: null }).steps.push(d); if (a.symbol) groups[k].sym = a.symbol; });
    const fundTrades = P.R.trades.filter(x => x.t <= t && sideOf(x, entOf('fund')));
    const nameS = s => s ? (P.COMPANY[s] ? P.COMPANY[s][0] : P.NM ? P.NM.company(s) : s) : '';
    const okTag = d => { const bad = (d.reports || []).some(r => r.accepted === false); return d.error ? h('span', { class: 'tag bad' }, '调用失败') : bad ? h('span', { class: 'tag bad' }, '被拒：' + P.NM.reason((d.reports.find(r => r.accepted === false) || {}).reason, d.tool)) : (d.reports || []).length ? h('span', { class: 'tag' }, '世界已受理') : null; };
    const detail = d => { const a = d.args || {};
      if (d.tool === 'role.target.set') return '目标持仓 ' + nameS(a.symbol) + ' ' + a.absoluteTargetQuantity + ' 股，限价 ' + a.priceLimit + '，截止第 ' + (P.dayOf(a.deadlineMillis || 0) + 1) + ' 天';
      if (d.tool === 'role.target.review') return (a.approved ? '批准' : '不批准') + (a.maxTotalQuantity != null ? '：最多 ' + a.maxTotalQuantity + ' 股，单笔不超过 ' + a.maxChildQuantity + ' 股，限价 ' + a.priceLimit : '') + (a.validUntilMillis ? '，有效到第 ' + (P.dayOf(a.validUntilMillis) + 1) + ' 天' : '');
      if (d.tool === 'role.target.confirm') return '确认风控的限制（第 ' + (a.riskRevision || '') + ' 版）';
      if (d.tool === 'role.child.submit') return '子单 ' + (a.quantity || '') + ' 股 @' + (a.limitPrice || '') ;
      return ''; };
    const row = d => h('div', { class: 'it', onclick: () => P.openDecision(d) }, h('div', { class: 'tm num' }, '第 ' + (P.dayOf(d.t) + 1) + ' 天 ' + P.hms(d.t).slice(0, 5) + ' · ' + P.nameOf(d.person) + ' · ' + ROLE[d.tool]), h('div', { class: 'tx' }, detail(d), ' ', okTag(d), d.basis ? h('div', { class: 'dim' }, d.basis.slice(0, 140) + (d.basis.length > 140 ? '…' : '')) : null));
    const out = [];
    if (res.length) out.push(h('div', { class: 'box' }, h('h4', null, '研究报告（' + res.length + ' 份）'), h('div', { class: 'tl' }, res.slice().reverse().map(d => h('div', { class: 'it', onclick: () => P.openDecision(d) }, h('div', { class: 'tm num' }, '第 ' + (P.dayOf(d.t) + 1) + ' 天 ' + P.hms(d.t).slice(0, 5) + ' · ' + P.nameOf(d.person)), h('div', { class: 'tx' }, '《' + ((d.args || {}).title || '研究') + '》 ' + nameS((d.args || {}).symbol), ' ', okTag(d)))))));
    Object.values(groups).sort((a, b) => b.steps[0].t - a.steps[0].t).forEach(g => {
      const t0 = g.steps[0].t, fills = g.sym ? fundTrades.filter(x => x.symbol === g.sym && x.t >= t0) : [];
      const has = k => g.steps.some(d => d.tool === k);
      const stage = ['role.target.set', 'role.target.review', 'role.target.confirm', 'role.child.submit'].map(k => h('span', { class: 'chip' + (has(k) ? ' on' : '') }, ROLE[k].replace(/^.{2,4}?(?=[定审确下])/, ''))).concat([h('span', { class: 'chip' + (fills.length ? ' on' : '') }, '成交 ' + fills.reduce((a, x) => a + x.qty, 0) + ' 股')]);
      out.push(h('div', { class: 'box' }, h('h4', null, (g.sym ? nameS(g.sym) + ' · ' : '') + '目标「' + g.id + '」'), h('div', { class: 'mx-stage' }, stage), h('div', { class: 'tl' }, g.steps.map(row),
        fills.map(x => h('div', { class: 'it' }, h('div', { class: 'tm num' }, '第 ' + (P.dayOf(x.t) + 1) + ' 天 ' + P.hms(x.t).slice(0, 5) + ' · 成交'), h('div', { class: 'tx' }, (sideOf(x, entOf('fund')) === 'B' ? '买入 ' : '卖出 ') + nameS(x.symbol) + ' ' + x.qty + ' 股 @' + f2(x.price) + '，对手 ' + P.nameOf(sideOf(x, entOf('fund')) === 'B' ? x.seller : x.buyer)))))));
    });
    if (!out.length) out.push(h('div', { class: 'box dim' }, '到此刻还没有走过投资流程。'));
    return out;
  }
  function fundFails() {
    const P = A(), h = P.h, t = P.S.t;
    return h('div', { class: 'box' }, h('table', { class: 't mx-t' }, h('tr', null, ['员工', '岗位', '模型', '决定', '调用失败', '失败率', '常见原因'].map(x => h('th', null, x))),
      fundStaff().map(p => { const ds = A().R.decisions.filter(d => d.person === p.id && d.t <= t), er = ds.filter(d => d.error), why = {}; er.forEach(d => { const k = String(d.error).split(':')[0]; why[k] = (why[k] || 0) + 1; });
        return h('tr', { onclick: () => P.openPerson(p), style: { cursor: 'pointer' } }, h('td', null, p.name), h('td', null, ((p.roles || [])[0] || '').split(' · ').pop()), h('td', null, P.badge(p.model)), h('td', { class: 'num' }, String(ds.length)), h('td', { class: 'num ' + (er.length ? 'down' : '') }, String(er.length)), h('td', { class: 'num' }, ds.length ? pct(er.length / ds.length) : '—'), h('td', null, Object.keys(why).sort((a, b) => why[b] - why[a]).slice(0, 2).map(k => k + ' ' + why[k] + ' 次').join('；'))); })));
  }
  function openFund() {
    const P = A(), h = P.h, staff = fundStaff();
    P.openDrawer('fund', h('div', null, h('h2', null, FUND_NAME), h('p', null, '机构证券账户 ' + FUND_ACC + ' · 这是基金自己的钱，不是哪个员工的 · 四位员工分工管：', staff.map(p => h('a', { style: { marginLeft: '8px', cursor: 'pointer' }, onclick: () => P.openPerson(p) }, p.name + '（' + ((p.roles || [])[0] || '').split(' · ').pop() + '）')))), [
      P.step('账', '基金账户（到此刻）', account('fund')),
      P.step('流', '投资流程：研究 → 定目标 → 风控审核 → 确认 → 交易员下子单 → 成交（点任何一步看那次决定）', fundFlow()),
      P.step('败', '调用失败（模型没给出能用的回答，比如超时）', fundFails()),
    ]);
  }

  // 公司档案：分红时间线（提出 → 授权 → 登记 → 除息 → 派息），只显示到此刻为止发生的
  function dividendList(sym) {
    const P = A(), h = P.h, t = P.S.t, L = divSchemes().filter(d => d.sym === sym);
    if (!L.length) return null;
    return h('div', null, L.map(d => { const st = d.steps.filter(x => x.t <= t);
      return h('div', { class: 'box' }, h('div', null, h('b', null, '每股 ' + f2(d.per) + ' 元'), h('span', { class: 'dim' }, '　' + (st.length ? PHASE[st[st.length - 1].phase] || st[st.length - 1].phase : '还没提出') + (d.total != null && d.payAt <= t ? '，共派 ' + money(d.total) + ' 元' + (window.TOWN.dividends.claims ? '，' + window.TOWN.dividends.claims + ' 个持有人' : '') + '（创始方的股份不分）' : ''))),
        h('div', { class: 'dim', style: { margin: '4px 0 6px' } }, '登记日 第 ' + (P.dayOf(d.recordAt) + 1) + ' 天 ' + P.hms(d.recordAt).slice(0, 5) + '（这一刻持有的股票才有分红）· 除息日 第 ' + (P.dayOf(d.exAt) + 1) + ' 天 ' + P.hms(d.exAt).slice(0, 5) + '（参考价减掉 ' + f2(d.per) + ' 元）· 派息 第 ' + (P.dayOf(d.payAt || d.s.payAtMillis) + 1) + ' 天 ' + P.hms(d.payAt || d.s.payAtMillis).slice(0, 5)),
        st.length ? h('div', { class: 'tl' }, st.map(x => h('div', { class: 'it' }, h('div', { class: 'tm num' }, '第 ' + (P.dayOf(x.t) + 1) + ' 天 ' + P.hms(x.t).slice(0, 5)), h('div', { class: 'tx' }, PHASE[x.phase] || x.phase)))) : null); }));
  }
  // 自查用：每个账户收到的分红（数据分析、检查脚本用）
  function dividendCredits() { return allEnts().filter(e => e.ready).map(e => { const L = ledger(e); return { ent: e, items: L.evs.filter(x => x.kind === 'div').map(x => ({ t: x.t, cash: x.cash, qty: x.divQty, sym: x.div.sym })) }; }).filter(x => x.items.length); }

  // ---------- 房贷（town.js 的 loans / bankActions）：每户的老房贷、余额、月供、银行计提 ----------
  const mortgages = () => (((window.TOWN || {}).loans) || []).filter(l => /^mortgage/.test(l.loanId || ''));
  const amt = r => { const m = /amount=([\d.]+)/.exec(r || ''); return m ? +m[1] : null; };
  function mortgageOf(pid, t) {
    const T = window.TOWN, l = mortgages().find(x => x.borrowerKey === pid); if (!l) return null;
    const hist = (T.bankActions || []).filter(b => b.kind === 'LOAN_STATE' && b.loan === l.loanId && b.t <= t).sort((a, b) => a.t - b.t);
    const m = /月供\s*([\d.]+)\s*元[，,]\s*(\d+)\s*期/.exec(l.purpose || '');
    const pays = []; let prev = l.amount; hist.forEach(b => { if (b.drawn != null && b.drawn < prev - 0.005) { pays.push({ t: b.t, principal: prev - b.drawn, balance: b.drawn }); } if (b.drawn != null) prev = b.drawn; });
    const imp = (T.bankActions || []).filter(b => b.kind === 'LOAN_IMPAIR' && b.customer === pid && b.t <= t && b.accepted !== false).map(b => ({ t: b.t, who: b.person, amount: amt(b.receipt) }));
    return { loan: l, amount: l.amount, balance: hist.length ? hist[hist.length - 1].drawn : l.amount, monthly: m ? +m[1] : null, periods: m ? +m[2] : null, pays, imp, status: hist.length ? hist[hist.length - 1].status : l.status, rate: l.rateU ? l.rateU / 10000 : null };
  }
  function mortgageBox(p) {
    const P = A(), h = P.h, t = P.S.t, x = mortgageOf(p.id, t); if (!x) return null;
    const kv = (l, v, c, tip) => h('div', { title: tip || '' }, h('span', null, l), h('b', { class: 'num ' + (c || '') }, v));
    return h('div', { class: 'mx-wrap' }, h('div', { class: 'box' }, h('div', { class: 'mx-acc' },
        kv('原来借的', money(x.amount), '', x.loan.purpose || ''), kv('现在还欠', money(x.balance)), kv('月供', x.monthly != null ? money(x.monthly) : '—', '', '开局时写在借款合同里的月供'), kv('开局时剩', x.periods != null ? x.periods + ' 期' : '—'),
        kv('已还本金', money(x.amount - x.balance), '', '原来借的 − 现在还欠'), kv('还款', x.pays.length + ' 次'), kv('逾期', '没有记录', '', '导出里这笔房贷的状态一直是正常还款（DRAWN），没有逾期记录'), kv('年利率', x.rate != null ? (x.rate).toFixed(2) + '%' : '—')),
      x.imp.length ? h('div', { class: 'box', style: { marginTop: '8px', borderLeft: '3px solid var(--down)' } }, x.imp.map(i => h('div', null, '第 ' + (P.dayOf(i.t) + 1) + ' 天 ' + P.hms(i.t).slice(0, 5) + '，银行经理 ' + P.nameOf(i.who) + ' 对这笔房贷计提了减值 ' + money(i.amount) + ' 元' + (i.amount > x.amount ? '（比这笔房贷本身 ' + money(x.amount) + ' 元还多）' : '') + '。'))) : null),
      x.pays.length ? h('div', { class: 'box' }, h('h4', null, '还款记录（每月一次，按余额变化算的还本）'), h('table', { class: 't mx-t' }, h('tr', null, ['时间', '还本', '还完以后还欠'].map(c => h('th', null, c))), x.pays.slice().reverse().map(q => h('tr', null, h('td', { class: 'num' }, '第 ' + (P.dayOf(q.t) + 1) + ' 天'), h('td', { class: 'num' }, money(q.principal)), h('td', { class: 'num' }, money(q.balance)))))) : null);
  }
  // 经营页·澜衡银行：房贷与银行
  function mortgageCard() {
    const P = A(), h = P.h, t = P.S.t, T = window.TOWN, L = mortgages(); if (!L.length) return null;
    const xs = L.map(l => mortgageOf(l.borrowerKey, t)), bal = xs.reduce((a, x) => a + x.balance, 0), orig = xs.reduce((a, x) => a + x.amount, 0), monthly = xs.reduce((a, x) => a + (x.monthly || 0), 0);
    const recent = xs.reduce((a, x) => a + x.pays.filter(q => q.t > t - 30 * DAY).reduce((s, q) => s + q.principal, 0), 0);
    const imps = (T.bankActions || []).filter(b => b.kind === 'LOAN_IMPAIR' && b.t <= t && b.accepted !== false), impH = imps.filter(b => /^household-/.test(b.customer || ''));
    const corp = (T.loans || []).filter(l => !/^mortgage/.test(l.loanId || '')), corpBal = corp.reduce((a, l) => { const hs = (T.bankActions || []).filter(b => b.kind === 'LOAN_STATE' && b.loan === l.loanId && b.customer === l.borrowerKey && b.t <= t); return a + (hs.length ? hs[hs.length - 1].drawn || 0 : 0); }, 0);
    const rep = (T.reports || []).filter(r => r.co === 'north' && r.publishedAt != null && r.publishedAt <= t && r.fig).sort((a, b) => b.period - a.period)[0];
    const kv = (l, v, c, tip) => h('div', { title: tip || '' }, h('span', null, l), h('b', { class: 'num ' + (c || '') }, v));
    return h('div', null, h('div', { class: 'box' }, h('div', { class: 'mx-acc' },
        kv('房贷', L.length + ' 户', '', '开局前的老房贷，都在澜衡银行'), kv('房贷余额', money(bal), '', '到此刻每笔房贷最近一次记账的余额加起来'), kv('原来借出', money(orig)), kv('开局以来收回本金', money(orig - bal)),
        kv('近 30 天收回本金', money(recent)), kv('每月月供合计', money(monthly), '', '合同里的月供加起来（含利息；导出里没有逐笔利息）'), kv('计提的减值', money(imps.reduce((a, b) => a + (amt(b.receipt) || 0), 0)), imps.length ? 'down' : '', '银行经理对贷款计提的减值准备，加起来'),
        kv('企业贷款余额', money(corpBal)), rep && rep.fig['BORROW.FAC'] != null ? kv('银行借入的资金', money(rep.fig['BORROW.FAC']), '', '第 ' + rep.period + ' 期报告里的 BORROW.FAC') : null, rep && rep.fig.E != null ? kv('银行权益', money(rep.fig.E), rep.fig.E < 0 ? 'down' : '', '第 ' + rep.period + ' 期报告') : null)),
      impH.length ? h('div', { class: 'box', style: { borderLeft: '3px solid var(--down)' } }, impH.map(b => { const x = mortgageOf(b.customer, t); return h('div', null, '第 ' + (P.dayOf(b.t) + 1) + ' 天 ' + P.hms(b.t).slice(0, 5) + '，' + P.nameOf(b.person) + ' 对 ' + P.nameOf(b.customer) + ' 的房贷计提减值 ' + money(amt(b.receipt)) + ' 元' + (x && amt(b.receipt) > x.amount ? '，而这笔房贷本身只有 ' + money(x.amount) + ' 元' : '') + '。', h('a', { style: { marginLeft: '8px', cursor: 'pointer' }, onclick: () => { const d = A().R.decisions.find(d => b.task && b.task.indexOf(d.person + ':') >= 0 && Math.abs(d.t - b.t) < 3600000); if (d) P.openDecision(d); } }, '看这次决定 →')); })) : null,
      h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '6px' } }, '导出里没有的：每笔房贷每月付了多少利息、逾期记录（状态一直是正常还款）。'));
  }

  window.MX = { refNote: REF_NOTE, mortgageOf, mortgageBox, mortgageCard, divSchemes, dividendList, dividendCredits, stats, strip, statsTable, account, rejects, equityOf, openReport, reportList, reportDocs, reportsOf, openFund, entOf, loadEnt, allEnts, loadAll, metrics, ledger, replay, isFundStaff, FUND_NAME, money, pct, f2, cls };
})();
