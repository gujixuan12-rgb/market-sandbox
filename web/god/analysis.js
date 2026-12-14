/* 数据分析页（上帝视角的第四页）：排行榜、打分模型、按模型 / 风格 / 身份汇总、市场概况。
 * 全部在浏览器里从这次运行的导出算，跟着顶上的时间轴走（只用到此刻为止的记录）。账户的算法和人物抽屉里的证券账户一样（marketinfo.js）：
 * 盈亏不含工资、账单（资金进出），含分红；收益率 = 累计盈亏 ÷ 开市那一刻的总资产。
 */
(function () {
  'use strict';
  const A = () => window.APP, MX = () => window.MX;
  const DAY = 86400000;
  const V = { sort: 'score', dir: -1, kind: '全部', style: '全部', model: '全部', tab: 'board', minFills: 3, w: { ret: 35, risk: 20, exec: 20, qual: 15, cost: 10 } };
  let root = null, key = '', loading = null, ready = false, cache = { key: '', rows: null };

  const pctS = (v, sign) => v == null || !isFinite(v) ? '—' : (sign && v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(2) + '%';
  const moneyS = v => MX().money(v);
  const signMoney = v => v == null ? '—' : (v > 0 ? '+' : '') + MX().money(v);
  const n2 = v => v == null || !isFinite(v) ? '—' : v.toFixed(2);
  const cls = v => v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : '';
  const modelName = m => ((A().MODEL || {})[m] || [m || '—'])[0];

  // ---------- 打分 ----------
  // 每一项先在“参与过交易的账户”里排名，换成 0–100 的百分位（并列取平均名次），再按权重加起来
  function pctile(rows, f, invert) {
    const L = rows.filter(r => f(r) != null && isFinite(f(r))).map(r => ({ r, v: f(r) })).sort((a, b) => a.v - b.v), n = L.length, out = new Map();
    for (let i = 0; i < n;) { let j = i; while (j + 1 < n && L[j + 1].v === L[i].v) j++; const p = n > 1 ? ((i + j) / 2) / (n - 1) * 100 : 50; for (let k = i; k <= j; k++) out.set(L[k].r, invert ? 100 - p : p); i = j + 1; }
    return r => out.has(r) ? out.get(r) : null;
  }
  const mean = a => { const b = a.filter(x => x != null); return b.length ? b.reduce((s, x) => s + x, 0) / b.length : null; };
  function score(rows) {
    // 只给成交够 N 笔的人打分（样本太少的不打分、不排名）；收益按绝对收益率打分，其他项按百分位
    const act = rows.filter(r => r.m.ok && r.m.trades >= V.minFills);
    rows.forEach(r => { r.few = !act.includes(r); });
    const pRet = r => r.m.ret == null ? null : 50 + 50 * Math.tanh(r.m.ret / 0.05), pRisk = pctile(act, r => r.m.mdd, true), pFill = pctile(act, r => r.m.fillRate), pCanc = pctile(act, r => r.m.cancelRate, true), pRej = pctile(act, r => r.m.rejectRate, true),
      pFail = pctile(act, r => r.m.failRate, true), pFix = pctile(act, r => r.m.fixRate, true), pCost = pctile(act, r => r.m.costPer, true);
    const W = V.w, sw = W.ret + W.risk + W.exec + W.qual + W.cost || 1;
    rows.forEach(r => {
      if (!act.includes(r)) { r.s = null; return; }
      const c = { ret: pRet(r), risk: pRisk(r), exec: mean([pFill(r), pCanc(r), pRej(r)]), qual: mean([pFail(r), pFix(r)]), cost: pCost(r) };
      let tot = 0, ws = 0; Object.keys(c).forEach(k => { if (c[k] != null) { tot += W[k] * c[k]; ws += W[k]; } });
      r.s = Object.assign(c, { total: ws ? tot / ws * (ws / sw) + (sw - ws) / sw * 50 : null });     // 缺的项按 50 分算
    });
  }

  // ---------- 数据 ----------
  function compute() {
    const P = A(), t = P.S.t, k = Math.floor(t / 60000) + '|' + JSON.stringify(V.w) + '|' + V.minFills;
    if (cache.key === k) return cache.rows;
    const rows = MX().allEnts().filter(e => e.ready).map(e => {
      const p = e.pid ? P.P[e.pid] : null;
      return { e, p, name: e.name, kind: e.fund ? '基金账户' : e.staff ? '基金四岗个人户' : (p && p.kind) || '', style: (p && p.style) || (e.fund ? '机构' : '—'), model: e.fund ? '（四位员工）' : modelName(p && p.model), m: MX().metrics(e, t) || { ok: false, dec: {} } };
    });
    score(rows);
    cache = { key: k, rows };
    return rows;
  }

  const COLS = [
    ['name', '姓名', r => r.name, null], ['kind', '身份', r => r.kind, null], ['style', '风格', r => r.style, null], ['model', '模型', r => r.model, null],
    ['score', '综合分', r => r.s && r.s.total, v => v == null ? '—' : v.toFixed(1)],
    ['pnl', '累计盈亏', r => r.m.pnl, v => signMoney(v), 1], ['ret', '收益率', r => r.m.ret, v => pctS(v, true), 1], ['mdd', '最大回撤', r => r.m.mdd, v => v == null ? '—' : v < 0.00005 ? '0.00%' : '−' + (v * 100).toFixed(2) + '%'],
    ['orders', '委托', r => r.m.orders, v => v == null ? '—' : String(v)], ['trades', '成交', r => r.m.trades, v => v == null ? '—' : String(v)], ['fillRate', '成交率', r => r.m.fillRate, v => pctS(v)], ['cancelRate', '撤单率', r => r.m.cancelRate, v => pctS(v)],
    ['winRate', '胜率', r => r.m.winRate, v => pctS(v)], ['holdMs', '平均持有', r => r.m.holdMs, v => v == null ? '—' : A().dur(v)], ['freq', '每日委托', r => r.m.freq, v => n2(v)], ['turnover', '换手', r => r.m.turnover, v => pctS(v)],
    ['failRate', '调用失败率', r => r.m.failRate, v => pctS(v)], ['cost', '花费', r => r.m.dec && r.m.dec.cost, v => v == null ? '—' : '¥' + v.toFixed(3)],
  ];
  const TIPS = { score: '按下面的打分公式算的 0–100 分；没有下过单的人不打分', pnl: '开市以来的投资盈亏：已实现 + 持仓浮动 + 分红；工资、账单不算', ret: '累计盈亏 ÷ 开市那一刻的总资产', mdd: '总资产（扣掉资金进出）从最高点往下跌得最多的一次', fillRate: '有成交的委托 ÷ 被受理的委托', cancelRate: '撤掉（没全部成交）的委托 ÷ 被受理的委托',
    winRate: '每一笔卖出，卖价高于持仓成本算赢', holdMs: '按先进先出配对买卖', freq: '委托数 ÷ 开市以来的交易日数', turnover: '成交额 ÷ 开市那一刻的总资产', failRate: '这个人（基金是四位员工）的决定里，模型没给出能用回答的比例', cost: '这个人（基金是四位员工）用模型花的钱' };
  const SCOLS = [['name', '姓名', r => r.name, null], ['kind', '身份', r => r.kind, null], ['model', '模型', r => r.model, null], ['score', '综合分', r => r.s && r.s.total, v => v == null ? '—' : v.toFixed(1)],
    ['s_ret', '收益', r => r.s && r.s.ret, v => v == null ? '—' : v.toFixed(0)], ['s_risk', '风险', r => r.s && r.s.risk, v => v == null ? '—' : v.toFixed(0)], ['s_exec', '执行', r => r.s && r.s.exec, v => v == null ? '—' : v.toFixed(0)],
    ['s_qual', '决策质量', r => r.s && r.s.qual, v => v == null ? '—' : v.toFixed(0)], ['s_cost', '成本', r => r.s && r.s.cost, v => v == null ? '—' : v.toFixed(0)], ['ret', '收益率', r => r.m.ret, v => pctS(v, true), 1]];

  function table(rows, cols) {
    const P = A(), h = P.h;
    const col = cols.find(c => c[0] === V.sort) || cols.find(c => c[0] === 'score');
    const sorted = rows.slice().sort((a, b) => { if (a.few !== b.few) return a.few ? 1 : -1; const x = col[2](a), y = col[2](b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y, 'zh') : x - y) * V.dir; });
    return h('table', { class: 'an-t' }, h('tr', null, h('th', { class: 'rk' }, '#'), cols.map(c => h('th', { class: (c[3] ? 'n' : '') + (c[0] === V.sort ? ' on' : ''), title: TIPS[c[0]] || '点一下排序', onclick: () => { if (V.sort === c[0]) V.dir = -V.dir; else { V.sort = c[0]; V.dir = c[3] ? -1 : 1; } key = ''; render(); } }, c[1], c[0] === V.sort ? (V.dir < 0 ? ' ▼' : ' ▲') : ''))),
      sorted.map((r, i) => h('tr', { class: r.few ? 'few' : null, onclick: () => r.e.fund ? MX().openFund() : r.p && P.openPerson(r.p) }, h('td', { class: 'rk' }, r.few ? '' : String(i + 1)),
        cols.map(c => { const v = c[2](r); if (r.few && c[0] === 'score') return h('td', { class: 'n few-tag', title: '成交不到 ' + V.minFills + ' 笔，样本太少，不打分、不排名' }, '样本太少，不打分'); return h('td', { class: c[3] ? 'n ' + (c[4] ? cls(v) : '') : '' }, c[3] ? c[3](v) : (v || '—')); }))));
  }

  // ---------- 汇总 ----------
  function groupTable(rows, keyf, title) {
    const P = A(), h = P.h, g = {};
    rows.forEach(r => { const k = keyf(r); if (!k || k === '—') return; (g[k] = g[k] || []).push(r); });
    const agg = Object.keys(g).map(k => { const L = g[k], act = L.filter(r => r.m.ok && r.m.orders > 0), decs = L.reduce((a, r) => a + (r.m.dec.n || 0), 0), cost = L.reduce((a, r) => a + (r.m.dec.cost || 0), 0), errs = L.reduce((a, r) => a + (r.m.dec.err || 0), 0);
      return { k, n: L.length, act: act.length, ret: mean(act.map(r => r.m.ret)), win: mean(act.map(r => r.m.winRate)), fill: mean(act.map(r => r.m.fillRate)), fail: decs ? errs / decs : null, cpd: decs ? cost / decs : null, score: mean(act.map(r => r.s && r.s.total)) }; })
      .sort((a, b) => (b.ret == null ? -1e9 : b.ret) - (a.ret == null ? -1e9 : a.ret));
    const mx = Math.max(0.0001, ...agg.map(a => Math.abs(a.ret || 0)));
    return h('div', { class: 'an-card' }, h('h3', null, title), h('table', { class: 'an-t sm' }, h('tr', null, ['', '人数', '平均收益率', '', '胜率', '成交率', '调用失败', '每次决定花费', '平均分'].map((x, i) => h('th', { class: i ? 'n' : '' }, x))),
      agg.map(a => h('tr', null, h('td', null, a.k), h('td', { class: 'n', title: '其中下过单的 ' + a.act + ' 人' }, a.act + '/' + a.n), h('td', { class: 'n ' + cls(a.ret || 0) }, pctS(a.ret, true)),
        h('td', { class: 'bar' }, h('i', { class: (a.ret || 0) >= 0 ? 'up' : 'down', style: { width: Math.round(Math.abs(a.ret || 0) / mx * 60) + 'px' } })),
        h('td', { class: 'n' }, pctS(a.win)), h('td', { class: 'n' }, pctS(a.fill)), h('td', { class: 'n' }, pctS(a.fail)), h('td', { class: 'n' }, a.cpd == null ? '—' : '¥' + a.cpd.toFixed(4)), h('td', { class: 'n' }, a.score == null ? '—' : a.score.toFixed(1))))),
      h('div', { class: 'dim cap' }, '平均收益率、胜率、成交率、平均分只算下过单的人；调用失败、花费算这一组所有人的全部决定。'));
  }

  // ---------- 市场概况 ----------
  function market() {
    const P = A(), h = P.h, R = P.R, t = P.S.t, syms = P.SYMS;
    const days = []; const first = Math.min((R.orders[0] || {}).t || Infinity, (R.trades[0] || {}).t || Infinity);
    if (!isFinite(first) || first > t) return h('div', { class: 'an-card' }, h('h3', null, '市场概况'), h('div', { class: 'dim' }, '到此刻还没有开市。'));
    for (let d = P.dayOf(first); d <= P.dayOf(t); d++) if (d % 7 < 5) days.push(d);
    const tr = R.trades.filter(x => x.t <= t), od = R.orders.filter(o => o.t <= t);
    const docKindOf = d => /^media-public|story/.test(d.docId || '') ? 'news' : /PPOST/.test(d.docId || '') ? 'post' : null;
    const posts = P.DEC.filter(d => d.t <= t && (d.tool === 'platform.post' || d.tool === 'media.story.publish'));
    const per = days.map(d => { const a = d * DAY, b = a + DAY, dt = tr.filter(x => x.t >= a && x.t < b), people = new Set(); dt.forEach(x => { people.add(x.buyer); people.add(x.seller); }); od.filter(o => o.t >= a && o.t < b).forEach(o => people.add(o.person));
      return { d, amt: dt.reduce((s, x) => s + x.price * x.qty, 0), vol: dt.reduce((s, x) => s + x.qty, 0), n: dt.length, people: people.size, orders: od.filter(o => o.t >= a && o.t < b).length,
        news: R.docs.filter(x => x.t >= a && x.t < b && docKindOf(x) === 'news').length + posts.filter(x => x.t >= a && x.t < b && x.tool === 'media.story.publish').length, post: R.docs.filter(x => x.t >= a && x.t < b && docKindOf(x) === 'post').length + posts.filter(x => x.t >= a && x.t < b && x.tool === 'platform.post').length }; });
    // 每天成交额（柱）和参与人数（点）
    const W = 900, H = 150, mx = Math.max(1, ...per.map(x => x.amt)), mp = Math.max(1, ...per.map(x => x.people)), bw = Math.min(60, (W - 40) / per.length - 10);
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + (H + 34)); svg.setAttribute('class', 'an-chart');
    const el = (tag, at, txt) => { const e = document.createElementNS(ns, tag); Object.keys(at).forEach(k => e.setAttribute(k, at[k])); if (txt != null) e.textContent = txt; svg.append(e); return e; };
    per.forEach((x, i) => { const cx = 30 + i * ((W - 40) / per.length) + ((W - 40) / per.length) / 2, bh = x.amt / mx * (H - 20);
      el('rect', { x: cx - bw / 2, y: H - bh, width: bw, height: bh, class: 'bar' }).append(Object.assign(document.createElementNS(ns, 'title'), { textContent: '第 ' + (x.d + 1) + ' 天：成交额 ' + moneyS(x.amt) + '，' + x.n + ' 笔，' + x.people + ' 人参与' }));
      el('circle', { cx, cy: H - x.people / mp * (H - 20), r: 4, class: 'dot' });
      el('text', { x: cx, y: H + 16, class: 'lb' }, '第' + (x.d + 1) + '天'); el('text', { x: cx, y: H - bh - 6, class: 'v' }, x.amt ? moneyS(x.amt) : ''); });
    const dayT = h('table', { class: 'an-t sm' }, h('tr', null, ['', '成交额', '成交量（股）', '成交笔数', '委托', '参与人数', '新闻稿', '广场帖子'].map((x, i) => h('th', { class: i ? 'n' : '' }, x))),
      per.slice().reverse().map(x => h('tr', null, h('td', null, '第 ' + (x.d + 1) + ' 天'), h('td', { class: 'n' }, moneyS(x.amt)), h('td', { class: 'n' }, x.vol.toLocaleString('en-US')), h('td', { class: 'n' }, String(x.n)), h('td', { class: 'n' }, String(x.orders)), h('td', { class: 'n' }, String(x.people)), h('td', { class: 'n' }, String(x.news)), h('td', { class: 'n' }, String(x.post)))));
    // 每只股票、每天：成交额、换手率、波动率
    const shares = {}; R.companies.forEach(c => { shares[c.symbol] = +c.shares || 0; });
    const vola = L => { if (L.length < 3) return null; const r = []; for (let i = 1; i < L.length; i++) r.push(Math.log(L[i].price / L[i - 1].price)); const m = r.reduce((a, x) => a + x, 0) / r.length; return Math.sqrt(r.reduce((a, x) => a + (x - m) * (x - m), 0) / r.length); };
    const stockT = h('table', { class: 'an-t sm' }, h('tr', null, h('th', null, '股票'), days.slice().reverse().map(d => h('th', { class: 'n' }, '第 ' + (d + 1) + ' 天'))),
      syms.map(s => h('tr', null, h('td', null, P.COMPANY[s][0]), days.slice().reverse().map(d => { const a = d * DAY, L = tr.filter(x => x.symbol === s && x.t >= a && x.t < a + DAY), amt = L.reduce((q, x) => q + x.price * x.qty, 0), vol = L.reduce((q, x) => q + x.qty, 0), v = vola(L);
        return h('td', { class: 'n', title: L.length ? L.length + ' 笔，' + vol + ' 股，换手率 ' + pctS(vol / shares[s]) + (v != null ? '，逐笔波动率 ' + (v * 100).toFixed(2) + '%' : '') : '这天没有成交' }, L.length ? h('div', null, moneyS(amt), h('small', null, '换手 ' + pctS(vol / shares[s]) + (v != null ? ' · 波动 ' + (v * 100).toFixed(2) + '%' : ''))) : '—'); }))));
    return h('div', { class: 'an-card' }, h('h3', null, '市场概况', h('small', null, '柱子：每天成交额；圆点：当天下单或成交的人数。新闻稿、广场帖子为 0 的天表示那天没人发。')), svg, h('div', { class: 'an-two' }, h('div', null, h('h4', null, '每天'), dayT), h('div', null, h('h4', null, '每只股票每天的成交额', h('small', null, '下面一行：换手率 = 成交量 ÷ 总股本；波动 = 逐笔成交价对数收益的标准差')), stockT)));
  }

  // ---------- 页面 ----------
  function weights() {
    const P = A(), h = P.h, L = [['ret', '收益', '按绝对收益率：50 + 50 × tanh(收益率 ÷ 5%)，收益率 0% 得 50 分，+5% 约 88 分，−5% 约 12 分'], ['risk', '风险', '最大回撤越小越好（百分位倒过来）'], ['exec', '执行', '成交率、撤单率（越低越好）、被拒率（越低越好）三项百分位的平均'], ['qual', '决策质量', '调用失败率、格式修正率（都是越低越好）的百分位平均'], ['cost', '成本', '每次决定的模型花费，越低越好']];
    return h('div', { class: 'an-w' }, h('div', { class: 'f' }, '综合分 = ', L.map(([k, l], i) => [i ? ' + ' : '', h('b', null, l), ' × ', h('input', { type: 'number', min: 0, max: 100, step: 5, value: V.w[k], onchange: e => { V.w[k] = Math.max(0, +e.target.value || 0); key = ''; render(); } }), '%']),
        h('span', { class: 'minf' }, '　至少成交 ', h('input', { type: 'number', min: 1, max: 50, step: 1, value: V.minFills, class: 'minfills', onchange: e => { V.minFills = Math.max(1, Math.round(+e.target.value || 1)); key = ''; render(); } }), ' 笔才打分')),
      h('div', { class: 'dim cap' }, L.map(([k, l, d]) => l + '：' + d).join('；') + '。只给成交够 N 笔的人打分（N 在上面改，默认 3），不够的排在表格最后、写「样本太少，不打分」；收益以外的四项都换成 0–100 的百分位（只和打分的人比）；按权重加权平均，某一项算不出来按 50 分算。权重可以直接改。'));
  }
  function filters(rows) {
    const P = A(), h = P.h, opt = f => ['全部'].concat([...new Set(rows.map(f))].filter(x => x && x !== '—').sort((a, b) => a.localeCompare(b, 'zh')));
    const sel = (lab, k, f) => h('label', null, lab, h('select', { onchange: e => { V[k] = e.target.value; key = ''; render(); } }, opt(f).map(x => { const o = h('option', { value: x }, x); if (V[k] === x) o.selected = true; return o; })));
    return h('div', { class: 'an-f' }, sel('身份', 'kind', r => r.kind), sel('风格', 'style', r => r.style), sel('模型', 'model', r => r.model),
      h('span', { class: 'seg' }, h('button', { class: V.tab === 'board' ? 'on' : '', onclick: () => { V.tab = 'board'; key = ''; render(); } }, '指标'), h('button', { class: V.tab === 'score' ? 'on' : '', onclick: () => { V.tab = 'score'; key = ''; render(); } }, '打分明细')));
  }
  function render() {
    const P = A(); if (!P || !MX()) return;
    if (!root) { root = document.getElementById('analysis'); if (!root) { root = P.h('section', { id: 'analysis', hidden: '' }); document.getElementById('stage').append(root); } }
    root.hidden = P.S.view !== 'analysis';
    if (P.S.view !== 'analysis') return;
    if (!ready) {
      if (!loading) { root.replaceChildren(P.h('div', { class: 'an-load' }, '正在准备：基金账户和基金员工的个人户要从提示词里读开市那一刻的账户…')); loading = MX().loadAll().then(() => { ready = true; key = ''; render(); }); }
      return;
    }
    const k = Math.floor(P.S.t / 60000) + JSON.stringify(V) + document.documentElement.dataset.theme; if (k === key) return; key = k;
    const h = P.h, all = compute(), rows = all.filter(r => (V.kind === '全部' || r.kind === V.kind) && (V.style === '全部' || r.style === V.style) && (V.model === '全部' || r.model === V.model));
    const top = root.scrollTop;
    root.replaceChildren(
      h('div', { class: 'an-head' }, h('h2', null, '数据分析'), h('span', { class: 'dim' }, '到第 ' + (P.dayOf(P.S.t) + 1) + ' 天 ' + P.hms(P.S.t).slice(0, 5) + ' 为止 · 跟着顶上的时间轴走 · 盈亏不含工资账单、含分红（和人物抽屉里的证券账户一样）')),
      h('div', { class: 'an-card' }, h('h3', null, '排行榜', h('small', null, '共 ' + rows.length + ' 个有证券账户的账户（下过单的 ' + rows.filter(r => r.m.ok && r.m.orders > 0).length + ' 个，成交够 ' + V.minFills + ' 笔、参加打分的 ' + rows.filter(r => !r.few).length + ' 个）· 点表头排序，点一行打开他的抽屉')), weights(), filters(all),
        h('div', { class: 'an-scroll' }, table(rows, V.tab === 'score' ? SCOLS : COLS))),
      h('div', { class: 'an-three' }, groupTable(all, r => r.model, '按模型：哪个模型炒得好'), groupTable(all, r => r.style !== '—' ? r.style : null, '按风格（全职投资者）'), groupTable(all, r => r.kind, '按身份')),
      market());
    root.scrollTop = top;
  }
  window.ANALYSIS = { render, compute, V };
})();
