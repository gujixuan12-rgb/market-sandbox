/* 像素小城 · 城市
 * 读 CITY_CONFIG + town-feed，排出整座城：地块类型、楼、住户、树、路灯、步行网格、车道环线。
 * 这里不画任何东西，只出“城里有什么、在哪”。
 */
(function () {
  'use strict';
  const T = { GRASS: 0, ROAD: 1, WALK: 2, WATER: 3, PLAZA: 4, PARK: 5, FIELD: 6, LOT: 7, PAVE: 8, POND: 9 };

  function City(cfg, feed) {
    const W = cfg.map.w, H = cfg.map.h;
    this.cfg = cfg; this.W = W; this.H = H;
    const tile = this.tile = new Uint8Array(W * H);
    const roadMask = this.roadMask = new Uint8Array(W * H);   // 1 横路 2 竖路 3 路口
    const occ = this.occ = new Int16Array(W * H).fill(-1);      // 哪栋楼占着
    const idx = (x, y) => y * W + x;
    const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
    this.idx = idx; this.inb = inb;
    const rect = (r, fn) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (inb(x, y)) fn(x, y); };
    const R = Art.rng(cfg.seed);

    // ---------- 地形 ----------
    cfg.fields.forEach(f => rect(f, (x, y) => tile[idx(x, y)] = T.FIELD));
    cfg.parks.forEach(p => { rect(p, (x, y) => tile[idx(x, y)] = T.PARK); if (p.pond) rect(p.pond, (x, y) => tile[idx(x, y)] = T.POND); });
    cfg.plazas.forEach(p => rect(p, (x, y) => tile[idx(x, y)] = T.PLAZA));
    cfg.water.forEach(w => rect(w, (x, y) => tile[idx(x, y)] = T.WATER));
    this.bridge = new Uint8Array(W * H);
    cfg.roads.forEach(r => rect(r, (x, y) => {
      const i = idx(x, y);
      if (tile[i] === T.WATER) this.bridge[i] = 1;
      tile[i] = T.ROAD;
      roadMask[i] |= r.w > r.h ? 1 : 2;
    }));
    // 人行道：挨着路的陆地
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y); if (tile[i] !== T.GRASS && tile[i] !== T.PARK && tile[i] !== T.PLAZA) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (inb(xx, yy) && tile[idx(xx, yy)] === T.ROAD && !this.bridge[idx(xx, yy)]) { near = true; break; } }
      if (near && tile[i] !== T.PLAZA) tile[i] = T.WALK;
    }
    // 山占的地
    this.hillRect = null;
    if (cfg.hills.length) {
      let x0 = 99, y0 = 99, x1 = 0, y1 = 0;
      cfg.hills.forEach(h => { x0 = Math.min(x0, h.x); y0 = Math.min(y0, h.y); x1 = Math.max(x1, h.x + h.w); y1 = Math.max(y1, h.y + h.h); });
      this.hillRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }

    // ---------- 楼 ----------
    const B = this.buildings = [];
    const free = (r) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { if (!inb(x, y) || occ[idx(x, y)] >= 0) return false; const t = tile[idx(x, y)]; if (t === T.ROAD || t === T.WATER && !r.overWater) return false; } return true; };
    const addB = (o) => {
      o.id = B.length; B.push(o);
      rect(o, (x, y) => { occ[idx(x, y)] = o.id; const t0 = tile[idx(x, y)]; if (t0 !== T.WATER && t0 !== T.POND) tile[idx(x, y)] = o.ground || T.LOT; });
      return o;
    };
    this.orgB = {};       // org id → 主楼
    this.placeB = {};     // 公共场所名 → 楼
    const orgs = feed.orgs;
    const byKind = {};
    orgs.forEach(o => (byKind[o.kind] = byKind[o.kind] || []).push(o));
    const spare = cfg.spareLots.slice();
    const made = {};
    const resolveCfg = (key) => { let c = cfg.orgs[key]; while (c && c.same) { key = c.same; c = cfg.orgs[key]; } return [key, c]; };
    const buildFor = (key, c, info) => {
      if (made[key]) return made[key];
      const main = addB({ x: c.lot.x, y: c.lot.y, w: c.lot.w, h: c.lot.h, style: c.style, hgt: c.h, kind: 'org', key, name: info.name, stopped: !!info.stopped, overWater: c.style === 'dam', orgs: [] });
      (c.extras || []).forEach(e => { const ex = addB({ x: e.lot.x, y: e.lot.y, w: e.lot.w, h: e.lot.h, style: e.style, kind: 'extra', key, name: info.name, parent: main.id, stopped: !!info.stopped, overWater: e.style === 'dam' }); (main.extras = main.extras || []).push(ex.id); });
      return (made[key] = main);
    };
    orgs.forEach(o => {
      if (o.kind === 'outside') return;
      let [key, c] = resolveCfg(o.id);
      if (!c) { [key, c] = resolveCfg('@' + o.kind); }
      if (!c && o.kind === 'company') {
        // 新公司：按名字挑楼型，放进空地
        const style = (cfg.guessStyle.find(([re]) => re.test(o.name)) || [null, 'office'])[1];
        let lot = null;
        while (spare.length && !lot) { const s = spare.shift(); if (free(s)) lot = s; }
        if (lot) { c = { lot, style }; key = o.id; }
      }
      if (!c) { [key, c] = resolveCfg('@agency'); }
      if (!c) return;
      const info = key.startsWith('@') ? { name: { '@media': '传媒大厦', '@agency': '综合写字楼', '@customer': '综合写字楼' }[key] || '写字楼' } : o;
      const b = buildFor(key, c, info);
      b.orgs.push(o.id);
      this.orgB[o.id] = b.id;
    });
    for (const k in cfg.places) {
      const p = cfg.places[k];
      if (p.same) { const [kk, c] = resolveCfg(p.same); this.placeB[k] = made[kk] ? made[kk].id : buildFor(kk, c, { name: p.name }).id; continue; }
      if (p.park != null) { const pk = cfg.parks[p.park]; this.placeB[k] = addB({ x: pk.x, y: pk.y, w: pk.w, h: pk.h, style: null, kind: 'park', name: p.name, ground: T.PARK, noSprite: true }).id; continue; }
      this.placeB[k] = addB({ x: p.lot.x, y: p.lot.y, w: p.lot.w, h: p.lot.h, style: p.style, kind: 'place', key: k, name: p.name }).id;
    }
    // 市场、交易所也算公共场所
    if (this.orgB.market != null) this.placeB.market = this.orgB.market;
    if (this.orgB.exchange != null) this.placeB.exchange = this.orgB.exchange;

    // ---------- 住宅 ----------
    const homes = this.homes = [];
    let hn = 0;
    cfg.residential.forEach((reg, ri) => {
      const place = (x, y, w, h, style, extra) => {
        const r = { x, y, w, h };
        if (!free(r)) return;
        const b = addB(Object.assign({ x, y, w, h, style, kind: 'home', homeKind: reg.kind === 'villa' ? 'villa' : style === 'res-tower' ? 'tower' : 'slab', name: '' }, extra));
        b.name = (style === 'villa' ? '别墅 ' : style === 'res-tower' ? '公寓楼 ' : '住宅楼 ') + (++hn) + ' 号';
        homes.push(b.id);
      };
      const { x, y, w, h } = reg;
      if (reg.kind === 'villa') { for (let yy = y; yy + 2 <= y + h; yy += 3) for (let xx = x; xx + 2 <= x + w; xx += 3) place(xx, yy, 2, 2, 'villa'); return; }
      if (reg.kind === 'tower' || (reg.kind === 'mixed' && w >= 3)) {
        if (w <= 3 || reg.kind === 'tower') { for (let yy = y; yy + 3 <= y + h; yy += 4) for (let xx = x; xx + 3 <= x + w; xx += 4) place(xx, yy, 3, 3, 'res-tower', { floors: 14 + Math.floor(R() * 10) }); return; }
        // mixed：上半板楼、下半塔楼
        for (let xx = x; xx + 2 <= x + w; xx += 3) place(xx, y, 2, Math.min(4, h), 'apartment', { floors: 5 + Math.floor(R() * 4), shop: true });
        for (let xx = x; xx + 3 <= x + w; xx += 4) place(xx, y + 5, 3, 3, 'res-tower', { floors: 12 + Math.floor(R() * 8) });
        return;
      }
      // slab：沿长边排板楼，中间留一格院子
      if (w >= h) { for (let yy = y; yy + 2 <= y + h; yy += 3) for (let xx = x; xx < x + w; xx += 6) place(xx, yy, Math.min(5, x + w - xx), 2, 'apartment', { floors: 5 + Math.floor(R() * 5), shop: yy === y }); }
      else { for (let xx = x; xx + 2 <= x + w; xx += 3) for (let yy = y; yy < y + h; yy += 6) place(xx, yy, 2, Math.min(5, y + h - yy), 'apartment', { floors: 5 + Math.floor(R() * 5), shop: false }); }
    });

    // ---------- 门：楼前最近的可走格 ----------
    this.walkable = (x, y) => { if (!inb(x, y)) return false; const t = tile[idx(x, y)]; return t === T.WALK || t === T.PLAZA || t === T.PARK || t === T.PAVE || t === T.ROAD; };
    B.forEach(b => {
      if (b.kind === 'park') { b.door = { x: b.x + b.w / 2, y: b.y + b.h - 0.5 }; b.doorTile = [Math.floor(b.door.x), Math.floor(b.door.y)]; return; }
      let best = null, bd = 1e9;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      for (let y = b.y - 2; y <= b.y + b.h + 1; y++) for (let x = b.x - 2; x <= b.x + b.w + 1; x++) {
        if (!inb(x, y) || occ[idx(x, y)] >= 0) continue;
        const t = tile[idx(x, y)]; if (t !== T.WALK && t !== T.PLAZA) continue;
        // 偏爱正面（朝镜头的两边）
        const front = (y >= b.y + b.h || x >= b.x + b.w) ? 0 : 3;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + front;
        if (d < bd) { bd = d; best = [x, y]; }
      }
      if (!best) for (let r = 1; r < 8 && !best; r++) for (let y = b.y - r; y <= b.y + b.h + r && !best; y++) for (let x = b.x - r; x <= b.x + b.w + r; x++) if (this.walkable(x, y) && occ[idx(x, y)] < 0) { best = [x, y]; break; }
      b.doorTile = best || [b.x, b.y + b.h];
      b.door = { x: b.doorTile[0] + 0.5, y: b.doorTile[1] + 0.5 };
    });

    // 公共场所的楼前：院子里的空地铺成铺装
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tile[idx(x, y)] === T.GRASS) {
      // 市中心（CBD 和工业区）的空地铺装，住宅区和西边留草
      if (x >= 18 && y < 34) tile[idx(x, y)] = T.PAVE;
    }

    // ---------- 树、路灯 ----------
    const deco = this.deco = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y), t = tile[i];
      if (occ[i] >= 0 && B[occ[i]].kind !== 'park') continue;
      if (this.hillRect && x >= this.hillRect.x && y >= this.hillRect.y && x < this.hillRect.x + this.hillRect.w && y < this.hillRect.y + this.hillRect.h) continue;
      const h1 = Art.hash(cfg.seed, x, y, 11);
      if (t === T.WALK) {
        const onCorner = [[1, 1], [-1, 1], [1, -1], [-1, -1]].some(([dx, dy]) => inb(x + dx, y + dy) && roadMask[idx(x + dx, y + dy)] === 3);
        if ((x + y) % 4 === 0 && h1 < 0.75 && !onCorner) deco.push({ type: 'tree', kind: y > 34 || x < 14 ? (h1 < 0.15 ? 'autumn' : 'round') : 'round', x: x + 0.5, y: y + 0.5, seed: i });
        else if ((x * 3 + y) % 7 === 0) deco.push({ type: 'lamp', x: x + 0.5, y: y + 0.5, seed: i });
      } else if (t === T.PARK) {
        const tx0 = x + 0.2 + Art.hash(cfg.seed, x, y, 3) * 0.6, ty0 = y + 0.2 + Art.hash(cfg.seed, x, y, 4) * 0.6;
        const onRing = cfg.parks.some(pk => { const ra = tx0 - pk.x - 1, rb = ty0 - pk.y - 1, rw = pk.w - 2, rh = pk.h - 2; return ((Math.abs(ra) < 0.5 || Math.abs(ra - rw) < 0.5) && rb > -0.5 && rb < rh + 0.5) || ((Math.abs(rb) < 0.5 || Math.abs(rb - rh) < 0.5) && ra > -0.5 && ra < rw + 0.5); });
        if (h1 < 0.32 && !onRing) deco.push({ type: 'tree', kind: h1 < 0.12 ? 'blossom' : h1 < 0.2 ? 'pine' : 'round', x: x + 0.2 + Art.hash(cfg.seed, x, y, 3) * 0.6, y: y + 0.2 + Art.hash(cfg.seed, x, y, 4) * 0.6, seed: i });
      } else if (t === T.GRASS) {
        const nearWater = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inb(x + dx, y + dy) && tile[idx(x + dx, y + dy)] === T.WATER);
        const p = nearWater ? 0.5 : x < 14 ? 0.35 : 0.28;
        if (h1 < p) deco.push({ type: 'tree', kind: x < 10 && y < 22 ? 'pine' : (h1 < 0.06 ? 'blossom' : 'round'), x: x + 0.25 + Art.hash(cfg.seed, x, y, 3) * 0.5, y: y + 0.25 + Art.hash(cfg.seed, x, y, 4) * 0.5, seed: i });
      }
    }
    // 输电塔：从水电站一路架到城里
    const hy = this.orgB.hydro != null ? B[this.orgB.hydro] : null;
    this.pylons = [];
    if (hy) {
      const pts = [[hy.x + hy.w + 0.5, hy.y + hy.h + 1.5], [12.5, 18.5], [20.5, 21.2], [29.2, 21.2], [41.2, 21.2], [53.2, 21.2]];
      pts.forEach((p, i) => { if (inb(Math.floor(p[0]), Math.floor(p[1])) && occ[idx(Math.floor(p[0]), Math.floor(p[1]))] < 0) this.pylons.push({ type: 'pylon', x: p[0], y: p[1], seed: i }); });
    }

    // ---------- 住户分房 ----------
    this.homeOf = {};
    const cap = {};
    homes.forEach(id => { const b = B[id]; cap[id] = b.style === 'villa' ? 3 : b.style === 'res-tower' ? 14 : Math.max(4, b.w * b.h); b.residents = []; });
    const pickHome = (pref, seed) => {
      const pool = homes.filter(id => cap[id] > 0 && (pref === 'any' || !pref || B[id].homeKind === pref || (pref === 'slab' && B[id].homeKind !== 'villa')));
      const list = pool.length ? pool : homes.filter(id => cap[id] > 0);
      if (!list.length) return homes[seed % homes.length];
      return list[Math.floor(Art.hash(seed, 1, 2, 3) * list.length)];
    };
    feed.people.forEach((p, i) => {
      if (p.group === 'system') return;
      const pref = cfg.homes[p.group] || 'slab';
      const id = pickHome(pref, i * 7 + 13);
      cap[id]--; this.homeOf[p.id] = id; B[id].residents.push(p.id);
    });

    // ---------- 步行最短路（按门缓存距离场） ----------
    const cost = this.walkCost = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const t = tile[i];
      cost[i] = t === T.WALK || t === T.PLAZA ? 1 : t === T.PARK || t === T.PAVE ? 1.3 : t === T.ROAD ? (roadMask[i] === 3 ? 9 : 3.2) : Infinity;
      if (occ[i] >= 0 && B[occ[i]].kind !== 'park') cost[i] = Infinity;
    }
    this._fields = new Map();
    this._paths = new Map();

    // ---------- 车道环线 ----------
    this.loops = [];
    const vroads = cfg.roads.filter(r => r.h > r.w), hroads = cfg.roads.filter(r => r.w > r.h);
    const isRoad = (x, y) => inb(Math.floor(x), Math.floor(y)) && tile[idx(Math.floor(x), Math.floor(y))] === T.ROAD;
    for (let a = 0; a < vroads.length; a++) for (let b = a + 1; b < vroads.length; b++) for (let c = 0; c < hroads.length; c++) for (let d = c + 1; d < hroads.length; d++) {
      const xa = vroads[a].x, xb = vroads[b].x, ya = hroads[c].y, yb = hroads[d].y;
      const pts = [[xa + 1.5, ya + 1.5], [xb + 0.5, ya + 1.5], [xb + 0.5, yb + 0.5], [xa + 1.5, yb + 0.5]];
      // 每条边都要在路上
      let ok = true;
      for (let k = 0; k < 4 && ok; k++) { const p = pts[k], q = pts[(k + 1) % 4]; const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])); for (let s = 0; s <= n; s++) if (!isRoad(p[0] + (q[0] - p[0]) * s / n, p[1] + (q[1] - p[1]) * s / n)) { ok = false; break; } }
      if (ok) {
        let len = 0; const seg = [];
        for (let k = 0; k < 4; k++) { const p = pts[k], q = pts[(k + 1) % 4], l = Math.hypot(q[0] - p[0], q[1] - p[1]); seg.push({ p, q, l, at: len }); len += l; }
        this.loops.push({ seg, len });
      }
    }
    // 去城外的路口（卡车进出）
    this.exits = [];
    cfg.roads.forEach(r => {
      if (r.w > r.h) { if (r.x === 0) this.exits.push([0.2, r.y + 0.5]); if (r.x + r.w >= W) this.exits.push([W - 0.2, r.y + 1.5]); }
      else { if (r.y === 0) this.exits.push([r.x + 1.5, 0.2]); if (r.y + r.h >= H) this.exits.push([r.x + 0.5, H - 0.2]); }
    });
  }

  City.prototype.T = T;
  // Dijkstra 距离场（到某一格）
  City.prototype.field = function (tx, ty) {
    const key = tx + ',' + ty;
    if (this._fields.has(key)) return this._fields.get(key);
    const W = this.W, H = this.H, N = W * H, dist = new Float64Array(N).fill(Infinity), cost = this.walkCost;
    const heap = [];
    const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    const s = ty * W + tx; dist[s] = 0; push(0, s);
    while (heap.length) {
      const [d, i] = pop(); if (d > dist[i]) continue;
      const x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const j = yy * W + xx, c = cost[j]; if (c === Infinity && j !== s) continue;
        const nd = d + (c === Infinity ? 1 : c);
        if (nd < dist[j]) { dist[j] = nd; push(nd, j); }
      }
    }
    this._fields.set(key, dist);
    return dist;
  };
  // 从楼 A 门口走到楼 B 门口：返回折线 [[x,y],...] 和总长（格）
  City.prototype.path = function (a, b) {
    const key = a + '>' + b;
    if (this._paths.has(key)) return this._paths.get(key);
    const A = this.buildings[a], Bb = this.buildings[b];
    const dist = this.field(Bb.doorTile[0], Bb.doorTile[1]);
    const W = this.W;
    let [x, y] = A.doorTile;
    // 走不通（比如被水隔开又没有桥）：不画穿水的直线，返回 null，人直接在目的地出现
    if (!isFinite(dist[y * W + x])) { this._paths.set(key, null); return null; }
    const pts = [[A.door.x, A.door.y]];
    let guard = 0;
    while ((x !== Bb.doorTile[0] || y !== Bb.doorTile[1]) && guard++ < 400) {
      let best = null, bd = dist[y * W + x];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (!this.inb(xx, yy)) continue; const d = dist[yy * W + xx]; if (d < bd) { bd = d; best = [xx, yy]; } }
      if (!best) { this._paths.set(key, null); return null; }
      [x, y] = best; pts.push([x + 0.5, y + 0.5]);
    }
    pts.push([Bb.door.x, Bb.door.y]);
    // 拉直：去掉共线的中间点
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) { const p = out[out.length - 1], q = pts[i], r = pts[i + 1]; if ((q[0] - p[0]) * (r[1] - q[1]) !== (q[1] - p[1]) * (r[0] - q[0])) out.push(q); }
    out.push(pts[pts.length - 1]);
    let len = 0; const cum = [0];
    for (let i = 1; i < out.length; i++) { len += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]); cum.push(len); }
    const res = { pts: out, cum, len };
    this._paths.set(key, res);
    return res;
  };
  City.prototype.along = function (path, d) {
    const { pts, cum } = path;
    if (d <= 0) return [pts[0][0], pts[0][1], 0, 0];
    for (let i = 1; i < pts.length; i++) if (cum[i] >= d) {
      const t = (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
      return [pts[i - 1][0] + dx * t, pts[i - 1][1] + dy * t, dx, dy];
    }
    const p = pts[pts.length - 1]; return [p[0], p[1], 0, 0];
  };
  City.prototype.loopPos = function (loop, d) {
    d = ((d % loop.len) + loop.len) % loop.len;
    for (const s of loop.seg) if (d <= s.at + s.l) { const t = (d - s.at) / s.l; return [s.p[0] + (s.q[0] - s.p[0]) * t, s.p[1] + (s.q[1] - s.p[1]) * t, s.q[0] - s.p[0], s.q[1] - s.p[1]]; }
    const s = loop.seg[0]; return [s.p[0], s.p[1], 1, 0];
  };
  City.prototype.buildingOfOrg = function (orgId) { const b = this.orgB[orgId]; return b == null ? null : this.buildings[b]; };

  window.City = City;
})();
