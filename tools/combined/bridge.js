/* 合并版的桥：像素小城（前门）⇄ 上帝视角（细看）。
 * tools/build_combined.py 把这个文件注入两个页面：
 *   combined/index.html      <script src="bridge/bridge.js" data-page="pixel">
 *   combined/god/index.html  <script src="../bridge/bridge.js" data-page="god">
 * 只用两边已有的接口（像素小城的 window.App / UI.prototype，上帝视角的 window.APP 和网址参数），不改它们的源码。
 * 时间：两边都是“世界毫秒”（第 0 天 00:00 起算）。像素小城网址里的 ?t= 是小时数，上帝视角的 ?t= 是毫秒。
 */
(function () {
  'use strict';
  const ME = document.currentScript;
  const PAGE = (ME && ME.dataset.page) || (window.CITY_CONFIG ? 'pixel' : 'god');
  const C = window.COMBINED || { pixel: {}, god: {} };
  const HOUR = 3600000;
  const qs = new URLSearchParams(location.search);
  document.documentElement.classList.add('cb-' + PAGE);

  // ---------- 网址 ----------
  const PIXEL_HTML = PAGE === 'god' ? '../index.html' : 'index.html';
  const GOD_HTML = PAGE === 'god' ? 'index.html' : 'god/index.html';
  // 像素小城：notitle=1 跳过标题页和片头，直接到那一刻；follow=人 镜头跟着他；co=股票代码 镜头移到那家公司的楼
  function pixelURL(run, t, o) {
    o = o || {};
    const q = new URLSearchParams();
    q.set('run', run);
    if (t != null && isFinite(t)) q.set('t', (Math.max(0, t) / HOUR).toFixed(4).replace(/\.?0+$/, ''));
    q.set('notitle', '1');
    if (o.follow) q.set('follow', o.follow);
    if (o.co) q.set('co', o.co);
    return PIXEL_HTML + '?' + q.toString();
  }
  // 上帝视角：t 毫秒；view=market（股市）/ town（经营）；open=p:人 / d:决定编号 / c:股票代码；co=公司（经营页选中）
  function godURL(run, t, o) {
    o = o || {};
    const g = C.god[run] || {};
    const q = new URLSearchParams();
    q.set('run', run);
    if (t != null && isFinite(t)) q.set('t', String(Math.round(Math.max(g.start || 0, Math.min(g.end || t, t)))));
    q.set('view', o.view || 'market');
    if (o.open) q.set('open', o.open);
    if (o.co) q.set('co', o.co);
    return GOD_HTML + '?' + q.toString();
  }

  // ---------- 顶层切换：小镇 / 股市 · 上帝视角 / 经营 ----------
  function h(tag, attrs, kids) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
    (kids || []).forEach(c => c != null && e.append(c));
    return e;
  }
  const ITEMS = [['pixel', '小镇', '像素小城：一座会动的城，看每个人这会儿在哪、在说什么'], ['market', '股市 · 上帝视角', '行情、盘口、逐笔成交、每个人的决定和他当时看到的提示词'], ['town', '经营', '每家公司每天的账、期末报告、经理和董事做了什么'], ['analysis', '数据分析', '排行榜、打分、按模型 / 风格 / 身份比较、市场概况']];
  function makeSwitch(cur, avail, go) {
    const nav = h('nav', { class: 'cb-switch', 'aria-label': '切换视图' });
    ITEMS.forEach(([k, label, tip]) => {
      const a = avail[k];
      const b = h('button', { type: 'button', 'data-k': k, class: k === cur ? 'on' : null, title: a === true ? tip : a, disabled: a === true ? null : true, onclick: e => { e.stopPropagation(); if (k !== nav.dataset.cur) go(k); } }, [label]);
      nav.append(b);
    });
    nav.dataset.cur = cur;
    nav.set = k => { nav.dataset.cur = k; nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); };
    return nav;
  }

  if (PAGE === 'pixel') pixelSide(); else godSide();

  // =====================================================================
  // 像素小城这边
  // =====================================================================
  function pixelSide() {
    const RUN = qs.get('run') || window.TOWN_DEFAULT_RUN || 'v7-full-01';
    const G = C.god[RUN];
    const NO_GOD = '这次运行没有上帝视角的数据';

    // 片头：按这次打包里实际带了哪个视频，去掉不存在的那个（省得浏览器先去读一个不存在的文件）
    const cfg = window.CITY_CONFIG;
    if (cfg && cfg.intro && Array.isArray(cfg.intro.sources) && C.intro) {
      if (C.intro === 'none') cfg.intro.sources = [];
      else if (C.intro === '1080') cfg.intro.sources = cfg.intro.sources.filter(x => !/4k/i.test(x.src));
    }

    const app = () => window.App;
    const now = () => (app() ? app().t : 0);
    const sel = () => (app() && app().r ? app().r.sel : null);
    const orgOfBuilding = bid => { const A = app(), b = A.city.buildings[bid]; return (b && b.orgs || []).map(id => A.feed.org[id]).filter(o => o && o.kind === 'company' && !o.stopped); };
    // 当前选中的东西，切到上帝视角时一起带过去
    function carry(view) {
      const s = sel(), A = app();
      if (!s || !A) return {};
      if (s.type === 'p') return view === 'market' ? { open: 'p:' + s.id } : {};
      if (s.type === 'b') {
        const o = orgOfBuilding(s.id)[0]; if (!o) return {};
        if (view === 'town' && G.cos && G.cos[o.id]) return { co: o.id };
        if (view === 'market' && o.symbol && G.symbols.indexOf(o.symbol) >= 0) return { open: 'c:' + o.symbol };
      }
      return {};
    }
    function go(k) {
      if (k === 'pixel' || !G) return;
      location.href = godURL(RUN, now(), Object.assign({ view: k }, carry(k)));
    }

    const UI = window.UI;
    if (!UI || !UI.prototype) { console.warn('[合并版] 没找到像素小城的 UI，跳过'); return; }
    const P = UI.prototype;
    pixelNames(P);
    pixelPin(P);

    // 顶栏：品牌后面插切换
    const buildTop = P.buildTop;
    P.buildTop = function () {
      buildTop.apply(this, arguments);
      const top = document.getElementById('top'), brand = top && top.querySelector('.brand');
      const avail = { pixel: true, market: G ? true : NO_GOD, town: !G ? NO_GOD : G.town ? true : '这次运行没有每天的公司账', analysis: G ? true : NO_GOD };
      if (G && !G.market) avail.market = true;           // 没开市也能看：人物、决定流、提示词都在
      const nav = makeSwitch('pixel', avail, go);
      if (G && !G.market) nav.querySelector('[data-k=market]').title = '这次运行还没有开市；人物、决定流、每个人看到的提示词都能看';
      if (brand) brand.after(nav); else if (top) top.prepend(nav);
    };

    // 检视面板：人 → 「在上帝视角里看」
    const personView = P.personView;
    P.personView = function (pid) {
      personView.apply(this, arguments);
      if (!G) return;
      const box = this.insBody && this.insBody.querySelector('.actions');
      if (!box) return;
      box.append(h('button', { class: 'cb-link', title: '打开上帝视角：同一时刻，他的完整资料、委托和每一次决定的思考链路', onclick: () => { location.href = godURL(RUN, now(), { view: 'market', open: 'p:' + pid }); } }, ['在上帝视角里看']));
    };
    // 楼 → 公司档案 / 经营账
    const buildingView = P.buildingView;
    P.buildingView = function (bid) {
      buildingView.apply(this, arguments);
      if (!G) return;
      const box = this.insBody && this.insBody.querySelector('.actions');
      const A = app(), bld = A.city.buildings[bid];
      if (box && (bld.orgs || []).some(id => A.feed.org[id] && A.feed.org[id].kind === 'fund') && G.fund)
        box.append(h('button', { class: 'cb-link', title: '打开上帝视角里的基金账户：持仓、盈亏、研究报告和投资流程', onclick: () => { location.href = godURL(RUN, now(), { view: 'market', open: 'fund' }); } }, ['看基金账户']));
      const o = box && orgOfBuilding(bid)[0];
      if (!o) return;
      if (o.symbol && G.symbols.indexOf(o.symbol) >= 0)
        box.append(h('button', { class: 'cb-link', title: '上帝视角里的公司档案：行情、董事会、相关文件和持股的人', onclick: () => { location.href = godURL(RUN, now(), { view: 'market', open: 'c:' + o.symbol }); } }, ['在上帝视角里看']));
      const rps = (G.reports || []).filter(r => r.co === o.id && (r.capturedAt || 0) <= now()).sort((a, b) => a.period - b.period);
      const pubd = rps.filter(r => r.publishedAt != null && r.publishedAt <= now()), last = pubd[pubd.length - 1], pend = rps.find(r => !(r.publishedAt != null && r.publishedAt <= now()));
      if (last) box.append(h('button', { class: 'cb-link', title: '打开上帝视角里的这份经营报告：主要数字、原文、董事打分', onclick: () => { location.href = godURL(RUN, now(), { view: 'market', open: 'report:' + o.id + ':' + last.period }); } }, ['看第 ' + last.period + ' 期报告']));
      if (pend) box.after(h('div', { class: 'cb-where' }, [h('span', null, ['第 ' + pend.period + ' 期报告还没发布（第 ' + Math.round(pend.capturedAt / 86400000) + ' 天关账，' + (pend.preparedAt != null && pend.preparedAt <= now() ? '经理已提交，董事会审批中' : '经理还在准备') + '）'])]));
      if (G.town && G.cos && G.cos[o.id])
        box.append(h('button', { class: 'cb-link', title: '经营页：这家公司每天的现金、收入、期末报告和经理董事的决定', onclick: () => { location.href = godURL(RUN, now(), { view: 'town', co: o.id }); } }, ['看它的经营账']));
    };
    // 每一条决定 → 上帝视角里这次决定的完整链路
    const decisionRow = P.decisionRow;
    P.decisionRow = function (e) {
      const row = decisionRow.apply(this, arguments);
      if (G && e && e.type === 'think' && e.n != null && row && row.querySelector) {
        const more = row.querySelector('.more');
        if (more) more.append(h('div', { class: 'cb-more' }, [h('button', { class: 'small cb-link', title: '同一次决定：他看到的全部情况、模型原话、世界的回执', onclick: ev => { ev.preventDefault(); location.href = godURL(RUN, e.t, { view: 'market', open: 'd:' + e.n }); } }, ['在上帝视角里看这次决定'])]));
      }
      return row;
    };

    // 除息：像素小城没有 town.js，除息信息从 manifest 带过来；昨收减掉每股分红（和上帝视角一样）
    (function waitFeed(n) {
      const A = app(); if (!(A && A.feed)) { if (n < 600) setTimeout(() => waitFeed(n + 1), 50); return; }
      const divs = (G && G.divs) || []; if (!divs.length) return;
      const proto = Object.getPrototypeOf(A.feed), orig = proto.priceAt; if (!orig || orig._div) return;
      proto.priceAt = function (sym, t) { const p = orig.call(this, sym, t); const L = this.trades[sym] || [], d0 = Math.floor(t / this.dayMs) * this.dayMs; let lastT = -Infinity; for (let i = L.length - 1; i >= 0; i--) if (L[i].t < d0) { lastT = L[i].t; break; }
        divs.forEach(x => { if (x.symbol === sym && x.exAt > lastT && Math.floor(x.exAt / this.dayMs) <= Math.floor(t / this.dayMs) && p.ref != null) p.ref = Math.round((p.ref - x.per) * 100) / 100; }); return p; };
      proto.priceAt._div = true;
    })(0);
    // 从上帝视角跳过来：follow=人 / co=股票代码或公司
    (function wait(n) {
      const A = app();
      if (!(window.__ready && A && A.ui && A.sim)) { if (n < 600) setTimeout(() => wait(n + 1), 100); return; }
      const who = qs.get('follow'), co = qs.get('co');
      if (who && A.feed.person[who] && A.sim.byId[who]) {
        A.select({ type: 'p', id: who }, true);
        A.r.follow = { type: 'p', id: who };
        A.ui.refreshInspector(true);
      } else if (co) {
        const o = A.feed.orgs.find(x => x.symbol === co || x.id === co);
        const b = o && A.city.buildingOfOrg(o.id);
        if (b) A.select({ type: 'b', id: b.id }, true);
      }
    })(0);
  }

  // ---------- 像素小城：代号换中文、EXP、撤单说明、停业（名字对照在 names.js，和上帝视角共用） ----------
  function pixelNames(P) {
    if (!window.NAMES) { console.warn('[合并版] 没有 names.js，代号不换'); return; }
    let NM = null, feedRaw;
    const disp = s => (NM ? NM.disp(s) : s);
    // 数据一读进来（feed.js 给 window.TOWN_FEED 赋值的那一刻）就把要显示的名字整理好；模型原话 text 不动
    Object.defineProperty(window, 'TOWN_FEED', { configurable: true, enumerable: true, get: () => feedRaw, set: v => { try { prepFeed(v); } catch (e) { console.warn('[合并版] 整理名字出错：', e); } feedRaw = v; } });
    function prepFeed(F) {
      if (!F || !F.orgs) return;
      NM = window.NAMES.make({ orgs: F.orgs, people: F.people, dayMs: F.meta && F.meta.dayMs, terms: (window.CITY_CONFIG || {}).terms,
        docs: (F.events || []).filter(e => e.type === 'doc').map(e => ({ docId: e.id, title: e.title })) });
      window.CB_NAMES = NM;
      F.orgs.forEach(o => { o.name = NM.tidyName(o.name || ''); });
      F.people.forEach(p => { ['kind', 'title', 'job'].forEach(k => { if (p[k]) p[k] = disp(p[k]); }); });
      const orders = {};
      (F.events || []).forEach(e => { if (e.type === 'order') orders[e.id] = e; });
      const lastCancel = {};        // 人 → 他最近一次「撤单」决定（等着对上交易所的撤单回执）
      (F.events || []).forEach(e => {
        // 被拒原因 → 中文（同一个代码在不同动作下说法不同，见 names.js 的 reason）；原始代码留在 reasonCode
        if (e.ok === false && e.reason && (e.type === 'think' || e.type === 'board' || e.type === 'order')) { e.reasonCode = e.reason; e.reason = window.NAMES.reason(e.reason, e.tool || (e.type === 'order' ? 'personal.order.limit' : '')); }
        if (e.type === 'doc') e.title = disp(e.title);
        else if (e.type === 'think') {
          if (e.label && /^[a-z]+(\.[A-Za-z]+)+$/.test(e.label)) e.label = window.NAMES.TOOL[e.label] || '办事';
          if (e.tool === 'personal.order.cancel') lastCancel[e.who] = e;
        } else if (e.type === 'cancel') {
          const o = orders[e.id]; if (!o) return;
          const th = lastCancel[o.who];
          const day = Math.floor(o.t / 86400000), hhmm = new Date(o.t % 86400000).toISOString().slice(11, 16);
          const desc = '撤掉第 ' + (day + 1) + ' 天 ' + hhmm + ' 挂的 ' + (o.side === 'BUY' ? '买入 ' : '卖出 ') + NM.company(o.symbol) + ' ' + o.qty + ' 股' + (o.price != null ? ' @' + o.price.toFixed(2) : '（市价）');
          e.desc = desc + (e.why && e.why !== 'EXCHANGE_CANCEL_V1' ? '（' + disp(e.why) + '）' : '');
          if (th && e.t - th.t < 30 * 60000 && !th.cancelDesc) th.cancelDesc = desc;
        }
      });
    }
    // 气泡和面板里的原话：像素小城自己先清理一遍，再换公司名、文件名、去 EXP（点开「原话」仍是一字未改的）
    if (window.Text && window.Text.prototype && window.Text.prototype.clean) {
      const clean = window.Text.prototype.clean;
      window.Text.prototype.clean = function (s) { return disp(clean.call(this, s)); };
    }
    // 把一块界面里的文字过一遍（跳过原话、提示词）
    const SKIP = '.raw, pre, .pk, .cb-raw, script, style';
    function fixDom(root, all) {
      if (!root || !NM) return root;
      const skip = all ? '.raw, .cb-raw' : SKIP;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement && n.parentElement.closest(skip)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
      const L = []; while (w.nextNode()) L.push(w.currentNode);
      L.forEach(n => { const v = n.nodeValue; if (/[A-Za-z]|\d{10}/.test(v)) { const d = disp(v); if (d !== v) n.nodeValue = d; } });
      return root;
    }
    window.CB_fixDom = fixDom;
    const after = (name, fn) => { const f = P[name]; if (!f) { console.warn('[合并版] 像素小城没有 UI.' + name); return; } P[name] = function () { const r = f.apply(this, arguments); try { fn.call(this, r, arguments); } catch (e) { console.warn('[合并版]', name, e); } return r; }; };
    after('feedRow', row => fixDom(row));
    // 楼的悬停提示：上市公司带上现价、今日、累计
    after('hoverTip', function (r0, a) {
      const A = window.App, hv = A && A.r && A.r.hover; if (!a[2] || !hv || hv.type !== 'b') return;
      const b = A.city.buildings[hv.id], o = b && (b.orgs || []).map(id => A.feed.org[id]).find(x => x && x.symbol && x.kind === 'company'); if (!o) return;
      const el = document.getElementById('tip'); if (!el) return;
      if (o.stopped) { el.textContent = a[2] + '　停业'; return; }
      const p = A.feed.priceAt(o.symbol, A.t); if (!p.nAll) return;
      const f = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%';
      el.textContent = a[2] + '　' + p.price.toFixed(2) + '　今日 ' + (p.n ? f((p.price - p.ref) / p.ref) : '—') + '　累计 ' + f((p.price - p.listRef) / p.listRef);
    });
    after('decisionRow', (row, a) => {
      const e = a[0];
      if (e && e.cancelDesc && row && row.querySelector) { const tag = row.querySelector('summary .tag'); if (tag) tag.textContent = '撤单：' + e.cancelDesc; }
    });
    after('personView', function () { fixDom(this.insBody); });
    after('buildingView', function () { fixDom(this.insBody); });
    after('showDoc', function () { fixDom(this.modal && this.modal.querySelector('.content'), true); fixDom(this.modal && this.modal.querySelector('.bar b')); });   // 公告正文是文件，不是提示词，也换
    after('showPrompt', function () {
      const box = this.modal && this.modal.querySelector('.content');
      if (box) box.prepend(h('div', { class: 'cb-note' }, ['下面是他当时看到的原文和模型的原话，一字未改。' + window.NAMES.EXP_NOTE]));
    });
    ['showChapter', 'showHero', 'showRecap', 'toast'].forEach(n => after(n, () => document.querySelectorAll('.caption, .hero, .recap, #toasts').forEach(fixDom)));
    // 行情条：停业的公司价格一栏写「停业」，排到最后
    after('buildTicker', function () {
      const first = this.tickRows && Object.values(this.tickRows)[0], list = first && first.parentElement;
      this.feed.orgs.forEach(o => { const r = o.symbol && this.tickRows[o.symbol]; if (r && o.stopped) { r.title = o.name + '在这次运行里停业：不经营，股票不能买卖'; if (list) list.append(r); } });
    });
    // 行情条加「累计」一列（和上市参考价比 = 上市以来）；表头一行写清楚哪列是哪个
    after('buildTicker', function () {
      const first = this.tickRows && Object.values(this.tickRows)[0], list = first && first.parentElement; if (!list) return;
      Object.values(this.tickRows).forEach(r => { if (!r.querySelector('.cum')) r.append(h('span', { class: 'cum' })); });
      list.prepend(h('div', { class: 'tk tkh' }, [h('span', { class: 'n' }, ['公司']), h('span', { class: 'p' }, ['现价']), h('span', { class: 'c', title: '今天的涨跌：和昨收比' }, ['今日']), h('span', { class: 'cum', title: '上市以来：和开局参考价比' }, ['累计'])]));
    });
    after('updateTicker', function (r0, a) {
      const t = a[0];
      this.feed.orgs.forEach(o => { const r = o.symbol && this.tickRows[o.symbol], c = r && r.querySelector('.cum'); if (!c) return; if (o.stopped) { c.textContent = '停业'; c.className = 'cum'; return; }
        const p = this.feed.priceAt(o.symbol, t), v = p.nAll && p.listRef ? (p.price - p.listRef) / p.listRef : null;
        c.textContent = v == null ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%'; c.className = 'cum ' + (v == null || Math.abs(v) < 1e-7 ? 'flat' : v > 0 ? 'up' : 'down'); c.title = '上市以来：和开局参考价 ' + (p.listRef || 0).toFixed(2) + ' 比'; });
      this.feed.orgs.forEach(o => { const r = o.symbol && this.tickRows[o.symbol]; if (!r || o.stopped) return; const p = this.feed.priceAt(o.symbol, t); r.classList.toggle('notoday', !p.n); r.title = !p.n ? '今天还没有成交（灰色的是最近一笔成交价）' : '今天的涨跌：和昨收 ' + (p.ref != null ? p.ref.toFixed(2) : '') + ' 比' + (p.listRef ? '；上市以来 ' + ((p.price - p.listRef) / p.listRef * 100 >= 0 ? '+' : '') + ((p.price - p.listRef) / p.listRef * 100).toFixed(2) + '%' : ''); });
      this.feed.orgs.forEach(o => { const r = o.symbol && this.tickRows[o.symbol]; if (!r || !o.stopped) return; r.children[2].textContent = '停业'; r.children[3].textContent = '停业'; r.className = 'tk halted'; });
    });
  }

  // ---------- 像素小城：选中 / 跟随的人在楼里时，楼顶插一面标记，面板里写他在哪栋楼、干什么 ----------
  function pixelPin(P) {
    const whyOf = (A, pid, st, t) => {
      const s = A.sim.byId[pid], p = A.feed.person[pid] || {}, b = A.city.buildings[st.inside];
      if (!b) return '';
      if (s && b.id === s.home) { const m = t % 86400000; return m < 6 * 3600000 || m > 22 * 3600000 ? '在家睡觉' : '在家'; }
      if (st.why === 'event') {
        const L = A.feed.byPerson[pid] || [];
        for (let i = L.length - 1; i >= 0; i--) { const e = L[i]; if (e.t > t + 30 * 60000) continue; if (e.t < t - 3 * 3600000) break;
          const tool = e.tool || '';
          if (e.type === 'board' || /^board\./.test(tool)) return '董事会';
          if (/^periodic\./.test(tool)) return '期末报告';
          if (/^issuer\.dividend/.test(tool)) return '分红会议';
          if (/\.act$/.test(tool)) return '经营';
          if (/^engineering\./.test(tool)) return '工程';
          if (/^bank\./.test(tool)) return '银行业务';
          if (/^personal\.order/.test(tool) || e.type === 'order') return '交易';
          if (e.type === 'think' && e.label && !e.auto) return e.label;
        }
        return '办事';
      }
      if ((b.orgs || []).some(o => o === p.employer || o === p.org)) return '上班';
      return '';
    };
    const insideOf = (A, pid) => { const s = A.sim.byId[pid], st = s && s._st; return st && !st.hidden && st.inside != null && st.x == null && st.vehicle == null ? st : null; };
    // 面板第一行：此刻在哪栋楼里
    const pv = P.personView;
    P.personView = function (pid) {
      pv.apply(this, arguments);
      const A = this.app, st = insideOf(A, pid); if (!st) return;
      const b = A.city.buildings[st.inside], why = whyOf(A, pid, st, A.t);
      const title = this.insBody.querySelector('.title');
      const line = h('div', { class: 'cb-where' }, [h('b', null, ['此刻在 ' + (b && b.name ? b.name : '楼') + ' 里' + (why ? '（' + why + '）' : '')]), h('span', null, ['人在楼里看不见，楼顶的标记就是他'])]);
      if (title) title.after(line); else this.insBody.prepend(line);
    };
    const Rd = window.Renderer;
    if (!Rd || !Rd.prototype || !Rd.prototype.frame) { console.warn('[合并版] 没找到 Renderer，楼顶标记跳过'); return; }
    let pin = null;
    const frame = Rd.prototype.frame;
    Rd.prototype.frame = function (t) {
      frame.apply(this, arguments);
      try { drawPin(this, t); } catch (e) { if (pin) pin.hidden = true; }
    };
    function drawPin(r, t) {
      const A = window.App;
      const id = r.sel && r.sel.type === 'p' ? r.sel.id : (r.follow && r.follow.id);
      const st = A && A.sim && id && !document.body.classList.contains('intro') && !document.body.classList.contains('capture') ? insideOf(A, id) : null;
      const an = st && r.bubbleAnchor(id);
      if (!an) { if (pin) pin.hidden = true; return; }
      const [x, y] = r.toScreen(an[0], an[1]);
      if (!pin) { pin = h('div', { id: 'cb-pin' }, [h('div', { class: 'tag' }, [h('b'), h('span')]), h('i', { class: 'stem' }), h('i', { class: 'ring' })]); document.body.append(pin); }
      if (x < -40 || y < 0 || x > innerWidth + 40 || y > innerHeight + 60) { pin.hidden = true; return; }
      const p = A.feed.person[id] || {}, b = A.city.buildings[st.inside], key = id + '|' + st.inside + '|' + Math.floor(t / 600000);
      if (pin._key !== key) {
        pin._key = key;
        pin.style.setProperty('--c', (window.UI_GROUP_COLOR || {})[p.group] || '#ffe36b');
        const why = whyOf(A, id, st, t);
        pin.querySelector('b').textContent = p.name || id;
        pin.querySelector('span').textContent = '在' + (b && b.name ? b.name : '楼') + '里' + (why ? ' · ' + why : '');
      }
      pin.hidden = false;
      pin.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
    }
  }

  // =====================================================================
  // 上帝视角这边
  // =====================================================================
  function godSide() {
    const RUN = window.RUN_PARAM || C.defaultRun;
    const PX = C.pixel[RUN];
    const pxHas = id => !!(PX && PX.people && PX.people.indexOf(id) >= 0);
    const pxCo = sym => !!(PX && PX.symbols && PX.symbols.indexOf(sym) >= 0);

    (function wait(n) {
      const A = window.APP;
      if (!A || !A.S) { if (n < 600) setTimeout(() => wait(n + 1), 100); return; }
      boot(A);
    })(0);

    function boot(A) {
      const S = A.S;
      // 网址里的时刻可能超出这次运行的范围（像素小城从第 0 天 00:00 算起），夹到范围里
      if (qs.get('t') && (S.t < A.T0 || S.t > A.T1)) A.seek(S.t);

      // 顶栏：用三段切换替换原来的「小镇经营 / 股市」两段
      const old = document.getElementById('view'); if (old) old.hidden = true;
      const avail = { pixel: PX ? true : '这次运行还没有转成像素小城', market: true, town: A.HAS_TOWN ? true : '这次运行没有每天的公司账', analysis: window.ANALYSIS ? true : '没有数据分析页' };
      const nav = makeSwitch(S.view === 'town' || S.view === 'analysis' ? S.view : 'market', avail, k => {
        if (k === 'pixel') { location.href = pixelURL(RUN, S.t, followTarget()); return; }
        A.setView(k);
        try { const q = new URLSearchParams(location.search); q.set('view', k); history.replaceState(null, '', '?' + q.toString()); } catch (e) { /* file:// 下个别浏览器不让改，没关系 */ }
      });
      if (!A.HAS_MARKET) nav.querySelector('[data-k=market]').title = '这次运行还没有开市；人物、决定流、每个人看到的提示词都能看';
      const brand = document.querySelector('.top .brand');
      if (brand) brand.after(nav); else document.querySelector('.top').prepend(nav);
      const stage = document.getElementById('stage');
      new MutationObserver(() => nav.set(stage.classList.contains('town') ? 'town' : stage.classList.contains('analysis') ? 'analysis' : 'market')).observe(stage, { attributes: true, attributeFilter: ['class'] });

      // 抽屉里正在看谁
      function drawerTarget() {
        const k = S.drawer || '';
        if (k[0] === 'p' && A.P[k.slice(1)]) return { who: k.slice(1) };
        if (k[0] === 'd' && A.DECN[k.slice(1)]) { const d = A.DECN[k.slice(1)]; return { who: d.person, t: d.t }; }
        if (k[0] === 'c' && !/^c\d/.test(k)) return { co: k.slice(1) };
        return null;
      }
      function followTarget() {
        const x = drawerTarget();
        if (x && x.who && pxHas(x.who)) return { follow: x.who };
        if (x && x.co && pxCo(x.co)) return { co: x.co };
        return {};
      }

      // 抽屉头上：「在小镇里看他」
      const head = document.getElementById('dw-head');
      const decorate = () => {
        if (!head || head.querySelector('.cb-x')) return;
        const x = drawerTarget(); if (!x || !PX) return;
        let label, url;
        if (x.who && pxHas(x.who)) {
          label = '在小镇里看他';
          // 从一次决定跳过去：提前一分钟，到小镇里正好看他冒出这句话
          url = pixelURL(RUN, x.t != null ? x.t - 60000 : S.t, { follow: x.who });
        } else if (x.co && pxCo(x.co)) {
          label = '在小镇里看这家公司'; url = pixelURL(RUN, S.t, { co: x.co });
        } else return;
        const b = h('button', { class: 'cb-x', title: '打开像素小城：同一时刻，镜头跟着' + (x.who ? '他' : '这家公司的楼'), onclick: () => { location.href = url; } }, [label]);
        const close = head.querySelector('.x');
        if (close) close.before(b); else head.append(b);
      };
      if (head) new MutationObserver(decorate).observe(head, { childList: true });
      decorate();
    }
  }
})();
