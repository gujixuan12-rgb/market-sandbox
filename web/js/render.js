/* 像素小城 · 画面
 * 地面一次画好；楼、树、灯是静态精灵（启动时排好前后顺序）；人和车每帧算位置后插进去，
 * 被前面的楼挡住的地方再把那栋楼补画一遍。光照：按时刻给所有精灵乘一层颜色，夜里叠窗灯。
 */
(function () {
  'use strict';
  const { HX, HY, C, mix, hash } = Art;
  const MIN = 60000;

  // 一天里的光：[分钟, 乘色, 夜灯强度]
  const LIGHT = [
    [0, [70, 84, 148], 1], [270, [74, 88, 152], 1], [330, [120, 110, 162], 0.92], [370, [214, 160, 158], 0.62], [410, [250, 214, 192], 0.25], [460, [255, 246, 236], 0.04], [510, [255, 253, 248], 0],
    [960, [255, 250, 240], 0], [1020, [255, 228, 194], 0.04], [1065, [255, 196, 150], 0.16], [1100, [232, 158, 150], 0.36], [1135, [176, 128, 166], 0.6], [1170, [120, 112, 172], 0.82], [1210, [86, 94, 160], 0.96], [1260, [74, 88, 152], 1], [1440, [70, 84, 148], 1],
  ];
  function lightAt(min) {
    for (let i = 1; i < LIGHT.length; i++) if (min <= LIGHT[i][0]) {
      const a = LIGHT[i - 1], b = LIGHT[i], t = (min - a[0]) / (b[0] - a[0]);
      const st = t * t * (3 - 2 * t);
      const bump = (c0, w) => Math.max(0, 1 - Math.abs(min - c0) / w);
      return { tint: mix(a[1], b[1], st), night: a[2] + (b[2] - a[2]) * st, dusk: Math.max(bump(1090, 75), bump(385, 55) * 0.7) };
    }
    return { tint: LIGHT[0][1], night: 1, dusk: 0 };
  }
  const SKY = [[0, '#0d1430', '#1c2550'], [330, '#1a2048', '#3b3a6a'], [380, '#e9a37a', '#f6d2a6'], [450, '#9cc8e6', '#d8ecf4'], [1020, '#a8cfe6', '#e6f0ee'], [1080, '#e98a5f', '#f4c48c'], [1140, '#4a3a6e', '#8a5a7a'], [1200, '#141a3c', '#2a3060'], [1440, '#0d1430', '#1c2550']];
  function skyAt(min) {
    for (let i = 1; i < SKY.length; i++) if (min <= SKY[i][0]) {
      const a = SKY[i - 1], b = SKY[i], t = (min - a[0]) / (b[0] - a[0]);
      const st = t * t * (3 - 2 * t);
      return [mix(C(a[1]), C(b[1]), st), mix(C(a[2]), C(b[2]), st)];
    }
    return [C(SKY[0][1]), C(SKY[0][2])];
  }

  function Renderer(canvas, feed, city, sim, cfg) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    this.feed = feed; this.city = city; this.sim = sim; this.cfg = cfg;
    const W = city.W, H = city.H;
    this.top = 230; this.margin = 60; this.thick = 30;
    this.OX = HX * H + this.margin; this.OY = this.top;
    this.WW = HX * (W + H) + this.margin * 2; this.WH = HY * (W + H) + this.top + this.thick + 40;
    this.zoom = 3; this.cam = { x: this.WW / 2, y: this.WH / 2 };
    this.icons = Art.icons();
    this.fx = []; this.floats = []; this.bubbles = []; this.trucks = []; this.coins = [];
    this.opt = { bubbles: true, money: true, labels: true, cars: true };
    this.sel = null; this.hover = null;
    this._lv = -1;
    this.buildSprites();
    this.paintGround();
    this.sortStatics();
    this.makePeople();
    this.roadField = new Map();
  }
  const R = Renderer.prototype;

  R.clockNow = function () { return this._now != null ? this._now : performance.now(); };
  R.proj = function (x, y, z) { return [this.OX + HX * (x - y), this.OY + HY * (x + y) - (z || 0)]; };
  R.unproj = function (wx, wy) { const X = wx - this.OX, Y = wy - this.OY; return [(X / HX + Y / HY) / 2, (Y / HY - X / HX) / 2]; };

  // ---------- 精灵 ----------
  R.buildSprites = function () {
    const city = this.city, feed = this.feed, cfg = this.cfg;
    this.statics = [];
    city.buildings.forEach(b => {
      if (b.noSprite || !b.style) return;
      const f = Art.BUILDERS[b.style] || Art.BUILDERS.office;
      const o = { W: b.w, D: b.h, H: b.hgt, seed: cfg.seed + b.id * 131, stopped: b.stopped, floors: b.floors, shop: b.shop };
      if (b.style === 'construction') { b._cons = {}; o.floors = 1; }
      const spr = f(o).done();
      b.spr = spr;
      if (b.style === 'construction') b._cons[1] = spr;
      this.statics.push({ kind: 'b', b, spr, x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h, hgt: spr.oy });
    });
    const tc = {};
    const treeSpr = (kind, seed) => { const k = kind + (seed % 6); return tc[k] || (tc[k] = Art.tree(kind, seed % 6 + kind.length * 11).done()); };
    const lampSpr = Art.lamp().done(), pylonSpr = Art.pylon().done();
    this.lanternSpr = Art.lantern().done();
    city.deco.forEach(d => {
      const spr = d.type === 'tree' ? treeSpr(d.kind, d.seed) : lampSpr;
      const st = { kind: d.type, spr, x0: d.x - 0.3, y0: d.y - 0.3, x1: d.x + 0.3, y1: d.y + 0.3, cx: d.x, cy: d.y, deco: d };
      if (d.type === 'tree' && d.kind !== 'pine') {
        // 四季：夏绿 → 转黄 → 金秋 → 落叶；每棵树变色的早晚不同
        st.season = [spr, treeSpr('turning', d.seed), treeSpr('autumn', d.seed), treeSpr('bare', d.seed)];
        st.seasonH = d.kind === 'autumn' ? hash(d.seed, 4, 4, 4) * 0.35 : 0.15 + hash(d.seed, 4, 4, 4) * 0.8;
      }
      this.statics.push(st);
    });
    city.pylons.forEach(d => this.statics.push({ kind: 'pylon', spr: pylonSpr, x0: d.x - 0.3, y0: d.y - 0.3, x1: d.x + 0.3, y1: d.y + 0.3, cx: d.x, cy: d.y, deco: d }));
    if (city.hillRect) {
      const hr = city.hillRect, hs = cfg.hills;
      const zmax = Math.max(...hs.map(h => h.z));
      const S = new Art.Spr(hr.w, hr.h, zmax + 30, 4);
      const hf = (a, b) => {
        let best = -1;
        for (const h of hs) {
          const la = a + hr.x - h.x, lb = b + hr.y - h.y;
          if (la < 0 || lb < 0 || la >= h.w || lb >= h.h) continue;
          const ex = Math.min(la, h.w - la), ey = Math.min(lb, h.h - lb), e = Math.min(1, Math.min(ex, ey) / Math.min(2.2, Math.min(h.w, h.h) / 2));
          const n = 0.7 + 0.3 * hash(7, Math.floor(la * 1.3), Math.floor(lb * 1.3), 1) * 0.6 + 0.2 * Math.sin(la * 1.7 + lb * 0.9);
          best = Math.max(best, h.z * e * e * (3 - 2 * e) * n);
        }
        return best;
      };
      S.field(0, 0, hr.w, hr.h, 0, hf, (a, b, f, g) => {
        const n = hash(3, a * 9 | 0, b * 9 | 0, 2), steep = Math.hypot(g.gx, g.gy);
        let c = g.h > 92 ? C(n > 0.3 ? '#f4f6f8' : '#d9e2ec') : (steep > 0.5 || g.h > 50) ? mix(C('#9a9284'), C('#7a7366'), n) : mix(C('#7aa258'), C('#618b48'), n);
        const lum = 1 + g.gy * 0.35 - g.gx * 0.5;
        c = lum >= 1 ? mix(c, [255, 248, 228], Math.min(0.22, lum - 1)) : Art.shade(c, lum < 0.78 ? 'r' : 'l');
        if (f === 'r') c = Art.shade(c, 'r'); else if (f === 'l') c = Art.shade(c, 'l');
        return c;
      }, 1 / 16);
      const r = Art.rng(5);
      for (let i = 0; i < 70; i++) { const a = r() * hr.w, b = r() * hr.h, h = hf(a, b); if (h < 5 || h > 60) continue; const [x, y] = S.at(a, b, h); for (let k = 0; k < 7; k++) { const w = Math.round((1 - k / 7) * 2.4); for (let j = -w; j <= w; j++) S.px(x + j, y - k, j < 0 ? '#3f7a4f' : '#2c5a3e'); } }
      const spr = S.done();
      this.statics.push({ kind: 'hill', spr, x0: hr.x, y0: hr.y, x1: hr.x + hr.w, y1: hr.y + hr.h });
    }
    // 精灵在世界里的位置
    this.statics.forEach(s => {
      let p;
      if (s.kind === 'b' || s.kind === 'hill') p = this.proj(s.x0, s.y0);
      else p = this.proj(s.cx - 0.5, s.cy - 0.5);
      s.sx = p[0] - s.spr.ox; s.sy = p[1] - s.spr.oy; s.w = s.spr.w; s.h = s.spr.h;
    });
    this.carSpr = {};
  };

  // 前后顺序：两块地在 x 或 y 上分得开，就能定谁在前
  function behind(A, B) {
    const e = 1e-6;
    if (A.x1 <= B.x0 + e && !(B.y1 <= A.y0 + e)) return true;
    if (A.y1 <= B.y0 + e && !(B.x1 <= A.x0 + e)) return true;
    return false;
  }
  R.sortStatics = function () {
    const S = this.statics, n = S.length;
    const over = (a, b) => a.sx < b.sx + b.w && b.sx < a.sx + a.w && a.sy < b.sy + b.h && b.sy < a.sy + a.h;
    const indeg = new Int32Array(n), adj = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = S[i], b = S[j]; if (!over(a, b)) continue;
      let ab = behind(a, b), ba = behind(b, a);
      if (ab === ba) { const sa = a.x0 + a.x1 + a.y0 + a.y1, sb = b.x0 + b.x1 + b.y0 + b.y1; ab = sa < sb; ba = !ab; }
      if (ab) { adj[i].push(j); indeg[j]++; } else { adj[j].push(i); indeg[i]++; }
    }
    // 入度为 0 的按 x+y 先出，保证稳定
    const key = (s) => s.x0 + s.y0 + s.x1 + s.y1;
    const ready = []; for (let i = 0; i < n; i++) if (!indeg[i]) ready.push(i);
    const out = [];
    while (ready.length) {
      ready.sort((p, q) => key(S[q]) - key(S[p]));
      const i = ready.pop(); out.push(S[i]);
      for (const j of adj[i]) if (--indeg[j] === 0) ready.push(j);
    }
    if (out.length < n) { const seen = new Set(out); S.filter(s => !seen.has(s)).sort((a, b) => key(a) - key(b)).forEach(s => out.push(s)); }
    out.forEach((s, i) => s.order = i);
    this.statics = out;
    // 屏幕网格索引
    this.cell = 64; this.grid = new Map();
    out.forEach(s => {
      for (let gy = Math.floor(s.sy / 64); gy <= Math.floor((s.sy + s.h) / 64); gy++) for (let gx = Math.floor(s.sx / 64); gx <= Math.floor((s.sx + s.w) / 64); gx++) {
        const k = gx + ',' + gy; if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(s);
      }
    });
  };
  R.staticsIn = function (x, y, w, h) {
    const set = new Set();
    for (let gy = Math.floor(y / 64); gy <= Math.floor((y + h) / 64); gy++) for (let gx = Math.floor(x / 64); gx <= Math.floor((x + w) / 64); gx++) {
      const L = this.grid.get(gx + ',' + gy); if (L) for (const s of L) if (s.sx < x + w && x < s.sx + s.w && s.sy < y + h && y < s.sy + s.h) set.add(s);
    }
    return [...set].sort((a, b) => a.order - b.order);
  };

  R.makePeople = function () {
    const looks = this.cfg.looks;
    this.sheets = {};
    this.sim.people.forEach(s => { s.sheet = Art.personSheet(looks[s.p.group] || looks.resident, s.seed); });
    // 车
    this.vehSpr = {};
    const mk = (key, color, kind) => { this.vehSpr[key] = { x: Art.car(color, 'x', kind), y: Art.car(color, 'y', kind) }; };
    Art.CAR_COLORS.forEach((c, i) => mk('c' + i, c));
    mk('taxi', '#f2c230'); mk('bus', '#2f9a6a', 'bus'); mk('van', '#e8873a', 'truck'); mk('truck', '#3f7fbf', 'truck');
  };

  // ---------- 地面 ----------
  R.paintGround = function () {
    const city = this.city, T = city.T, W = city.W, H = city.H;
    const P = new Art.Pix(this.WW, this.WH), E = new Art.Pix(this.WW, this.WH);
    // 每块路属于哪条路（算路中线、斑马线）
    const roadX = new Int16Array(W * H).fill(-1), roadY = new Int16Array(W * H).fill(-1);
    this.cfg.roads.forEach(r => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (city.inb(x, y)) { if (r.w > r.h) roadY[city.idx(x, y)] = r.y; else roadX[city.idx(x, y)] = r.x; } });
    // 影子：每块地面上被哪些楼挡太阳（太阳在画面左边，影子往右上落：x+ y-）
    const casters = [];
    this.statics.forEach(s => {
      if (s.kind === 'b' && !s.b.noSprite) casters.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, L: Math.min(7, s.hgt / 16 * 0.42) });
      else if (s.kind === 'tree') casters.push({ x0: s.cx - 0.22, y0: s.cy - 0.22, x1: s.cx + 0.22, y1: s.cy + 0.22, L: 0.55, soft: true });
    });
    const shBucket = new Map();
    casters.forEach(c => { for (let y = Math.floor(c.y0 - c.L) - 1; y <= Math.ceil(c.y1); y++) for (let x = Math.floor(c.x0) - 1; x <= Math.ceil(c.x1 + c.L); x++) { const k = x + ',' + y; if (!shBucket.has(k)) shBucket.set(k, []); shBucket.get(k).push(c); } });
    const inShadow = (a, b) => {
      const L = shBucket.get(Math.floor(a) + ',' + Math.floor(b)); if (!L) return 0;
      let s = 0;
      for (const c of L) {
        if (a >= c.x0 && a < c.x1 && b >= c.y0 && b < c.y1) continue; // 楼底下
        const lo = Math.max(a - c.x1, c.y0 - b, 0), hi = Math.min(a - c.x0, c.y1 - b, c.L);
        if (lo <= hi) s = Math.max(s, c.soft ? 0.5 : 1);
      }
      return s;
    };
    const tileAt = (x, y) => city.inb(x, y) ? city.tile[city.idx(x, y)] : -1;
    const water = [];
    const G1 = C('#7da454'), G2 = C('#729a4b'), G3 = C('#88ae5c');
    const GA = new Art.Pix(this.WW, this.WH), GS = new Art.Pix(this.WW, this.WH);   // 秋草、积雪
    for (let py = 0; py < this.WH; py++) for (let px = 0; px < this.WW; px++) {
      const [a, b] = this.unproj(px + 0.5, py + 0.5);
      const x = Math.floor(a), y = Math.floor(b);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = city.idx(x, y), t = city.tile[i], fa = a - x, fb = b - y;
      const n = hash(9, px >> 1, py >> 1, 0);
      let c;
      switch (t) {
        case T.ROAD: {
          const br = city.bridge[i];
          c = br ? C('#8d9097') : mix(C('#4d525d'), C('#555a66'), n * 0.7);
          const m = city.roadMask[i];
          if (m === 1 || m === 2) {
            const lv = m === 1 ? b - roadY[i] : a - roadX[i], la = m === 1 ? a : b;
            if (Math.abs(lv - 1) < 0.045 && Math.floor(la * 2.5) % 2 === 0) c = C('#e9dfb8');
            if (lv < 0.05 || lv > 1.95) c = br ? C('#d8d6cf') : C('#6a6f79');
            // 斑马线：挨着路口的那一格
            const nx = m === 1 ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
            for (const [dx, dy] of nx) if (city.inb(x + dx, y + dy) && city.roadMask[city.idx(x + dx, y + dy)] === 3) {
              const along = m === 1 ? fa : fb, across = m === 1 ? fb : fa;
              const near = (dx + dy > 0) ? along > 0.45 : along < 0.55;
              if (near && Math.floor((m === 1 ? b : a) * 7) % 2 === 0 && across > 0.08 && across < 0.92) c = C('#ecebe4');
            }
            if (br && (lv < 0.12 || lv > 1.88)) c = C('#c9c6bc');
          }
          break;
        }
        case T.WALK: c = (fa < 0.05 || fb < 0.05 || (Math.abs(fa - 0.5) < 0.03) || (Math.abs(fb - 0.5) < 0.03)) ? C('#b8b09c') : mix(C('#d4ccb8'), C('#cbc2ad'), n); break;
        case T.PLAZA: c = ((Math.floor(a * 2) + Math.floor(b * 2)) % 2) ? C('#e2d9c5') : C('#d6ccb6'); if (fa < 0.03 || fb < 0.03) c = C('#c2b8a2'); break;
        case T.PAVE: case T.LOT: c = mix(C('#c4beb0'), C('#bab3a4'), n); if ((fa < 0.03 || fb < 0.03) && t === T.PAVE) c = C('#aea796'); break;
        case T.PARK: {
          c = mix(C('#8dbc5e'), C('#7fb055'), n); if (hash(5, px, py, 1) > 0.985) c = C(['#f4e27a', '#f2a7c0', '#ffffff'][hash(5, px, py, 2) * 3 | 0]);
          // 公园里的一圈碎石小路
          for (const pk of this.cfg.parks) {
            if (a < pk.x || b < pk.y || a >= pk.x + pk.w || b >= pk.y + pk.h) continue;
            const ra = a - (pk.x + 1), rb = b - (pk.y + 1), rw = pk.w - 2, rh = pk.h - 2;
            const onX = (Math.abs(ra) < 0.3 || Math.abs(ra - rw) < 0.3) && rb > -0.3 && rb < rh + 0.3;
            const onY = (Math.abs(rb) < 0.3 || Math.abs(rb - rh) < 0.3) && ra > -0.3 && ra < rw + 0.3;
            if (onX || onY) c = mix(C('#ddd2b6'), C('#cfc3a4'), n);
          }
          break;
        }
        case T.FIELD: c = (Math.floor(b * 6) % 2) ? mix(C('#9a4430'), C('#b4563a'), n) : C('#6f8a3c'); break;
        case T.WATER: case T.POND: {
          const d = Math.min(fa, fb, 1 - fa, 1 - fb);
          c = mix(C('#3b78a0'), C('#4f8fb8'), 0.5 + 0.5 * Math.sin(a * 2.1 + b * 5.3 + n));
          if (Math.sin(a * 9 + b * 3) > 0.92) c = C('#7fb6d6');
          // 岸边
          const nb = [[-1, 0, fa], [1, 0, 1 - fa], [0, -1, fb], [0, 1, 1 - fb]];
          for (const [dx, dy, dd] of nb) { const tt = tileAt(x + dx, y + dy); if (tt !== T.WATER && tt !== T.POND && tt !== -1 && tt !== T.ROAD && dd < 0.1) c = dd < 0.05 ? C('#d8c89a') : C('#2f6488'); }
          water.push(px, py);
          break;
        }
        default: { c = n < 0.33 ? G2 : n > 0.8 ? G3 : G1; if (hash(5, px, py, 1) > 0.993) c = C('#e8e07a'); }
      }
      const sh = (t === T.WATER || t === T.POND) ? inShadow(a, b) * 0.6 : inShadow(a, b);
      if (sh) c = mix(c.map(v => v * 0.72), [40, 52, 100], 0.18 * sh).map((v, k) => c[k] + (v - c[k]) * sh);
      P.set(px, py, c);
      if (t === T.GRASS || t === T.PARK) GA.set(px, py, mix(c, n < 0.33 ? [168, 140, 70] : n > 0.8 ? [196, 168, 92] : [182, 154, 80], 0.62));
      if (t !== T.WATER && t !== T.POND && !(t === T.ROAD && !city.bridge[i])) {
        let sc = n > 0.85 ? [226, 233, 244] : n < 0.1 ? [252, 253, 255] : [241, 245, 251];
        if (t === T.WALK || t === T.PLAZA) sc = mix(sc, c, 0.18);
        if (sh) sc = mix(sc.map(v => v * 0.8), [120, 140, 190], 0.25 * sh).map((v, k) => sc[k] + (v - sc[k]) * sh);
        GS.set(px, py, sc);
      } else if (t === T.ROAD) GS.set(px, py, mix(c, [190, 196, 206], 0.22));
    }
    // 沙盘的两条侧边：土层
    const side = (face) => {
      // 按屏幕像素列逐列画，避免漏缝
      const xa = face === 'l' ? this.proj(0, H)[0] : this.proj(W, 0)[0], xb = face === 'l' ? this.proj(W, H)[0] : this.proj(W, H)[0];
      for (let px = Math.min(xa, xb); px <= Math.max(xa, xb); px++) {
        let a, b;
        if (face === 'l') { a = (px - this.OX) / HX + H; b = H; } else { b = W - (px - this.OX) / HX; a = W; }
        const py = Math.round(this.OY + HY * (a + b));
        const tx = Math.max(0, Math.min(W - 1, Math.floor(a - 0.01))), ty = Math.max(0, Math.min(H - 1, Math.floor(b - 0.01)));
        const tt = tileAt(tx, ty);
        for (let k = 0; k < this.thick; k++) {
          let c;
          if (k < 3) c = tt === T.WATER ? C('#3b78a0') : tt === T.ROAD ? C('#4d525d') : C('#5f8a44');
          else if (tt === T.WATER && k < 16) c = C('#2f6488');
          else if (k < 14) c = mix(C('#8a6446'), C('#7a5638'), hash(px, k, 3, 3));
          else if (k < 22) c = mix(C('#6e5a48'), C('#62503f'), hash(px, k, 4, 4));
          else c = mix(C('#57514c'), C('#4c4743'), hash(px, k, 5, 5));
          if (k === this.thick - 1) c = mul2(c, 0.7);
          P.set(px, py + k, Art.shade(c, face));
        }
      }
    };
    const mul2 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    side('l'); side('r');
    // 夜里路灯照出的光圈（有序抖动，像素风）
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const pool = (cx, cy, r, col, k) => {
      const [px0, py0] = this.proj(cx, cy);
      for (let dy = -r * 0.6; dy <= r * 0.6; dy++) for (let dx = -r; dx <= r; dx++) {
        const d = Math.hypot(dx / r, dy / (r * 0.5)); if (d > 1) continue;
        const v = (1 - d) * k, th = (bayer[((py0 + dy) & 3) * 4 + ((px0 + dx) & 3)] + 0.5) / 16;
        if (v * 1.6 > th) E.set(px0 + dx, py0 + dy, col, Math.min(1, v));
      }
    };
    city.deco.forEach(d => { if (d.type === 'lamp') pool(d.x + 0.15, d.y - 0.1, 22, C('#ffcf7a'), 0.55); });
    city.buildings.forEach(b => { if (b.kind === 'home' && b.style !== 'villa' && b.door) pool(b.door.x, b.door.y, 9, C('#ffd590'), 0.4); if (b.kind === 'org' && b.door) pool(b.door.x, b.door.y, 14, C('#ffe0a8'), 0.5); });
    this.groundBase = P.canvas(); this.groundEmit = E.canvas();
    this.groundAutumn = GA.canvas(); this.groundSnow = GS.canvas();
    // 水面闪光：四张轮换
    this.sparkle = [];
    for (let f = 0; f < 4; f++) {
      const S = new Art.Pix(this.WW, this.WH);
      for (let i = 0; i < water.length; i += 2) if (hash(f, water[i], water[i + 1], 8) > 0.988) { S.set(water[i], water[i + 1], [235, 248, 255]); if (hash(f, water[i], water[i + 1], 9) > 0.5) S.set(water[i] + 1, water[i + 1], [200, 230, 245]); }
      this.sparkle.push(S.canvas());
    }
  };

  // ---------- 灯光 ----------
  // 窗灯随时间平滑变化：值 0..3，0 全黑，1/2/3 对应 25% / 55% / 90% 的窗亮，中间值是两张灯图交叉淡入
  const KEYS = {
    home: [[0, 2], [1.5, 1.1], [5, 0.8], [6.5, 1.8], [8, 0.9], [16.5, 0.9], [19, 3], [22.5, 2.8], [24, 2]],
    office: [[0, 0.5], [6, 0.5], [7.5, 1.8], [8.5, 3], [18, 3], [20, 2], [22.5, 1], [24, 0.5]],
    officeWeekend: [[0, 0], [8.5, 0], [9.5, 0.7], [19, 0.7], [20, 0], [24, 0]],
    idle: [[0, 0], [8, 0], [8.6, 1], [17.4, 1], [18, 0], [24, 0]],
    ai: [[0, 1.6], [7, 1.6], [8.5, 2.3], [22, 2.3], [24, 1.6]],
    exch: [[0, 0.4], [8, 0.4], [8.8, 3], [16, 3], [20, 1.2], [24, 0.4]],
    exchOff: [[0, 0.3], [8, 0.3], [9, 0.8], [18, 0.8], [20, 0.3], [24, 0.3]],
  };
  function interp(keys, h) {
    h = ((h % 24) + 24) % 24;
    for (let i = 1; i < keys.length; i++) if (h <= keys[i][0]) { const a = keys[i - 1], b = keys[i], t = (h - a[0]) / ((b[0] - a[0]) || 1); return a[1] + (b[1] - a[1]) * (t * t * (3 - 2 * t)); }
    return keys[keys.length - 1][1];
  }
  R.windowF = function (b, t) {
    if (b.stopped) return 0;
    const c = this.feed.clock(t), h = c.min / 60 + (hash(b.id, 3, 3, 3) - 0.5) * 0.9;   // 每栋楼早晚差一点，不会一起亮
    if (b.kind === 'home') return interp(KEYS.home, h);
    if (b.style === 'tower-ai') return interp(KEYS.ai, h);
    let st = 'running';
    if (b.kind === 'org' || b.kind === 'extra') { const ob = b.kind === 'extra' ? this.city.buildings[b.parent] : b; st = ob.orgs ? this.feed.orgState(ob.orgs[0], t) : 'running'; }
    if (b.style === 'exchange') return interp(this.feed.tradingDay(c.day) ? KEYS.exch : KEYS.exchOff, h);
    if (st === 'idle') return c.weekend ? 0 : interp(KEYS.idle, h);
    return interp(c.weekend ? KEYS.officeWeekend : KEYS.office, h);
  };
  function silhouette(spr) {
    if (spr._sil) return spr._sil;
    const c = document.createElement('canvas'); c.width = spr.base.width; c.height = spr.base.height;
    const g = c.getContext('2d'); g.drawImage(spr.base, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    return (spr._sil = c);
  }
  // 灯光层：先画这个精灵的黑剪影（挡住它后面的灯），再画它自己的灯
  R.drawEmit = function (eg, s, f) {
    eg.drawImage(silhouette(s.spr), s.sx, s.sy);
    if (!(f > 0.001)) return;
    const E = s.spr.emit, k = Math.floor(f), fr = f - k;
    if (k >= 1 && E[k - 1]) { eg.globalAlpha = 1; eg.drawImage(E[Math.min(2, k - 1)], s.sx, s.sy); }
    if (k < 3 && E[k] && fr > 0.01) { eg.globalAlpha = fr; eg.drawImage(E[k], s.sx, s.sy); }
    eg.globalAlpha = 1;
  };

  // ---------- 相机 ----------
  R.resize = function () {
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    const w = this.cv.clientWidth, h = this.cv.clientHeight;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    const mk = (W, H) => { const c = document.createElement('canvas'); c.width = Math.max(1, W); c.height = Math.max(1, H); return c; };
    const W = this.cv.width, H = this.cv.height;
    this.S = mk(W, H); this.sg = this.S.getContext('2d');          // 场景（白天的颜色，最后统一乘光）
    this.E2 = mk(W, H); this.eg = this.E2.getContext('2d');        // 灯光层
    this.B1 = mk(Math.ceil(W / 4), Math.ceil(H / 4)); this.B2 = mk(Math.ceil(W / 16), Math.ceil(H / 16)); this.B3 = mk(Math.ceil(W / 48), Math.ceil(H / 48));
  };
  R.view = function () {
    const z = this.zoom, W = this.cv.width, H = this.cv.height;
    const ox = Math.round(W / 2 - this.cam.x * z), oy = Math.round(H / 2 - this.cam.y * z);
    return { z, ox, oy, x0: -ox / z, y0: -oy / z, x1: (W - ox) / z, y1: (H - oy) / z };
  };
  R.toScreen = function (wx, wy) { const v = this.view(); return [(wx * v.z + v.ox) / this.dpr, (wy * v.z + v.oy) / this.dpr]; };
  R.toWorld = function (sx, sy) { const v = this.view(); return [(sx * this.dpr - v.ox) / v.z, (sy * this.dpr - v.oy) / v.z]; };
  R.clampCam = function () {
    this.cam.x = Math.max(0, Math.min(this.WW, this.cam.x)); this.cam.y = Math.max(0, Math.min(this.WH, this.cam.y));
  };
  R.focusTile = function (x, y, z) { const [wx, wy] = this.proj(x, y, z || 0); this.camTarget = { x: wx, y: wy }; };

  // ---------- 一帧 ----------
  R.frame = function (t, now, dtReal) {
    const feed = this.feed;
    this._now = now;
    if (this.camTarget) { this.cam.x += (this.camTarget.x - this.cam.x) * 0.12; this.cam.y += (this.camTarget.y - this.cam.y) * 0.12; if (Math.hypot(this.camTarget.x - this.cam.x, this.camTarget.y - this.cam.y) < 0.5) this.camTarget = null; }
    if (this.follow) { const st = this.followPos(t); if (st) { this.cam.x += (st[0] - this.cam.x) * 0.15; this.cam.y += (st[1] - this.cam.y) * 0.15; } }
    const c = feed.clock(t);
    const L = lightAt(c.min), night = L.night;
    const Wx = feed.weather(t);
    this.wx = Wx;
    // 天气改光：阴雨压暗偏冷，寒潮偏蓝，热浪偏暖
    let tint = L.tint.slice();
    if (Wx) {
      if (Wx.precip) { const k = Wx.precip.k; tint = tint.map((v, i) => v * (1 - k * (1 - [0.72, 0.75, 0.83][i]))); }
      if (Wx.cold) tint = tint.map((v, i) => v * [0.92, 0.95, 1][i]);
      if (Wx.heat) tint = tint.map((v, i) => Math.min(255, v * [1, 0.97, 0.9][i] * (1 + 0.04 * (1 - night))));
    }
    this.light = Object.assign({}, L, { tint });
    const v = this.view(), W = this.cv.width, H = this.cv.height;
    if (this.S.width !== W || this.S.height !== H) this.resize();
    const sg = this.sg;
    // ---- 1. 场景层：全部按白天的颜色画 ----
    sg.setTransform(1, 0, 0, 1, 0, 0); sg.globalCompositeOperation = 'source-over'; sg.globalAlpha = 1; sg.imageSmoothingEnabled = false;
    const [s0, s1] = skyAt(c.min);
    const div = (col) => 'rgb(' + col.map((x, i) => Math.min(255, Math.round(x * 255 / Math.max(8, tint[i])))).join(',') + ')';   // 天空会被一起乘光，先除回去
    const grd = sg.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, div(s0)); grd.addColorStop(1, div(s1));
    sg.fillStyle = grd; sg.fillRect(0, 0, W, H);
    sg.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
    const sx0 = Math.max(0, Math.floor(v.x0)), sy0 = Math.max(0, Math.floor(v.y0)), sx1 = Math.min(this.WW, Math.ceil(v.x1)), sy1 = Math.min(this.WH, Math.ceil(v.y1));
    const crop = (img, g2, a) => { if (sx1 > sx0 && sy1 > sy0) { if (a != null) g2.globalAlpha = a; g2.drawImage(img, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0); g2.globalAlpha = 1; } };
    crop(this.groundBase, sg);
    if (Wx && Wx.autumn > 0.02) crop(this.groundAutumn, sg, Wx.autumn * 0.8 * (1 - Wx.snowCover));
    crop(this.sparkle[Math.floor(now / 380) % 4], sg, 0.85 * (1 - night * 0.8) * (Wx && Wx.precip ? 0.3 : 1));
    if (Wx && Wx.snowCover > 0.02) crop(this.groundSnow, sg, Wx.snowCover);
    const visible = [];
    const snowK = Wx ? Wx.snowCover : 0;
    const drawStatic = (s, clip) => {
      if (s.kind === 'b' && s.b.style === 'construction' && !clip) this.updateConstruction(s, t);
      if (s.season && !clip) {
        const hh = s.seasonH, st = Wx ? (Wx.bare > hh ? 3 : Wx.autumn > hh * 0.85 + 0.1 ? (Wx.autumn > hh * 0.6 + 0.4 ? 2 : 1) : 0) : 0;
        s.spr = s.season[st];
      }
      const draw1 = (img) => { if (clip) sg.drawImage(img, clip[0] - s.sx, clip[1] - s.sy, clip[2], clip[3], clip[0], clip[1], clip[2], clip[3]); else sg.drawImage(img, s.sx, s.sy); };
      draw1(s.spr.base);
      if (snowK > 0.02 && s.spr.snow) { sg.globalAlpha = snowK; draw1(s.spr.snow); sg.globalAlpha = 1; }
      if (s.kind === 'lamp' && Wx && Wx.lanterns) draw1(this.lanternSpr.base);
      if (s.kind === 'b' && s.b.style === 'market' && Wx && Wx.bunting && !clip) this.drawBunting(sg, s, now);
      if (s.kind === 'b' && s.b.style === 'exchange' && s.spr.feats.led) this.drawLED(sg, s, t, now, clip, false);
      if (s.kind === 'b' && s.b.style === 'construction' && s.spr.feats.crane) this.drawCrane(sg, s, t, now, false);
    };
    for (const s of this.statics) {
      if (s.sx > v.x1 || s.sx + s.w < v.x0 || s.sy > v.y1 || s.sy + s.h < v.y0) continue;
      visible.push(s); drawStatic(s);
    }
    // 人、车
    const dyn = this.collectDynamics(t, now);
    this.dyn = dyn;
    dyn.sort((a, b) => (a.x + a.y) - (b.x + b.y));
    this._markers = []; this._lights = [];
    for (const d of dyn) {
      const [wx, wy] = this.proj(d.x, d.y);
      if (wx < v.x0 - 20 || wx > v.x1 + 20 || wy < v.y0 - 20 || wy > v.y1 + 20) { d.bbox = null; continue; }
      let bx, by, bw, bh;
      if (d.kind === 'p') {
        const fr = d.moving ? 1 + (Math.floor(now / 160 + d.s.i) % 2) : 0;
        bx = Math.round(wx) - 3; by = Math.round(wy) - 10; bw = 6; bh = 11;
        sg.fillStyle = 'rgba(20,24,40,0.28)'; sg.fillRect(bx + 1, by + 9, 4, 1);
        let sheet = d.s.sheet;
        if (Wx && Wx.flu > 0 && hash(d.s.i, 7, 7, 7) < [0, 0.18, 0.42, 0.7][Wx.flu]) {   // 流感：戴口罩的人
          if (!d.s.sheetM) d.s.sheetM = Art.personSheet(this.cfg.looks[d.s.p.group] || this.cfg.looks.resident, d.s.seed, true);
          sheet = d.s.sheetM;
          if (Wx.flu >= 2 && Math.random() < 0.0015 * Wx.flu * dtReal / 16) this.spawn('sneeze', { x: wx + (d.dir === 1 || d.dir === 2 ? -3 : 3), y: by + 2 });
        }
        if (Wx && Wx.precip && Wx.precip.kind === 'rain' && hash(d.s.i, 9, 9, 9) < 0.75) { const uc = ['#c94a3a', '#2f6fbf', '#3a3f4a', '#e8b52a', '#7a5ea7'][d.s.i % 5]; sg.fillStyle = uc; sg.fillRect(bx, by - 2, 6, 1); sg.fillRect(bx + 1, by - 3, 4, 1); sg.fillStyle = '#555'; sg.fillRect(bx + 3, by - 1, 1, 2); }   // 雨天打伞
        sg.drawImage(sheet.cv, (d.dir * 3 + fr) * 6, 0, 6, 11, bx, by, 6, 11);
      } else {
        const vs = this.vehSpr[d.spr][Math.abs(d.dx) >= Math.abs(d.dy) ? 'x' : 'y'];
        bx = Math.round(wx - vs.ox); by = Math.round(wy - (vs.oy + HY)); bw = vs.w; bh = vs.h;
        sg.globalAlpha = d.alpha == null ? 1 : d.alpha;
        sg.drawImage(vs.base, bx, by);
        sg.globalAlpha = 1;
        const L2 = Math.hypot(d.dx, d.dy) || 1, ux = d.dx / L2, uy = d.dy / L2;
        this._lights.push([this.proj(d.x + ux * 0.3, d.y + uy * 0.3, 3), this.proj(d.x - ux * 0.3, d.y - uy * 0.3, 3), d.alpha == null ? 1 : d.alpha]);
      }
      d.bbox = [bx, by, bw, bh];
      // 前面挡着的楼 / 树：补画盖住小人的那一块
      for (const s of this.staticsIn(bx, by, bw, bh)) {
        if (s.kind === 'hill') continue;
        if (d.x >= s.x1 || d.y >= s.y1) continue;
        if (s.kind !== 'b') { if (!(d.x < s.cx && d.y < s.cy + 0.3) && !(d.y < s.cy && d.x < s.cx + 0.3)) continue; }
        const cx = Math.max(bx, s.sx), cy = Math.max(by, s.sy), cw = Math.min(bx + bw, s.sx + s.w) - cx, ch = Math.min(by + bh, s.sy + s.h) - cy;
        if (cw > 0 && ch > 0) drawStatic(s, [cx, cy, cw, ch]);
      }
      if (this.sel && this.sel.type === 'p' && ((d.kind === 'p' && d.s.id === this.sel.id) || (d.kind === 'v' && d.person === this.sel.id))) this._markers.push([wx, by - 2]);
    }
    this.drawPuffs(sg, t, now, dtReal);
    sg.setTransform(1, 0, 0, 1, 0, 0);
    if (Wx && Wx.precip) this.drawPrecip(sg, Wx.precip, now, W, H);
    // ---- 2. 统一乘上这一刻的光（每帧连续变化，没有台阶） ----
    if (tint[0] < 254 || tint[1] < 254 || tint[2] < 254) { sg.globalCompositeOperation = 'multiply'; sg.fillStyle = 'rgb(' + tint.map(Math.round).join(',') + ')'; sg.fillRect(0, 0, W, H); sg.globalCompositeOperation = 'source-over'; }
    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false;
    g.globalCompositeOperation = 'copy'; g.drawImage(this.S, 0, 0); g.globalCompositeOperation = 'source-over';
    // ---- 3. 灯光层：按同样的前后顺序画，前面的楼用黑剪影挡住后面的灯 ----
    if (night > 0.02) {
      const eg = this.eg;
      eg.setTransform(1, 0, 0, 1, 0, 0); eg.globalCompositeOperation = 'source-over'; eg.globalAlpha = 1; eg.imageSmoothingEnabled = false;
      eg.fillStyle = '#000'; eg.fillRect(0, 0, W, H);
      if (night > 0.45) { eg.fillStyle = 'rgba(255,250,235,' + Math.min(1, (night - 0.45) * 1.8) + ')'; for (let i = 0; i < 160; i++) { const x = hash(i, 1, 1, 1) * W, y = hash(i, 2, 2, 2) * H * 0.8; if (hash(i, Math.floor(now / 900), 3, 3) > 0.12) { const s2 = hash(i, 5, 5, 5) > 0.9 ? 2 : 1; eg.fillRect(Math.round(x), Math.round(y), s2 * this.dpr, s2 * this.dpr); } } }
      if (Wx && Wx.moon && night > 0.3) this.drawMoon(eg, W, H, night);
      eg.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
      crop(this.groundEmit, eg);
      for (const s of visible) {
        if (s.kind === 'b') {
          this.drawEmit(eg, s, this.windowF(s.b, t));
          if (s.b.style === 'exchange' && s.spr.feats.led) this.drawLED(eg, s, t, now, null, true);
          if (s.b.style === 'construction' && s.spr.feats.crane) this.drawCrane(eg, s, t, now, true);
          if (s.b.style === 'tower-ai' && Wx && Wx.ai > 0.45 && s.spr.feats.crown) {   // AI 热：顶冠光晕更大
            const [cx, cy] = [s.sx + s.spr.feats.crown[0], s.sy + s.spr.feats.crown[1] + 20], r = 26 + 40 * Math.min(1, Wx.ai - 0.35);
            const gr = eg.createRadialGradient(cx, cy, 0, cx, cy, r); gr.addColorStop(0, 'rgba(120,240,255,' + Math.min(0.7, (Wx.ai - 0.35) * 0.9) + ')'); gr.addColorStop(1, 'rgba(120,240,255,0)');
            eg.fillStyle = gr; eg.fillRect(cx - r, cy - r, r * 2, r * 2);
          }
        } else if (s.kind === 'lamp') { this.drawEmit(eg, s, 3); if (Wx && Wx.lanterns) eg.drawImage(this.lanternSpr.emit[2], s.sx, s.sy); }
        else this.drawEmit(eg, s, 0);
      }
      for (const [f, r, a] of this._lights) { eg.fillStyle = 'rgba(255,238,190,' + a + ')'; eg.fillRect(Math.round(f[0]), Math.round(f[1]), 1, 1); eg.fillStyle = 'rgba(255,60,50,' + a + ')'; eg.fillRect(Math.round(r[0]), Math.round(r[1]), 1, 1); }
      eg.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = Math.min(0.92, night * 0.95); g.drawImage(this.E2, 0, 0);
      // 光晕：灯光层缩小再放大（平滑插值），叠两三层，越远越淡
      const blur = (src, dst) => { const bg = dst.getContext('2d'); bg.globalCompositeOperation = 'copy'; bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = 'high'; bg.drawImage(src, 0, 0, dst.width, dst.height); };
      blur(this.E2, this.B1); blur(this.B1, this.B2); blur(this.B2, this.B3);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.globalAlpha = 0.32 * night; g.drawImage(this.B1, 0, 0, W, H);
      g.globalAlpha = 0.34 * night; g.drawImage(this.B2, 0, 0, W, H);
      g.globalAlpha = 0.3 * night; g.drawImage(this.B3, 0, 0, W, H);
      g.imageSmoothingEnabled = false; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // 夜里四周压暗一点、天边透出城市的暖光
    if (night > 0.02 || L.dusk > 0.02) {
      const rg = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.3, W / 2, H * 0.55, Math.max(W, H) * 0.78);
      rg.addColorStop(0, 'rgba(8,10,28,0)'); rg.addColorStop(1, 'rgba(8,10,28,' + (0.5 * night) + ')');
      g.fillStyle = rg; g.fillRect(0, 0, W, H);
      if (L.dusk > 0.02) { const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, 'rgba(255,150,90,0)'); lg.addColorStop(1, 'rgba(255,140,80,' + 0.16 * L.dusk + ')'); g.globalCompositeOperation = 'soft-light'; g.fillStyle = lg; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
    }
    if (Wx && Wx.precip && Wx.precip.kind === 'rain' && Wx.precip.sev > 1.2) {   // 雷雨：偶尔一道闪电
      const ph = Math.floor(now / 2300), age = now % 2300;
      if (hash(ph, 31, 7, 1) > 0.72 && age < 220) { g.globalAlpha = 0.42 * (1 - age / 220) * (age % 70 < 35 ? 1 : 0.5); g.fillStyle = '#e8eeff'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    }
    if (Wx && Wx.heat && night < 0.5) {   // 热浪：左上角刺眼的阳光
      const gr = g.createRadialGradient(W * 0.1, -H * 0.1, 0, W * 0.1, -H * 0.1, Math.max(W, H) * 0.9);
      gr.addColorStop(0, 'rgba(255,236,190,' + 0.32 * (1 - night * 2) + ')'); gr.addColorStop(1, 'rgba(255,236,190,0)');
      g.globalCompositeOperation = 'screen'; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
    }
    g.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
    if (Wx && Wx.fireworks) this.drawFireworks(g, now, dtReal);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // ---- 4. 不受光照影响的提示：选中描边、路线、图标、金币 ----
    g.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
    if (this.sel && this.sel.type === 'b') this.outline(this.city.buildings[this.sel.id], now);
    if (this.sel && this.sel.type === 'p') this.routeLine(this.sim.byId[this.sel.id], now);
    for (const m of this._markers) this.marker(m[0], m[1], now);
    // 选中的人被楼挡住时也看得见：在最上面再画一个半透明的他
    if (this.sel && this.sel.type === 'p') for (const d of this.dyn) if (d.kind === 'p' && d.s.id === this.sel.id && d.bbox) {
      const fr = d.moving ? 1 + (Math.floor(now / 160 + d.s.i) % 2) : 0;
      g.globalAlpha = 0.6; g.drawImage(d.s.sheet.cv, (d.dir * 3 + fr) * 6, 0, 6, 11, d.bbox[0], d.bbox[1], 6, 11); g.globalAlpha = 1;
    }
    this.drawOverlayFX(g, t, now);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.drawLabels(t, now);
    this.drawBubbles(now);
    this.drawFloats(now);
  };

  R.outline = function (b, now) {
    const g = this.g, pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(p => this.proj(p[0], p[1]));
    g.fillStyle = (Math.floor(now / 300) % 2) ? '#ffe36b' : '#fff6c4';
    for (let k = 0; k < 4; k++) { const p = pts[k], q = pts[(k + 1) % 4]; const n = Math.ceil(Math.abs(q[0] - p[0])); for (let i = 0; i <= n; i += 1) { const x = p[0] + (q[0] - p[0]) * i / n, y = p[1] + (q[1] - p[1]) * i / n; if (i % 4 < 3) g.fillRect(Math.round(x), Math.round(y), 1, 1); } }
  };
  // 选中的人正在走的路：剩下的一段画成虚线，终点那栋楼描一圈
  R.routeLine = function (s, now) {
    if (!s || !s._st || !s._st.path) return;
    const st = s._st, path = st.path, g = this.g;
    g.fillStyle = 'rgba(255,227,107,0.9)';
    const step = 0.18, off = (now / 60) % 3;
    for (let d = st.d; d < path.len; d += step) {
      if (Math.floor((d - st.d) / step + off) % 3 === 0) continue;
      const p = this.city.along(path, d); const [x, y] = this.proj(p[0], p[1]);
      g.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
    const b = this.city.buildings[st.to]; if (b) this.outline(b, now);
  };
  R.marker = function (wx, wy, now) {
    const g = this.g, b = Math.floor(now / 250) % 2;
    g.fillStyle = '#ffe36b';
    const y = Math.round(wy - 4 - b);
    g.fillRect(Math.round(wx) - 2, y - 3, 5, 1); g.fillRect(Math.round(wx) - 1, y - 2, 3, 1); g.fillRect(Math.round(wx), y - 1, 1, 1);
  };

  R.collectDynamics = function (t, now) {
    const out = [], sim = this.sim;
    for (const s of sim.people) {
      const st = sim.state(s, t);
      s._st = st;
      if (st.x == null || st.vehicle != null) continue;
      out.push({ kind: 'p', s, x: st.x, y: st.y, dx: st.dx, dy: st.dy, moving: st.moving, dir: dirOf(st.dx, st.dy) });
    }
    // 有人开的车
    const busy = new Set();
    for (const s of sim.people) if (s._st && s._st.vehicle != null) busy.add(s._st.vehicle);
    sim.vehicles.forEach((vh, i) => { if (!busy.has(i)) return; const p = sim.vehiclePos(i, t); out.push({ kind: 'v', x: p[0], y: p[1], dx: p[2], dy: p[3], spr: vh.kind, person: vh.person, vi: i }); });
    if (this.opt.cars) for (const a of sim.ambient(t)) out.push({ kind: 'v', x: a.x, y: a.y, dx: a.dx, dy: a.dy, alpha: a.alpha, spr: 'c' + (a.i % Art.CAR_COLORS.length) });
    // 卡车特效（真实时间里跑）
    this.trucks = this.trucks.filter(k => now - k.t0 < k.dur);
    for (const k of this.trucks) { const d = (now - k.t0) / k.dur * k.path.len; const p = this.city.along(k.path, k.dir > 0 ? d : k.path.len - d); out.push({ kind: 'v', x: p[0], y: p[1], dx: p[2] * k.dir, dy: p[3] * k.dir, spr: 'truck' }); }
    return out;
  };
  function dirOf(dx, dy) { if (!dx && !dy) return 0; if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 0 : 2; return dy > 0 ? 1 : 3; }

  R.followPos = function (t) {
    const f = this.follow; if (!f) return null;
    if (f.type === 'p') {
      const s = this.sim.byId[f.id]; if (!s || !s._st) return null;
      const st = s._st;
      if (st.x != null) return this.proj(st.x, st.y, 6);
      const b = this.city.buildings[st.inside]; if (!b) return null;
      return this.proj(b.x + b.w / 2, b.y + b.h / 2, 20);
    }
    return null;
  };

  // ---------- 工地、LED、塔吊 ----------
  R.updateConstruction = function (s, t) {
    const b = s.b;
    const owner = b.parent != null ? this.city.buildings[b.parent] : b;
    const n = this.feed.countTool(/^engineering\.(startWork|sign|invoice|requestAcceptance|recover)/, t, owner.orgs ? owner.orgs[0] : null);
    const floors = Math.min(10, 1 + n);
    if (b._floors === floors) return;
    b._floors = floors;
    if (!b._cons[floors]) b._cons[floors] = Art.BUILDERS.construction({ W: b.w, D: b.h, seed: this.cfg.seed + b.id * 131, floors }).done();
    const spr = b._cons[floors];
    const p = this.proj(b.x, b.y);
    s.spr = spr; s.sx = p[0] - spr.ox; s.sy = p[1] - spr.oy; s.w = spr.w; s.h = spr.h;
  };
  R.drawCrane = function (g, s, t, now, emit) {
    const f = s.spr.feats.crane;
    const owner = s.b.parent != null ? this.city.buildings[s.b.parent] : s.b;
    const busy = this.feed.activity(owner.orgs[0], t, 2 * 86400000) > 0;
    const ang = busy ? now / 4000 : 0.6;
    const x0 = s.sx + f.x, y0 = s.sy + f.y;
    const ex = Math.cos(ang) * f.len, ey = Math.sin(ang) * f.len * 0.5;
    if (emit) { g.fillStyle = '#ff4a3d'; g.fillRect(Math.round(x0 + ex), Math.round(y0 + ey) - 1, 1, 1); g.fillRect(Math.round(x0), Math.round(y0) - 3, 1, 1); return; }
    g.fillStyle = '#e8b52a';
    const n = Math.ceil(Math.abs(ex) + Math.abs(ey));
    for (let i = 0; i <= n; i++) g.fillRect(Math.round(x0 + ex * i / n), Math.round(y0 + ey * i / n), 1, 1);
    for (let i = 0; i <= n * 0.25; i++) g.fillRect(Math.round(x0 - ex * i / n), Math.round(y0 - ey * i / n), 1, 1);
    g.fillStyle = '#6b6f76'; g.fillRect(Math.round(x0 - ex * 0.25) - 1, Math.round(y0 - ey * 0.25), 3, 3);
    const hk = 0.55 + 0.3 * Math.sin(now / 2600);
    const hx = Math.round(x0 + ex * hk), hy = Math.round(y0 + ey * hk);
    g.fillStyle = '#555'; for (let k = 0; k < 18; k++) g.fillRect(hx, hy + k, 1, 1);
  };
  R.drawLED = function (g, s, t, now, clip, litOnly) {
    const L = s.spr.feats.led, feed = this.feed;
    const c = feed.clock(t);
    const syms = feed.orgs.filter(o => o.symbol && o.listed !== false && !o.stopped);
    let text, colors = [];
    const open = feed.tradingDay(c.day) && c.min >= 555 && c.min <= 900;
    if (feed.meta.tradingFromDay != null && c.day >= feed.meta.tradingFromDay) {
      text = '';
      syms.forEach(o => {
        const p = feed.priceAt(o.symbol, t); const ch = p.ref ? (p.price - p.ref) / p.ref * 100 : 0;
        const seg = ' ' + o.symbol.replace(/[^A-Z0-9]/g, '').slice(0, 5) + ' ' + (p.price || 0).toFixed(2) + ' ' + (p.n ? (ch >= 0 ? '+' : '') + ch.toFixed(1) + '%' : '--') + ' ';
        const col = !p.n ? '#9aa3ad' : ch > 0.001 ? '#ff4d3d' : ch < -0.001 ? '#3fdc7a' : '#f2f2e6';
        for (const ch2 of seg) colors.push(col); text += seg;
      });
    } else { text = feed.meta.tradingFromDay != null ? '  MARKET OPENS DAY ' + (feed.meta.tradingFromDay + 1) + '   ' + c.hm + '  ' : '  NO TRADING THIS RUN   ' + c.hm + '  '; for (const _ of text) colors.push('#ffb547'); }
    const w = L.w, h = L.v1 - L.v0;
    const total = text.length * 4;
    const scroll = Math.floor(now / 70) % total;
    const flash = this._ledFlash && now - this._ledFlash < 400;
    for (let u = 0; u < w; u++) {
      const x = s.sx + L.x0 + u, yb = s.sy + L.yb0 + (u >> 1);
      const col = (u + scroll) % total, ci = Math.floor(col / 4), cx = col % 4;
      const glyph = Art.FONT3[text[ci]] || Art.FONT3[' '];
      for (let v = 0; v < h; v++) {
        const y = yb - L.v0 - v;
        if (clip && (x < clip[0] || x >= clip[0] + clip[2] || y < clip[1] || y >= clip[1] + clip[3])) continue;
        const row = 4 - (v - Math.floor((h - 5) / 2));
        let on = false;
        if (row >= 0 && row < 5 && cx < 3) on = glyph[row * 3 + cx] === '1';
        if (litOnly) { if (on && v > 0 && v < h - 1) { g.fillStyle = colors[ci]; g.fillRect(x, y, 1, 1); } continue; }
        if (v === 0 || v === h - 1) { g.fillStyle = '#20232a'; g.fillRect(x, y, 1, 1); continue; }
        g.fillStyle = on ? colors[ci] : (flash ? '#3a2a20' : ((u + v) % 2 ? '#15181e' : '#1c2028'));
        g.fillRect(x, y, 1, 1);
      }
    }
  };

  // ---------- 特效 ----------
  R.spawn = function (type, opt) {
    const now = this.clockNow();
    if (this.fx.length > 400) return;
    this.fx.push(Object.assign({ type, t0: now }, opt));
  };
  R.spawnAtBuilding = function (b, type, extra) {
    if (!b) return;
    const s = this.statics.find(x => x.kind === 'b' && x.b === b);
    let wx, wy;
    if (s && s.spr.feats.label) { wx = s.sx + s.spr.feats.label[0]; wy = s.sx != null ? s.sy + s.spr.feats.label[1] + 8 : 0; }
    else { [wx, wy] = this.proj(b.x + b.w / 2, b.y + b.h / 2, 30); }
    if (type === 'smoke') { (s && s.spr.feats.smoke || [[s ? s.spr.feats.label[0] : 0, s ? s.spr.feats.label[1] : 0]]).forEach(p => { for (let i = 0; i < 6; i++) this.spawn('puff', { x: s.sx + p[0], y: s.sy + p[1], d: i * 120, big: 1 }); }); return; }
    if (type === 'truck-out' || type === 'truck-in') { this.truck(b, type === 'truck-out' ? 1 : -1); this.spawn('icon', { x: wx, y: wy, icon: type === 'truck-out' ? 'up' : 'down' }); return; }
    if (type === 'power') { this.powerRun(); return; }
    if (type === 'crane') { this.spawn('icon', { x: wx, y: wy, icon: 'spark' }); return; }
    if (type === 'coin-in' || type === 'coin-out') { for (let i = 0; i < 5; i++) this.spawn('icon', { x: wx + (i - 2) * 4, y: wy, icon: 'coin', d: i * 90 }); return; }
    const icon = { paper: 'paper', tag: 'tag', wrench: 'wrench', alert: 'alert', bell: 'bell', stamp: 'stamp', spark: 'spark', yes: 'yes', no: 'no', order: 'order', vote: 'yes' }[type] || 'think';
    this.spawn('icon', Object.assign({ x: wx, y: wy, icon }, extra || {}));
  };
  R.truck = function (b, dir) {
    // 从楼前最近的路格开到城外
    const city = this.city, T = city.T;
    let start = null, bd = 1e9;
    for (let y = b.y - 2; y <= b.y + b.h + 2; y++) for (let x = b.x - 2; x <= b.x + b.w + 2; x++) if (city.inb(x, y) && city.tile[city.idx(x, y)] === T.ROAD) { const d = Math.hypot(x - b.x - b.w / 2, y - b.y - b.h / 2); if (d < bd) { bd = d; start = [x, y]; } }
    if (!start || !city.exits.length) return;
    const ex = city.exits[Math.floor(hash(b.id, this.trucks.length, 1, 1) * city.exits.length)];
    const key = start + '>' + ex;
    let path = this.roadField.get(key);
    if (!path) {
      // 只在路上走的 BFS
      const W = city.W, H = city.H, prev = new Int32Array(W * H).fill(-1), q = [start[1] * W + start[0]]; prev[q[0]] = q[0];
      const goal = Math.min(H - 1, Math.floor(ex[1])) * W + Math.min(W - 1, Math.floor(ex[0]));
      for (let k = 0; k < q.length; k++) { const i = q[k]; if (i === goal) break; const x = i % W, y = (i / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (!city.inb(xx, yy)) continue; const j = yy * W + xx; if (prev[j] >= 0 || city.tile[j] !== T.ROAD) continue; prev[j] = i; q.push(j); } }
      if (prev[goal] < 0) return;
      const pts = []; for (let i = goal; ; i = prev[i]) { pts.push([i % W + 0.5, ((i / W) | 0) + 0.5]); if (prev[i] === i) break; }
      pts.reverse();
      let len = 0; const cum = [0]; for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(len); }
      path = { pts, cum, len }; this.roadField.set(key, path);
    }
    if (this.trucks.length < 10) this.trucks.push({ path, t0: this.clockNow(), dur: Math.max(3000, path.len * 120), dir });
  };
  R.powerRun = function () {
    const ps = this.city.pylons; if (!ps.length) return;
    ps.forEach((p, i) => { const [x, y] = this.proj(p.x, p.y, 34); this.spawn('icon', { x, y, icon: 'bolt', d: i * 160, life: 700 }); });
  };
  R.coin = function (from, to, delay) {
    if (!this.opt.money || this.coins.length > 120) return;
    const a = this.anchorOf(from), b = this.anchorOf(to);
    if (!a || !b) return;
    this.coins.push({ a, b, t0: this.clockNow() + (delay || 0), dur: 1400 + Math.random() * 500 });
  };
  R.anchorOf = function (ref) {
    if (!ref) return null;
    let b = null;
    if (ref.person) { const s = this.sim.byId[ref.person]; if (s && s._st && s._st.x != null) return this.proj(s._st.x, s._st.y, 6); b = s ? this.city.buildings[(s._st && s._st.inside) != null ? s._st.inside : s.home] : null; }
    else if (ref.org) b = this.city.buildingOfOrg(ref.org);
    if (!b) return null;
    return this.proj(b.x + b.w / 2, b.y + b.h / 2, 16);
  };
  // 雨、雪（屏幕空间，画进场景层，跟着光照变暗）
  R.drawPrecip = function (g, p, now, W, H) {
    const d = this.dpr, area = (W * H) / (1440 * 900 * d * d);
    if (p.kind === 'rain') {
      const n = Math.round(900 * p.k * area);
      g.strokeStyle = 'rgba(214,226,244,0.75)'; g.lineWidth = Math.max(1, d); g.beginPath();
      for (let i = 0; i < n; i++) {
        const sp = (0.9 + hash(i, 1, 2, 3) * 0.5) * d;
        const x = ((hash(i, 4, 5, 6) * W + now * 0.25 * sp) % (W + 40 * d)) - 20 * d;
        const y = ((hash(i, 7, 8, 9) * H + now * 1.1 * sp) % (H + 40 * d)) - 20 * d;
        g.moveTo(x, y); g.lineTo(x - 4 * d, y + 14 * d);
      }
      g.stroke();
      g.fillStyle = 'rgba(220,232,248,0.6)';   // 地上溅起的水花
      for (let i = 0; i < n / 5; i++) { if (hash(i, Math.floor(now / 120), 3, 3) > 0.5) continue; const x = hash(i, Math.floor(now / 120), 1, 1) * W, y = hash(i, Math.floor(now / 120), 2, 2) * H; g.fillRect(x - d, y, d, d); g.fillRect(x + d, y, d, d); g.fillRect(x, y - d, d, d); }
    } else {
      const n = Math.round(380 * p.k * area);
      g.fillStyle = 'rgba(250,252,255,0.9)';
      for (let i = 0; i < n; i++) {
        const sp = (0.4 + hash(i, 1, 2, 3) * 0.5) * d, sz = (hash(i, 3, 3, 3) > 0.7 ? 2 : 1) * d;
        const y = ((hash(i, 7, 8, 9) * H + now * 0.09 * sp) % (H + 20 * d)) - 10 * d;
        const x = ((hash(i, 4, 5, 6) * W + Math.sin(now / 900 + i) * 8 * d + now * 0.02 * sp) % W);
        g.fillRect(Math.round(x), Math.round(y), sz, sz);
      }
    }
  };
  R.drawMoon = function (eg, W, H, night) {
    const d = this.dpr, cx = W * 0.6, cy = H * 0.16, r = 16 * d;
    const halo = eg.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 5);
    halo.addColorStop(0, 'rgba(255,236,190,' + 0.35 * night + ')'); halo.addColorStop(1, 'rgba(255,236,190,0)');
    eg.fillStyle = halo; eg.fillRect(cx - r * 5, cy - r * 5, r * 10, r * 10);
    // 像素圆月：逐格画，带几块月海
    const px = 2 * d;
    for (let y = -r; y <= r; y += px) for (let x = -r; x <= r; x += px) {
      if (x * x + y * y > r * r) continue;
      const mare = hash(Math.floor((x + r) / px / 3), Math.floor((y + r) / px / 3), 5, 5) > 0.72;
      eg.fillStyle = mare ? 'rgba(226,206,150,' + night + ')' : 'rgba(255,242,205,' + night + ')';
      eg.fillRect(Math.round(cx + x), Math.round(cy + y), px, px);
    }
  };
  R.drawBunting = function (g, s, now) {
    // 丰收节：集市上空拉一串彩旗
    const lab = s.spr.feats.label; if (!lab) return;
    const x0 = s.sx + lab[0] - 70, x1 = s.sx + lab[0] + 70, y0 = s.sy + lab[1] + 30;
    const cols = ['#e0443c', '#f6c945', '#3fa0c8', '#7bb26a', '#f2f0e6'];
    for (let k = 0; k < 2; k++) {
      const yo = y0 + k * 22;
      for (let x = x0; x <= x1; x++) { const u = (x - x0) / (x1 - x0), y = yo + Math.round(Math.sin(u * Math.PI) * 9) + Math.round((x - x0) * 0.25); g.fillStyle = '#6b5a48'; g.fillRect(x, y, 1, 1); if ((x - x0) % 6 === 0) { g.fillStyle = cols[((x - x0) / 6 + k) % cols.length]; g.fillRect(x, y + 1, 3, 1); g.fillRect(x + 1, y + 2, 1, 1); } }
    }
  };
  R.drawFireworks = function (g, now, dt) {
    // 节日夜里的烟花：先有一道升空的尾迹，再炸开、下坠、熄灭
    if (!this.fireworks) this.fireworks = [];
    this._fwAcc = (this._fwAcc || 0) + dt;
    if (this._fwAcc > 380 && this.fireworks.length < 14) {
      this._fwAcc = 0;
      const [x, y] = this.proj(24 + Math.random() * 24, 24 + Math.random() * 18, 120 + Math.random() * 90);
      this.fireworks.push({ x, y, t0: now, col: ['#ff6b5c', '#ffd27a', '#7fd6ff', '#c49cff', '#7fe0a0', '#ff9ad0'][Math.floor(Math.random() * 6)], n: 26 + Math.floor(Math.random() * 14), up: 70 + Math.random() * 40 });
    }
    g.globalCompositeOperation = 'lighter';
    this.fireworks = this.fireworks.filter(f => {
      const age = now - f.t0, L = 520;
      if (age < L) {   // 升空
        const k = age / L, y = f.y + f.up * (1 - k * (2 - k));
        for (let i = 0; i < 6; i++) { g.globalAlpha = (1 - i / 6) * 0.9; g.fillStyle = '#ffe9b0'; g.fillRect(Math.round(f.x + Math.sin(i + age / 60) * 0.5), Math.round(y + i * 2), 1, 1); }
        g.globalAlpha = 1; return true;
      }
      const k = (age - L) / 1900; if (k > 1) return false;
      if (k < 0.06) { g.globalAlpha = 1 - k / 0.06; g.fillStyle = '#ffffff'; g.fillRect(Math.round(f.x) - 3, Math.round(f.y) - 3, 7, 7); }
      for (let i = 0; i < f.n; i++) {
        const a = i / f.n * Math.PI * 2 + (i % 2) * 0.1, r = 3 + Math.pow(k, 0.45) * (i % 3 ? 44 : 30);
        const x = f.x + Math.cos(a) * r, y = f.y + Math.sin(a) * r * 0.85 + k * k * 22;
        const al = (1 - k) * (k > 0.7 ? (Math.floor(now / 70 + i) % 2 ? 1 : 0.3) : 1);
        g.globalAlpha = al * 0.25; g.fillStyle = f.col; g.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 5);
        g.globalAlpha = al; g.fillStyle = k > 0.55 && i % 2 ? '#fff4d0' : f.col; g.fillRect(Math.round(x), Math.round(y), 2, 2);
        if (k < 0.5) { g.globalAlpha = al * 0.5; for (let j = 1; j <= 3; j++) g.fillRect(Math.round(x - Math.cos(a) * j * 3), Math.round(y - Math.sin(a) * j * 2.5), 1, 1); }
      }
      g.globalAlpha = 1;
      return true;
    });
    g.globalCompositeOperation = 'source-over';
  };
  // 烟：画进场景层，和楼一起被光照染色
  R.drawPuffs = function (g, t, now, dt) {
    if (!this._smokeAcc) this._smokeAcc = 0;
    this._smokeAcc += dt;
    if (this._smokeAcc > 260) {
      this._smokeAcc = 0;
      for (const s of this.statics) {
        if (s.kind !== 'b' || !s.spr.feats.smoke) continue;
        const owner = s.b.kind === 'extra' ? this.city.buildings[s.b.parent] : s.b;
        if (!owner.orgs || this.feed.orgState(owner.orgs[0], t) !== 'running') continue;
        const act = this.feed.activity(owner.orgs[0], t, 86400000);
        if (Math.random() < 0.25 + Math.min(0.6, act * 0.15)) s.spr.feats.smoke.forEach(p => this.spawn('puff', { x: s.sx + p[0], y: s.sy + p[1] }));
      }
    }
    for (const f of this.fx) {
      if (f.type !== 'puff') continue;
      const age = now - f.t0 - (f.d || 0); if (age < 0) continue;
      const life = f.big ? 3200 : 4200, k = age / life; if (k > 1) { f.dead = true; continue; }
      const r = Math.round(1 + k * (f.big ? 4 : 3));
      const x = Math.round(f.x + k * 14 + Math.sin(f.t0 + k * 4) * 2), y = Math.round(f.y - k * 26);
      g.fillStyle = 'rgba(' + (f.big ? '244,244,240' : '230,230,226') + ',' + ((1 - k) * 0.55) + ')';
      g.fillRect(x - r, y - r + 1, r * 2, r * 2 - 2); g.fillRect(x - r + 1, y - r, r * 2 - 2, r * 2);
    }
  };
  // 图标、火花、金币：画在最上面，不受光照影响
  R.drawOverlayFX = function (g, t, now) {
    this.fx = this.fx.filter(f => {
      if (f.dead) return false;
      if (f.type === 'puff') return true;
      const age = now - f.t0 - (f.d || 0);
      if (age < 0) return true;
      if (f.type === 'icon') {
        const life = f.life || 1600, k = age / life; if (k > 1) return false;
        const ic = this.icons[f.icon]; if (!ic) return false;
        g.globalAlpha = k > 0.75 ? (1 - k) * 4 : 1;
        g.drawImage(ic, Math.round(f.x - 4), Math.round(f.y - 4 - k * 14));
        g.globalAlpha = 1;
        return true;
      }
      if (f.type === 'sneeze') {
        const k = age / 900; if (k > 1) return false;
        g.fillStyle = 'rgba(190,230,140,' + (1 - k) * 0.9 + ')';
        for (let i = 0; i < 4; i++) g.fillRect(Math.round(f.x + (i - 1.5) * (1 + k * 4)), Math.round(f.y - k * 4 + (i % 2)), 1, 1);
        return true;
      }
      if (f.type === 'burst') {
        const k = age / 900; if (k > 1) return false;
        for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, r = 3 + k * 16; g.fillStyle = i % 2 ? 'rgba(255,214,90,' + (1 - k) + ')' : 'rgba(255,90,70,' + (1 - k) + ')'; g.fillRect(Math.round(f.x + Math.cos(a) * r), Math.round(f.y + Math.sin(a) * r * 0.6), 1, 1); }
        return true;
      }
      return false;
    });
    this.coins = this.coins.filter(c => {
      const k = (now - c.t0) / c.dur; if (k < 0) return true; if (k > 1) return false;
      const x = c.a[0] + (c.b[0] - c.a[0]) * k, y = c.a[1] + (c.b[1] - c.a[1]) * k - Math.sin(k * Math.PI) * 24;
      g.fillStyle = '#5a4210'; g.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3);
      g.fillStyle = '#f6c945'; g.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
      g.fillStyle = '#fff3b0'; g.fillRect(Math.round(x) - 1, Math.round(y) - 1, 1, 1);
      return true;
    });
  };

  // ---------- 标签、气泡、飘字（屏幕空间） ----------
  R.font = function (px) { return Math.round(px * this.dpr) + 'px FusionPixel, "PingFang SC", sans-serif'; };
  R.drawLabels = function (t, now) {
    if (!this.opt.labels) return;
    const g = this.g, d = this.dpr, cssZ = this.zoom / d;
    g.font = this.font(12); g.textBaseline = 'middle';
    this._labels = [];
    const occ = new Map();
    for (const s of this.statics) {
      if (s.kind !== 'b') continue;
      const b = s.b;
      if (b.kind !== 'org' && b.kind !== 'place') continue;
      if (cssZ < 1 && !(this.sel && this.sel.type === 'b' && this.sel.id === b.id) && !(this.hover && this.hover.type === 'b' && this.hover.id === b.id)) continue;
      const lab = s.spr.feats.label || [s.spr.ox, 10];
      const [sx, sy] = this.toScreen(s.sx + lab[0], s.sy + lab[1]);
      if (sx < -100 || sy < -40 || sx > this.cv.width / d + 100 || sy > this.cv.height / d + 40) continue;
      const org = b.orgs && b.orgs.length === 1 ? this.feed.org[b.orgs[0]] : null;
      let name = b.name || '';
      if (name.length > 8) name = name.replace(/（.*?）/g, '').slice(0, 8);
      const tag = (this.cfg.sectorTags || {})[b.style];
      if (tag) name += ' · ' + tag;
      let sub = '';
      const st = org ? this.feed.orgState(org.id, t) : null;
      if (st === 'stopped') sub = '停业';
      else if (st === 'idle') sub = '未开工';
      if (b.key === 'clinic' && this.wx && this.wx.flu > 0) sub = ['', '流感提示', '流感流行', '流感高发'][this.wx.flu];
      let price = null;
      if (org && org.symbol && !org.stopped && this.feed.meta.tradingFromDay != null && this.feed.clock(t).day >= this.feed.meta.tradingFromDay) { const p = this.feed.priceAt(org.symbol, t); if (p.price) price = p; }
      // 楼里有几个人
      let inside = 0; for (const p of this.sim.people) if (p._st && p._st.inside === b.id) inside++;
      const tw = g.measureText(name).width / d;
      let w = tw + 10 + (sub ? g.measureText(sub).width / d + 6 : 0) + (price ? 52 : 0) + (inside && !this.touring ? g.measureText(inside + '人').width / d + 4 : 0);
      let x = Math.round(sx - w / 2), y = Math.round(sy - 10);
      // 避免重叠：往上挪
      for (let k = 0; k < 6; k++) { let hit = false; for (const r of this._labels) if (x < r[0] + r[2] && r[0] < x + w && y < r[1] + r[3] && r[1] < y + 16) { hit = true; break; } if (!hit) break; y -= 17; }
      this._labels.push([x, y, w, 16, b.id]);
      const sel = (this.sel && this.sel.type === 'b' && this.sel.id === b.id) || (this.hover && this.hover.type === 'b' && this.hover.id === b.id);
      g.fillStyle = sel ? 'rgba(255,227,107,0.96)' : 'rgba(22,26,38,0.82)';
      g.fillRect(x * d, y * d, w * d, 16 * d);
      g.fillStyle = sel ? 'rgba(22,26,38,0.82)' : 'rgba(255,255,255,0.12)'; g.fillRect(x * d, (y + 15) * d, w * d, d);
      let cx = x + 5;
      g.fillStyle = sel ? '#1b1f2b' : '#f4efe2'; g.fillText(name, cx * d, (y + 8) * d); cx += tw + 6;
      if (sub) { g.fillStyle = sub === '停业' || sub.startsWith('流感') ? '#ff7b6b' : '#c9c3b2'; g.fillText(sub, cx * d, (y + 8) * d); cx += g.measureText(sub).width / d + 6; }
      if (price) { const ch = (price.price - price.ref) / price.ref; g.fillStyle = !price.n ? '#8d939c' : ch > 0.0001 ? '#ff5a4a' : ch < -0.0001 ? '#3fdc7a' : '#e8e4da'; g.fillText(price.price.toFixed(2) + (!price.n ? '' : ch > 0.0001 ? '▲' : ch < -0.0001 ? '▼' : ''), cx * d, (y + 8) * d); cx += 52; }
      if (inside && !this.touring) { g.fillStyle = sel ? '#1b1f2b' : '#a9c7e8'; g.fillText(inside + '人', cx * d, (y + 8) * d); }
    }
  };
  R.addBubble = function (b) {
    const now = this.clockNow();
    // 同一人的旧气泡先撤
    this.bubbles = this.bubbles.filter(x => x.who !== b.who);
    if (this.bubbles.length >= (b.max || 5)) {
      // 挤掉优先级最低、最老的
      let k = -1, worst = 1e9;
      this.bubbles.forEach((x, i) => { const s = x.pri * 10000 - (now - x.t0); if (s < worst) { worst = s; k = i; } });
      if (k >= 0 && this.bubbles[k].pri <= b.pri) this.bubbles.splice(k, 1); else return;
    }
    b.t0 = now; b.life = Math.min(7500, 2600 + b.text.length * 45);
    this.bubbles.push(b);
  };
  R.bubbleAnchor = function (who) {
    const s = this.sim.byId[who]; if (!s) return null;
    const st = s._st; if (!st) return null;
    if (st.vehicle != null) { const p = this.sim.vehiclePos(st.vehicle, this._t || 0); return this.proj(p[0], p[1], 14); }
    if (st.x != null) return this.proj(st.x, st.y, 13);
    const b = this.city.buildings[st.inside]; if (!b) return null;
    const sp = this.statics.find(x => x.kind === 'b' && x.b === b);
    if (sp && sp.spr.feats.label) return [sp.sx + sp.spr.feats.label[0], sp.sy + sp.spr.feats.label[1] + 4];
    return this.proj(b.x + b.w / 2, b.y + b.h / 2, 30);
  };
  R.drawBubbles = function (now) {
    if (!this.opt.bubbles) { this.bubbles = []; return; }
    const g = this.g, d = this.dpr;
    this.bubbles = this.bubbles.filter(b => now - b.t0 < b.life);
    const placed = [...(this._labels || []).map(r => [r[0], r[1], r[2], r[3]])];
    g.textBaseline = 'top';
    this._bubbleRects = [];
    for (const b of this.bubbles.slice().sort((a, b2) => a.t0 - b2.t0)) {
      const an = this.bubbleAnchor(b.who); if (!an) continue;
      const [sx, sy] = this.toScreen(an[0], an[1]);
      const k = (now - b.t0) / b.life, a = k < 0.06 ? k / 0.06 : k > 0.85 ? (1 - k) / 0.15 : 1;
      g.font = this.font(12);
      const maxW = 210, lines = [];
      let cur = '';
      for (const ch of b.text) { if (g.measureText(cur + ch).width / d > maxW) { lines.push(cur); cur = ch; if (lines.length >= 3) break; } else cur += ch; }
      if (lines.length < 3 && cur) lines.push(cur);
      if (lines.length === 3 && (lines.join('').length < b.text.length)) lines[2] = lines[2].slice(0, -1) + '…';
      const titleW = g.measureText(b.title).width / d;
      const metaW = b.meta ? g.measureText(b.meta).width / d + 10 : 0;
      const w = Math.max(titleW + 8 + metaW, ...lines.map(l => g.measureText(l).width / d)) + 14;
      const h = 8 + 14 + lines.length * 14 + 4;
      const bx0 = Math.round(sx - w / 2), by0 = Math.round(sy - h - 10);
      const hits = (x, y) => { for (const r of placed) if (x < r[0] + r[2] + 4 && r[0] < x + w + 4 && y < r[1] + r[3] + 4 && r[1] < y + h + 4) return true; return false; };
      let x = bx0, y = by0;
      // 同一栋楼里好几个人说话：先往上叠，再往左右摊开
      const cands = [];
      for (let k = 0; k < 4; k++) { cands.push([0, -k * (h + 8)]); cands.push([-(w + 10), -k * (h + 8) + 10]); cands.push([w + 10, -k * (h + 8) + 10]); }
      for (const [dx, dy] of cands) { if (!hits(bx0 + dx, by0 + dy)) { x = bx0 + dx; y = by0 + dy; break; } }
      const vw = this.cv.width / d, vh = this.cv.height / d;
      x = Math.max(8, Math.min(vw - w - 8, x)); y = Math.max(54, Math.min(vh - 120 - h, y));
      placed.push([x, y, w, h]);
      this._bubbleRects.push([x, y, w, h, b]);
      g.globalAlpha = a;
      // 像素气泡：白底、深色描边、小尾巴
      g.fillStyle = '#20242f'; g.fillRect((x - 1) * d, y * d, (w + 2) * d, h * d); g.fillRect(x * d, (y - 1) * d, w * d, (h + 2) * d);
      g.fillStyle = b.bg || '#fbf8ef'; g.fillRect(x * d, y * d, w * d, h * d);
      const tx = Math.max(x + 6, Math.min(x + w - 6, Math.round(sx))), ty = y + h;
      g.fillStyle = '#20242f'; g.fillRect((tx - 4) * d, ty * d, 9 * d, d); g.fillRect((tx - 3) * d, (ty + 1) * d, 7 * d, d); g.fillRect((tx - 2) * d, (ty + 2) * d, 5 * d, d); g.fillRect((tx - 1) * d, (ty + 3) * d, 3 * d, d); g.fillRect(tx * d, (ty + 4) * d, d, d);
      g.fillStyle = b.bg || '#fbf8ef'; g.fillRect((tx - 3) * d, ty * d, 7 * d, d); g.fillRect((tx - 2) * d, (ty + 1) * d, 5 * d, d); g.fillRect((tx - 1) * d, (ty + 2) * d, 3 * d, d); g.fillRect(tx * d, (ty + 3) * d, d, d);
      { const L2 = Math.hypot(sx - tx, sy - ty - 5); if (L2 > 8) { g.fillStyle = 'rgba(32,36,47,0.55)'; for (let k = 6; k < L2 - 2; k += 3) g.fillRect(Math.round(tx + (sx - tx) * k / L2) * d, Math.round(ty + 5 + (sy - ty - 5) * k / L2) * d, d, d); } }
      g.fillStyle = b.color || '#3a6ea8'; g.fillRect(x * d, y * d, 3 * d, h * d);
      g.fillStyle = b.color || '#3a6ea8'; g.fillText(b.title, (x + 8) * d, (y + 5) * d);
      if (b.meta) { g.fillStyle = '#8a8f9c'; g.fillText(b.meta, (x + w - 6) * d - g.measureText(b.meta).width, (y + 5) * d); }
      g.fillStyle = '#262a33';
      lines.forEach((l, i) => g.fillText(l, (x + 8) * d, (y + 20 + i * 14) * d));
      g.globalAlpha = 1;
    }
  };
  R.addFloat = function (wx, wy, text, color) { this.floats.push({ wx, wy, text, color, t0: this.clockNow() }); if (this.floats.length > 30) this.floats.shift(); };
  R.drawFloats = function (now) {
    const g = this.g, d = this.dpr;
    g.font = this.font(12); g.textBaseline = 'middle';
    this.floats = this.floats.filter(f => {
      const k = (now - f.t0) / 2200; if (k > 1) return false;
      const [sx, sy] = this.toScreen(f.wx, f.wy);
      const y = sy - 18 - k * 26, w = g.measureText(f.text).width / d;
      g.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      g.fillStyle = 'rgba(20,22,30,0.75)'; g.fillRect((sx - w / 2 - 4) * d, (y - 8) * d, (w + 8) * d, 16 * d);
      g.fillStyle = f.color || '#fff'; g.fillText(f.text, (sx - w / 2) * d, y * d);
      g.globalAlpha = 1;
      return true;
    });
  };

  // ---------- 点选 ----------
  R.pick = function (sx, sy) {
    // 先看气泡
    for (const r of (this._bubbleRects || []).slice().reverse()) if (sx >= r[0] && sx <= r[0] + r[2] && sy >= r[1] && sy <= r[1] + r[3]) return { type: 'bubble', b: r[4] };
    for (const r of (this._labels || [])) if (sx >= r[0] && sx <= r[0] + r[2] && sy >= r[1] && sy <= r[1] + r[3]) return { type: 'b', id: r[4] };
    const [wx, wy] = this.toWorld(sx, sy);
    let best = null, bd = 1e9;
    for (const d of (this.dyn || [])) {
      if (!d.bbox) continue;
      const [bx, by, bw, bh] = d.bbox;
      if (wx >= bx - 2 && wx <= bx + bw + 2 && wy >= by - 2 && wy <= by + bh + 2) {
        const dd = Math.hypot(wx - (bx + bw / 2), wy - (by + bh / 2));
        if (d.kind === 'p' && dd < bd) { bd = dd; best = { type: 'p', id: d.s.id }; }
        if (d.kind === 'v' && d.person && dd < bd) { bd = dd; best = { type: 'p', id: d.person }; }
      }
    }
    if (best) return best;
    const L = this.staticsIn(Math.floor(wx), Math.floor(wy), 1, 1).reverse();
    for (const s of L) {
      if (s.kind !== 'b') continue;
      const lx = Math.floor(wx - s.sx), ly = Math.floor(wy - s.sy);
      if (lx < 0 || ly < 0 || lx >= s.spr.w || ly >= s.spr.h) continue;
      if (s.spr.mask[ly * s.spr.w + lx]) { const b = s.b.kind === 'extra' ? this.city.buildings[s.b.parent] : s.b; return { type: 'b', id: b.id }; }
    }
    // 公园
    const [a, b] = this.unproj(wx, wy);
    if (this.city.inb(Math.floor(a), Math.floor(b))) { const o = this.city.occ[this.city.idx(Math.floor(a), Math.floor(b))]; if (o >= 0 && this.city.buildings[o].kind === 'park') return { type: 'b', id: o }; }
    return null;
  };

  window.Renderer = Renderer;
})();
