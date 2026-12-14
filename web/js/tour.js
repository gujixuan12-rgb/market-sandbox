/* 像素小城 · 导览
 * 从这次运行的数据里自动挑出几章（董事会开局、公司开工、小镇的日子、天冷了、第一期报告、开市、结局），
 * 每章：跳到那一刻、镜头飞过去、跟着一个主角，底部一条字幕（数字全部从数据里算）。
 * 讲解的人按 → / 翻页笔翻章；每章播到结尾自动停住，等翻页。
 * 想改章节文字或顺序：config/city.config.js 的 tour（见文末 apply）。
 */
(function () {
  'use strict';
  const MIN = 60000, HOUR = 3600000;
  const fmt = (n) => Math.round(n).toLocaleString('zh-CN');
  const money = (v) => '¥' + (v >= 100 ? fmt(v) : v.toFixed(2));

  function Tour(app) {
    this.app = app; this.feed = app.feed; this.city = app.city; this.sim = app.sim;
    this.chapters = this.build();
    this.i = -1; this.active = false;
  }
  const P = Tour.prototype;

  P.name = function (pid) { const p = this.feed.person[pid]; return p ? p.name : pid; };
  P.orgName = function (oid) { const o = this.feed.org[oid]; return o ? o.name : oid; };
  P.hm = function (t) { return this.feed.clock(t).hm; };
  P.dayLabel = function (t) { const c = this.feed.clock(t), w = this.feed.weather(t); return (w ? w.date + '（' : '') + c.label + (w ? '）' : ''); };
  P.camOrg = function (oid, z) { const b = this.city.buildingOfOrg(oid); return b ? { tile: [b.x + b.w / 2, b.y + b.h / 2, 30], zoomCss: z || 2.5 } : null; };

  P.build = function () {
    const f = this.feed, E = f.events, out = [];
    const think = E.filter(e => e.type === 'think' && !e.auto);
    const D = f.dayMs;
    // ---- 1. 董事会开局 ----
    const convene = E.find(e => e.type === 'board' && e.tool === 'board.convene');
    const firstAppoint = E.find(e => e.type === 'doc' && /任命经理/.test(e.title));
    if (convene) {
      const day = Math.floor(convene.t / D);
      const appointDocs = new Set(E.filter(e => e.type === 'doc' && /任命经理/.test(e.title) && Math.floor(e.t / D) === day).map(e => e.org)).size;
      const prop = think.find(e => e.tool === 'board.proposeAppointment' && e.t >= convene.t - HOUR) || think.find(e => e.tool === 'board.vote');
      const oid = prop ? (prop.org || (f.person[prop.who] || {}).org) : convene.org;
      const votes = think.filter(e => e.tool === 'board.vote' && Math.floor(e.t / D) === day).length;
      const t1 = firstAppoint ? firstAppoint.t + 20 * MIN : convene.t + 2 * HOUR;
      const nCo = f.orgs.filter(o => o.kind === 'company').length, nStop = f.orgs.filter(o => o.kind === 'company' && o.stopped).length;
      const hero = prop ? f.person[prop.who] : null;
      out.push({
        id: 'board', title: '董事会开局', t0: convene.t - 6 * MIN, t1, speed: 60,
        cam: this.camOrg(oid, 2.5), follow: prop ? prop.who : null,
        caption: this.dayLabel(convene.t) + ' 早上，镇上 ' + nCo + ' 家公司' + (nStop ? '（其中 ' + nStop + ' 家停业）' : '') + '的董事会同时开会。董事都是 AI：读候选人材料、讨论、投票选经理。' +
          (hero ? '镜头跟着' + this.orgName(oid) + '的董事 ' + hero.name + '，他头上冒的就是他当时的原话。' : '') + (appointDocs ? '这一天 ' + appointDocs + ' 家公司发出了任命公告，' : '') + '谁当经理，没有人事先安排。',
      });
    }
    // ---- 2. 公司开工 ----
    const ops = think.filter(e => /\.act$|^engineering\./.test(e.tool || ''));
    if (ops.length) {
      const first = ops[0];
      const rej = ops.filter(e => !e.ok).length;
      const mgrs = new Set(ops.map(e => e.who)).size;
      out.push({
        id: 'ops', title: '经理上任，公司开工', t0: first.t - 8 * MIN, t1: first.t + 100 * MIN, speed: 60,
        cam: this.camOrg(first.org || (f.person[first.who] || {}).org, 2.5), follow: first.who,
        caption: '经理上任了。镜头跟着' + this.orgName(first.org || (f.person[first.who] || {}).org) + '的经理 ' + this.name(first.who) + '：采购、生产、交货、催收都由他自己拿主意。整个运行里 ' + mgrs + ' 位经理做了 ' + fmt(ops.length) + ' 次经营决定，其中 ' + fmt(rej) + ' 次被世界拒绝——钱不够、预算没批、产能不够，没人替他们兜底。',
      });
    }
    // ---- 3. 小镇的日子（挑一天有天气看头的） ----
    if (f.env) {
      const last = Math.floor(f.end / D);
      let pick = null;
      for (let d = 1; d <= last && !pick; d++) { const x = f.envDay(d); if (x && x.storm > 0) pick = { d, kind: 'storm', h0: 14, h1: 16.5, x }; }
      for (let d = 1; d <= last && !pick; d++) { const x = f.envDay(d); if (x && x.festival) pick = { d, kind: 'fest', h0: 19.4, h1: 22.4, x }; }
      if (pick) {
        const t0 = pick.d * D + pick.h0 * HOUR, w = f.weather(t0);
        const wk0 = Math.floor(pick.d / 7) * 7 * D, wk1 = wk0 + 7 * D;
        let wage = 0, bill = 0; for (const e of E) { if (e.type !== 'money' || e.t < wk0 || e.t >= wk1) continue; if (e.cat === 'wage') wage += e.amount; if (e.cat === 'bill') bill += e.amount; }
        const words = pick.kind === 'storm' ? (w.heat ? '热浪里来了一场大风大雨' : '下着大风大雨') : '今晚是' + pick.x.festival;
        out.push({
          id: 'life', title: pick.kind === 'storm' ? '小镇的日子：热浪和暴雨' : '小镇的日子：' + pick.x.festival, t0, t1: pick.d * D + pick.h1 * HOUR, speed: 60,
          cam: { tile: [33, 40, 10], zoomCss: 2 }, follow: null, groups: ['resident', 'worker', 'investor'],
          caption: w.date + '，' + words + '，' + Math.round(w.temp) + ' 度。一百户人家照常上班、拿工资、付账单，' + (pick.kind === 'storm' ? '天热了电费跟着涨。' : '过节家家多买酒。') + (wage ? '这一周全镇发出工资 ' + money(wage) + '，花掉生活费 ' + money(bill) + '。' : '') + '天气按内核同一套公式逐日算出。',
        });
      }
      // ---- 3b. 天冷了：寒潮、流感 ----
      let cold = null, flu = null;
      for (let d = 1; d <= last; d++) { const x = f.envDay(d); if (!x) continue; if (!cold && x.wave === -1) cold = d; if (!flu && x.fluLevel > 0) flu = d; }
      if (cold != null || flu != null) {
        const d = flu != null && flu <= last ? flu : cold, x = f.envDay(d);
        out.push({
          id: 'cold', title: flu != null ? '天冷了，流感来了' : '寒潮', t0: d * D + 8.6 * HOUR, t1: Math.min(f.end, d * D + 10.6 * HOUR), speed: 60,
          cam: { tile: [34, 46, 10], zoomCss: 2.5 }, follow: null, groups: ['resident', 'worker', 'investor'],
          caption: x.date + '，' + (cold != null ? '刚过去一波寒潮（最低 ' + Math.round(Math.min(...[0, 1, 2, 3].map(k => (f.envDay(cold + k) || x).temp))) + ' 度），' : '') + (flu != null ? '镇上发出流感通报，街上有人戴上了口罩。按小镇的规则，流感期间买药的人会成倍增加。' : '树叶落光，按规则取暖的煤会卖得更多。'),
        });
      }
    }
    // ---- 4. 第一期报告 ----
    const pub = E.find(e => e.type === 'think' && e.tool === 'periodic.publish');
    if (pub) {
      const n = new Set(E.filter(e => e.type === 'think' && e.tool === 'periodic.publish').map(e => e.org)).size;
      const score = think.filter(e => e.tool === 'periodic.score').length;
      out.push({
        id: 'report', title: '第一期报告', t0: pub.t - 40 * MIN, t1: pub.t + 30 * MIN, speed: 60,
        cam: this.camOrg(pub.org, 2.5), follow: (f.people.find(p => p.group === 'manager' && p.org === pub.org) || {}).id || pub.who,
        caption: '第 30 天关账。' + this.orgName(pub.org) + '的经理 ' + this.name((f.people.find(p => p.group === 'manager' && p.org === pub.org) || {}).id || pub.who) + ' 自己编第一期报告，董事读完逐项打分（全镇一共打了 ' + score + ' 次分），三位同意才能发布。' + n + ' 家公司按时发出了报告，居民读了报告才有自己的判断。',
      });
    }
    // ---- 5. 开市 ----
    const firstOrder = E.find(e => e.type === 'order'), firstTrade = E.find(e => e.type === 'trade');
    if (firstOrder) {
      const cnt = {}; E.forEach(e => { if (e.type === 'order') cnt[e.who] = (cnt[e.who] || 0) + 1; });
      const star = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
      const inv = f.people.filter(p => p.group === 'investor').length;
      const nm = firstTrade ? ((f.orgs.find(o => o.symbol === firstTrade.symbol) || {}).name || firstTrade.symbol) : '';
      const hero5 = firstTrade ? firstTrade.buyer : star;
      out.push({
        id: 'open', title: '开市：谁先报价？', t0: firstOrder.t - 4 * MIN, t1: (firstTrade ? firstTrade.t : firstOrder.t) + 45 * MIN, speed: 30,
        cam: { tile: [37, 30, 40], zoomCss: 3 }, follow: hero5,
        caption: f.clock(firstOrder.t).label + ' ' + this.hm(firstOrder.t) + ' 开市。' + inv + ' 位全职投资者各有风格：有人挂单等便宜，有人直接按对手价成交。没有庄家报价，' +
          (firstTrade ? '第一笔成交出现在 ' + this.hm(firstTrade.t) + '：镜头跟着的 ' + this.name(firstTrade.buyer) + ' 从 ' + this.name(firstTrade.seller) + ' 手里买下 ' + firstTrade.qty + ' 股' + nm + '，' + firstTrade.price.toFixed(2) + ' 元。' : '这一天没人成交。'),
      });
    }
    // ---- 6. 结局 ----
    const endT = firstOrder ? Math.min(f.end, Math.floor(firstOrder.t / D) * D + 15.2 * HOUR) : f.end - 30 * MIN;
    out.push({ id: 'finale', title: '这一次运行', t0: endT - 20 * MIN, t1: endT, speed: 60, cam: { tile: [30, 30, 20], zoomCss: 1.25 }, follow: null, recap: true, caption: '' });
    // 按时间排好
    out.sort((a, b) => a.t0 - b.t0);
    const fin = out.findIndex(c => c.id === 'finale'); if (fin >= 0 && fin !== out.length - 1) out.push(out.splice(fin, 1)[0]);
    return apply(out, this.app.cfg.tour);
  };
  // 配置里可以改标题、字幕或去掉某章：tour: { board: { title: '…', caption: '…' }, cold: false }
  function apply(list, over) {
    if (!over) return list;
    return list.filter(c => over[c.id] !== false).map(c => Object.assign({}, c, over[c.id] || {}));
  }

  // ---------- 总结 ----------
  P.recap = function () {
    const f = this.feed, E = f.events;
    const think = E.filter(e => e.type === 'think' && !e.auto);
    const byModel = {};
    think.forEach(e => { const m = e.model || '未知'; byModel[m] = byModel[m] || { n: 0, cost: 0 }; byModel[m].n++; byModel[m].cost += e.cost || 0; });
    const byPerson = {}; think.forEach(e => byPerson[e.who] = (byPerson[e.who] || 0) + 1);
    const top = Object.keys(byPerson).sort((a, b) => byPerson[b] - byPerson[a]).slice(0, 3).map(id => ({ id, name: this.name(id), n: byPerson[id], p: f.person[id] }));
    let best = null;
    if (f.series) for (const oid in f.series.org) { const o = f.org[oid]; if (!o || o.kind !== 'company') continue; const s = f.series.org[oid]; const dv = s[s.length - 1] - s[0]; if (!best || dv > best.dv) best = { oid, name: o.name, dv, from: s[0], to: s[s.length - 1] }; }
    return {
      people: f.people.filter(p => p.group !== 'system').length, companies: f.orgs.filter(o => o.kind === 'company').length,
      days: Math.ceil(f.end / f.dayMs), decisions: think.length, cost: think.reduce((s, e) => s + (e.cost || 0), 0),
      models: byModel, orders: E.filter(e => e.type === 'order').length, trades: E.filter(e => e.type === 'trade').length,
      rejected: think.filter(e => !e.ok).length, top, best, wall: f.meta.source && f.meta.source.wallSeconds,
    };
  };

  // ---------- 播放 ----------
  P.go = function (i) {
    const A = this.app, c = this.chapters[i]; if (!c) return;
    this.i = i; this.active = true; this.held = false;
    A.skipIdle = false;
    A.seek(c.t0, true);
    A.speed = c.speed || 60; A.playing = true;
    A.r.follow = null;
    if (c.cam) { const [x, y, z] = c.cam.tile; A.r.focusTile(x, y, z || 0); A.r.zoom = Math.max(1, Math.round(c.cam.zoomCss * A.r.dpr)); }
    if (c.follow) { A.r.sel = { type: 'p', id: c.follow }; A.r.follow = { type: 'p', id: c.follow }; }
    else A.r.sel = null;
    A.ui.show(null);
    A.ui.showChapter(c, i, this.chapters.length);
    A.ui.syncTop();
  };
  P.next = function () { if (!this.active) return this.go(0); if (this.i < this.chapters.length - 1) this.go(this.i + 1); };
  P.prev = function () { if (this.active && this.i > 0) this.go(this.i - 1); };
  P.stop = function () { this.active = false; this.i = -1; this.app.r.follow = null; this.app.ui.showChapter(null); this.app.skipIdle = true; };
  // 每帧：到章末就停住等翻页
  P.tick = function (t) {
    if (!this.active) return;
    const c = this.chapters[this.i];
    if (c && !this.held && t >= c.t1) { this.held = true; this.app.playing = false; this.app.ui.chapterHeld(true); this.app.ui.syncTop(); }
  };

  window.Tour = Tour;
})();
