/* 像素小城 · 作息（表现层）
 * 账本里没有人的坐标。这里按“身份 + 作息 + 当天他在哪家机构有事”推出每个人每天去哪：
 *   - 他在某家公司开董事会、做经营决定的那段时间，人就在那栋楼里（来自真实事件）
 *   - 其余时间按职业作息：上班、买菜、去公园、回家（按人和日期定种子，拖时间轴结果一样）
 * 位置只是时间的函数：state(人, t)。
 */
(function () {
  'use strict';
  const MIN = 60000, HOUR = 3600000;
  const WALK = 4 / MIN;            // 每毫秒走多少格（每分钟 4 格）
  const CAR = 9 / MIN;

  function Sim(feed, city, cfg) {
    this.feed = feed; this.city = city; this.cfg = cfg;
    const DAY = this.DAY = feed.dayMs;
    const B = city.buildings, P = city.placeB;
    this.people = [];
    this.byId = {};
    const vehicleKind = { '出租车司机': 'taxi', '公交司机': 'bus', '快递员': 'van' };
    const loopsBySize = city.loops.slice().sort((a, b) => b.len - a.len);
    this.vehicles = [];
    feed.people.forEach((p, i) => {
      const s = { id: p.id, p, i, seed: 1000 + i * 37, home: city.homeOf[p.id], work: null, mode: 'none', lane: (Art.hash(i, 3, 5, 7) - 0.5) * 0.36 };
      const g = p.group;
      if (g === 'system' || s.home == null) s.mode = 'none';
      else if (g === 'director') { s.mode = 'director'; s.work = city.orgB[p.org]; }
      else if (g === 'investor') { s.mode = 'investor'; s.work = P.exchange; }
      else if (g === 'worker') { s.mode = 'office'; s.work = city.orgB[p.employer]; }
      else if (g === 'manager' || g === 'fund' || g === 'media' || g === 'official') { s.mode = 'office'; s.work = city.orgB[p.org]; }
      else {
        const j = cfg.jobs[p.job] || 'market';
        if (j === 'roam') s.mode = 'roam';
        else if (j === 'drive') {
          s.mode = 'drive';
          const vk = vehicleKind[p.job] || 'van';
          const loop = loopsBySize[(this.vehicles.length * 3) % Math.max(1, loopsBySize.length)];
          s.vehicle = this.vehicles.length;
          this.vehicles.push({ kind: vk, loop, person: p.id, off: Art.hash(i, 9, 9, 9) * (loop ? loop.len : 1), color: vk === 'taxi' ? '#f2c230' : vk === 'bus' ? '#2f9a6a' : '#e8873a' });
        }
        else if (j === 'park') s.mode = 'retired';
        else if (j === 'investor') { s.mode = 'investor'; s.work = P.exchange; }
        else { s.mode = 'office'; s.work = P[j] != null ? P[j] : P.market; s.shop = j === 'market'; }
      }
      if (s.mode === 'office' && s.work == null) s.mode = 'director';
      this.people.push(s); this.byId[p.id] = s;
    });

    // ---------- 真实事件 → 当天必须在哪 ----------
    this.anchors = {}; // pid → day → [{t, b}]
    const placeOf = (e, s) => {
      const tool = e.tool || '';
      if (e.type === 'board' || /^board\.|^periodic\./.test(tool)) return city.orgB[e.org || s.p.org];
      if (/\.act$|^engineering\.|^bank\./.test(tool)) return city.orgB[e.org || s.p.org];
      if (tool === 'platform.post') return city.orgB[s.p.org];
      return null;
    };
    for (const e of feed.events) {
      if (e.type !== 'think' && e.type !== 'board') continue;
      const s = this.byId[e.who]; if (!s || s.mode === 'none' || s.mode === 'drive') continue;
      const b = placeOf(e, s); if (b == null) continue;
      const day = Math.floor(e.t / DAY), m = (e.t - day * DAY) / MIN;
      if (m < 6.5 * 60 || m > 21.5 * 60) continue;
      ((this.anchors[e.who] = this.anchors[e.who] || {})[day] = this.anchors[e.who][day] || []).push({ t: e.t, b });
    }
    this._plans = new Map();
    this.parkB = P.park != null ? B[P.park] : null;
  }

  Sim.prototype.r = function (s, day, k) { return Art.hash(s.seed, day, k, 77); };

  // 某人某天的行程：[{b, t0, t1}] 和 [{travel, t0, t1, from, to}]
  Sim.prototype.plan = function (s, day) {
    const key = s.i * 1000 + day;
    if (this._plans.has(key)) return this._plans.get(key);
    const DAY = this.DAY, base = day * DAY, f = this.feed, P = this.city.placeB;
    const c = f.clock(base);
    const r = (k) => this.r(s, day, k);
    const at = (h) => base + h * HOUR;
    let st = [];
    const home = s.home;
    const outing = (k) => {
      const opts = [P.market, P.park, P.park, P.market, P.library].filter(x => x != null);
      const b = opts[Math.floor(r(k) * opts.length)];
      const morning = r(k + 1) < 0.5;
      const t0 = at(morning ? 9.5 + r(k + 2) * 1.5 : 14 + r(k + 2) * 2), t1 = t0 + (0.8 + r(k + 3) * 1.6) * HOUR;
      return [{ b: home, t0: base, t1: t0 }, { b, t0, t1 }, { b: home, t0: t1, t1: base + DAY }];
    };
    const plainHome = [{ b: home, t0: base, t1: base + DAY }];
    switch (s.mode) {
      case 'office': {
        const works = !c.weekend || (s.shop && c.wd === 6);
        if (works && s.work != null) {
          const leave = at(7.25 + r(1) * 1.3), end = at(17 + r(2) * 1.6);
          st = [{ b: home, t0: base, t1: leave }, { b: s.work, t0: leave, t1: end }];
          if (r(3) < 0.35 && P.market != null && s.work !== P.market) { const m1 = end + (20 + r(4) * 30) * MIN; st.push({ b: P.market, t0: end, t1: m1 }, { b: home, t0: m1, t1: base + DAY }); }
          else st.push({ b: home, t0: end, t1: base + DAY });
        } else st = r(5) < 0.55 ? outing(10) : plainHome;
        break;
      }
      case 'investor': {
        if (f.tradingDay(day)) {
          const a = at(8.6 + r(1) * 0.4);
          st = [{ b: home, t0: base, t1: a }, { b: P.exchange, t0: a, t1: at(11.55) }];
          if (r(2) < 0.4 && P.market != null) st.push({ b: P.market, t0: at(11.55), t1: at(12.7) }, { b: P.exchange, t0: at(12.7), t1: at(15.1) });
          else st.push({ b: P.exchange, t0: at(11.55), t1: at(15.1) });
          st.push({ b: home, t0: at(15.1), t1: base + DAY });
        } else st = r(5) < 0.45 ? outing(10) : plainHome;
        break;
      }
      case 'director': st = r(5) < (c.weekend ? 0.55 : 0.3) ? outing(10) : plainHome; break;
      case 'retired': {
        if (this.parkB) {
          const a = at(6.6 + r(1) * 0.6), b2 = a + (1.2 + r(2)) * HOUR;
          st = [{ b: home, t0: base, t1: a }, { b: P.park, t0: a, t1: b2 }];
          if (r(3) < 0.6 && P.market != null) { const m0 = at(15 + r(4)), m1 = m0 + (0.6 + r(6) * 0.8) * HOUR; st.push({ b: home, t0: b2, t1: m0 }, { b: P.market, t0: m0, t1: m1 }, { b: home, t0: m1, t1: base + DAY }); }
          else st.push({ b: home, t0: b2, t1: base + DAY });
        } else st = plainHome;
        break;
      }
      case 'roam': {
        if (!c.weekend) {
          const homes = this.city.homes; let t = at(8.4 + r(1) * 0.5);
          st = [{ b: home, t0: base, t1: t }];
          const n = 3 + Math.floor(r(2) * 2);
          for (let k = 0; k < n; k++) { const b = homes[Math.floor(r(10 + k) * homes.length)]; const t1 = t + (1.4 + r(20 + k)) * HOUR; st.push({ b, t0: t, t1 }); t = t1; }
          st.push({ b: home, t0: t, t1: base + DAY });
        } else st = r(5) < 0.5 ? outing(10) : plainHome;
        break;
      }
      case 'drive': {
        if (!c.weekend || r(1) < 0.4) st = [{ b: home, t0: base, t1: at(7 + r(2)) }, { drive: s.vehicle, b: null, t0: at(7 + r(2)), t1: at(18.5 + r(3)) }, { b: home, t0: at(18.5 + r(3)), t1: base + DAY }];
        else st = plainHome;
        break;
      }
      default: st = plainHome;
    }
    // 叠上真实事件：他那天在哪栋楼开会 / 办事
    const an = (this.anchors[s.id] || {})[day];
    if (an && an.length) {
      const groups = [];
      for (const a of an) { const g = groups[groups.length - 1]; if (g && g.b === a.b && a.t - g.t1 < 75 * MIN) g.t1 = a.t; else groups.push({ b: a.b, t0: a.t, t1: a.t }); }
      for (const g of groups) {
        const t0 = g.t0 - 8 * MIN, t1 = g.t1 + 20 * MIN;
        const out = [];
        for (const x of st) {
          if (x.t1 <= t0 || x.t0 >= t1) { out.push(x); continue; }
          if (x.t0 < t0) out.push(Object.assign({}, x, { t1: t0 }));
          if (x.t1 > t1) out.push(Object.assign({}, x, { t0: t1 }));
        }
        out.push({ b: g.b, t0, t1, why: 'event' });
        out.sort((a, b) => a.t0 - b.t0);
        st = out;
      }
    }
    // 合并相邻同一地点
    const m = [];
    for (const x of st) { if (x.t1 <= x.t0) continue; const l = m[m.length - 1]; if (l && l.b === x.b && l.drive === x.drive) l.t1 = x.t1; else m.push(Object.assign({}, x)); }
    // 路上：提前出门，正好按时到
    const segs = [];
    for (let k = 0; k < m.length; k++) {
      const x = m[k], prev = segs[segs.length - 1];
      if (prev && prev.b != null && x.b != null && prev.b !== x.b) {
        const path = this.city.path(prev.b, x.b);
        if (!path) { segs.push(Object.assign({}, x)); continue; }
        const dur = path.len / WALK;
        const start = Math.max(prev.t0 + MIN, x.t0 - dur);
        prev.t1 = start;
        segs.push({ travel: path, t0: start, t1: start + dur, from: prev.b, to: x.b });
        segs.push(Object.assign({}, x, { t0: Math.max(x.t0, start + dur) }));
      } else segs.push(Object.assign({}, x));
    }
    if (this._plans.size > 4000) this._plans.clear();
    this._plans.set(key, segs);
    return segs;
  };

  // 此刻他在哪：{x,y,dx,dy,moving,inside(楼 id),vehicle,where}
  Sim.prototype.state = function (s, t) {
    if (s.mode === 'none') return { hidden: true, inside: s.home };
    const day = Math.floor(t / this.DAY);
    const segs = this.plan(s, day);
    let seg = segs[segs.length - 1];
    for (const x of segs) if (t >= x.t0 && t < x.t1) { seg = x; break; }
    if (seg.travel) {
      const d = (t - seg.t0) * WALK;
      const [x, y, dx, dy] = this.city.along(seg.travel, d);
      const L = Math.hypot(dx, dy) || 1;
      return { x: x - dy / L * s.lane, y: y + dx / L * s.lane, dx, dy, moving: true, to: seg.to, from: seg.from, path: seg.travel, d };
    }
    if (seg.drive != null) { const v = this.vehiclePos(seg.drive, t); return { x: v[0], y: v[1], dx: v[2], dy: v[3], vehicle: seg.drive, moving: true }; }
    const b = this.city.buildings[seg.b];
    if (b && b.kind === 'park') {
      // 公园里沿着一圈碎石小路散步（离池塘有一格），走走停停
      const x0 = b.x + 1, y0 = b.y + 1, w = b.w - 2, h = b.h - 2, per = 2 * (w + h);
      const W2 = this.feed.weather(t);
      const jog = W2 && W2.diet > 0.3 && Art.hash(s.i, 8, 8, 8) < Math.min(0.7, W2.diet);   // 减肥热：一部分人在公园慢跑
      const P = 22 * MIN, v = (jog ? 1.6 : 0.5) / MIN;
      const tt = t + s.seed * 7919;
      let d = v * (tt + P / Math.PI * 0.5 * Math.sin(2 * Math.PI * tt / P)) * (s.i % 2 ? 1 : -1) + s.seed * 1.37;
      d = ((d % per) + per) % per;
      let x, y, dx, dy;
      if (d < w) { x = x0 + d; y = y0; dx = 1; dy = 0; }
      else if (d < w + h) { x = x0 + w; y = y0 + d - w; dx = 0; dy = 1; }
      else if (d < 2 * w + h) { x = x0 + w - (d - w - h); y = y0 + h; dx = -1; dy = 0; }
      else { x = x0; y = y0 + h - (d - 2 * w - h); dx = 0; dy = -1; }
      if (s.i % 2 === 0) { dx = -dx; dy = -dy; }
      const off = (Art.hash(s.i, 2, 4, 6) - 0.5) * 0.4;
      const speed = 1 + Math.cos(2 * Math.PI * tt / P);
      return { x: x - dy * off, y: y + dx * off, dx, dy, moving: jog || speed > 0.25, jog, inPark: seg.b, why: seg.why };
    }
    return { inside: seg.b, why: seg.why };
  };

  Sim.prototype.vehiclePos = function (vi, t) {
    const v = this.vehicles[vi];
    if (!v.loop) return [0, 0, 1, 0];
    return this.city.loopPos(v.loop, v.off + t * CAR * (v.kind === 'bus' ? 0.7 : 1));
  };
  // 装饰车流：返回 [{x,y,dx,dy,alpha,i}]
  Sim.prototype.ambient = function (t) {
    const n = this.cfg.ambientCars || 0, out = [], loops = this.city.loops;
    if (!loops.length) return out;
    const c = this.feed.clock(t), h = c.min / 60;
    const dens = h < 5.5 ? 0.12 : h < 7 ? 0.12 + (h - 5.5) * 0.4 : h < 9.5 ? 1 : h < 16.5 ? 0.6 : h < 19 ? 1 : h < 23 ? 0.7 - (h - 19) * 0.13 : 0.15;
    const W2 = this.feed.weather(t);
    const active = n * dens * (c.weekend ? 0.7 : 1) * (W2 ? Math.max(0.8, Math.min(1.2, 1 + (W2.conf - 1) * 3)) : 1) * (W2 && W2.precip ? 0.8 : 1);   // 消费信心高车多，下大雨车少
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, Math.min(1, active - i)); if (a <= 0) continue;
      const loop = loops[(i * 7) % loops.length];
      const p = this.city.loopPos(loop, Art.hash(i, 1, 2, 3) * loop.len + t * CAR * (0.8 + Art.hash(i, 4, 5, 6) * 0.5));
      out.push({ x: p[0], y: p[1], dx: p[2], dy: p[3], alpha: a, i });
    }
    return out;
  };

  window.Sim = Sim;
})();
