// 上帝视角终端。数据全部来自一次真实运行的导出（data/run.js），界面只做回放和下钻，不生成任何数字。
// 键盘：空格 播放/暂停；← → 前后一分钟（Shift 十分钟）；数字键 1–0 选股票；Esc 关闭抽屉；D 明暗。
(function () {
  'use strict';
  const R = window.RUN, DAY = 86400000, WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const $ = id => document.getElementById(id);
  const COMPANY = { AGED: ['岚醴酒业', '需要熟成的酒类产品'], BNK1: ['澜衡银行', '存款、结算与有限授信'], 'CUFE-A': ['栖构工程', '建筑装饰与工程交付'], DIGITAL: ['云岫数智', '营销与产业数字化服务'], HY1: ['清峦水电', '水库调度与水力发电'],
    MS1: ['衡储能源', '动力与储能电池模组'], MT1: ['澄曜光联', '数据通信光互联组件'], MV1: ['砺晶新材', '超硬材料与新用途产品'], PH1: ['循证医药', '创新药物研发'], RESOURCE: ['朔川资源', '资源开采与一体化发电'] };
  const TOWN_LOOP = /-v7/.test((R.meta && R.meta.runId) || '');     // 镇内循环开局：八家公司，医药换了壳，两家停用
  if (TOWN_LOOP) {
    delete COMPANY.MS1; delete COMPANY.PH1;
    Object.assign(COMPANY, { AGED: ['岚醴酒业', '酒，卖给全镇居民，节前旺'], DIGITAL: ['云岫数智', 'AI 服务，居民订阅、各家生意也买'], HY1: ['清峦水电', '水力发电，全镇的电'],
      MT1: ['澄曜光联', '电脑、手机和家用电子设备'], MV1: ['循证医药', '常用药和保健品，一个创新药在等审批'], RESOURCE: ['朔川资源', '取暖用的煤和火电'] });
  }
  // 名字对照（names.js）：代号 → 中文名、文件编号 → 标题、去掉 EXP；公司名和停业都从这次运行的数据里认
  const NM = (() => {
    if (!window.NAMES) return null;
    const base = { companies: R.companies, govDocs: R.docs, townCos: window.TOWN && window.TOWN.cos, docs: R.docs, dayMs: DAY,
      people: R.people.map(p => ({ id: p.id, name: p.name, account: p.account0 && p.account0.accountId })) };
    // 人物资料里还写着公司的旧名字（镇内循环开局：「砺晶新材 · 经理人选」其实是现在的循证医药）：按他实际参加的董事会认公司
    const n0 = window.NAMES.make(base), known = new Set(Object.values(n0.companies).map(c => c.name)), acted = {};
    R.events.forEach(e => { if (e.type === 'board' && e.company && n0.companies[e.company]) { const a = acted[e.person] = acted[e.person] || {}; a[e.company] = (a[e.company] || 0) + 1; } });
    const aliases = {};
    R.people.forEach(p => (p.roles || []).forEach(r => { const on = r.split(' · ')[0]; if (!on || known.has(on) || !acted[p.id]) return; const iss = Object.keys(acted[p.id]).sort((a, b) => acted[p.id][b] - acted[p.id][a])[0]; if (n0.companies[iss] && n0.companies[iss].name !== on && /^[\u4e00-\u9fff]{3,6}$/.test(on)) aliases[on] = n0.companies[iss].name; }));
    return Object.keys(aliases).length ? window.NAMES.make(Object.assign(base, { aliases })) : n0;
  })();
  const disp = NM ? NM.disp : (x => x);
  const RAW = x => ({ raw: x == null ? '' : String(x) });     // 原样显示（提示词、模型原话），不做代号替换
  const HALTED = NM ? NM.haltedList() : [];
  if (NM) { HALTED.forEach(x => { delete COMPANY[x.sym]; }); Object.keys(COMPANY).forEach(s => { COMPANY[s][0] = NM.company(s); }); }
  const SYMS = Object.keys(COMPANY);
  if (TOWN_LOOP && $('q-count')) $('q-count').textContent = '八家上市公司';
  const REF = {}; R.companies.forEach(c => { REF[c.symbol] = parseFloat(c.ref); });
  const MODEL = { 'deepseek-flash': ['DeepSeek', 1], 'kimi-k2.6': ['Kimi', 1], 'mimo-v2.6-flash': ['MiMo', 1], 'glm-5.3-flash': ['智谱 5.3', 1], 'glm-4.5-air': ['智谱 Air', 1],
    'qwen25-3b': ['本地 千问3B', 0], 'qwen25-7b': ['本地 千问7B', 0], 'qwen35-9b': ['本地 千问9B', 0], 'phi4-mini': ['本地 Phi4', 0], 'ministral-8b': ['本地 Mistral8B', 0],
    'qwen4-35b-a3b': ['本地 千问4', 0], 'gpt-5-mini': ['GPT-5 mini', 1], 'gpt-5-nano': ['GPT-5 nano', 1], 'gpt-5.4-nano': ['GPT-5.4 nano', 1] };
  const TOOL = (window.NAMES && window.NAMES.TOOL) || {};     // 动作名 → 中文：在 names.js 里，和像素小城共用
  const P = {}; R.people.forEach(p => { P[p.id] = p; });
  const ORD = {}; R.orders.forEach(o => { ORD[o.id] = o; o.fills = []; });
  R.trades.forEach(t => { [t.buyOrder, t.sellOrder].forEach(id => { if (ORD[id]) ORD[id].fills.push([t.t, t.qty, t.price]); }); });
  const closeOf = t => Math.floor(t / DAY) * DAY + 15 * 3600000;
  R.cancels.forEach(c => { const o = ORD[c.id]; if (o && (!o.gone || c.t < o.gone)) o.gone = c.t; });
  R.orders.forEach(o => { if (!o.gone) o.gone = closeOf(o.t); });
  const DEC = R.decisions.filter(d => d.tool || d.error).sort((a, b) => a.t - b.t || a.n - b.n);
  const DECN = {}; DEC.forEach(d => { DECN[d.n] = d; });
  const T0 = R.meta.start || (DEC[0] && DEC[0].t) || 34200000, T1 = Math.max(R.meta.end, T0 + 60000);
  const Q = new URLSearchParams(location.search);
  // 行情图从哪一刻画起：公司先经营、过了很多天才开市的运行，从开市那天 09:00 画起，不然一天的行情会被挤成一条线
  const TC0 = (() => { const f = Math.min((R.orders[0] && R.orders[0].t) || Infinity, (R.trades[0] && R.trades[0].t) || Infinity); return isFinite(f) && f - T0 > DAY ? Math.floor(f / DAY) * DAY + 32400000 : T0; })();
  const S = { t: T1, playing: false, speed: 120, sym: null, tab: 'people', pf: '全部', q: '', ff: '行动', sel: null, drawer: null, view: 'market' };
  const HAS_TOWN = !!(window.TOWN && window.TOWN.days && window.TOWN.days.length);     // 小镇开局：另有一份每天的公司账（town.js）
  const HAS_MARKET = R.orders.length > 0 || R.trades.length > 0;

  // ---------- 小工具 ----------
  function h(tag, attrs) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = disp(v); else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v); else if (k === 'style') Object.assign(e.style, v); else e.setAttribute(k, v); }
    for (let i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) { if (c == null || c === false) return; if (Array.isArray(c)) { c.forEach(x => add(e, x)); return; } e.append(c.nodeType ? c : document.createTextNode(c.raw != null ? c.raw : RAWMODE ? String(c) : disp(String(c)))); }
  let RAWMODE = 0;
  const asRaw = fn => { RAWMODE++; try { return fn(); } finally { RAWMODE--; } };     // 这一段原样显示（提示词、模型原话）
  const pad = n => String(n).padStart(2, '0');
  const hms = t => { const r = ((t % DAY) + DAY) % DAY; return pad(Math.floor(r / 3600000)) + ':' + pad(Math.floor(r % 3600000 / 60000)) + ':' + pad(Math.floor(r % 60000 / 1000)); };
  const dayOf = t => Math.floor(t / DAY);
  const px = v => v == null ? '—' : v.toFixed(2);
  const dur = ms => ms == null ? '' : ms >= 86400000 ? (ms / 86400000).toFixed(1) + ' 天' : ms >= 3600000 ? (ms / 3600000).toFixed(1).replace('.0', '') + ' 小时' : ms >= 60000 ? Math.round(ms / 60000) + ' 分钟' : Math.round(ms / 1000) + ' 秒';
  const nameOf = id => id == null ? '系统' : (P[id] ? P[id].name : id) || id;
  R.docs.forEach(d => { if (d.publisher == null) { const m = /^PDOC-[A-Z]+-\d+:([^:]+):/.exec(d.docId || ''); if (m && P[m[1]]) d.publisher = m[1]; } });
  const rz = (code, tool) => NM ? NM.reason(code, tool) : code;     // 被拒原因 → 中文（names.js）
  const noteText = n => n == null ? '' : typeof n !== 'object' ? String(n) : Object.keys(n).filter(k => /^话/.test(k) && n[k]).map(k => { const lab = n[k.replace('话', '栏')]; return (lab ? lab + '：' : '') + n[k]; }).join('；') || JSON.stringify(n);
  const badge = m => { const x = MODEL[m] || [m || '—', 0]; return h('span', { class: 'badge' + (x[1] ? ' cloud' : ''), title: (x[1] ? '云端模型 ' : '宿主机本地模型 ') + (m || '') }, x[0]); };
  function upto(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].t <= t) lo = m + 1; else hi = m; } return lo; }
  const tradesOf = {}; SYMS.forEach(s => { tradesOf[s] = R.trades.filter(t => t.symbol === s); });
  function lastTrade(sym, t) { const a = tradesOf[sym], i = upto(a, t); return i ? a[i - 1] : null; }
  // 昨收：前一个交易日最后一笔；除息日（以及除息后还没成交过）要减掉每股分红（除息参考价）
  const DIVS = ((window.TOWN && window.TOWN.dividends && window.TOWN.dividends.schemes) || []).filter(s => s.phase !== 'CANCELLED' && s.exAtMillis).map(s => ({ symbol: s.symbol, exAt: s.exAtMillis, per: +s.perShare }));
  function prevClose(sym, t) { const d0 = dayOf(t) * DAY, a = tradesOf[sym], i = upto(a, d0 - 1), lt = i ? a[i - 1] : null; let pc = lt ? lt.price : REF[sym]; const lastT = lt ? lt.t : -Infinity;
    DIVS.forEach(x => { if (x.symbol === sym && x.exAt > lastT && dayOf(x.exAt) <= dayOf(t)) pc -= x.per; }); return Math.round(pc * 100) / 100; }
  function book(sym, t) {
    const bids = new Map(), asks = new Map();
    for (const o of R.orders) {
      if (o.t > t) break;
      if (o.symbol !== sym || o.accepted === false || o.price == null || o.gone <= t) continue;
      let rem = o.qty; for (const f of o.fills) if (f[0] <= t) rem -= f[1];
      if (rem <= 0) continue;
      const m = o.side === 'BUY' ? bids : asks, lv = m.get(o.price) || { price: o.price, qty: 0, who: [] }; lv.qty += rem; lv.who.push(o.person); m.set(o.price, lv);
    }
    return { bids: [...bids.values()].sort((a, b) => b.price - a.price).slice(0, 5), asks: [...asks.values()].sort((a, b) => a.price - b.price).slice(0, 5) };
  }
  function category(tool) {
    if (!tool) return '出错'; if (tool === 'role.wait') return '等待';
    if (/^personal\.|^role\.(child|target|risk)/.test(tool)) return '交易';
    if (/^role\.(reading|library|history|research)|^media\.subscription/.test(tool)) return '阅读';
    if (/^(platform|social|group|media|interview|belief|forecast)\./.test(tool)) return '发声';
    return '治理';
  }
  function actionText(d) {
    const a = d.args || {}, t = d.tool;
    if (!t) return '回答无法识别';
    const tv = window.TOWNVIEW && window.TOWNVIEW.actionText(d); if (tv != null) return tv;
    if (t === 'personal.order.limit' || t === 'personal.order.market') return (a.side === 'BUY' ? '买 ' : '卖 ') + (a.symbol || '') + ' ' + (a.quantity || '') + ' 股' + (a.limitPrice ? ' @' + a.limitPrice : '（市价）');
    if (t === 'role.reading.start') { const dt = docTitle(a.docId) || (NM && NM.docTitle(a.docId) !== a.docId ? NM.docTitle(a.docId) : null); return dt ? '读《' + disp(dt) + '》' : '想读一份资料，但编号对不上'; }
    if (t === 'role.wait') return '等 ' + dur(d.review) + (d.watch ? '，盯 ' + d.watch.symbol + (d.watch.askAtMost ? ' 卖一≤' + d.watch.askAtMost : '') + (d.watch.bidAtLeast ? ' 买一≥' + d.watch.bidAtLeast : '') : '');
    if (t === 'platform.post' || t === 'social.send') return '《' + (a.title || '') + '》' + (a.toPartyId ? ' → ' + nameOf(a.toPartyId) : '');
    if (t === 'media.subscription.join') return String(a.target || '');
    if (t === 'role.library.search') return a.query ? '搜“' + a.query + '”' : '浏览全部';
    if (t === 'household.pay') return '付款';
    if (/^board\./.test(t)) return (COMPANY_BY_ID[a.companyPartyId] || a.companyPartyId || '') + (a.topic ? ' · ' + ({ MANAGER_APPOINTMENT: '任命经理', BUDGET: '经营预算' }[a.topic] || a.topic) : '') + (a.recused ? ' · 申报回避' : '') + (a.appointPersonId ? ' · 提名 ' + nameOf(a.appointPersonId) : '') + (a.vote ? ' · ' + ({ YES: '赞成', NO: '反对', ABSTAIN: '弃权' }[a.vote] || a.vote) : '');
    if (/^media\.story/.test(t)) return a.title ? '《' + a.title + '》' : (a.topic ? '选题：' + String(a.topic).slice(0, 40) : String(a.storyId || ''));
    if (/^interview\./.test(t)) return a.toPartyId ? '对象 ' + nameOf(a.toPartyId) : (a.targetPartyId ? '对象 ' + nameOf(a.targetPartyId) : '');
    if (t === 'personal.order.cancel') return cancelText(d);
    return Object.keys(a).slice(0, 3).map(k => k + '=' + (typeof a[k] === 'object' ? '…' : String(a[k]).slice(0, 18))).join('，');
  }
  // 撤单：说清楚撤的是哪一张（回执里的委托号，或者「账户/第几张」）
  function cancelText(d) {
    const a = d.args || {}, rep = (d.reports || []).find(r => r.orderId != null);
    let o = rep ? ORD[String(rep.orderId)] : a.orderId != null ? ORD[String(a.orderId)] : null;
    const m = !o && /\/(\d+)$/.exec(String(a.orderRef || ''));
    if (m) o = R.orders.filter(x => x.person === d.person).sort((x, y) => x.t - y.t)[+m[1] - 1] || null;
    if (!o) return '撤掉之前挂的一张单';
    return '撤掉' + (dayOf(o.t) !== dayOf(d.t) ? '第 ' + (dayOf(o.t) + 1) + ' 天 ' : '') + hms(o.t).slice(0, 5) + ' 挂的 ' + (o.side === 'BUY' ? '买入 ' : '卖出 ') + (COMPANY[o.symbol] ? COMPANY[o.symbol][0] : disp(o.symbol)) + ' ' + o.qty + ' 股' + (o.price != null ? ' @' + px(o.price) : '（市价）');
  }
  const DOCT = {}; R.docs.forEach(d => { DOCT[d.docId] = d.title; });
  const MSGKIND = { 'social.send': '私信', 'platform.post': '广场帖子', 'group.post': '群里发言', 'media.story.submit': '稿件', 'media.story.propose': '选题', 'interview.speak': '采访发言', 'interview.invite': '采访邀请' };
  const MSG = DEC.filter(d => MSGKIND[d.tool] && d.args && (d.args.body || d.args.topic || d.args.title)).map(d => ({ msg: true, t: d.t, kind: MSGKIND[d.tool], title: d.args.title || d.args.topic || MSGKIND[d.tool], body: String(d.args.body || d.args.topic || ''), publisher: d.person, to: d.args.toPartyId, d }));
  const docTitle = id => DOCT[id];
  function outcome(d) {
    const r = (d.reports || []).slice(-1)[0];
    if (!r) return null;
    if (r.orderId != null) { const o = ORD[String(r.orderId)]; const f = o ? o.fills.reduce((s, x) => s + x[1], 0) : 0; return r.accepted === false ? ['被拒：' + rz(r.reason, d.tool), 'bad'] : [f ? '已成交 ' + f + ' 股' : '已挂出', '']; }
    return r.accepted === false ? ['被拒：' + rz(r.reason, d.tool), 'bad'] : null;
  }

  // ---------- 顶栏 ----------
  function renderTop() {
    const d = dayOf(S.t);
    $('clock').replaceChildren('第 ' + (d + 1) + ' 天 ' + hms(S.t), h('small', null, WEEK[d % 7] + (S.view === 'town' ? '' : inSession(S.t) ? ' · 交易中' : ' · 休市')));
    $('pp').textContent = S.playing ? '❚❚' : '▶';
    const nd = upto(DEC, S.t), nt = upto(R.trades, S.t), no = upto(R.orders, S.t), c = R.meta.counts || {}, cost = Object.values(R.meta.costByModel || {}).reduce((a, b) => a + b, 0);
    $('stats').replaceChildren(...(S.view === 'town' ? [stat(nd, '次模型决定'), stat(window.TOWN.reports.filter(r => !r.missed && (r.preparedAt || Infinity) <= S.t).length, '份期末报告'), stat('¥' + cost.toFixed(2), '模型花费')]
      : [stat(nd, '次模型决定'), stat((c.auto || 0) + (c.plan || 0) + (c.secretary || 0), '次没叫模型'), stat(no, '张委托'), stat(nt, '笔成交'), stat('¥' + cost.toFixed(2), '模型花费')]));
    drawScrub();
  }
  const stat = (v, l) => h('div', null, h('b', { class: 'num' }, String(v)), l);
  function inSession(t) { const r = t % DAY, wd = dayOf(t) % 7; return wd < 5 && ((r >= 34200000 && r < 41400000) || (r >= 46800000 && r < 54000000)); }
  function drawScrub() {
    const cv = $('scrubcv'), w = cv.clientWidth, hh = 40, r = devicePixelRatio || 1; if (cv.width !== w * r) { cv.width = w * r; cv.height = hh * r; }
    const c = cv.getContext('2d'), cs = getComputedStyle(document.documentElement), col = k => cs.getPropertyValue(k).trim(); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, hh);
    const X = t => (t - T0) / (T1 - T0) * (w - 2) + 1, N = 120, bins = new Array(N).fill(0); DEC.forEach(d => { bins[Math.min(N - 1, Math.floor((d.t - T0) / (T1 - T0) * N))]++; });
    const mx = Math.max(1, ...bins); c.fillStyle = col('--line');
    bins.forEach((b, i) => { const bh = b / mx * 24; c.fillRect(i * (w / N) + 1, 30 - bh, w / N - 1.5, bh); });
    c.fillStyle = col('--up'); R.trades.forEach(t => c.fillRect(X(t.t) - 1, 32, 2, 6));
    c.fillStyle = col('--accent-wash'); c.fillRect(0, 0, X(S.t), 30); c.fillStyle = col('--accent'); c.fillRect(X(S.t) - 1, 0, 2, hh);
  }

  // ---------- 行情表 ----------
  const lastShown = {};
  function renderQuotes() {
    const box = $('quotes');
    if (!box.firstChild) {
      box.append(h('div', { class: 'q-row h' }, h('div', null, '公司'), h('div', null, '最新'), h('div', { title: '上一行：今天的涨跌（和昨收比）；下一行：累计（和开局参考价比，上市以来）' }, '今日 / 累计'), h('div', null, '买一'), h('div', null, '卖一'), h('div', null, '成交量')));
      SYMS.forEach(s => { const row = h('div', { class: 'q-row', 'data-s': s, onclick: () => { S.sym = s; renderAll(); } }, h('div', { class: 'nm' }, h('b', null, COMPANY[s][0])), h('div', { class: 'num' }), h('div', { class: 'num' }), h('div', { class: 'num' }), h('div', { class: 'num' }), h('div', { class: 'num dim' })); box.append(row); });
      // 停业的公司：这次运行里不经营、股票不能买卖，价格一栏写「停业」
      HALTED.forEach(x => box.append(h('div', { class: 'q-row halted', title: x.name + '在这次运行里停业：不经营，股票不能买卖' }, h('div', { class: 'nm' }, h('b', null, x.name)), h('div', { class: 'halt' }, '停业'))));
    }
    let traded = 0;
    box.querySelectorAll('.q-row[data-s]').forEach(row => {
      const s = row.dataset.s, lt = lastTrade(s, S.t), pc = prevClose(s, S.t), b = book(s, S.t), c = row.children, last = lt ? lt.price : null, today = lt && lt.t >= dayOf(S.t) * DAY, chg = !today ? null : (last / pc - 1) * 100;
      const d0 = dayOf(S.t) * DAY, vol = tradesOf[s].reduce((a, t) => a + (t.t >= d0 && t.t <= S.t ? t.qty : 0), 0); if (vol) traded++;
      c[1].textContent = px(last); c[1].title = last != null && !today ? '今天还没有成交（灰色的是最近一笔成交价）' : last != null ? '今天的涨跌：和昨收 ' + px(pc) + ' 比' : ''; c[1].className = 'num ' + (last != null && !today ? 'stale ' : '') + (chg > 0 ? 'up' : chg < 0 ? 'down' : '');
      const cum = last != null && REF[s] ? (last / REF[s] - 1) * 100 : null, sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
      c[2].replaceChildren(h('span', { class: chg > 0 ? 'up' : chg < 0 ? 'down' : 'dim' }, chg == null ? '—' : sgn(chg)), h('small', { class: cum > 0 ? 'up' : cum < 0 ? 'down' : 'dim', title: '累计：和开局参考价 ' + px(REF[s]) + ' 比' }, cum == null ? '—' : sgn(cum))); c[2].className = 'num two';
      c[3].textContent = b.bids[0] ? px(b.bids[0].price) : '—'; c[4].textContent = b.asks[0] ? px(b.asks[0].price) : '—'; c[5].textContent = vol ? vol.toLocaleString('en-US') : '—';
      row.classList.toggle('on', s === S.sym);
      if (lastShown[s] !== undefined && last !== lastShown[s] && last != null) { row.classList.remove('flash-up', 'flash-down'); void row.offsetWidth; row.classList.add(last >= (lastShown[s] || pc) ? 'flash-up' : 'flash-down'); }
      lastShown[s] = last;
    });
    $('q-note').textContent = '今日 ' + traded + ' 只有成交';
  }

  // ---------- 中栏：走势、盘口、逐笔 ----------
  function tx(t) { // 把世界时间压成“交易时间”，跳过午休和夜里
    const d = dayOf(t), r = t % DAY, A = 34200000, B = 41400000, C = 46800000, E = 54000000, H4 = 14400000;
    if (r < A) return d * H4 + Math.max(r - A, d === dayOf(T0) ? -600000 : 0); if (r <= B) return d * H4 + (r - A); if (r < C) return d * H4 + 7200000; if (r <= E) return d * H4 + 7200000 + (r - C); return (d + 1) * H4;
  }
  function renderMid() {
    const s = S.sym, lt = lastTrade(s, S.t), pc = prevClose(s, S.t), last = lt ? lt.price : null, today = lt && lt.t >= dayOf(S.t) * DAY, chg = !today ? null : (last / pc - 1) * 100, cls = last != null && !today ? 'stale' : chg > 0 ? 'up' : chg < 0 ? 'down' : '';
    $('s-head').replaceChildren(h('h1', { style: { cursor: 'pointer' }, title: '打开公司档案', onclick: () => openCompany(s) }, COMPANY[s][0]), h('button', { class: 'chip', onclick: () => openCompany(s) }, '公司档案'), h('span', { class: 'last num ' + cls, title: last != null && !today ? '今天还没有成交（灰色的是最近一笔成交价）' : '' }, px(last)),
      h('span', { class: 'chg num ' + cls, title: chg == null ? '今天还没有成交' : '今天的涨跌：和昨收 ' + px(pc) + ' 比' }, chg == null ? (last != null ? '—　今天还没有成交' : '今日尚无成交') : (chg > 0 ? '▲ +' : chg < 0 ? '▼ −' : '') + Math.abs(chg).toFixed(2) + '%'),
      h('div', { class: 'biz' }, COMPANY[s][1], h('br'), h('span', { title: window.MX ? window.MX.refNote() : '' }, '参考价 ' + px(pc)), ' · 涨跌停 ' + px(Math.round(pc * 90) / 100) + '–' + px(Math.round(pc * 110) / 100)), window.MX ? window.MX.strip(s) : null);
    drawChart();
    const b = book(s, S.t), mx = Math.max(1, ...b.bids.map(x => x.qty), ...b.asks.map(x => x.qty)), box = $('book'); box.replaceChildren();
    const lv = (x, i, side) => h('div', { class: 'lv ' + side }, h('div', { class: 'bar', style: { width: (x ? x.qty / mx * 62 : 0) + '%' } }), h('div', { class: 'dim' }, (side === 'ask' ? '卖' : '买') + (i + 1)), h('div', { class: 'num ' + (side === 'ask' ? 'down' : 'up') }, x ? px(x.price) : '—'),
      h('div', { class: 'who' }, x ? [...new Set(x.who)].slice(0, 2).map(nameOf).join('、') + (new Set(x.who).size > 2 ? ' 等' : '') : ''), h('div', { class: 'num' }, x ? String(x.qty) : ''));
    for (let i = 4; i >= 0; i--) box.append(lv(b.asks[i], i, 'ask'));
    box.append(h('div', { class: 'mid-px num ' + cls }, px(last), h('small', null, b.bids[0] && b.asks[0] ? '价差 ' + (b.asks[0].price - b.bids[0].price).toFixed(2) : '盘口不完整')));
    for (let i = 0; i < 5; i++) box.append(lv(b.bids[i], i, 'bid'));
    $('book-note').textContent = '簿上 ' + (b.bids.length + b.asks.length) + ' 档';
    const a = tradesOf[s], n = upto(a, S.t), tape = $('tape'); tape.replaceChildren();
    if (!n) tape.append(h('div', { class: 'empty' }, '到这一刻为止，' + COMPANY[s][0] + '还没有成交。', h('br'), '簿上的挂单见左侧盘口；每一张单都能在右侧找到是谁、为什么挂的。'));
    for (let i = n - 1; i >= Math.max(0, n - 40); i--) { const t = a[i], prev = i ? a[i - 1].price : pc;
      tape.append(h('div', { class: 'tp' + (S.t - t.t < 4000 * S.speed / 60 ? ' new' : ''), onclick: () => openTrade(t) }, h('div', { class: 'num dim' }, hms(t.t)), h('div', { class: 'num ' + (t.price > prev ? 'up' : t.price < prev ? 'down' : '') }, px(t.price)), h('div', { class: 'num' }, String(t.qty)), h('div', { class: 'pp2' }, nameOf(t.buyer) + ' ← ' + nameOf(t.seller)))); }
    $('tape-note').textContent = n + ' 笔';
  }
  function drawChart() {
    const cv = $('chart'), W = 868, H = 414, r = devicePixelRatio || 1; if (cv.width !== W * r) { cv.width = W * r; cv.height = H * r; }
    const c = cv.getContext('2d'), cs = getComputedStyle(document.documentElement), col = k => cs.getPropertyValue(k).trim(); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, W, H);
    const s = S.sym, a = tradesOf[s], n = upto(a, S.t), pc = prevClose(s, Math.max(S.t, T0)), m = { l: 58, r: 20, t: 18, b: 96 }, x0 = tx(TC0) - 120000, x1 = Math.max(tx(T1), tx(TC0) + 1800000) + 60000;
    const X = t => m.l + (tx(t) - x0) / (x1 - x0) * (W - m.l - m.r), bk = book(s, S.t), mine = R.orders.filter(o => o.symbol === s && o.t <= S.t && o.accepted !== false).map(o => { if (o.price != null) { o._px = o.price; return o; } const f = o.fills.filter(x => x[0] <= S.t), q = f.reduce((a, x) => a + x[1], 0); if (q) { o._px = f.reduce((a, x) => a + x[1] * x[2], 0) / q; return o; } const b0 = book(s, o.t), opp = o.side === 'BUY' ? b0.asks[0] : b0.bids[0]; o._px = opp ? opp.price : null; return o; }).filter(o => o._px != null), ps = a.slice(0, n).map(t => t.price).concat([pc], mine.map(o => o._px));
    let lo = Math.min(...ps), hi = Math.max(...ps); const padY = Math.max((hi - lo) * 0.25, pc * 0.012); lo -= padY; hi += padY;
    const Y = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo)), font = (sz, w) => (w || 400) + ' ' + sz + 'px InterV, "PingFang SC", sans-serif';
    c.font = font(12); c.textBaseline = 'middle'; c.lineWidth = 1;
    const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1].find(x => (hi - lo) / x <= 7) || 1;
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) { c.strokeStyle = col('--line-2'); c.beginPath(); c.moveTo(m.l, Y(v)); c.lineTo(W - m.r, Y(v)); c.stroke(); c.fillStyle = col('--ink-3'); c.textAlign = 'right'; c.fillText(v.toFixed(2), m.l - 8, Y(v)); }
    c.strokeStyle = col('--ink-3'); c.beginPath(); c.moveTo(m.l, Y(pc)); c.lineTo(W - m.r, Y(pc)); c.stroke(); c.fillStyle = col('--ink-3'); c.textAlign = 'left'; c.fillText('参考价 ' + pc.toFixed(2), m.l + 6, Y(pc) - 9);
    // 时间刻度
    c.textAlign = 'center'; const span = x1 - x0, tick = [300000, 600000, 1800000, 3600000, 7200000].find(x => span / x <= 9) || 14400000;
    for (let t = Math.ceil(TC0 / tick) * tick; tx(t) <= x1 && t <= T1 + DAY; t += tick) { if (!inSession(t) && t % DAY !== 54000000 && t % DAY !== 41400000) continue; const xx = X(t); if (xx < m.l || xx > W - m.r) continue; c.fillStyle = col('--ink-3'); c.fillText((dayOf(T1) > dayOf(T0) ? '第' + (dayOf(t) + 1) + '天 ' : '') + hms(t).slice(0, 5), xx, H - m.b + 14); c.strokeStyle = col('--line-2'); c.beginPath(); c.moveTo(xx, m.t); c.lineTo(xx, H - m.b); c.stroke(); }
    // 成交量（按分钟）
    const vb = new Map(); for (let i = 0; i < n; i++) { const k = Math.floor(a[i].t / 60000); vb.set(k, (vb.get(k) || 0) + a[i].qty); }
    const vmax = Math.max(1, ...vb.values()), vy = H - 14, vh = 54, bw = Math.max(2, Math.min(10, (W - m.l - m.r) / ((x1 - x0) / 60000) - 1));
    c.fillStyle = col('--ink-3'); c.textAlign = 'right'; c.fillText('量', m.l - 8, vy - vh / 2);
    vb.forEach((q, k) => { c.fillStyle = col('--ink-2'); const xx = X(k * 60000 + 30000), bh = q / vmax * vh; c.beginPath(); c.roundRect(xx - bw / 2, vy - bh, bw, bh, [2, 2, 0, 0]); c.fill(); });
    c.strokeStyle = col('--line'); c.beginPath(); c.moveTo(m.l, vy); c.lineTo(W - m.r, vy); c.stroke();
    // 价格线（阶梯）和成交点
    if (n) {
      c.strokeStyle = col('--accent'); c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath(); c.moveTo(X(a[0].t), Y(a[0].price));
      for (let i = 1; i < n; i++) { c.lineTo(X(a[i].t), Y(a[i - 1].price)); c.lineTo(X(a[i].t), Y(a[i].price)); }
      c.lineTo(X(S.t), Y(a[n - 1].price)); c.stroke();
      for (let i = 0; i < n; i++) { const prev = i ? a[i - 1].price : pc; c.fillStyle = a[i].price > prev ? col('--up') : a[i].price < prev ? col('--down') : col('--ink-2'); c.strokeStyle = col('--bg'); c.lineWidth = 2; c.beginPath(); c.arc(X(a[i].t), Y(a[i].price), Math.min(7, 3 + Math.sqrt(a[i].qty / 100)), 0, 6.283); c.fill(); c.stroke(); }
    }
    // 每一张挂单：买单朱色上三角，卖单石绿下三角；已撤或过期的变淡，全部成交的实心
    mine.forEach(o => { const xx = X(o.t), yy = Y(o._px), buy = o.side === 'BUY', filled = o.fills.reduce((q, f) => q + (f[0] <= S.t ? f[1] : 0), 0), gone = o.gone <= S.t && filled < o.qty, sz = Math.min(9, 5 + Math.sqrt(o.qty / 100));
      o.fills.forEach(f => { if (f[0] > S.t || f[2] == null) return; const fx = X(f[0]), fy = Y(f[2]); c.globalAlpha = 0.6; c.strokeStyle = col(buy ? '--up' : '--down'); c.lineWidth = 1; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(xx, yy); c.lineTo(fx, fy); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; c.fillStyle = col('--bg'); c.lineWidth = 1.5; c.beginPath(); c.arc(fx, fy, 2.6, 0, 6.283); c.fill(); c.stroke(); });
      c.globalAlpha = gone ? 0.28 : 1; c.beginPath(); if (buy) { c.moveTo(xx, yy - sz); c.lineTo(xx + sz * 0.85, yy + sz * 0.6); c.lineTo(xx - sz * 0.85, yy + sz * 0.6); } else { c.moveTo(xx, yy + sz); c.lineTo(xx + sz * 0.85, yy - sz * 0.6); c.lineTo(xx - sz * 0.85, yy - sz * 0.6); } c.closePath();
      c.strokeStyle = col(buy ? '--up' : '--down'); c.lineWidth = 1.6; c.fillStyle = filled >= o.qty ? col(buy ? '--up' : '--down') : col('--bg'); c.fill(); c.stroke();
      if (!gone && filled < o.qty) { c.globalAlpha = 0.35; c.setLineDash([1, 4]); c.beginPath(); c.moveTo(xx + sz, yy); c.lineTo(X(S.t), yy); c.stroke(); c.setLineDash([]); } c.globalAlpha = 1; });
    c.font = font(11.5); c.textAlign = 'left'; c.textBaseline = 'top'; c.fillStyle = col('--ink-3'); c.fillText('▲ 买单（挂单价；市价单画在成交价）　▼ 卖单　● 实际成交（越大量越大，虚线连到它的委托）　实心 = 已全部成交', m.l + 6, 2); c.textBaseline = 'middle'; c.font = font(12);
    // 盘口最优价的位置
    c.lineWidth = 1; [['bids', '--up', '买一 '], ['asks', '--down', '卖一 ']].forEach(([k, cl, lb]) => { const x = bk[k][0]; if (!x) return; c.strokeStyle = col(cl); c.setLineDash([2, 4]); c.beginPath(); c.moveTo(X(S.t), Y(x.price)); c.lineTo(W - m.r, Y(x.price)); c.stroke(); c.setLineDash([]); c.fillStyle = col(cl); c.textAlign = 'right'; c.fillText(lb + x.price.toFixed(2) + ' × ' + x.qty, W - m.r - 4, Y(x.price) + (k === 'bids' ? 10 : -10)); });
    // 除息：竖虚线 + 「除息 每股 x 元」
    DIVS.forEach(x => { if (x.symbol !== s || x.exAt > S.t) return; const xx = X(x.exAt); if (xx < m.l || xx > W - m.r) return; c.strokeStyle = col('--warn'); c.setLineDash([4, 4]); c.beginPath(); c.moveTo(xx, m.t); c.lineTo(xx, H - m.b); c.stroke(); c.setLineDash([]); c.fillStyle = col('--warn'); c.textAlign = 'left'; c.fillText('除息 每股 ' + x.per.toFixed(2) + ' 元', xx + 4, m.t + 10); });
    // 消息标记：公开文件、稿件、帖子
    const ny = H - m.b + 34; c.textAlign = 'left'; c.fillStyle = col('--ink-3'); c.fillText('消息', 8, ny);
    R.docs.forEach(d => { if (d.t < T0 || d.t > S.t) return; c.fillStyle = col('--warn'); c.beginPath(); c.arc(X(d.t), ny, 3.5, 0, 6.283); c.fill(); });
    // 当前时刻
    c.strokeStyle = col('--ink-2'); c.beginPath(); c.moveTo(X(S.t), m.t); c.lineTo(X(S.t), vy); c.stroke();
  }

  // ---------- 右栏：决定流 ----------
  let feedKey = '';
  function renderFeed() {
    const ff = $('feed-filter');
    if (!ff.firstChild) ['行动', '交易', '阅读', '发声', '治理', '等待', '全部'].forEach(k => ff.append(h('button', { class: 'chip', 'data-k': k, onclick: () => { S.ff = k; feedKey = ''; renderFeed(); } }, k)));
    ff.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b.dataset.k === S.ff));
    const n = upto(DEC, S.t), key = n + '|' + S.ff + '|' + (S.sel || ''); if (key === feedKey) return; const fresh = feedKey && +feedKey.split('|')[0] < n && feedKey.split('|')[1] === S.ff; feedKey = key;
    const box = $('feed'); box.replaceChildren(); let shown = 0;
    for (let i = n - 1; i >= 0 && shown < 70; i--) {
      const d = DEC[i], cat = category(d.tool); if (S.ff === '行动' ? cat === '等待' : S.ff !== '全部' && cat !== S.ff) continue;
      const p = P[d.person] || {}, oc = outcome(d), side = d.args && d.args.side;
      box.append(h('div', { class: 'card' + (fresh && shown === 0 ? ' fresh' : '') + (S.sel === 'd' + d.n ? ' on' : ''), onclick: () => openDecision(d) },
        h('div', { class: 'tm num' }, hms(d.t)), h('div', { class: 'who' }, nameOf(d.person), h('small', null, p.kind || ''), badge(d.model)),
        h('div', { class: 'act' }, h('span', { class: 'tag' + (cat === '交易' && side ? (side === 'BUY' ? ' buy' : ' sell') : cat === '发声' ? ' say' : '') }, TOOL[d.tool] || d.tool || '出错'), actionText(d), d.mode === 'plan' ? h('span', { class: 'tag' }, '按本人的阅读清单') : null, d.alsoRead && d.alsoRead.length ? h('span', { class: 'tag' }, '清单里还有 ' + d.alsoRead.length + ' 份') : null, oc ? h('span', { class: 'tag ' + oc[1] }, oc[0]) : null),
        h('div', { class: 'why' }, d.basis || d.error || '')));
      shown++;
    }
    if (!shown) box.append(h('div', { class: 'empty' }, '这一刻之前还没有这类动作。'));
    $('feed-note').textContent = '到此刻共 ' + n + ' 次决定';
  }

  // ---------- 左下：人物 / 文件 / 治理与生活 ----------
  let listKey = '';
  function renderList() {
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
    const n = upto(DEC, S.t), nd = upto(R.docs.map(d => ({ t: d.t })).sort((a, b) => a.t - b.t), S.t), key = [S.tab, S.pf, S.q, n, nd, S.sel].join('|'); if (key === listKey) return; listKey = key;
    const f = $('filter'), box = $('list'); box.replaceChildren();
    const input = f.querySelector('input') || h('input', { id: 'search', placeholder: '搜索', oninput: e => { S.q = e.target.value.trim(); renderList(); } });
    const chips = S.tab === 'people' ? ['全部'].concat(R.people.some(p => p.kind === '全职投资者') ? ['全职投资者'] : [], ['居民', '基金四岗', '媒体', '公司董事']) : [];
    f.replaceChildren(input, ...chips.map(k => h('button', { class: 'chip' + (S.pf === k ? ' on' : ''), onclick: () => { S.pf = k; renderList(); } }, k)));
    if (S.tab === 'people') {
      const lastD = {}; for (let i = 0; i < n; i++) lastD[DEC[i].person] = DEC[i];
      // 基金账户：基金自己的钱（不是四位员工的个人户），排在「基金四岗」的最上面
      if (window.MX && R.people.some(p => p.kind === '基金四岗') && (S.pf === '基金四岗' || (S.q && /基金|综合|资产/.test(S.q)))) box.append(h('div', { class: 'p-row fund' + (S.sel === 'fund' ? ' on' : ''), onclick: () => window.MX.openFund() }, h('div', { class: 'n' }, window.MX.FUND_NAME, h('small', null, '机构账户，四位员工分工管')), h('div', { class: 'a' }, '点开看基金的持仓、盈亏和投资流程')));
      R.people.filter(p => (S.pf === '全部' || p.kind === S.pf) && (!S.q || (p.name + p.id + (p.roles || []).join('')).includes(S.q)))
        .sort((a, b) => ((lastD[b.id] || {}).t || 0) - ((lastD[a.id] || {}).t || 0)).slice(0, 150).forEach(p => { const d = lastD[p.id];
          box.append(h('div', { class: 'p-row' + (S.sel === 'p' + p.id ? ' on' : ''), onclick: () => openPerson(p) }, h('div', { class: 'n' }, p.name, h('small', null, p.kind === '全职投资者' ? '全职投资者 · ' + (p.style || '') : p.kind === '居民' ? ((p.profile || {})['职业'] || '居民') : (p.roles || [])[0] || p.kind)), badge(p.model),
            h('div', { class: 'a' }, d ? hms(d.t) + ' ' + (TOOL[d.tool] || d.tool || '出错') + ' ' + actionText(d) : '还没有被叫到'))); });
    } else if (S.tab === 'docs') {
      if (window.MX && R.people.some(p => p.kind === '基金四岗') && (!S.q || /基金|综合|资产/.test(S.q))) box.append(h('div', { class: 'd-row fundrow', onclick: () => window.MX.openFund() }, h('div', { class: 't' }, window.MX.FUND_NAME), h('div', { class: 'm' }, '基金自己的账户：持仓、盈亏、研究报告和投资流程')));
      R.docs.concat(MSG, window.MX ? window.MX.reportDocs() : []).filter(d => d.t <= S.t && (!S.q || (d.title + d.body).includes(S.q))).sort((a, b) => { const pin = d => d.report ? 2 : /^media-public/.test(d.docId || '') ? 1 : 0; return pin(b) - pin(a) || b.t - a.t; })     /* 置顶：经营报告、发出去的媒体稿 */.slice(0, 160).forEach(d => box.append(h('div', { class: 'd-row' + (d.report ? ' rpt' : ''), onclick: () => (d.report ? window.MX.openReport(d.report.co, d.report.period) : d.msg ? openMsg(d) : openDoc(d)) }, h('div', { class: 't' }, d.title), h('div', { class: 'm' }, (d.report ? '期末经营报告' : d.msg ? d.kind : docKind(d)) + ' · ' + nameOf(d.publisher) + (d.to ? ' → ' + nameOf(d.to) : '') + ' · ' + (d.t < T0 ? '开局' : hms(d.t)) + ' · ' + d.body.length + ' 字'))));
    } else {
      const ev = R.events.filter(e => e.t <= S.t && e.type !== 'read').slice(-150).reverse();
      ev.forEach(e => box.append(h('div', { class: 'd-row' }, h('div', { class: 't' }, eventText(e)), h('div', { class: 'm' }, (e.t < T0 ? '开局前 ' : '') + hms(e.t)))));
      if (!ev.length) box.append(h('div', { class: 'empty' }, '这一刻之前还没有治理动作或工资、账单结算。'));
    }
  }
  const docKind = d => /^media-public|story/.test(d.docId) ? '媒体稿件' : /^company-governance/.test(d.docId) ? '公司章程' : /^role-evidence/.test(d.docId) ? '经理候选人材料' : /^engineering-opportunity/.test(d.docId) ? '项目机会' : /PPOST/.test(d.docId) ? '广场帖子' : /^contact/.test(d.docId) ? '联系方式' : /^fund-mandate/.test(d.docId) ? '基金委托书' : /^social/.test(d.docId) ? '公开说明' : d.audience === 'PUBLIC' ? '公开文件' : '内部文件';
  const BOARD = { ENGINEERING_BEGIN_V1: '开始办理', BOARD_CONVENE_V1: '召集董事会', BOARD_ATTEND_V1: '出席董事会', BOARD_MATERIAL_V1: '提交会议材料', BOARD_PROPOSE_V1: '提出议案', BOARD_VOTE_V1: '表决', BOARD_IMPLEMENT_V1: '执行决议' };
  function eventText(e) {
    if (e.type === 'board') return nameOf(e.person) + ' · ' + (COMPANY_BY_ID[e.company] || e.company || '') + ' · ' + (BOARD[e.kind] || TOOL[e.tool] || e.kind || '治理动作') + (e.accepted === false ? '（被拒：' + rz(e.reason, e.tool) + '）' : '');
    if (e.type === 'cash') return acct(e.from) + ' → ' + acct(e.to) + ' ' + Number(e.amount).toFixed(2) + ' 元 · ' + String(e.what || '').replace(/\s*resident-life:\S*/, '').slice(0, 40);
    if (e.type === 'account') return nameOf(e.person) + ' 开通了证券账户';
    return JSON.stringify(e);
  }
  const COMPANY_BY_ID = { 'aged-company': '岚醴酒业', north: '澜衡银行', 'eng-a': '栖构工程', 'digital-company': '云岫数智', hydro: '清峦水电', 'mfg-struct': '衡储能源', 'mfg-tech': '澄曜光联', 'mfg-versa': '砺晶新材', pharma: '循证医药', resources: '朔川资源' };
  if (NM) Object.values(NM.companies).forEach(c => { COMPANY_BY_ID[c.issuer] = (c.name || c.issuer) + (c.halted ? '（停业）' : ''); });
  else if (TOWN_LOOP) Object.assign(COMPANY_BY_ID, { 'mfg-versa': '循证医药', pharma: '循证研究所（已停）', 'mfg-struct': '衡储能源（已停）' });
  const ACC = {}; R.people.forEach(p => { if (p.account0 && p.account0.accountId) ACC[p.account0.accountId] = p.name; });
  const acct = id => ACC[id] || (id === 'RESIDENT-SERVICES' ? '社区服务合作社' : /^HOUSEHOLD-(\d+)$/.test(id) ? nameOf('household-' + id.slice(10)) : id);

  // ---------- 抽屉 ----------
  function openDrawer(key, head, body) { S.sel = key; S.drawer = key; $('dw-head').replaceChildren(head, h('button', { class: 'x', onclick: closeDrawer }, '关闭 Esc')); $('dw-body').replaceChildren(); add($('dw-body'), body); $('dw-body').scrollTop = 0; $('drawer').classList.add('open'); feedKey = ''; listKey = ''; renderFeed(); renderList(); }
  function closeDrawer() { $('drawer').classList.remove('open'); S.sel = null; S.drawer = null; feedKey = ''; listKey = ''; renderFeed(); renderList(); }
  const step = (i, title, body) => h('div', { class: 'step' }, h('h3', null, h('i', null, String(i)), title), body);
  function generic(v) {
    if (v == null) return h('span', { class: 'dim' }, '（无）');
    if (Array.isArray(v)) {
      if (!v.length) return h('span', { class: 'dim' }, '（无）');
      if (v.every(x => typeof x !== 'object')) return h('div', null, v.map(x => h('div', null, String(x))));
      const keys = [...new Set(v.flatMap(x => x && typeof x === 'object' ? Object.keys(x) : []))].slice(0, 6);
      return h('table', { class: 't' }, h('tr', null, keys.map(k => h('th', null, k))), v.slice(0, 30).map(x => h('tr', null, keys.map(k => h('td', null, x && x[k] != null ? (typeof x[k] === 'object' ? JSON.stringify(x[k]).slice(0, 200) : String(x[k]).slice(0, 420)) : '')))));
    }
    if (typeof v === 'object') return h('dl', { class: 'kv' }, Object.keys(v).map(k => [h('dt', null, k), h('dd', null, typeof v[k] === 'object' && v[k] !== null ? JSON.stringify(v[k]).slice(0, 400) : String(v[k]))]));
    return h('div', null, String(v));
  }
  const sizeOf = v => Array.isArray(v) ? v.length + ' 项' : typeof v === 'object' && v ? Object.keys(v).length + ' 项' : '';
  function sawBlocks(user) {
    const out = [];
    if (user.indexOf('【基准观察】') === 0) {
      const i = user.indexOf('\n\n【最新变化】\n'), base = user.slice(7, i), delta = user.slice(i + 9);
      let dj = null; try { dj = JSON.parse(delta); } catch (e) { /* 原样显示 */ }
      out.push(h('div', { class: 'box' }, '专业岗位看到的是项目原生的完整输入：先是第一次看到的全部情况（' + base.length.toLocaleString('en-US') + ' 字，固定不变），再是此后变化的部分。'));
      if (dj) Object.keys(dj).forEach(k => out.push(h('details', null, h('summary', null, k, h('small', null, sizeOf(dj[k]))), h('div', null, generic(dj[k])))));
      out.push(h('details', null, h('summary', null, '第一次看到的全部情况（原文）', h('small', null, base.length.toLocaleString('en-US') + ' 字')), h('div', null, h('pre', null, base.slice(0, 60000)))));
    } else {
      user.split('\n').forEach(line => { let j = null; try { j = JSON.parse(line); } catch (e) { out.push(h('pre', null, line)); return; }
        Object.keys(j).forEach(k => out.push(h('details', ['现在', '账户', '持仓', '我的挂单', '行情'].includes(k) ? { open: '' } : null, h('summary', null, k, h('small', null, sizeOf(j[k]))), h('div', null, generic(j[k]))))); });
    }
    return out;
  }
  function loadPrompt(n) {
    return new Promise(res => { if (window.PROMPTS && window.PROMPTS[n]) return res(window.PROMPTS[n]); const ch = (window.PROMPT_CHUNK || {})[n]; if (ch == null) return res(null);
      const s = document.createElement('script'); s.src = (window.DATA_DIR || 'data') + '/prompts-' + String(ch).padStart(3, '0') + '.js'; s.onload = () => res((window.PROMPTS || {})[n] || null); s.onerror = () => res(null); document.head.append(s); });
  }
  function openDecision(d) {
    const p = P[d.person] || {}, saw = h('div', null, h('div', { class: 'box dim' }, '正在读取这次决定的记录…')), said = h('div', { class: 'box' }, h('pre', null, '…')), looked = h('div', null, h('div', { class: 'box dim' }, (d.looks || []).join('、')));
    const reports = (d.reports || []).map(r => h('tr', null, h('td', null, r.t != null ? hms(r.t) : ''), h('td', null, r.kind || ''), h('td', null, r.accepted === false ? '拒绝' : '受理'), h('td', { title: r.reason || '' }, r.accepted === false ? rz(r.reason, d.tool) : ({ ACCEPTED: '已受理', STARTED: '已开始', OK: '成功', FILLED: '已成交', CANCELLED: '已撤单' }[r.reason] || rz(r.reason, d.tool) || '')), h('td', null, r.orderId != null ? '第 ' + r.orderId + ' 号委托' : '')));
    const ord = (d.reports || []).map(r => r.orderId != null && ORD[String(r.orderId)]).filter(Boolean)[0];
    const body = [
      step(1, '他是谁', personBox(p)),
      step(2, '当时他看到了什么', saw),
      d.looks && d.looks.length ? step('查', '他先查了什么（' + d.looks.length + ' 次，查东西不花世界时间）', looked) : null,
      step(3, '模型的原话（' + ((MODEL[d.model] || [d.model])[0]) + '，用时 ' + (d.seconds || '?') + ' 秒' + (d.cost ? '，花费 ' + d.cost.toFixed(4) + ' 元' : '') + '）', said),
      step(4, '他的决定', [h('div', { class: 'box quote' }, d.basis || d.error || '（没有理由）'), h('div', { class: 'box' }, h('dl', { class: 'kv' }, [h('dt', null, '动作'), h('dd', null, (TOOL[d.tool] || d.tool || '无法识别') + '　' + actionText(d)),
        d.args && Object.keys(d.args).length ? [h('dt', null, '参数'), h('dd', null, JSON.stringify(d.args))] : null, h('dt', null, '下次再看'), h('dd', null, dur(d.review) + ' 后（' + hms(d.t + (d.review || 0)) + (dayOf(d.t + (d.review || 0)) > dayOf(d.t) ? '，第 ' + (dayOf(d.t + d.review) + 1) + ' 天' : '') + '）'),
        d.watch ? [h('dt', null, '到价提醒'), h('dd', null, JSON.stringify(d.watch))] : null, d.note ? [h('dt', null, '记在笔记本上'), h('dd', null, noteText(d.note))] : null, d.fixes && d.fixes.length ? [h('dt', null, '格式修正'), h('dd', null, d.fixes.join('；'))] : null]))]),
      step(5, '世界的回执', reports.length ? h('div', { class: 'box' }, h('table', { class: 't' }, h('tr', null, ['时间', '事项', '结果', '原因', ''].map(x => h('th', null, x))), reports),
        ord ? h('div', { style: { marginTop: '10px' } }, '这张单：' + (ord.side === 'BUY' ? '买 ' : '卖 ') + ord.symbol + ' ' + ord.qty + ' 股 @' + px(ord.price) + '，已成交 ' + ord.fills.reduce((s, x) => s + x[1], 0) + ' 股，最终状态 ' + (ord.status || '')) : null)
        : h('div', { class: 'box dim' }, d.tool === 'role.wait' ? '等待不产生回执。到了约定时间或出了与他相关的新事，世界会再来问他。' : '这次运行的账本里还没有对应的回执。')),
    ];
    openDrawer('d' + d.n, h('div', null, h('h2', null, nameOf(d.person), badge(d.model)), h('p', null, '第 ' + (dayOf(d.t) + 1) + ' 天 ' + hms(d.t) + ' · ' + (p.kind || '') + ' · 这是他的第 ' + (DEC.filter(x => x.person === d.person && x.t <= d.t).length) + ' 次决定')), body);
    loadPrompt(d.n).then(pr => { if (S.drawer !== 'd' + d.n) return; if (pr && pr.looks) looked.replaceChildren(...pr.looks.map((x, i) => asRaw(() => h('div', { class: 'box' }, h('div', { class: 'dim' }, '第 ' + (i + 1) + ' 次查：' + JSON.stringify(x.q)), h('pre', null, String(x.a).slice(0, 1800)))))); if (!pr) { saw.replaceChildren(h('div', { class: 'box dim' }, d.mode === 'plan' ? '这一步没有再问模型：他上一次决定时列了阅读清单，这里是按清单接着读下一份。' : '这次决定没有留下提示词记录。')); said.replaceChildren(h('pre', null, '（无）')); return; } saw.replaceChildren(h('div', { class: 'box dim' }, '下面是他当时看到的原文，一字未改。' + (/EXP/.test(pr.user) && NM ? NM.EXP_NOTE : ''))); add(saw, asRaw(() => sawBlocks(pr.user))); said.replaceChildren(h('pre', null, RAW(pr.raw))); });
  }
  function personBox(p) {
    const pf = p.profile || {};
    return h('div', { class: 'box' }, h('dl', { class: 'kv' }, [h('dt', null, '身份'), h('dd', null, p.kind + (p.roles && p.roles.length ? '：' + p.roles.join('；') : '')),
      pf['职业'] ? [h('dt', null, '职业与家庭'), h('dd', null, pf['职业'] + '；' + (pf['家庭'] || '') + '；心愿：' + (pf['心愿'] || ''))] : null,
      pf['投资风格'] ? [h('dt', null, '投资风格'), h('dd', null, pf['投资风格'] + '：' + (pf['平时的做法'] || ''))] : null,
      pf['开局时对几只股票的初步印象'] ? [h('dt', null, '开局时的印象'), h('dd', null, pf['开局时对几只股票的初步印象'].join('；') + '。' + (pf['关于这些印象'] || ''))] : null,
      pf['周薪'] ? [h('dt', null, '收支'), h('dd', null, '周薪 ' + pf['周薪'] + ' 元' + (pf['每周生活账单'] != null ? '，每周生活账单 ' + pf['每周生活账单'] + ' 元' : ''))] : null,
      pf['储蓄打算'] ? [h('dt', null, '储蓄打算'), h('dd', null, typeof pf['储蓄打算'] === 'string' ? pf['储蓄打算'] : '想留 ' + pf['储蓄打算']['想留的生活费周数'] + ' 周生活费，闲钱可放 ' + pf['储蓄打算']['闲钱可放月数'] + ' 个月。' + (pf['储蓄打算']['态度'] || ''))] : null,
      p.account0 && p.account0['现金'] ? [h('dt', null, '开局家底'), h('dd', null, '现金 ' + p.account0['现金'] + ' 元；持仓 ' + ((p.holdings0 || []).map(x => typeof x === 'string' ? x.split('｜')[0].replace(/（.*?）/, '') : x.symbol + ' ' + x['股数']).join('、') || '无'))] : null,
      h('dt', null, '用的模型'), h('dd', null, (MODEL[p.model] || [p.model || '—'])[0] + '（' + (p.model || '') + '），整次运行固定不变')]));
  }
  function openPerson(p) {
    const mine = DEC.filter(d => d.person === p.id && d.t <= S.t), orders = R.orders.filter(o => o.person === p.id && o.t <= S.t && o.account !== 'ACC-FUND');     // 交易员替基金下的单记在基金账户上
    const nb = (p.notebook || []).filter(x => x.t <= S.t);
    const body = [step(1, '这个人', personBox(p)),
      nb.length ? step('记', '他写过的笔记（' + nb.length + ' 条；本子上每栏有上限，旧的会被挤掉，这里是全部）', h('div', { class: 'box' }, nb.slice(-14).reverse().map(x => h('div', { style: { padding: '5px 0' } }, h('span', { class: 'dim num' }, hms(x.t) + '　' + (x.kind ? x.kind + (x.symbol ? ' ' + x.symbol : '') + '　' : '')), x.note)))) : null,
      (() => { const a = window.MX && window.MX.account(p); if (!a) return null; const staff = window.MX.isFundStaff(p);
        return step('账', staff ? '个人账户（不是基金的钱）' : '证券账户（到此刻）', [staff ? h('div', { class: 'box', style: { marginBottom: '10px' } }, '这是' + p.name + '自己的钱。他替基金做的决定、下的单都记在基金账户上。', h('button', { class: 'chip', style: { marginLeft: '10px' }, onclick: () => window.MX.openFund() }, '看' + window.MX.FUND_NAME + ' →')) : null, a]); })(),
      window.MX && window.MX.mortgageBox(p) ? step('房', '房贷（开局前的老房贷，在澜衡银行）', window.MX.mortgageBox(p)) : null,
      step(2, '全部委托 ' + orders.length + ' 张', orders.length ? h('div', { class: 'box' }, h('table', { class: 't' }, h('tr', null, ['时间', '方向', '股票', '价格', '数量', '已成交', '状态'].map(x => h('th', null, x))),
        orders.map(o => h('tr', null, h('td', null, hms(o.t)), h('td', { class: o.side === 'BUY' ? 'up' : 'down' }, o.side === 'BUY' ? '买' : '卖'), h('td', null, o.symbol || ''), h('td', null, px(o.price)), h('td', null, String(o.qty || '')), h('td', null, String(o.fills.reduce((s, x) => s + (x[0] <= S.t ? x[1] : 0), 0))), h('td', null, o.status || ''))))) : h('div', { class: 'box dim' }, '到这一刻还没有下过单。')),
      step(3, '决定时间线：' + mine.length + ' 次模型决定' + (p.auto ? '，另有 ' + p.auto + ' 次自动续等（没到自己约定的时间、也没有与自己相关的新事）' : ''), h('div', { class: 'tl' }, mine.slice().reverse().map(d => h('div', { class: 'it', onclick: () => openDecision(d) }, h('div', { class: 'tm num' }, '第 ' + (dayOf(d.t) + 1) + ' 天 ' + hms(d.t) + ' · ' + (TOOL[d.tool] || d.tool || '出错') + ' ' + actionText(d)), h('div', { class: 'tx' }, d.basis || d.error || ''))))),
    ];
    openDrawer('p' + p.id, h('div', null, h('h2', null, p.name, badge(p.model)), h('p', { title: p.id }, p.kind + (p.style ? '（' + p.style + '）' : '') + (p.roles && p.roles.length ? ' · ' + p.roles.join('；') : ''))), body);
  }
  function openDoc(d) {
    const readers = R.events.filter(e => e.type === 'read' && e.docId === d.docId && e.t <= S.t);
    openDrawer('doc' + d.docId, h('div', null, h('h2', null, d.title), h('p', null, docKind(d) + ' · 发布人 ' + nameOf(d.publisher) + ' · ' + (d.t < T0 ? '开局时发布' : '第 ' + (dayOf(d.t) + 1) + ' 天 ' + hms(d.t)) + ' · 到此刻已有 ' + new Set(readers.map(r => r.person)).size + ' 人读完')),
      [h('div', { class: 'step' }, h('div', { class: 'box doc-body' }, d.body)), readers.length ? step('读', '读完这份文件的人', h('div', { class: 'box' }, readers.slice(0, 60).map(r => h('span', { class: 'chip', style: { margin: '0 6px 6px 0', display: 'inline-block', cursor: 'pointer' }, onclick: () => openPerson(P[r.person]) }, nameOf(r.person) + ' ' + hms(r.t))))) : null]);
  }
  function openMsg(m) {
    openDrawer('m' + m.d.n, h('div', null, h('h2', null, m.title), h('p', null, m.kind + ' · ' + nameOf(m.publisher) + (m.to ? ' 发给 ' + nameOf(m.to) : '') + ' · 第 ' + (dayOf(m.t) + 1) + ' 天 ' + hms(m.t))),
      [h('div', { class: 'step' }, h('div', { class: 'box doc-body' }, m.body)), step('因', '他为什么写这个', [h('div', { class: 'box quote' }, m.d.basis || ''), h('button', { class: 'chip', style: { marginTop: '10px' }, onclick: () => openDecision(m.d) }, '看他的完整思考链路 →')])]);
  }
  function openCompany(sym) {
    const co = R.companies.find(c => c.symbol === sym) || {}, name = COMPANY[sym][0], lt = lastTrade(sym, S.t), pc = prevClose(sym, S.t), tr = tradesOf[sym].filter(t => t.t <= S.t), od = R.orders.filter(o => o.symbol === sym && o.t <= S.t);
    const board = R.people.filter(p => (p.roles || []).some(r => r.includes(name))), evs = R.events.filter(e => e.type === 'board' && e.company === co.issuer && e.t <= S.t).slice(-14).reverse();
    const docs = R.docs.concat(MSG).filter(d => d.t <= S.t && (d.title + (d.docId || '') + d.body.slice(0, 400)).match(new RegExp(name + '|' + String(co.issuer || '~~').replace(/[-]/g, '\\-')))).sort((a, b) => b.t - a.t).slice(0, 20);
    const holders = R.people.map(p => ({ p, q: ((p.holdings0 || []).find(x => x.symbol === sym) || {})['股数'] || 0 })).filter(x => x.q).sort((a, b) => b.q - a.q);
    const link = (label, fn) => h('span', { class: 'chip', style: { margin: '0 6px 6px 0', display: 'inline-block', cursor: 'pointer' }, onclick: fn }, label);
    openDrawer('c' + sym, h('div', null, h('h2', null, name), h('p', null, COMPANY[sym][1] + ' · 已发行 ' + Number(co.shares || 0).toLocaleString('en-US') + ' 股 · 开局参考价 ' + px(REF[sym]))), [
      window.MX ? step('要', '行情要素（每一项怎么算的写在右边）', window.MX.statsTable(sym)) : null,
      window.MX && co.issuer && window.MX.reportsOf(co.issuer).length ? step('报', '经营报告（每 30 天关一次账，发布以后才看得到）', window.MX.reportList(co.issuer)) : null,
      window.MX && window.MX.dividendList(sym) ? step('息', '分红', window.MX.dividendList(sym)) : null,
      step(1, '行情', h('div', { class: 'box' }, h('dl', { class: 'kv' }, [h('dt', null, '最新成交'), h('dd', null, lt ? px(lt.price) + ' 元（' + hms(lt.t) + '）' : '到此刻还没有成交'), h('dt', null, '昨收或参考'), h('dd', null, px(pc) + ' 元'),
        h('dt', null, '到此刻'), h('dd', null, od.length + ' 张委托，' + tr.length + ' 笔成交，共 ' + tr.reduce((a, t) => a + t.qty, 0) + ' 股')]))),
      step(2, '董事会与治理动态', [h('div', { class: 'box' }, board.length ? board.map(p => link(p.name + ' · ' + ((p.roles || []).find(r => r.includes(name)) || '').replace(name + ' · ', ''), () => openPerson(p))) : h('span', { class: 'dim' }, '名册里没有找到任职记录')),
        evs.length ? h('div', { class: 'tl' }, evs.map(e => h('div', { class: 'it' }, h('div', { class: 'tm num' }, hms(e.t)), h('div', { class: 'tx' }, nameOf(e.person) + ' · ' + (TOOL[e.tool] || '治理动作') + (e.accepted === false ? '（被拒：' + rz(e.reason, e.tool) + '）' : ''))))) : h('div', { class: 'box dim' }, '到此刻还没有治理动作。')]),
      step(3, '文件、稿件和提到它的私信', docs.length ? h('div', null, docs.map(d => h('div', { class: 'd-row', style: { padding: '8px 0' }, onclick: () => (d.msg ? openMsg(d) : openDoc(d)) }, h('div', { class: 't' }, d.title), h('div', { class: 'm' }, (d.msg ? d.kind : docKind(d)) + ' · ' + nameOf(d.publisher) + ' · ' + (d.t < T0 ? '开局' : hms(d.t)))))) : h('div', { class: 'box dim' }, '还没有相关文件。')),
      step(4, '开局时持有它的居民（' + holders.length + ' 户，合计 ' + holders.reduce((a, x) => a + x.q, 0).toLocaleString('en-US') + ' 股）', h('div', { class: 'box' }, holders.slice(0, 40).map(x => link(x.p.name + ' ' + x.q, () => openPerson(x.p))), h('div', { class: 'dim', style: { marginTop: '6px', fontSize: '12px' } }, '只列出这次运行里被叫到过的居民；另有创始方的股份。'), window.MX && R.people.some(p => p.kind === '基金四岗') ? h('span', { class: 'chip', style: { margin: '6px 0 0', display: 'inline-block', cursor: 'pointer' }, onclick: () => window.MX.openFund() }, '基金持股：' + window.MX.FUND_NAME + ' →') : null, h('span', null, '')))]);
  }
  function openTrade(t) {
    const side = (id, who, label) => { const o = ORD[id], d = o && o.action ? DEC.find(x => (x.reports || []).some(r => String(r.orderId) === String(id))) : null;
      return step(label === '买方' ? 1 : 2, label + '：' + nameOf(who), [h('div', { class: 'box quote' }, d ? d.basis : '这张单的理由没有对上记录'), o ? h('div', { class: 'box' }, '挂单时间 ' + hms(o.t) + '，限价 ' + px(o.price) + '，数量 ' + o.qty + ' 股。', d ? h('button', { class: 'chip', style: { marginLeft: '10px' }, onclick: () => openDecision(d) }, '看他的完整思考链路 →') : null) : null]); };
    openDrawer('t' + t.id, h('div', null, h('h2', null, COMPANY[t.symbol][0] + ' ' + px(t.price) + ' × ' + t.qty + ' 股'), h('p', null, '第 ' + (dayOf(t.t) + 1) + ' 天 ' + hms(t.t) + ' 成交 · 成交额 ' + (t.price * t.qty).toFixed(2) + ' 元 · 每一笔成交都能追到买卖双方各自的理由')),
      [side(t.buyOrder, t.buyer, '买方'), side(t.sellOrder, t.seller, '卖方')]);
  }

  // ---------- 总控 ----------
  function renderAll() { renderTop(); if (S.view === 'analysis' && window.ANALYSIS) { window.ANALYSIS.render(); return; } if (S.view === 'town' && window.TOWNVIEW) { window.TOWNVIEW.render(); return; } renderQuotes(); renderMid(); renderFeed(); renderList(); }
  // 小镇开局的运行有两页：小镇经营（每天的公司账、经理和董事的决定、期末报告）和股市（开市以后的盘口与成交）
  const SPEEDS = { market: [[30, '30×'], [120, '120×'], [600, '600×']], town: [[3600, '1时/秒'], [21600, '6时/秒'], [86400, '1天/秒']], analysis: [[600, '10分/秒'], [3600, '1时/秒'], [21600, '6时/秒']] };
  function buildSpeed() { const sp = $('speed'); sp.replaceChildren(...SPEEDS[S.view].map(([v, l]) => h('button', { 'data-v': v, onclick: () => { S.speed = v; syncSpeed(); } }, l))); if (!SPEEDS[S.view].some(x => x[0] === S.speed)) S.speed = SPEEDS[S.view][1][0]; syncSpeed(); }
  function syncSpeed() { $('speed').querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.v === S.speed)); }
  function setView(v) {
    if (v === 'town' && !HAS_TOWN) v = 'market';
    if (v === 'analysis' && !window.ANALYSIS) v = 'market';     // 数据分析页（analysis.js）
    S.view = v; $('stage').classList.toggle('town', v === 'town'); $('stage').classList.toggle('analysis', v === 'analysis'); $('town').hidden = v !== 'town';
    if (window.ANALYSIS && v !== 'analysis') { const an = $('analysis'); if (an) an.hidden = true; }
    document.querySelectorAll('#view button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    buildSpeed(); renderAll();
  }
  function fit() { const k = Math.min(innerWidth / 1920, innerHeight / 1080); $('stage').style.transform = 'translate(-50%,-50%) scale(' + k + ')'; }
  function seek(t) { S.t = Math.max(T0, Math.min(T1, t)); renderAll(); }
  let last = performance.now();
  function loop(now) { const dt = Math.min(0.1, (now - last) / 1000); last = now; if (S.playing) { S.t += dt * S.speed * 1000; if (S.t >= T1) { S.t = T1; S.playing = false; } renderAll(); } requestAnimationFrame(loop); }
  function boot() {
    const traded = SYMS.slice().sort((a, b) => tradesOf[b].length - tradesOf[a].length)[0], booked = R.orders.length ? R.orders[R.orders.length - 1].symbol : null;
    S.sym = Q.get('sym') || (tradesOf[traded].length ? traded : booked || 'CUFE-A');
    if (Q.get('theme')) document.documentElement.dataset.theme = Q.get('theme');
    if (Q.get('t')) S.t = Q.get('t') === 'start' ? T0 : +Q.get('t'); if (Q.get('speed')) S.speed = +Q.get('speed'); if (Q.get('tab')) S.tab = Q.get('tab'); if (Q.get('ff')) S.ff = Q.get('ff');
    if (HAS_TOWN) { $('view').hidden = false; $('view').replaceChildren(h('button', { 'data-v': 'town', onclick: () => setView('town') }, '小镇经营'), h('button', { 'data-v': 'market', onclick: () => setView('market'), title: HAS_MARKET ? '' : '这次运行还没有开市' }, HAS_MARKET ? '股市' : '股市（未开市）')); }
    $('pp').onclick = () => { if (!S.playing && S.t >= T1) S.t = T0; S.playing = !S.playing; renderTop(); };
    $('theme').onclick = () => { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; renderAll(); };
    document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => { S.tab = b.dataset.tab; S.q = ''; const i = $('search'); if (i) i.value = ''; renderList(); }; });
    const sc = $('scrub'); let drag = false; const at = e => { const r = sc.getBoundingClientRect(); seek(T0 + (e.clientX - r.left) / r.width * (T1 - T0)); };
    sc.onmousedown = e => { drag = true; S.playing = false; at(e); }; addEventListener('mousemove', e => { if (drag) at(e); }); addEventListener('mouseup', () => { drag = false; });
    addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; const k = e.key;
      if (k === ' ') { $('pp').onclick(); e.preventDefault(); } else if (k === 'ArrowRight' || k === 'ArrowLeft') { const st = S.view === 'town' ? (e.shiftKey ? 7 * DAY : DAY) : (e.shiftKey ? 600000 : 60000); seek(S.t + (k === 'ArrowRight' ? st : -st)); }
      else if (k === 'Escape') closeDrawer(); else if (k === 'd' || k === 'D') $('theme').onclick(); else if (S.view === 'town' && window.TOWNVIEW && /^[0-9]$/.test(k)) window.TOWNVIEW.key(k); else if (/^[0-9]$/.test(k) && SYMS[(+k + 9) % 10]) { S.sym = SYMS[(+k + 9) % 10]; renderAll(); } });
    window.APP = { S, seek, openDecision, openPerson, openCompany, openMsg, openDoc, openTrade, closeDrawer, openDrawer, step, MSG, DEC, DECN, R, P, h, add, hms, dayOf, nameOf, badge, TOOL, MODEL, COMPANY, COMPANY_BY_ID, SYMS, REF, upto, lastTrade, prevClose, tradesOf, T0, T1, DAY, renderAll, setView, HAS_TOWN, HAS_MARKET,
      setTab: t => { S.tab = t; renderList(); }, NM, dur, px, book, ORD, loadPrompt, setSym: x => { S.sym = x; renderAll(); } };
    S.view = Q.get('view') || (HAS_TOWN ? 'town' : 'market');
    addEventListener('resize', () => { fit(); renderAll(); }); fit(); setView(S.view);
    const open = Q.get('open'); if (open) { const [kind, id] = open.split(':'); if (kind === 'd' && DECN[id]) openDecision(DECN[id]); else if (kind === 'p' && P[id]) openPerson(P[id]); else if (kind === 'doc' && R.docs[+id]) openDoc(R.docs[+id]); else if (kind === 't' && R.trades[+id]) openTrade(R.trades[+id]); else if (kind === 'c' && COMPANY[id]) openCompany(id); else if (kind === 'report' && window.MX) window.MX.openReport(id, open.split(':')[2]); else if (kind === 'fund' && window.MX) window.MX.openFund(); }
    if (Q.get('play')) S.playing = true;
    requestAnimationFrame(loop);
  }
  (document.fonts ? Promise.race([document.fonts.load('600 15px InterV'), new Promise(r => setTimeout(r, 1200))]) : Promise.resolve()).then(boot, boot);
})();
