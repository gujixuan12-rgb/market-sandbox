/* 像素小城 · 数据层
 * 画面只通过这里拿数据。数据格式 town-feed/1 见 docs/数据格式.md。
 *
 * 数据来源接口（以后接活的世界就加一个新的 Source）：
 *   source.load()            → Promise<feed>      先给一份完整或骨架 feed（orgs、people 必须有）
 *   source.subscribe(fn)     → 可选；活的世界每来一批新事件就调 fn({events, series})，
 *                               画面用 feed.append() 接上，时间轴自动变长
 * 现在只有 ReplaySource（读 data/<运行>/feed.js 里的 window.TOWN_FEED）。
 */
(function () {
  'use strict';
  const DAY = 86400000;
  const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function bsearch(arr, t, key) { // 第一个 >= t 的位置
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if ((key ? arr[m][key] : arr[m]) < t) lo = m + 1; else hi = m; }
    return lo;
  }

  class Feed {
    constructor(raw, dataDir) {
      if (!raw || !/^town-feed\/1/.test(raw.format || '')) throw new Error('数据格式不对：需要 town-feed/1，拿到的是 ' + (raw && raw.format));
      this.raw = raw; this.dataDir = dataDir;
      this.meta = raw.meta; this.dayMs = raw.meta.dayMs || DAY;
      this.orgs = raw.orgs; this.people = raw.people;
      this.org = {}; raw.orgs.forEach(o => this.org[o.id] = o);
      this.person = {}; raw.people.forEach(p => this.person[p.id] = p);
      this.series = raw.series || null;
      this.env = raw.env && raw.env.days && raw.env.days.length ? raw.env : null;
      this.events = [];
      this.byPerson = {}; this.byOrg = {}; this.trades = {}; this.docs = []; this.orders = {};
      this.listeners = [];
      this.append(raw.events || []);
    }
    append(evs) {
      for (const e of evs) {
        this.events.push(e);
        const who = e.who || e.buyer;
        if (e.who) (this.byPerson[e.who] = this.byPerson[e.who] || []).push(e);
        if (e.type === 'trade') {
          (this.trades[e.symbol] = this.trades[e.symbol] || []).push(e);
          [e.buyer, e.seller].forEach(p => p && (this.byPerson[p] = this.byPerson[p] || []).push(e));
        }
        if (e.type === 'order') this.orders[e.id] = e;
        const org = e.org || (e.type === 'money' ? (e.src.org || e.dst.org) : null);
        if (org && e.type !== 'money') (this.byOrg[org] = this.byOrg[org] || []).push(e);
        if (e.type === 'doc') this.docs.push(e);
      }
      // 事件一般按时间来；万一乱序就排一下
      for (let i = 1; i < this.events.length; i++) if (this.events[i].t < this.events[i - 1].t) { this.events.sort((a, b) => a.t - b.t); break; }
      this.end = Math.max(this.meta.end || 0, this.events.length ? this.events[this.events.length - 1].t : 0);
      this._moments = null;
      this.listeners.forEach(f => f());
    }
    // ---------- 时间 ----------
    clock(t) {
      const day = Math.floor(t / this.dayMs), ms = t - day * this.dayMs;
      const hh = Math.floor(ms / 3600000), mm = Math.floor(ms / 60000) % 60;
      const wd = ((this.meta.weekday0 == null ? 1 : this.meta.weekday0) + day) % 7;
      return { day, hh, mm, min: ms / 60000, wd, weekend: wd === 0 || wd === 6, label: '第 ' + (day + 1) + ' 天', week: WEEK[wd], hm: String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') };
    }
    tradingDay(day) {
      const from = this.meta.tradingFromDay;
      if (from == null) return false;
      const wd = ((this.meta.weekday0 == null ? 1 : this.meta.weekday0) + day) % 7;
      return day >= from && wd !== 0 && wd !== 6;
    }
    // ---------- 查询 ----------
    between(t0, t1) { const a = bsearch(this.events, t0, 't'), b = bsearch(this.events, t1, 't'); return this.events.slice(a, b); }
    indexAt(t) { return bsearch(this.events, t, 't'); }
    priceAt(sym, t) {
      const L = this.trades[sym], o = this.orgs.find(x => x.symbol === sym), ref = o ? o.ref : null;
      if (!L || !L.length || L[0].t > t) return { price: ref, ref, listRef: ref, last: null, n: 0, nAll: 0, vol: 0 };
      const k = bsearch(L, t + 1, 't') - 1, d0 = Math.floor(t / this.dayMs) * this.dayMs, j = bsearch(L, d0, 't'), pc = j > 0 ? L[j - 1].price : ref;
      let vol = 0; for (let i = j; i <= k; i++) vol += L[i].qty;
      return { price: L[k].price, ref: pc, listRef: ref, last: L[k], n: Math.max(0, k - j + 1), nAll: k + 1, vol, prev: k > 0 ? L[k - 1].price : ref };
    }
    priceSeries(sym, t) { const L = this.trades[sym] || []; return L.filter(x => x.t <= t); }
    cashAt(kind, id, t) {
      const s = this.series; if (!s || !s[kind] || !s[kind][id]) return null;
      const k = bsearch(s.t, t + 1) - 1; if (k < 0) return { v: s[kind][id][0], k: 0, before: true };
      return { v: s[kind][id][k], k, prev: k > 0 ? s[kind][id][k - 1] : null };
    }
    cashSeries(kind, id) { const s = this.series; return s && s[kind] && s[kind][id] ? s.t.map((t, i) => [t, s[kind][id][i]]) : null; }
    recentOf(pid, t, n) { const L = this.byPerson[pid] || []; const k = bsearch(L, t + 1, 't'); return L.slice(Math.max(0, k - (n || 30)), k).reverse(); }
    recentOrg(oid, t, n) { const L = this.byOrg[oid] || []; const k = bsearch(L, t + 1, 't'); return L.slice(Math.max(0, k - (n || 30)), k).reverse(); }
    // 公司状态：停业 / 未开工 / 经营中（任命公告或经理第一次经营动作之后）
    orgState(oid, t) {
      const o = this.org[oid]; if (!o) return 'none';
      if (o.stopped) return 'stopped';
      if (o.kind !== 'company') return 'running';
      if (this._startAt == null) {
        this._startAt = {};
        for (const e of this.events) {
          if (e.type === 'doc' && e.org && /任命经理/.test(e.title) && this._startAt[e.org] == null) this._startAt[e.org] = e.t;
          if (e.type === 'think' && e.org && !e.auto && /\.act$|^engineering\.|^bank\./.test(e.tool || '') && this._startAt[e.org] == null) this._startAt[e.org] = e.t;
        }
      }
      const s = this._startAt[oid];
      return s != null && t >= s ? 'running' : 'idle';
    }
    // 近 N 毫秒里这家公司的经营动作数（烟囱冒多少烟）
    activity(oid, t, span) {
      const L = this.byOrg[oid] || []; const a = bsearch(L, t - span, 't'), b = bsearch(L, t + 1, 't');
      let n = 0; for (let i = a; i < b; i++) if (L[i].type === 'think' && /\.act$|^engineering\./.test(L[i].tool || '')) n++;
      return n;
    }
    countTool(re, t, org) { let n = 0; for (const e of (org ? (this.byOrg[org] || []) : this.events)) { if (e.t > t) break; if (e.type === 'think' && re.test(e.tool || '')) n++; } return n; }
    // ---------- 天气、流感、节庆（env 可以没有） ----------
    envDay(day) { const e = this.env; if (!e) return null; return e.days[Math.max(0, Math.min(e.days.length - 1, day))] || null; }
    // 画面要用的天气量。全部从当天（和前两天）的数推出来，同一时刻结果一样
    weather(t) {
      if (!this.env) return null;
      const c = this.clock(t), x = this.envDay(c.day);
      if (!x) return null;
      const cl = (v) => Math.max(0, Math.min(1, v));
      let s3 = 0, n3 = 0; for (let k = 0; k < 3; k++) { const y = this.envDay(c.day - k); if (y && c.day - k >= 0) { s3 += y.temp; n3++; } }
      const avg3 = n3 ? s3 / n3 : x.temp;
      const ahead = x.ahead ? (/^(.+?)（还有 (\d+) 天）/.exec(x.ahead) || []) : [];
      const aheadName = ahead[1] || null, aheadDays = ahead[2] ? +ahead[2] : null;
      const LANTERN = ['中秋', '年节', '元宵', '冬至'];
      const fest = x.festival;
      const h = c.min / 60;
      const precip = x.storm > 0 ? { kind: x.temp < 1 ? 'snow' : 'rain', k: Math.min(1, 0.45 + x.storm * 0.35), sev: x.storm } : null;
      return {
        day: x, date: x.date, temp: x.temp, base: x.base,
        autumn: cl((19 - x.base) / 8), bare: cl((8.5 - x.base) / 7),
        snowCover: cl((0.5 - avg3) / 4),
        precip, heat: x.wave === 1, cold: x.wave === -1,
        flu: x.fluLevel || 0, conf: x.conf, outside: x.outside, ai: x.ai, diet: x.diet,
        festival: fest, aheadName, aheadDays,
        lanterns: (fest && LANTERN.includes(fest)) || (aheadName && LANTERN.includes(aheadName) && aheadDays <= 2),
        bunting: fest === '丰收节' || fest === '夏夜集' || (aheadName === '丰收节' && aheadDays <= 2),
        moon: fest === '中秋' || (aheadName === '中秋' && aheadDays <= 1) || this.envDay(c.day - 1)?.festival === '中秋',
        fireworks: ['年节', '元宵', '夏夜集', '中秋'].includes(fest) && h >= 19.5 && h <= 23.5,
      };
    }
    // ---------- 精彩时刻（时间轴上的标记） ----------
    moments() {
      if (this._moments) return this._moments;
      const M = [];
      const first = (pred) => this.events.find(pred);
      const add = (e, label, kind) => e && M.push({ t: e.t, label, kind });
      add(first(e => e.type === 'board' && e.tool === 'board.convene'), '董事会开局', 'gov');
      add(first(e => e.type === 'doc' && /任命经理/.test(e.title)), '第一份任命公告', 'doc');
      add(first(e => e.type === 'doc' && /预算获批/.test(e.title)), '预算获批', 'doc');
      add(first(e => e.type === 'think' && /\.act$/.test(e.tool || '') && !e.auto), '第一次经营动作', 'ops');
      add(first(e => e.type === 'think' && e.tool === 'periodic.prepare'), '开始编第一期报告', 'gov');
      add(first(e => e.type === 'doc' && /报告/.test(e.title)) || first(e => e.type === 'think' && e.tool === 'periodic.publish'), '第一期报告发布', 'doc');
      add(first(e => e.type === 'order'), '开市：第一张委托', 'mkt');
      add(first(e => e.type === 'trade'), '第一笔成交', 'mkt');
      // 成交最密的一刻钟
      const tr = this.events.filter(e => e.type === 'trade');
      if (tr.length > 5) { let best = 0, bt = 0; for (let i = 0, j = 0; i < tr.length; i++) { while (tr[i].t - tr[j].t > 900000) j++; if (i - j > best) { best = i - j; bt = tr[j].t; } } M.push({ t: bt, label: '成交最密的一刻钟', kind: 'mkt' }); }
      // 天气：热浪 / 寒潮开始、大风雨、流感通报开始、节庆当天
      if (this.env) {
        const D = this.dayMs, last = Math.floor(this.end / D);
        for (let d = 0; d <= last; d++) {
          const x = this.envDay(d), p = d > 0 ? this.envDay(d - 1) : null;
          if (!x) continue;
          if (x.wave === 1 && (!p || p.wave !== 1)) M.push({ t: d * D + 12 * 3600000, label: '热浪 ' + Math.round(x.temp) + '°', kind: 'wx' });
          if (x.wave === -1 && (!p || p.wave !== -1)) M.push({ t: d * D + 10 * 3600000, label: '寒潮 ' + Math.round(x.temp) + '°', kind: 'wx' });
          if (x.storm > 0) M.push({ t: d * D + 15 * 3600000, label: x.temp < 1 ? '大雪' : '大风大雨', kind: 'wx' });
          if (x.fluLevel > 0 && (!p || !p.fluLevel)) M.push({ t: d * D + 10 * 3600000, label: '流感通报', kind: 'wx' });
          if (x.festival && (!p || p.festival !== x.festival)) M.push({ t: d * D + 20.5 * 3600000, label: x.festival + '之夜', kind: 'wx' });
        }
      }
      M.sort((a, b) => a.t - b.t);
      return (this._moments = M);
    }
    // 每小时的事件量（时间轴底下的活跃度条）
    histogram(bucketMs) {
      const n = Math.ceil((this.end + 1) / bucketMs), h = new Float32Array(n);
      for (const e of this.events) if (e.type === 'think' && !e.auto || e.type === 'order' || e.type === 'trade' || e.type === 'doc' || e.type === 'board') h[Math.floor(e.t / bucketMs)] += e.type === 'trade' ? 3 : 1;
      return h;
    }
    // ---------- 提示词（点开某个想法时才加载） ----------
    loadPrompt(n) {
      const P = this.meta.prompts;
      return new Promise(res => {
        if (!P || n == null) return res(null);
        const go = () => {
          if (window.PROMPTS && window.PROMPTS[n]) return res(window.PROMPTS[n]);
          const ch = (window.PROMPT_CHUNK || {})[n]; if (ch == null) return res(null);
          const s = document.createElement('script');
          s.src = this.dataDir + '/' + P.chunk.replace('{000}', String(ch).padStart(3, '0'));
          s.onload = () => res((window.PROMPTS || {})[n] || null); s.onerror = () => res(null);
          document.head.append(s);
        };
        if (window.PROMPT_CHUNK) return go();
        const s = document.createElement('script'); s.src = this.dataDir + '/' + P.index; s.onload = go; s.onerror = () => res(null); document.head.append(s);
      });
    }
  }

  // ---------- 数据来源 ----------
  function ReplaySource(dataDir) {
    return {
      kind: 'replay',
      load: () => new Promise((res, rej) => {
        if (window.TOWN_FEED) return res(new Feed(window.TOWN_FEED, dataDir));
        const s = document.createElement('script'); s.src = dataDir + '/feed.js';
        s.onload = () => { try { res(new Feed(window.TOWN_FEED, dataDir)); } catch (e) { rej(e); } };
        s.onerror = () => rej(new Error('读不到 ' + dataDir + '/feed.js'));
        document.head.append(s);
      }),
      subscribe: null,
    };
  }

  window.Feed = Feed; window.ReplaySource = ReplaySource; window.FEED_DAY = DAY;
})();
