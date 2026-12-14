/* 像素小城 · 美术
 * 所有楼、树、人、车都在这里用代码逐像素画出来（不用外部图片）。
 * 统一规则：一盏太阳从画面左上方照下来——顶面最亮、左墙次之、右墙最暗且偏冷；影子往右下落。
 * 每个精灵有一张底图 base 和三张夜灯图 emit[0..2]（25% / 55% / 90% 的窗亮着），画面按作息挑一张叠上去。
 */
(function () {
  'use strict';
  const TW = 32, TH = 16, HX = 16, HY = 8;

  // ---------- 颜色 ----------
  const _hex = {};
  function C(h) {
    if (Array.isArray(h)) return h;
    if (_hex[h]) return _hex[h];
    const n = parseInt(h.slice(1), 16);
    return (_hex[h] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]);
  }
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const COOL = [38, 48, 96];
  function shade(c, f) {
    c = C(c);
    if (f === 'l') return mix(mul(c, 0.86), COOL, 0.07);
    if (f === 'r') return mix(mul(c, 0.64), COOL, 0.16);
    return c;
  }
  function hash(a, b, c, d) {
    let h = (a | 0) * 374761393 + (b | 0) * 668265263 + (c | 0) * 2147483647 + (d | 0) * 1274126177;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // ---------- 像素缓冲 ----------
  class Pix {
    constructor(w, h) { this.w = w; this.h = h; this.d = new Uint8ClampedArray(w * h * 4); }
    set(x, y, c, a) {
      x |= 0; y |= 0;
      if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) return;
      const i = (y * this.w + x) * 4, d = this.d;
      if (a == null || a >= 1) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; }
      else {
        const sa = d[i + 3] / 255, oa = a + sa * (1 - a);
        d[i] = (c[0] * a + d[i] * sa * (1 - a)) / oa; d[i + 1] = (c[1] * a + d[i + 1] * sa * (1 - a)) / oa;
        d[i + 2] = (c[2] * a + d[i + 2] * sa * (1 - a)) / oa; d[i + 3] = oa * 255;
      }
    }
    get(x, y) { const i = (y * this.w + x) * 4; return this.d[i + 3] ? [this.d[i], this.d[i + 1], this.d[i + 2]] : null; }
    alpha(x, y) { return (x < 0 || y < 0 || x >= this.w || y >= this.h) ? 0 : this.d[(y * this.w + x) * 4 + 3]; }
    clear(x, y) { if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; this.d[(y * this.w + x) * 4 + 3] = 0; }
    canvas() {
      const cv = document.createElement('canvas'); cv.width = this.w; cv.height = this.h;
      const g = cv.getContext('2d'); const im = g.createImageData(this.w, this.h); im.data.set(this.d); g.putImageData(im, 0, 0);
      return cv;
    }
    empty() { for (let i = 3; i < this.d.length; i += 4) if (this.d[i]) return false; return true; }
  }

  // ---------- 画布：一个精灵 ----------
  const FRAC = [0.25, 0.55, 0.9];
  const g0x = (v) => v;
  const SNOW = (x, y) => { const n = hash(x, y, 77, 1); return n > 0.85 ? [222, 230, 242] : n > 0.15 ? [242, 246, 250] : [250, 252, 255]; };
  class Spr {
    // W×D 格的地块，最高 Hmax 像素
    constructor(W, D, Hmax, pad) {
      pad = pad == null ? 4 : pad;
      this.W = W; this.D = D; this.pad = pad;
      this.w = Math.ceil(HX * (W + D)) + pad * 2;
      this.h = Math.ceil(HY * (W + D)) + Hmax + pad * 2;
      this.ox = Math.round(HX * D) + pad; this.oy = Hmax + pad;
      this.P = new Pix(this.w, this.h);
      this.E = [new Pix(this.w, this.h), new Pix(this.w, this.h), new Pix(this.w, this.h)];
      this.Tm = new Pix(this.w, this.h);   // 朝上的面（下雪时盖白）
      this.feats = {};
    }
    // 地块内 (dx,dy) 格、离地 z 像素的点在精灵里的坐标
    at(dx, dy, z) { return [this.ox + HX * (dx - dy), this.oy + HY * (dx + dy) - (z || 0)]; }
    px(x, y, c, a) { this.P.set(x, y, C(c), a); if (a == null || a >= 1) { this.unglow(x, y); this.Tm.clear(x, y); } }
    // 实心像素盖上去时，先擦掉它底下已经画过的灯（不然后面的灯会透过前面的墙）
    unglow(x, y) { this.E[0].clear(x, y); this.E[1].clear(x, y); this.E[2].clear(x, y); }
    put(x, y, c) { this.P.set(x, y, c); this.unglow(x, y); this.Tm.clear(x, y); }
    roof(x, y, c) { this.P.set(x, y, c); this.unglow(x, y); this.Tm.set(x, y, SNOW(x, y)); }
    glow(x, y, c, r) { // 夜灯像素：r 是这盏灯的随机数，决定在哪几张夜灯图里亮
      for (let k = 0; k < 3; k++) if (r == null || r < FRAC[k]) this.E[k].set(x, y, C(c));
    }
    // 方块：sh = {top(a,b), left(u,v,H), right(u,v,H), eTop, eLeft, eRight}
    box(dx, dy, bw, bd, bh, z, sh) {
      z = z || 0;
      const [ox, oy] = this.at(dx, dy, 0);
      const wx = Math.round(bw * HX), dyy = Math.round(bd * HX);
      const P = this.P;
      // 左墙（朝 +y，沿 x 方向展开）
      if (sh.left) for (let u = 0; u < wx; u++) {
        const x = ox - dyy + u, yb = oy + (dyy >> 1) + (u >> 1);
        for (let v = 0; v < bh; v++) {
          const c = sh.left(u, v, bh, wx);
          if (c) this.put(x, yb - z - v, c);
          if (sh.eLeft) { const e = sh.eLeft(u, v, bh, wx); if (e) this.glow(x, yb - z - v, e, e[3]); }
        }
      }
      // 右墙（朝 +x，沿 y 方向展开）
      if (sh.right) for (let u = 0; u < dyy; u++) {
        const x = ox + wx - dyy + u, yb = oy + ((wx + dyy) >> 1) - 1 - (u >> 1);
        for (let v = 0; v < bh; v++) {
          const c = sh.right(u, v, bh, dyy);
          if (c) this.put(x, yb - z - v, c);
          if (sh.eRight) { const e = sh.eRight(u, v, bh, dyy); if (e) this.glow(x, yb - z - v, e, e[3]); }
        }
      }
      // 顶面
      if (sh.top) {
        const ty = oy - z - bh;
        const x0 = ox - dyy - 1, x1 = ox + wx + 1, y0 = ty - 1, y1 = ty + ((wx + dyy) >> 1) + 1;
        const ew = bw + 0.04, ed = bd + 0.04;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const X = x - ox + 0.5, Y = y - ty + 0.5;
          const a = (X / HX + Y / HY) / 2 * (bw * HX / wx || 1), b = (Y / HY - X / HX) / 2 * (bd * HX / dyy || 1);
          if (a < -0.001 || b < -0.001 || a > ew || b > ed) continue;
          const c = sh.top(Math.min(a, bw - 1e-3), Math.min(b, bd - 1e-3), bw, bd);
          if (c) this.roof(x, y, c);
          if (sh.eTop) { const e = sh.eTop(a, b); if (e) this.glow(x, y, e, e[3]); }
        }
      }
      return this;
    }
    // 高度场（坡屋顶、煤堆、山）：hf(a,b)→高度像素（<0 表示没有），col(a,b,face,slope)→颜色
    field(dx, dy, fw, fd, z, hf, col, step) {
      step = step || 1 / 16;
      const pts = [];
      for (let a = step / 2; a < fw; a += step) for (let b = step / 2; b < fd; b += step) pts.push([a, b]);
      pts.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]));
      for (const [a, b] of pts) {
        const h = hf(a, b); if (h == null || h < 0) continue;
        const [x, y0] = this.at(dx + a, dy + b, z);
        const sx = Math.floor(x), sy = Math.floor(y0 - h);
        const hb = hf(a, b + step), ha = hf(a + step, b), hl = hf(a, b - step), hn = hf(a - step, b);
        // 坡向：朝 +y（左下，亮）还是朝 +x（右下，暗）
        const gy = ((hb == null || hb < 0 ? 0 : hb) - (hl == null || hl < 0 ? 0 : hl)) / (2 * step * HX);
        const gx = ((ha == null || ha < 0 ? 0 : ha) - (hn == null || hn < 0 ? 0 : hn)) / (2 * step * HX);
        const c = col(a, b, 't', { gx, gy, h });
        if (c) { const flatish = Math.abs(g0x(gx)) < 0.9 && Math.abs(gy) < 0.9; if (flatish) { this.roof(sx, sy, c); this.roof(sx, sy + 1, c); } else { this.put(sx, sy, c); this.put(sx, sy + 1, c); } this.put(sx, sy + 2, c); }
        // 往下补满一整列：坡面靠前面的点覆盖，边缘处露出来的就是侧面
        const edgeB = hb == null || hb < 0, edgeA = ha == null || ha < 0;
        const face = edgeA && !edgeB ? 'r' : 'l';
        const n = Math.ceil(h);
        if (edgeA || edgeB) for (let k = 1; k <= n; k++) { const cc = col(a, b, face, { gx, gy, h, k }); if (cc) this.put(sx, sy + k, cc); }
        else for (let k = 3; k <= n; k++) if (!this.P.alpha(sx, sy + k)) { if (c) this.put(sx, sy + k, c); }
      }
      return this;
    }
    line(x0, y0, x1, y1, c, a) {
      x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let e = dx + dy;
      for (;;) { this.px(x0, y0, c, a); if (x0 === x1 && y0 === y1) break; const e2 = 2 * e; if (e2 >= dy) { e += dy; x0 += sx; } if (e2 <= dx) { e += dx; y0 += sy; } }
    }
    done() {
      const a = new Uint8Array(this.w * this.h), d = this.P.d;
      for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
      this.mask = a;
      this.base = this.P.canvas();
      this.emit = this.E.map(e => e.empty() ? null : e.canvas());
      this.snow = this.Tm.empty() ? null : this.Tm.canvas();
      delete this.P; delete this.E; delete this.Tm;
      return this;
    }
  }

  // ---------- 材质 ----------
  function flat(c, opt) {
    opt = opt || {};
    const tc = C(opt.top || c);
    const edge = opt.edge !== false;
    return {
      top: (a, b, bw, bd) => {
        if (edge && (a > bw - 0.07 || b > bd - 0.07)) return mix(tc, [255, 255, 255], 0.28);
        return opt.roofTex ? opt.roofTex(a, b, tc) : tc;
      },
      left: (u, v, H) => shade(opt.wall ? opt.wall(u, v, H, 'l') : c, 'l'),
      right: (u, v, H) => shade(opt.wall ? opt.wall(u, v, H, 'r') : c, 'r'),
    };
  }
  // 普通窗格墙。o: wall, glass, frame, fh(层高), ww(窗宽), wh(窗高), bay(开间), base(底层留空), cap(顶部留空), seed, lit
  function windowsWall(o) {
    const wall = C(o.wall), glass = C(o.glass || '#5b7287'), frame = o.frame ? C(o.frame) : null;
    const fh = o.fh || 6, ww = o.ww || 3, wh = o.wh || 3, bay = o.bay || 5, base = o.base || 0, cap = o.cap == null ? 2 : o.cap;
    const lit = o.lit || ['#ffc56a', '#ffd38a', '#ffdfa6', '#f5b45c'];
    const seed = o.seed || 1;
    function cell(u, v, H) {
      if (v < base || v >= H - cap) return null;
      const vv = v - base, fl = Math.floor(vv / fh), fv = vv % fh, bu = u % bay, col = Math.floor(u / bay);
      const inWin = fv >= 1 && fv < 1 + wh && bu >= 1 && bu < 1 + ww;
      return { fl, col, inWin, fv, bu };
    }
    return {
      fn: (u, v, H, f, W) => {
        const k = cell(u, v, H);
        if (k && k.inWin) {
          const r = hash(seed, f === 'l' ? 1 : 2, k.col, k.fl);
          let g = mix(glass, [190, 220, 235], (k.fv === 1 ? 0.25 : 0) + (r > 0.85 ? 0.15 : 0));
          return shade(g, f);
        }
        if (frame && k && (k.bu === 0 || k.fv === 0)) return shade(frame, f);
        return shade(o.wallFn ? o.wallFn(u, v, H, f) : wall, f);
      },
      emit: (u, v, H, f) => {
        const k = cell(u, v, H);
        if (!k || !k.inWin) return null;
        const r = hash(seed, f === 'l' ? 1 : 2, k.col, k.fl);
        const c = C(lit[Math.floor(hash(seed + 7, k.col, k.fl, 3) * lit.length)]);
        return [c[0], c[1], c[2], r];
      },
    };
  }
  function walls(win) {
    return {
      left: (u, v, H, W) => win.fn(u, v, H, 'l', W), right: (u, v, H, W) => win.fn(u, v, H, 'r', W),
      eLeft: (u, v, H) => win.emit(u, v, H, 'l'), eRight: (u, v, H) => win.emit(u, v, H, 'r'),
    };
  }
  function roofFlat(c, opt) {
    const tc = C(c);
    opt = opt || {};
    return (a, b, bw, bd) => {
      if (a > bw - 0.08 || b > bd - 0.08) return mix(tc, [255, 255, 255], 0.3);
      if (a < 0.1 || b < 0.1) return mul(tc, 0.85);
      if (opt.grid && ((Math.floor(a * 4) + Math.floor(b * 4)) % 2)) return mul(tc, 0.96);
      return tc;
    };
  }
  // 玻璃幕墙：竖梃 + 层线 + 斜向天光反射
  function curtain(o) {
    const g0 = C(o.glass), g1 = C(o.glassTop || o.glass), mull = C(o.mullion || '#c9d4dc'), seed = o.seed || 3;
    const fh = o.fh || 5, bay = o.bay || 4, refl = C(o.refl || '#bfe6f2');
    const lit = o.lit || ['#ffc978', '#ffdb98', '#a9cdf5'];
    return {
      fn: (u, v, H, f) => {
        if (o.band && v % (fh * o.band) === 0) return shade(o.bandColor || mull, f);
        if (u % bay === 0) return shade(mull, f);
        if (v % fh === 0) return shade(mix(mull, g0, 0.5), f);
        let g = mix(g0, g1, v / H);
        const s = (u * 2 + v + seed * 13) % (o.reflPeriod || 41);
        if (s < (f === 'l' ? 5 : 3)) g = mix(g, refl, f === 'l' ? 0.45 : 0.25);
        return shade(g, f);
      },
      emit: (u, v, H, f) => {
        if (u % bay === 0 || v % fh === 0) return null;
        const r = hash(seed, f === 'l' ? 1 : 2, Math.floor(u / bay), Math.floor(v / fh));
        const c = C(lit[Math.floor(hash(seed, 9, Math.floor(u / bay), Math.floor(v / fh)) * lit.length)]);
        return [c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, r];
      },
    };
  }
  function always(c) { c = C(c); return [c[0], c[1], c[2], 0]; }

  // ---------- 小部件 ----------
  function antenna(S, x, y, h, c, beacon) {
    for (let k = 0; k < h; k++) S.px(x, y - k, c);
    if (beacon) { S.px(x, y - h, '#ff4a3d'); S.glow(x, y - h, '#ff6b5c', 0); }
  }
  function waterTank(S, dx, dy, z) {
    S.box(dx, dy, 0.35, 0.35, 5, z, flat('#9aa3a8'));
    S.box(dx + 0.05, dy + 0.05, 0.25, 0.25, 2, z + 5, flat('#7c868c'));
  }
  function acUnits(S, dx, dy, z, n, seed) {
    const r = rng(seed);
    for (let i = 0; i < n; i++) S.box(dx + r() * 0.8, dy + r() * 0.8, 0.22, 0.18, 3, z, flat('#c8cdd0'));
  }
  function solar(S, dx, dy, w, d, z) {
    S.box(dx, dy, w, d, 1, z, { top: (a, b) => (Math.floor(a * 8) % 2 === 0 || Math.floor(b * 8) % 3 === 0) ? C('#41577a') : C('#2b3d5e'), left: () => shade('#55627a', 'l'), right: () => shade('#55627a', 'r') });
  }
  // 坡屋顶：axis 'x' 屋脊沿 x
  function gable(S, dx, dy, w, d, z, h, roof, end, axis) {
    const rc = C(roof), ec = C(end || roof);
    S.field(dx, dy, w, d, z, (a, b) => {
      if (a < 0 || b < 0 || a >= w || b >= d) return -1;
      const t = axis === 'x' ? 1 - Math.abs(b - d / 2) / (d / 2) : 1 - Math.abs(a - w / 2) / (w / 2);
      return Math.max(0, t) * h;
    }, (a, b, f, g) => {
      if (f !== 't') {
        const endFace = axis === 'x' ? f === 'r' : f === 'l';
        if (endFace) return shade(ec, f);
        return shade(mul(rc, 0.8), f);
      }
      const facing = axis === 'x' ? (b > d / 2 ? 'l' : 'n') : (a > w / 2 ? 'r' : 'n');
      let c = facing === 'l' ? mix(rc, [255, 255, 255], 0.08) : facing === 'r' ? shade(rc, 'r') : mul(rc, 0.92);
      const ridge = axis === 'x' ? Math.abs(b - d / 2) < 0.06 : Math.abs(a - w / 2) < 0.06;
      if (ridge) c = mix(c, [255, 255, 255], 0.25);
      const tile = axis === 'x' ? Math.floor(a * 10) % 2 : Math.floor(b * 10) % 2;
      return tile ? mul(c, 0.94) : c;
    });
  }
  function cylinder(S, cx, cy, r, z, h, c, capC) {
    const cc = C(c);
    S.field(cx - r, cy - r, r * 2, r * 2, z, (a, b) => ((a - r) ** 2 + (b - r) ** 2 <= r * r ? h : -1), (a, b, f) => {
      if (f === 't') return capC ? C(capC) : mix(cc, [255, 255, 255], 0.15);
      const ang = Math.atan2(b - r, a - r); // 朝左下亮
      const lum = 0.62 + 0.38 * Math.max(0, Math.cos(ang - 2.0));
      return mix(mul(cc, lum), COOL, 0.08 * (1 - lum));
    }, 1 / 20);
  }
  function chimney(S, dx, dy, z, h, c, stripes) {
    S.box(dx, dy, 0.3, 0.3, h, z, {
      top: () => C('#3a3a3a'),
      left: (u, v) => shade(stripes && Math.floor(v / 6) % 2 && v > h - 14 ? '#c24a3a' : c, 'l'),
      right: (u, v) => shade(stripes && Math.floor(v / 6) % 2 && v > h - 14 ? '#c24a3a' : c, 'r'),
    });
    const [x, y] = S.at(dx + 0.15, dy + 0.15, z + h);
    (S.feats.smoke = S.feats.smoke || []).push([x, y]);
  }
  function signLight(S, x, y, w, c) { for (let i = 0; i < w; i++) { S.px(x + i, y + (i >> 1), c); S.glow(x + i, y + (i >> 1), c, 0); } }

  // ---------- 楼型 ----------
  const BUILDERS = {};

  BUILDERS['tower-ai'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 190, S = new Spr(W, D, H + 30);
    const seed = o.seed;
    // 裙楼
    const podium = curtain({ glass: '#2f3d5c', glassTop: '#47648a', mullion: '#8fa4bf', fh: 9, bay: 6, seed });
    S.box(0, 0, W, D, 18, 0, { top: roofFlat('#59647a'), ...walls(podium) });
    for (let u = 0; u < W * 16; u += 2) { const [x, y] = S.at(u / 16, D, 3); S.px(x, y, '#7ff6ff'); S.glow(x, y, '#7ff6ff', 0); }
    // 主楼：深色玻璃，转角两条青色灯带
    const sw = W - 1, sd = D - 1, h1 = Math.round(H * 0.62);
    const glassA = curtain({ glass: '#1f2944', glassTop: '#3d5684', mullion: '#33416a', fh: 5, bay: 4, seed, refl: '#8fc6ff', lit: ['#78bfee', '#9ed3f6', '#ffcf86'] });
    const edgeStrip = (fn) => (u, v, Hh, Wd) => (u < 2 || u >= Wd - 2) ? shade('#62f2ff', 'l') : fn(u, v, Hh);
    const wa = walls(glassA);
    S.box(0.5, 0.5, sw, sd, h1, 18, {
      top: roofFlat('#2a3350'),
      left: edgeStrip((u, v, Hh) => glassA.fn(u, v, Hh, 'l')), right: (u, v, Hh, Wd) => (u >= Wd - 2 || u < 2) ? shade('#62f2ff', 'r') : glassA.fn(u, v, Hh, 'r'),
      eLeft: (u, v, Hh, Wd) => (u < 2 || u >= Wd - 2) ? always('#7ff6ff') : wa.eLeft(u, v, Hh),
      eRight: (u, v, Hh, Wd) => (u < 2 || u >= Wd - 2) ? always('#7ff6ff') : wa.eRight(u, v, Hh),
    });
    // 中段紫色光环
    const ringZ = 18 + h1;
    S.box(0.35, 0.35, sw + 0.3, sd + 0.3, 4, ringZ, {
      top: () => C('#c7a6ff'), left: () => shade('#a77bff', 'l'), right: () => shade('#a77bff', 'r'),
      eLeft: () => always('#b48cf0'), eRight: () => always('#9c78e0'),
    });
    // 上段收分
    const h2 = H - h1 - 26;
    S.box(0.9, 0.9, sw - 0.8, sd - 0.8, h2, ringZ + 4, { top: roofFlat('#2a3350'), ...walls(curtain({ glass: '#232f50', glassTop: '#5576aa', mullion: '#3a4a78', fh: 5, bay: 4, seed: seed + 1, refl: '#9fd2ff', lit: ['#78bfee', '#9ed3f6'] })) });
    // 顶冠：发光的立方 + 天线
    const cz = ringZ + 4 + h2;
    S.box(1.25, 1.25, sw - 1.5, sd - 1.5, 8, cz, {
      top: () => C('#7ff6ff'), left: (u, v) => shade(v % 3 ? '#3fd9ef' : '#bff8ff', 'l'), right: (u, v) => shade(v % 3 ? '#3fd9ef' : '#bff8ff', 'r'),
      eLeft: (u, v) => v % 3 ? always('#3fc8e0') : always('#9ff0ff'), eRight: (u, v) => v % 3 ? always('#2fa8c8') : always('#7fd8f0'),
    });
    const [ax, ay] = S.at(W / 2, D / 2, cz + 8);
    antenna(S, ax, ay, 18, '#c9d2e0', true);
    S.feats.crown = [ax, ay - 18];
    S.feats.label = [ax, ay - 24];
    S.feats.ring = { z: ringZ, cx: S.at(W / 2, D / 2, 0) };
    return S;
  };

  BUILDERS['tower-bank'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 128, S = new Spr(W, D, H + 20), seed = o.seed;
    const stone = '#d8ccb2';
    // 柱廊裙楼
    S.box(0, 0, W, D, 22, 0, {
      top: roofFlat('#b9ad94'),
      left: (u, v) => shade(v > 18 ? '#e6dcc4' : (u % 6 < 2 ? '#efe6d0' : '#6d6252'), 'l'),
      right: (u, v) => shade(v > 18 ? '#e6dcc4' : (u % 6 < 2 ? '#efe6d0' : '#6d6252'), 'r'),
      eLeft: (u, v) => (v <= 18 && u % 6 >= 2 && v > 2) ? [255, 214, 140, 0.4] : null,
    });
    const win = windowsWall({ wall: stone, glass: '#4a5d70', fh: 6, ww: 2, wh: 4, bay: 4, seed, cap: 3, lit: ['#ffe0a0', '#fff0c8'] });
    S.box(0.4, 0.4, W - 0.8, D - 0.8, H - 34, 22, { top: roofFlat('#b9ad94'), ...walls(win) });
    // 金色冠
    S.box(0.3, 0.3, W - 0.6, D - 0.6, 4, H - 12, { top: () => C('#f0c45a'), left: () => shade('#e0b04a', 'l'), right: () => shade('#e0b04a', 'r'), eLeft: () => always('#ffd27a'), eRight: () => always('#e8b860') });
    S.box(0.9, 0.9, W - 1.8, D - 1.8, 8, H - 8, flat('#cfc3a8'));
    const [fx, fy] = S.at(W / 2, D / 2, H);
    antenna(S, fx, fy, 12, '#ddd', false);
    for (let i = 1; i <= 4; i++) S.px(fx + i, fy - 12 + (i > 2 ? 1 : 0), '#c0392b'), S.px(fx + i, fy - 11 + (i > 2 ? 1 : 0), '#c0392b');
    S.feats.label = [fx, fy - 18];
    return S;
  };

  BUILDERS['tower-tech'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 150, S = new Spr(W, D, H + 20), seed = o.seed;
    const cw = curtain({ glass: '#3d7fa6', glassTop: '#7cc0dc', mullion: '#eef3f5', fh: 5, bay: 5, seed, band: 4, bandColor: '#f4f7f8', refl: '#d6f3ff' });
    S.box(0, 0, W, D, 14, 0, { top: roofFlat('#d9e0e4'), ...walls(curtain({ glass: '#2a4a63', mullion: '#e6ecef', fh: 14, bay: 7, seed })) });
    S.box(0.3, 0.3, W - 0.6, D - 0.6, H - 30, 14, { top: roofFlat('#dde4e8'), ...walls(cw) });
    S.box(0.3, 0.3, W - 0.6, D - 0.6, 3, H - 16, { top: () => C('#57c7ff'), left: () => shade('#3fb3f0', 'l'), right: () => shade('#3fb3f0', 'r'), eLeft: () => always('#6fd2ff'), eRight: () => always('#49b8f0'), eTop: () => always('#9fe3ff') });
    solar(S, 0.6, 0.6, W - 1.2, D - 1.2, H - 13);
    const [x, y] = S.at(W / 2, D / 2, H - 12);
    antenna(S, x, y, 10, '#c8d0d6', true);
    S.feats.label = [x, y - 16];
    return S;
  };

  BUILDERS['tower-fund'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 112, S = new Spr(W, D, H + 24), seed = o.seed;
    const cw = curtain({ glass: '#3a3328', glassTop: '#6e5c40', mullion: '#c9a65a', fh: 6, bay: 5, seed, refl: '#e8d3a0', lit: ['#ffd27a', '#ffe2a8'] });
    S.box(0, 0, W, D, H - 26, 0, { top: roofFlat('#4a4032'), ...walls(cw) });
    S.box(0.35, 0.35, W - 0.7, D - 0.7, 12, H - 26, { top: roofFlat('#4a4032'), ...walls(cw) });
    S.box(0.75, 0.75, W - 1.5, D - 1.5, 10, H - 14, { top: () => C('#f1cf72'), left: () => shade('#d8b45a', 'l'), right: () => shade('#d8b45a', 'r'), eLeft: () => always('#ffd27a'), eRight: () => always('#d9a94e') });
    const [x, y] = S.at(W / 2, D / 2, H - 4);
    antenna(S, x, y, 8, '#e8d39a', true);
    S.feats.label = [x, y - 12];
    return S;
  };

  BUILDERS['exchange'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 70), seed = o.seed;
    // 台阶
    S.box(0, 0, W, D, 3, 0, flat('#e6dfd0'));
    // 主体：白色石材 + 玻璃中庭
    const body = (u, v, H, f) => {
      if (v < 4) return shade('#efe9dc', f);
      if (v < 22 && u % 8 < 2) return shade('#f5f1e8', f);
      if (v < 22) return shade(mix(C('#3e5a74'), C('#9cc6dc'), (u % 8) / 10 + (v > 18 ? 0.2 : 0)), f);
      return shade('#e9e2d2', f);
    };
    S.box(0.2, 0.2, W - 0.4, D - 0.4, 40, 3, {
      top: roofFlat('#cfc6b4', { grid: true }), left: (u, v, H) => body(u, v, H, 'l'), right: (u, v, H) => body(u, v, H, 'r'),
      eLeft: (u, v) => (v >= 4 && v < 22 && u % 8 >= 2) ? [255, 226, 168, hash(seed, u >> 3, 1, 1)] : null,
      eRight: (u, v) => (v >= 4 && v < 22 && u % 8 >= 2) ? [255, 226, 168, hash(seed, u >> 3, 2, 1)] : null,
    });
    // 屋顶上的大屏框
    S.box(0.6, 0.6, W - 1.2, 0.5, 2, 43, flat('#2b2f36'));
    // 左墙上方 22..38 留给 LED 大屏（画面每帧画）
    const [lx, ly] = S.at(0.2, D - 0.2, 0);
    S.feats.led = { x0: lx + 6, yb0: ly + 3 + 3, w: Math.round((W - 0.4) * 16) - 12, v0: 25, v1: 40, face: 'l' };
    // 旗杆
    for (let i = 0; i < 3; i++) { const [x, y] = S.at(1 + i * 1.6, D + 0.4, 0); antenna(S, x, y, 22, '#d9d9d9', false); for (let k = 1; k < 5; k++) S.px(x + k, y - 22 + 1, ['#c0392b', '#e0b04a', '#3a7bd5'][i]), S.px(x + k, y - 21 + 1, ['#c0392b', '#e0b04a', '#3a7bd5'][i]); }
    const [x, y] = S.at(W / 2, D / 2, 46);
    S.feats.label = [x, y - 8];
    return S;
  };

  BUILDERS['media'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 66, S = new Spr(W, D, H + 30), seed = o.seed;
    const win = windowsWall({ wall: '#e9e4dc', glass: '#3b4f63', fh: 6, ww: 4, wh: 3, bay: 6, seed, base: 8 });
    S.box(0, 0, W, D, H, 0, {
      top: roofFlat('#bdb6aa'),
      left: (u, v, Hh) => v < 8 ? shade(u % 10 < 7 ? '#2f3e4f' : '#c0392b', 'l') : (v > Hh - 8 && v < Hh - 3 ? shade('#c0392b', 'l') : win.fn(u, v, Hh, 'l')),
      right: (u, v, Hh) => v < 8 ? shade('#2f3e4f', 'r') : (v > Hh - 8 && v < Hh - 3 ? shade('#c0392b', 'r') : win.fn(u, v, Hh, 'r')),
      eLeft: (u, v, Hh) => v < 8 ? (u % 10 < 7 ? [255, 236, 200, 0.2] : null) : win.emit(u, v, Hh, 'l'), eRight: (u, v, Hh) => win.emit(u, v, Hh, 'r'),
    });
    // 卫星锅
    for (let i = 0; i < 3; i++) {
      const [x, y] = S.at(0.8 + i * 1.1, 0.8, H);
      for (let k = -3; k <= 3; k++) { S.px(x + k, y - 4 - Math.round(Math.abs(k) * 0.6), '#f0f0ea'); S.px(x + k, y - 3 - Math.round(Math.abs(k) * 0.6), '#c9c9c0'); }
      S.px(x, y - 2, '#888'); S.px(x, y - 1, '#888');
    }
    const [mx, my] = S.at(W - 0.8, D - 0.8, H);
    for (let k = 0; k < 26; k++) { S.px(mx, my - k, k % 4 ? '#c94a3a' : '#eee'); if (k % 6 === 0) { S.px(mx - 1, my - k, '#bbb'); S.px(mx + 1, my - k, '#bbb'); } }
    S.px(mx, my - 26, '#ff4a3d'); S.glow(mx, my - 26, '#ff6b5c', 0);
    S.feats.label = [mx, my - 32];
    return S;
  };

  BUILDERS['office'] = (o) => {
    const W = o.W, D = o.D, H = o.H || 70, S = new Spr(W, D, H + 12), seed = o.seed;
    const win = windowsWall({ wall: '#cfc8bb', glass: '#46607a', fh: 6, ww: 6, wh: 3, bay: 8, seed, base: 6 });
    S.box(0, 0, W, D, H, 0, { top: roofFlat('#a9a294'), ...walls(win) });
    acUnits(S, 0.4, 0.4, H, 4, seed);
    const [x, y] = S.at(W / 2, D / 2, H);
    S.feats.label = [x, y - 8];
    return S;
  };

  // ---------- 工业 ----------
  function sawtooth(S, dx, dy, w, d, z, n, c, glass) {
    const tw = w / n, cc = C(c), gc = C(glass || '#8fb8cc');
    S.field(dx, dy, w, d, z, (a, b) => {
      if (a < 0 || b < 0 || a >= w || b >= d) return -1;
      const t = (a % tw) / tw; return 10 * t;
    }, (a, b, f, g) => {
      const t = (a % tw) / tw;
      if (f === 't') return t > 0.92 ? shade(gc, 'r') : mix(cc, [255, 255, 255], 0.05 + 0.06 * (Math.floor(b * 8) % 2));
      return shade(cc, f);
    });
  }

  BUILDERS['factory-battery'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 70), seed = o.seed, off = o.stopped;
    const wallC = off ? '#7f8a96' : '#5a7bb5';
    const corr = (u, v, Hh, f) => shade(mix(C(wallC), [255, 255, 255], (u % 3 === 0 ? 0.08 : 0)), f);
    S.box(0, 1, W - 2, D - 1, 26, 0, {
      top: () => C('#9aa3ad'),
      left: (u, v, Hh) => (v > 8 && v < 14 && u % 10 < 7) ? shade(off ? '#3f454c' : '#9ec4dc', 'l') : corr(u, v, Hh, 'l'),
      right: (u, v, Hh) => corr(u, v, Hh, 'r'),
      eLeft: (u, v) => (!off && v > 8 && v < 14 && u % 10 < 7) ? [255, 236, 190, hash(seed, u / 10 | 0, 1, 1)] : null,
    });
    sawtooth(S, 0, 1, W - 2, D - 1, 26, 5, off ? '#8b939b' : '#a8b3bf');
    if (!off) solar(S, 0.5, 1.4, 2, 2, 36);
    // 办公小楼
    const win = windowsWall({ wall: off ? '#a3a8ad' : '#e4e7ea', glass: off ? '#4a4f55' : '#42617d', fh: 6, ww: 4, wh: 3, bay: 6, seed });
    S.box(W - 2, 2, 2, 3, 30, 0, { top: roofFlat('#b4b9be'), ...walls(win) });
    // 储罐、烟囱
    cylinder(S, W - 1, D - 1.2, 0.7, 0, 18, off ? '#9aa0a6' : '#dfe6ec', off ? '#8a9096' : '#f1f5f8');
    chimney(S, W - 1.7, 0.4, 0, 46, off ? '#8c8c8c' : '#b9b9b9', !off);
    const [x, y] = S.at(W / 2, D / 2, 40);
    S.feats.label = [x, y - 4];
    return S;
  };

  BUILDERS['factory-pharma'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 70), seed = o.seed, off = o.stopped;
    const white = off ? '#b3b6b5' : '#f1f3f1';
    const body = (u, v, Hh, f) => {
      if (v > Hh - 7 && v < Hh - 3) return shade(off ? '#7c9a96' : '#3fb3a3', f);
      if (v > 6 && v < 11 && u % 7 < 5) return shade(off ? '#5c6464' : '#7fb1c4', f);
      if (v > 15 && v < 19 && u % 7 < 5) return shade(off ? '#5c6464' : '#7fb1c4', f);
      return shade(white, f);
    };
    const em = (u, v) => (!off && ((v > 6 && v < 11) || (v > 15 && v < 19)) && u % 7 < 5) ? [220, 245, 255, hash(seed, u / 7 | 0, v > 12 ? 2 : 1, 3)] : null;
    S.box(0, 0, W - 2.5, D - 3, 26, 0, { top: roofFlat('#d5dad8'), left: (u, v, Hh) => body(u, v, Hh, 'l'), right: (u, v, Hh) => body(u, v, Hh, 'r'), eLeft: em, eRight: em });
    S.box(0.5, D - 3, W - 4, 3, 18, 0, { top: roofFlat('#d5dad8'), left: (u, v, Hh) => body(u, v, Hh, 'l'), right: (u, v, Hh) => body(u, v, Hh, 'r'), eLeft: em, eRight: em });
    // 屋顶空调机组
    for (let i = 0; i < 3; i++) S.box(1 + i * 1.6, 0.8, 0.9, 0.7, 4, 26, flat('#c4cbcc'));
    // 储罐组
    for (let i = 0; i < 3; i++) cylinder(S, W - 1.6 + (i % 2) * 0.9, 1 + i * 1.6, 0.55, 0, 22 + (i % 2) * 4, off ? '#a5aaab' : '#d4dde2', '#eef3f6');
    chimney(S, W - 1, D - 1.4, 0, 30, off ? '#999' : '#e6e6e6', false);
    // 红十字标
    if (!off) { const [x, y] = S.at(W - 2.5, D - 0.5, 14); for (let k = -2; k <= 2; k++) { S.px(x + k + 3, y - 4 + ((k + 3) >> 1), '#2fb39f'); S.px(x + 3, y - 4 + k + 1, '#2fb39f'); S.glow(x + 3, y - 4 + k + 1, '#4ff0d4', 0); } }
    const [x, y] = S.at(W / 2, D / 2, 34);
    S.feats.label = [x, y - 4];
    return S;
  };

  BUILDERS['fab'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 60), seed = o.seed;
    const body = (u, v, Hh, f) => {
      if (v < 3) return shade('#c9ced2', f);
      if (v > 10 && v < 13) return shade('#3fa0e0', f);
      return shade(u % 16 === 0 ? '#dfe4e8' : '#f0f3f5', f);
    };
    S.box(0, 0, W, D - 2, 22, 0, { top: roofFlat('#d4dadf', { grid: true }), left: (u, v, H) => body(u, v, H, 'l'), right: (u, v, H) => body(u, v, H, 'r'), eLeft: (u, v) => v > 10 && v < 13 ? always('#5fc0ff') : null, eRight: (u, v) => v > 10 && v < 13 ? always('#4aa8e8') : null });
    // 风管、排气筒
    for (let i = 0; i < 4; i++) { S.box(0.8 + i * 1.8, 1, 1.2, 0.4, 5, 22, flat('#b8c0c6')); }
    for (let i = 0; i < 3; i++) chimney(S, 1.5 + i * 2.2, D - 3.2, 22, 12, '#d0d5d8', false);
    // 玻璃门厅
    S.box(1, D - 2, 3, 1.6, 14, 0, { top: roofFlat('#cfd6db'), ...walls(curtain({ glass: '#2e5a7a', glassTop: '#6fb2d6', mullion: '#e8edf0', fh: 7, bay: 6, seed })) });
    const [x, y] = S.at(W / 2, D / 2 - 1, 30);
    S.feats.label = [x, y - 4];
    return S;
  };

  BUILDERS['lab'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 50), seed = o.seed, off = o.stopped;
    const win = windowsWall({ wall: off ? '#a9aba6' : '#e8e6dc', glass: off ? '#555b5f' : '#4d6f86', fh: 7, ww: 5, wh: 4, bay: 7, seed });
    S.box(0, 0, W - 2, D, 24, 0, { top: roofFlat('#b9b7ad'), ...walls(win) });
    // 温室
    S.box(W - 2, 0.5, 2, D - 1, 10, 0, { top: (a, b) => (Math.floor(a * 6) % 2 ? C(off ? '#7f8a88' : '#b6e0d8') : C(off ? '#6c7472' : '#9ccfc5')), left: (u, v) => shade(u % 4 ? (off ? '#6f7876' : '#a8d8cf') : '#e8eeee', 'l'), right: (u, v) => shade(u % 4 ? (off ? '#6f7876' : '#a8d8cf') : '#e8eeee', 'r') });
    // 圆顶
    S.field(0.6, 0.6, 1.6, 1.6, 24, (a, b) => { const r2 = (a - 0.8) ** 2 + (b - 0.8) ** 2; return r2 <= 0.64 ? Math.sqrt(0.64 - r2) * 14 : -1; }, (a, b, f, g) => shade(mix(C(off ? '#8d9294' : '#dfe6ea'), [255, 255, 255], Math.max(0, g.gy) * 0.3), f === 't' ? (g.gx > 0.3 ? 'r' : 't') : f), 1 / 24);
    const [x, y] = S.at(W / 2, D / 2, 30);
    S.feats.label = [x, y - 4];
    return S;
  };

  BUILDERS['hydro'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 60), seed = o.seed;
    const win = (u, v, H, f) => (v > 6 && v < 22 && u % 9 > 2 && u % 9 < 7) ? shade('#5b7d94', f) : shade(v < 4 ? '#9a9a90' : '#d9d6c8', f);
    S.box(0, 0.5, W - 1, D - 1, 28, 0, { top: roofFlat('#a8a59a'), left: (u, v, H) => win(u, v, H, 'l'), right: (u, v, H) => win(u, v, H, 'r'),
      eLeft: (u, v) => (v > 6 && v < 22 && u % 9 > 2 && u % 9 < 7) ? [255, 230, 170, 0.3] : null });
    gable(S, 0, 0.5, W - 1, D - 1, 28, 8, '#5f7f73', '#d0ccbc', 'x');
    // 压力钢管（从大坝方向接进来）
    for (let i = 0; i < 2; i++) S.box(W - 1, 0.8 + i * 1.2, 1, 0.45, 8, 0, flat('#4f5c66'));
    // 变压器
    for (let i = 0; i < 3; i++) S.box(0.3 + i * 1.2, D - 0.6, 0.6, 0.5, 6, 0, flat('#7a8a7a'));
    const [x, y] = S.at(W / 2, D / 2, 40);
    S.feats.label = [x, y - 4];
    S.feats.power = S.at(W - 1, D / 2, 30);
    return S;
  };

  BUILDERS['dam'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 40), seed = o.seed;
    S.box(0, 0, W, D, 22, 0, {
      top: (a, b) => b > D * 0.4 && b < D * 0.6 ? C('#e7d27a') : C('#bdbab0'),
      left: (u, v) => shade((u % 12 < 6 && v < 16) ? mix(C('#a8d8ec'), [255, 255, 255], ((v + u) % 4) / 6) : '#c9c6bc', 'l'),
      right: (u, v) => shade('#b8b5aa', 'r'),
    });
    S.feats.spill = true;
    return S;
  };

  BUILDERS['mine'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 80), seed = o.seed;
    // 煤堆
    const pile = (cx, cy, r, h) => S.field(cx - r, cy - r, 2 * r, 2 * r, 0, (a, b) => { const d = Math.hypot(a - r, b - r); return d < r ? (1 - d / r) * h : -1; }, (a, b, f, g) => {
      const n = hash(seed, a * 40 | 0, b * 40 | 0, 1);
      let c = mix(C('#2b2a2c'), C('#4a4950'), n * 0.6);
      if (g.gy > 0.2) c = mix(c, [120, 120, 130], 0.15); if (g.gx > 0.2) c = mul(c, 0.75);
      return c;
    }, 1 / 20);
    pile(1.4, D - 1.5, 1.3, 16); pile(3.4, D - 1.2, 1.0, 11);
    // 绞车房
    S.box(0.3, 0.6, 2.4, 2, 20, 0, { top: roofFlat('#6b5f55'), left: (u, v) => shade(v > 8 && v < 13 && u % 8 < 4 ? '#4a5866' : '#a35a43', 'l'), right: (u, v) => shade('#a35a43', 'r') });
    gable(S, 0.3, 0.6, 2.4, 2, 20, 6, '#55606a', '#a35a43', 'x');
    // 井架（红色钢架）
    const [bx, by] = S.at(3.6, 1.6, 0);
    const hh = 52;
    for (let k = 0; k < hh; k++) {
      const s = Math.round((1 - k / hh) * 6) + 2;
      S.px(bx - s, by - k, '#b0453a'); S.px(bx + s, by - k, '#8e3a30');
      if (k % 8 === 0) for (let i = -s; i <= s; i++) S.px(bx + i, by - k, '#c2564a');
      if (k % 8 === 4) { S.px(bx - s + ((k >> 1) % 3), by - k, '#a24036'); }
    }
    // 天轮
    for (let a = 0; a < 6.28; a += 0.3) S.px(bx + Math.round(Math.cos(a) * 3), by - hh - 2 + Math.round(Math.sin(a) * 3), '#d0d0d0');
    S.glow(bx, by - hh - 6, '#ff6b5c', 0); S.px(bx, by - hh - 6, '#ff4a3d');
    // 皮带廊
    for (let i = 0; i < 26; i++) { const [x, y] = S.at(2.6 + i * 0.06, D - 3 + i * 0.05, 14 - i * 0.5); S.px(x, y, '#6e6a62'); S.px(x, y + 1, '#45423d'); }
    // 矿车
    for (let i = 0; i < 3; i++) S.box(0.4 + i * 0.7, D - 0.6, 0.5, 0.35, 4, 0, flat('#5d5148', { top: '#262427' }));
    S.feats.label = [bx, by - hh - 12];
    S.feats.smoke = [[bx - 18, by - 30]];
    return S;
  };

  BUILDERS['distillery'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 60), seed = o.seed;
    const brick = (u, v, H, f) => {
      const row = v >> 1, off = (row % 2) * 2;
      const mortar = v % 2 === 0 || (u + off) % 5 === 0;
      if (v > 6 && v < 13 && u % 10 > 3 && u % 10 < 8) return shade('#3b3330', f);
      return shade(mortar ? '#c9a58c' : mix(C('#a5523b'), C('#8a4430'), hash(seed, u / 5 | 0, row, 0)), f);
    };
    const em = (u, v) => (v > 6 && v < 13 && u % 10 > 3 && u % 10 < 8) ? [255, 196, 120, hash(seed, u / 10 | 0, 2, 2)] : null;
    for (let i = 0; i < 2; i++) {
      S.box(0, i * 4, W - 1, 3.2, 18, 0, { top: roofFlat('#5a4a40'), left: (u, v, H) => brick(u, v, H, 'l'), right: (u, v, H) => brick(u, v, H, 'r'), eLeft: em });
      gable(S, 0, i * 4, W - 1, 3.2, 18, 9, '#4f4a52', '#9a4a36', 'x');
    }
    chimney(S, W - 0.8, 3.4, 0, 44, '#8a4430', false);
    // 门口酒坛
    const r = rng(seed);
    for (let i = 0; i < 10; i++) { const [x, y] = S.at(0.3 + (i % 5) * 0.8, D - 0.3 - (i / 5 | 0) * 0.4, 0); jar(S, x, y, r() < 0.5); }
    const [x, y] = S.at(W / 2, D / 2, 30);
    S.feats.label = [x, y - 4];
    return S;
  };
  function jar(S, x, y, red) {
    const c = red ? '#7a3b28' : '#5b4430';
    S.px(x - 1, y - 1, c); S.px(x, y - 1, c); S.px(x + 1, y - 1, '#3a2a1c');
    S.px(x - 1, y - 2, mix(C(c), [255, 255, 255], 0.2)); S.px(x, y - 2, c); S.px(x + 1, y - 2, '#3a2a1c');
    S.px(x, y - 3, red ? '#c0392b' : '#d8c9a0');
  }
  BUILDERS['jar-yard'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 30), seed = o.seed, r = rng(seed);
    S.box(0, 0, W, D, 1, 0, { top: (a, b) => (Math.floor(a * 2) + Math.floor(b * 2)) % 2 ? C('#b9ad96') : C('#ab9f88'), left: () => shade('#8a806d', 'l'), right: () => shade('#8a806d', 'r') });
    for (let gy = 0.4; gy < D - 0.2; gy += 0.42) for (let gx = 0.3; gx < W - 1.4; gx += 0.36) { const [x, y] = S.at(gx, gy, 1); jar(S, x, y, r() < 0.3); }
    // 竹棚
    S.box(W - 1.3, 0.5, 1.1, D - 1, 1, 12, { top: (a, b) => Math.floor(b * 6) % 2 ? C('#c9b26e') : C('#b39a58'), left: () => shade('#9c8650', 'l'), right: () => shade('#9c8650', 'r') });
    for (let i = 0; i < 4; i++) { const [x, y] = S.at(W - 1.25 + (i % 2), 0.55 + (i >> 1) * (D - 1.1), 0); for (let k = 0; k < 12; k++) S.px(x, y - k, '#7c6a3e'); }
    return S;
  };

  BUILDERS['depot'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 50), seed = o.seed, r = rng(seed);
    S.box(0, 0, W, D, 1, 0, { top: (a, b) => mix(C('#b7ad99'), C('#a39985'), hash(seed, a * 4 | 0, b * 4 | 0, 0) * 0.6), left: () => shade('#8f8673', 'l'), right: () => shade('#8f8673', 'r') });
    // 集装箱办公室
    const stripe = (u, v, H, f, c) => shade(u % 3 === 0 ? mul(C(c), 0.85) : c, f);
    S.box(0.4, 0.4, 2.4, 1, 9, 1, { top: () => C('#e9e4da'), left: (u, v, H) => (v > 3 && v < 7 && u % 8 > 2 && u % 8 < 6) ? shade('#4a6a80', 'l') : stripe(u, v, H, 'l', '#f2a33a'), right: (u, v, H) => stripe(u, v, H, 'r', '#f2a33a'),
      eLeft: (u, v) => (v > 3 && v < 7 && u % 8 > 2 && u % 8 < 6) ? [255, 230, 170, 0.3] : null });
    S.box(0.4, 0.4, 2.4, 1, 9, 10, { top: () => C('#e9e4da'), left: (u, v, H) => stripe(u, v, H, 'l', '#3f7fbf'), right: (u, v, H) => stripe(u, v, H, 'r', '#3f7fbf') });
    // 钢梁堆
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) S.box(3.5 + i * 0.25, 0.8 + j * 0.05, 0.18, 2.6, 2, 1 + j * 2, flat('#8a8f96'));
    // 砂堆
    S.field(5.2, 4.5, 2.4, 2.4, 1, (a, b) => { const d = Math.hypot(a - 1.2, b - 1.2); return d < 1.2 ? (1 - d / 1.2) * 12 : -1; }, (a, b, f, g) => mix(C('#d8b878'), C('#b8955a'), Math.max(0, g.gx) * 0.8 + hash(seed, a * 30 | 0, b * 30 | 0, 2) * 0.2), 1 / 20);
    // 挖掘机
    S.box(1, 4.5, 1.2, 0.8, 5, 1, flat('#e8b52a')); S.box(1.1, 4.6, 0.6, 0.6, 5, 6, flat('#e8b52a', { top: '#3a3a3a' }));
    S.box(0.9, 4.4, 1.4, 1, 2, 1, flat('#333'));
    { const [x, y] = S.at(2.2, 4.9, 9); S.line(x, y, x + 10, y + 2, '#d9a520'); S.line(x + 10, y + 2, x + 13, y + 9, '#d9a520'); S.px(x + 13, y + 10, '#555'); S.px(x + 14, y + 10, '#555'); }
    // 管材
    for (let i = 0; i < 5; i++) cylinder(S, 4 + (i % 3) * 0.32, 3.8 + (i / 3 | 0) * 0.3, 0.15, 1, 2, '#7d8890');
    const [x, y] = S.at(W / 2, D / 2, 26);
    S.feats.label = [x, y - 4];
    return S;
  };

  // 工地：floors = 已经盖了几层（画面按工程进度挑）
  BUILDERS['construction'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 150), seed = o.seed;
    const floors = o.floors == null ? 4 : o.floors, fh = 7;
    S.box(0, 0, W, D, 1, 0, { top: (a, b) => mix(C('#a89a80'), C('#958870'), hash(seed, a * 4 | 0, b * 4 | 0, 0) * 0.6), left: () => shade('#7e745f', 'l'), right: () => shade('#7e745f', 'r') });
    // 围挡
    for (let u = 0; u < W * 16; u++) { const [x, y] = S.at(u / 16, D, 1); for (let k = 0; k < 4; k++) S.px(x, y - k, k === 3 ? '#f2f2f2' : (u % 12 < 6 ? '#2f7fbf' : '#f2f2f2')); }
    const bw = W - 1.6, bd = D - 1.6;
    for (let f = 0; f < floors; f++) {
      const z = 1 + f * fh;
      S.box(0.8, 0.8, bw, bd, 1, z + fh - 1, flat('#b8b4ab'));
      for (const [cx, cy] of [[0.8, 0.8], [0.8 + bw - 0.2, 0.8], [0.8, 0.8 + bd - 0.2], [0.8 + bw - 0.2, 0.8 + bd - 0.2], [0.8 + bw / 2, 0.8 + bd - 0.2], [0.8 + bw - 0.2, 0.8 + bd / 2]])
        S.box(cx, cy, 0.2, 0.2, fh - 1, z, flat('#c9c5bc'));
    }
    // 绿网覆盖最上两层
    // 塔吊：塔身（顶部给画面做旋转吊臂）
    const [tx, ty] = S.at(0.4, 0.4, 0);
    const th = Math.max(60, floors * fh + 40);
    for (let k = 0; k < th; k++) { S.px(tx - 1, ty - k, '#e8b52a'); S.px(tx + 1, ty - k, '#c99a1c'); if (k % 4 === 0) S.px(tx, ty - k, '#e8b52a'); else if (k % 4 === 2) S.px(tx, ty - k, '#c99a1c'); }
    S.box(0.2, 0.2, 0.45, 0.45, 5, th - 4, flat('#e8b52a', { top: '#d0a020' }));
    S.feats.crane = { x: tx, y: ty - th + 2, len: 64 };
    S.feats.label = [tx + 20, ty - th - 8];
    return S;
  };

  BUILDERS['market'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 50), seed = o.seed, r = rng(seed);
    // 大棚
    const wall = (u, v, H, f) => shade(v < 10 ? (u % 8 < 6 ? '#6b4a3a' : '#e6dccb') : '#e6dccb', f);
    S.box(0.5, 0.5, W - 1, D - 4, 14, 0, { top: roofFlat('#c94a3a'), left: (u, v, H) => wall(u, v, H, 'l'), right: (u, v, H) => wall(u, v, H, 'r'),
      eLeft: (u, v) => v < 10 && u % 8 < 6 ? [255, 206, 130, hash(seed, u >> 3, 1, 1)] : null });
    S.field(0.5, 0.5, W - 1, D - 4, 14, (a, b) => { const w = D - 4; return Math.sqrt(Math.max(0, 1 - ((b - w / 2) / (w / 2)) ** 2)) * 12; }, (a, b, f, g) => {
      let c = C(Math.floor(a * 2) % 2 ? '#d9573f' : '#c94a3a'); if (g.gy > 0.1) c = mix(c, [255, 255, 255], 0.12); if (g.gy < -0.1) c = mul(c, 0.82);
      return f === 't' ? c : shade('#e6dccb', f);
    });
    // 摊位
    const aw = ['#e8c547', '#3fa0c8', '#e07a5f', '#7bb26a', '#f2f0e6'];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
      const sx = 0.6 + i * 1.2, sy = D - 3.2 + j * 1.5;
      S.box(sx, sy, 0.9, 0.7, 4, 0, flat('#8a6a4a'));
      const c = aw[(i + j * 2) % aw.length];
      S.box(sx - 0.05, sy - 0.05, 1, 0.8, 1, 7, { top: (a) => Math.floor(a * 6) % 2 ? C(c) : C('#f4f1ea'), left: (u) => shade(u % 4 < 2 ? c : '#f4f1ea', 'l'), right: () => shade(c, 'r') });
      for (let k = 0; k < 3; k++) { const [x, y] = S.at(sx + 0.2 + k * 0.25, sy + 0.7, 4); S.px(x, y, ['#e94e3c', '#f2c14e', '#7cc35a', '#f08a3c'][(i + k) % 4]); }
      const [lx, ly] = S.at(sx + 0.5, sy + 0.8, 7); S.glow(lx, ly + 1, '#ffd27a', 0.2 + 0.1 * j);
    }
    const [x, y] = S.at(W / 2, (D - 4) / 2, 28);
    S.feats.label = [x, y - 4];
    return S;
  };

  BUILDERS['school'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 40), seed = o.seed;
    // 操场
    S.box(2.5, 0.2, W - 2.7, D - 0.4, 1, 0, { top: (a, b, bw, bd) => { const e = Math.min(a, b, bw - a, bd - b); return e < 0.35 ? C('#c4573f') : (Math.abs(a - bw / 2) < 0.04 ? C('#f2f2f2') : C('#5d9e4f')); }, left: () => shade('#7a6a5a', 'l'), right: () => shade('#7a6a5a', 'r') });
    const win = windowsWall({ wall: '#efe2c8', glass: '#4a6278', fh: 7, ww: 4, wh: 4, bay: 6, seed, base: 2 });
    S.box(0, 0, 2.4, D, 22, 0, { top: roofFlat('#b44a3a'), left: (u, v, H) => v > 18 ? shade('#c9573f', 'l') : win.fn(u, v, H, 'l'), right: (u, v, H) => v > 18 ? shade('#c9573f', 'r') : win.fn(u, v, H, 'r'), eLeft: (u, v, H) => win.emit(u, v, H, 'l'), eRight: (u, v, H) => win.emit(u, v, H, 'r') });
    const [fx, fy] = S.at(1.2, D - 0.3, 0); antenna(S, fx, fy, 26, '#ddd', false);
    for (let k = 1; k < 6; k++) for (let j = 0; j < 3; j++) S.px(fx + k, fy - 26 + j + (k >> 1), '#d0342c');
    const [x, y] = S.at(1.2, D / 2, 26);
    S.feats.label = [x, y - 6];
    return S;
  };

  BUILDERS['clinic'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 44), seed = o.seed;
    const win = windowsWall({ wall: '#f3f3ef', glass: '#5f8aa3', fh: 7, ww: 5, wh: 3, bay: 7, seed, base: 4 });
    S.box(0, 0, W, D, 28, 0, { top: roofFlat('#d9dcd8'), left: (u, v, H) => (v > 23 && v < 26) ? shade('#3fa58f', 'l') : win.fn(u, v, H, 'l'), right: (u, v, H) => win.fn(u, v, H, 'r'), eLeft: (u, v, H) => win.emit(u, v, H, 'l'), eRight: (u, v, H) => win.emit(u, v, H, 'r') });
    const [x, y] = S.at(W / 2, D / 2, 28);
    for (let k = -3; k <= 3; k++) { S.px(x + k, y - 6, '#e0362c'); S.px(x, y - 6 + k, '#e0362c'); S.glow(x + k, y - 6, '#ff5a4a', 0); S.glow(x, y - 6 + k, '#ff5a4a', 0); }
    S.feats.label = [x, y - 14];
    return S;
  };

  BUILDERS['library'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 40), seed = o.seed;
    S.box(0, 0, W, D, 3, 0, flat('#d9d2c2'));
    S.box(0.3, 0.3, W - 0.6, D - 0.6, 18, 3, { top: roofFlat('#8a9a8a'), left: (u, v) => shade(u % 6 < 2 ? '#f2ecdc' : (v > 14 ? '#e6dfcc' : '#4a5a60'), 'l'), right: (u, v) => shade(u % 6 < 2 ? '#f2ecdc' : '#e6dfcc', 'r'),
      eLeft: (u, v) => (u % 6 >= 2 && v <= 14 && v > 2) ? [255, 222, 160, 0.5] : null });
    gable(S, 0.3, 0.3, W - 0.6, D - 0.6, 21, 7, '#6f8270', '#e6dfcc', 'x');
    const [x, y] = S.at(W / 2, D / 2, 30);
    S.feats.label = [x, y - 4];
    return S;
  };

  // ---------- 住宅 ----------
  const RES_WALL = ['#ece0c6', '#d98c6a', '#a9bda3', '#b7c6d4', '#e8d3b0', '#c9b8d6', '#e3e6e8', '#d4a373'];
  BUILDERS['apartment'] = (o) => {
    const W = o.W, D = o.D, floors = o.floors || 6, fh = 6, H = floors * fh + 4, S = new Spr(W, D, H + 14), seed = o.seed, r = rng(seed);
    const wallC = C(o.color || RES_WALL[Math.floor(r() * RES_WALL.length)]);
    const shop = o.shop;
    const awn = ['#c94a3a', '#2f7fbf', '#e8b52a', '#3f9a6a'][Math.floor(r() * 4)];
    const fn = (u, v, Hh, f) => {
      if (shop && v < 6) { if (v > 4) return shade(u % 4 < 2 ? awn : '#f4f1ea', f); if (u % 9 < 7 && v > 0) return shade('#48606f', f); return shade('#7c6f62', f); }
      if (v >= Hh - 2) return shade(mix(wallC, [255, 255, 255], 0.25), f);
      const fl = Math.floor(v / fh), fv = v % fh, bay = 6, bu = u % bay, col = Math.floor(u / bay);
      const balcony = (col + fl) % 3 === 0 && f === 'l';
      if (fv === 0) return shade(mix(wallC, [0, 0, 0], 0.08), f);
      if (balcony && fv <= 2 && bu >= 0 && bu < 5) return shade(fv === 2 ? '#f4f4f0' : '#c7c7c2', f);
      if (fv >= 2 && fv <= 4 && bu >= 1 && bu <= 3) return shade(hash(seed, col, fl, f === 'l' ? 1 : 2) > 0.9 ? '#7fa2b8' : '#4f6b80', f);
      if (fv === 3 && bu === 5 && hash(seed, col, fl, 5) > 0.7) return shade('#d8dcdc', f); // 空调外机
      return shade(wallC, f);
    };
    const em = (u, v, Hh, f) => {
      if (shop && v < 6) return (v > 0 && v <= 4 && u % 9 < 7) ? [255, 220, 150, 0.1] : null;
      const fl = Math.floor(v / fh), fv = v % fh, bu = u % 6, col = Math.floor(u / 6);
      if (v >= Hh - 2 || !(fv >= 2 && fv <= 4 && bu >= 1 && bu <= 3)) return null;
      const c = hash(seed, col, fl, 9) > 0.3 ? [255, 206, 128] : [210, 230, 255];
      return [c[0], c[1], c[2], hash(seed, col, fl, f === 'l' ? 1 : 2)];
    };
    S.box(0, 0, W, D, H, 0, { top: roofFlat(mix(wallC, [90, 90, 90], 0.45)), left: (u, v, Hh) => fn(u, v, Hh, 'l'), right: (u, v, Hh) => fn(u, v, Hh, 'r'), eLeft: (u, v, Hh) => em(u, v, Hh, 'l'), eRight: (u, v, Hh) => em(u, v, Hh, 'r') });
    // 屋顶：楼梯间、水箱
    S.box(r() * (W - 0.8), r() * (D - 0.8), 0.7, 0.6, 5, H, flat(mix(wallC, [255, 255, 255], 0.2)));
    if (r() < 0.7) waterTank(S, r() * (W - 0.5), r() * (D - 0.5), H);
    if (r() < 0.5) solar(S, 0.2, 0.2, Math.min(1.2, W - 0.4), Math.min(0.8, D - 0.4), H);
    const [x, y] = S.at(W / 2, D / 2, H);
    S.feats.label = [x, y - 8];
    S.capacity = Math.max(2, Math.round(W * D * floors / 3));
    return S;
  };
  BUILDERS['res-tower'] = (o) => {
    const W = o.W, D = o.D, floors = o.floors || 18, fh = 6, H = floors * fh + 6, S = new Spr(W, D, H + 16), seed = o.seed, r = rng(seed);
    const wallC = C(o.color || ['#eef0ec', '#e9dfcf', '#dfe6ea', '#e6d6c6'][Math.floor(r() * 4)]);
    const acc = C(['#4f8fb8', '#c9784f', '#7aa37a', '#8b7bb8'][Math.floor(r() * 4)]);
    const fn = (u, v, Hh, f) => {
      if (v < 6) return shade(u % 8 < 6 ? '#40566a' : wallC, f);
      if (v >= Hh - 4) return shade(acc, f);
      const fl = Math.floor(v / fh), fv = v % fh;
      if (fv === 0) return shade('#f7f7f4', f); // 阳台板
      if (fv === 1) return shade(u % 2 ? '#d7dadb' : '#f2f2ef', f); // 栏杆
      if (u % 7 === 0) return shade(acc, f);
      return shade(fv >= 2 && fv <= 4 && u % 7 > 1 ? (hash(seed, u / 7 | 0, fl, f === 'l' ? 1 : 2) > 0.88 ? '#86a9bf' : '#4d6880') : wallC, f);
    };
    const em = (u, v, Hh, f) => {
      if (v < 6) return u % 8 < 6 ? [255, 228, 170, 0.15] : null;
      const fl = Math.floor(v / fh), fv = v % fh;
      if (v >= Hh - 4 || !(fv >= 2 && fv <= 4 && u % 7 > 1)) return null;
      const c = hash(seed, u / 7 | 0, fl, 9) > 0.25 ? [255, 210, 135] : [205, 228, 255];
      return [c[0], c[1], c[2], hash(seed, u / 7 | 0, fl, f === 'l' ? 1 : 2)];
    };
    S.box(0, 0, W, D, H, 0, { top: roofFlat('#9ea4a6'), left: (u, v, Hh) => fn(u, v, Hh, 'l'), right: (u, v, Hh) => fn(u, v, Hh, 'r'), eLeft: (u, v, Hh) => em(u, v, Hh, 'l'), eRight: (u, v, Hh) => em(u, v, Hh, 'r') });
    S.box(W * 0.3, D * 0.3, W * 0.4, D * 0.4, 8, H, flat(wallC));
    const [x, y] = S.at(W / 2, D / 2, H + 8);
    antenna(S, x, y, 6, '#bbb', true);
    S.feats.label = [x, y - 10];
    S.capacity = Math.max(4, Math.round(W * D * floors / 3));
    return S;
  };
  BUILDERS['villa'] = (o) => {
    const W = o.W, D = o.D, S = new Spr(W, D, 36), seed = o.seed, r = rng(seed);
    const wallC = ['#f2ece0', '#e9dccb', '#dfe5e0', '#efe3d3'][Math.floor(r() * 4)];
    const roofC = ['#5a6b7a', '#7a4a3a', '#4f5a4a', '#8a5a44'][Math.floor(r() * 4)];
    // 院子 + 泳池
    S.box(0, 0, W, D, 1, 0, { top: (a, b, bw, bd) => (a < 0.15 || b < 0.15 || a > bw - 0.15 || b > bd - 0.15) ? C('#e8e2d4') : C('#79a85a'), left: () => shade('#e8e2d4', 'l'), right: () => shade('#e8e2d4', 'r') });
    if (r() < 0.6) S.box(W - 1.1, D - 1, 0.8, 0.7, 1, 0.5, { top: (a, b) => mix(C('#5ec4e0'), C('#9fe6f2'), ((a * 16 + b * 8) | 0) % 5 === 0 ? 0.6 : 0), left: () => shade('#e8e2d4', 'l'), right: () => shade('#e8e2d4', 'r') });
    const win = windowsWall({ wall: wallC, glass: '#4f6a80', fh: 8, ww: 5, wh: 4, bay: 8, seed, cap: 0 });
    S.box(0.2, 0.2, W * 0.62, D * 0.62, 16, 1, { top: roofFlat('#999'), ...walls(win) });
    gable(S, 0.2, 0.2, W * 0.62, D * 0.62, 17, 8, roofC, wallC, r() < 0.5 ? 'x' : 'y');
    S.capacity = 2;
    const [x, y] = S.at(W / 2, D / 2, 26);
    S.feats.label = [x, y - 4];
    return S;
  };

  // ---------- 树、灯、输电塔 ----------
  function tree(kind, seed) {
    const r = rng(seed);
    const S = new Spr(1, 1, 30, 4);
    const [x, y] = S.at(0.5, 0.5, 0);
    if (kind === 'pine') {
      const h = 14 + Math.floor(r() * 8);
      for (let k = 0; k < 3; k++) S.px(x, y - k, '#5a4030');
      for (let k = 0; k < h; k++) {
        const w = Math.round((1 - k / h) * 5 + (k % 4 === 0 ? 1 : 0));
        for (let i = -w; i <= w; i++) S.px(x + i, y - 3 - k, i < 0 ? (k % 3 ? '#3f7a4f' : '#4f8f5c') : (i === 0 ? '#3a6e48' : '#2c5a3e'));
      }
      return S;
    }
    if (kind === 'bare') {
      // 冬天落光叶子的树：主干 + 分杈
      for (let k = 0; k < 9; k++) { S.px(x, y - k, '#5d4433'); if (k > 4) S.px(x + 1, y - k, '#4a3628'); }
      const br = [[-1, -9, -3, -13], [1, -9, 4, -14], [0, -10, 0, -16], [-1, -7, -4, -10], [1, -7, 3, -9], [-3, -13, -4, -15], [4, -14, 5, -16]];
      for (const [a, b, c2, d] of br) { const n = Math.max(Math.abs(c2 - a), Math.abs(d - b)); for (let i = 0; i <= n; i++) S.px(x + Math.round(a + (c2 - a) * i / n), y + Math.round(b + (d - b) * i / n), i > n * 0.6 ? '#6e5240' : '#5d4433'); }
      return S;
    }
    const pal = kind === 'blossom' ? ['#f7c6d4', '#eaa2b8', '#d8869f', '#fbe3ea'] : kind === 'autumn' ? ['#f0b54a', '#d98a2b', '#b8661f', '#f7d27a'] : kind === 'turning' ? ['#c8b54e', '#a99a3e', '#86803a', '#e0cf6a'] : ['#8cc063', '#6aa24f', '#4f8a43', '#b4d97e'];
    const R = 4 + Math.floor(r() * 3), cy = y - 5 - R;
    for (let k = 0; k < 6; k++) { S.px(x, y - k, '#6a4a34'); if (k > 3) S.px(x + 1, y - k, '#5a3e2c'); }
    for (let dy = -R; dy <= R; dy++) for (let dx = -R - 1; dx <= R + 1; dx++) {
      const d = (dx / (R + 1)) ** 2 + (dy / R) ** 2;
      if (d > 1 + (hash(seed, dx, dy, 1) - 0.5) * 0.35) continue;
      const lit = -dx * 0.6 - dy * 0.8 + (hash(seed, dx, dy, 2) - 0.5) * 2.2;
      const c = lit > 2.2 ? pal[3] : lit > 0.2 ? pal[0] : lit > -1.8 ? pal[1] : pal[2];
      S.px(x + dx, cy + dy, c);
    }
    return S;
  }
  function lamp() {
    const S = new Spr(1, 1, 18, 2);
    const [x, y] = S.at(0.5, 0.5, 0);
    for (let k = 0; k < 13; k++) S.px(x, y - k, '#5b6066');
    S.px(x + 1, y - 13, '#5b6066'); S.px(x + 2, y - 13, '#e8e4d0'); S.glow(x + 2, y - 13, '#fff1c0', 0); S.glow(x + 2, y - 12, '#ffd98a', 0);
    return S;
  }
  // 节日灯笼：挂在路灯上
  function lantern() {
    const S = new Spr(1, 1, 18, 2);
    const [x, y] = S.at(0.5, 0.5, 0);
    const lx = x + 2, ly = y - 12;
    S.px(lx, ly, '#3a2a20');
    const body = [[0, 1], [-1, 2], [0, 2], [1, 2], [-1, 3], [0, 3], [1, 3], [0, 4]];
    for (const [dx, dy] of body) { const c = dx < 0 ? '#e8473a' : dx > 0 ? '#a82a22' : '#d0352a'; S.px(lx + dx, ly + dy, c); S.glow(lx + dx, ly + dy, dx < 0 ? '#ff7a50' : '#ff5a3a', 0); }
    S.px(lx, ly + 5, '#f2c14e'); S.glow(lx, ly + 5, '#ffd27a', 0);
    return S;
  }
  function pylon() {
    const S = new Spr(1, 1, 50, 6);
    const [x, y] = S.at(0.5, 0.5, 0);
    for (let k = 0; k < 40; k++) { const s = Math.round((1 - k / 40) * 4) + 1; S.px(x - s, y - k, '#9aa0a6'); S.px(x + s, y - k, '#7e848a'); if (k % 6 === 0) for (let i = -s; i <= s; i++) S.px(x + i, y - k, '#a8aeb4'); }
    for (let i = -7; i <= 7; i++) { S.px(x + i, y - 34, '#9aa0a6'); S.px(x + i, y - 28, '#9aa0a6'); }
    S.feats.wire = [[x - 7, y - 33], [x + 7, y - 33], [x - 7, y - 27], [x + 7, y - 27]];
    return S;
  }

  // ---------- 山 ----------
  function vnoise(seed, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = hash(seed, xi, yi, 0), b = hash(seed, xi + 1, yi, 0), c = hash(seed, xi, yi + 1, 0), d = hash(seed, xi + 1, yi + 1, 0);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  function hill(o) {
    const S = new Spr(o.w, o.h, o.z + 30, 4), seed = o.seed;
    const H = (a, b) => {
      if (a < 0 || b < 0 || a >= o.w || b >= o.h) return -1;
      const ex = Math.min(a, o.w - a), ey = Math.min(b, o.h - b);
      const e = Math.min(1, Math.min(ex, ey) / Math.min(2.4, Math.min(o.w, o.h) / 2));
      const n = vnoise(seed, a * 0.9, b * 0.9) * 0.55 + vnoise(seed + 5, a * 2.2, b * 2.2) * 0.2;
      return o.z * (e * e * (3 - 2 * e)) * (0.6 + n);
    };
    S.field(0, 0, o.w, o.h, 0, H, (a, b, f, g) => {
      const n = vnoise(seed + 9, a * 5, b * 5);
      const steep = Math.hypot(g.gx, g.gy);
      let c;
      if (o.snow && g.h > o.z * 0.78) c = C(n > 0.4 ? '#f4f6f8' : '#dfe6ee');
      else if (o.rock && (steep > 0.55 || g.h > o.z * 0.6)) c = mix(C('#948d80'), C('#756f63'), n);
      else c = mix(C('#78a257'), C('#5f8a47'), n);
      const lum = 1 + g.gy * 0.35 - g.gx * 0.45;
      c = lum >= 1 ? mix(c, [255, 250, 230], Math.min(0.25, (lum - 1))) : shade(c, lum < 0.8 ? 'r' : 'l');
      if (f === 'r') c = shade(c, 'r'); else if (f === 'l') c = shade(c, 'l');
      return c;
    }, 1 / 16);
    // 山上的松树
    const r = rng(seed);
    for (let i = 0; i < o.w * o.h * 0.8; i++) {
      const a = r() * o.w, b = r() * o.h;
      const h = H(a, b);
      if (h > o.z * 0.6 || h < 4) continue;
      const [x, y] = S.at(a, b, h);
      for (let k = 0; k < 6; k++) { const w = Math.round((1 - k / 6) * 2); for (let j = -w; j <= w; j++) S.px(x + j, y - k, j < 0 ? '#3f7a4f' : '#2c5a3e'); }
    }
    return S;
  }

  // ---------- 人 ----------
  // 4×9 的小人；dir: 0 朝右下 1 朝左下 2 朝左上 3 朝右上；frame 0 站 1/2 走
  const SKIN = ['#f1c9a5', '#e0ac85', '#c98e66', '#f5d6b8'];
  const HAIR = ['#2b2420', '#4a3426', '#1d1d22', '#6b4a2e', '#8a8a8a', '#c9c3b8'];
  function personSheet(look, seed, masked) {
    const r = rng(seed);
    const shirt = C(look.shirt[Math.floor(r() * look.shirt.length)]);
    const skin = C(SKIN[Math.floor(r() * SKIN.length)]), hair = C(HAIR[Math.floor(r() * HAIR.length)]);
    const pants = C(['#2f3640', '#3b4a63', '#4a4036', '#2a2a2e'][Math.floor(r() * 4)]);
    const accent = look.accent ? C(look.accent) : null;
    const long = r() < 0.4;
    const cv = document.createElement('canvas'); cv.width = 6 * 4 * 3; cv.height = 11;
    const g = cv.getContext('2d');
    const P = new Pix(cv.width, cv.height);
    for (let dir = 0; dir < 4; dir++) for (let fr = 0; fr < 3; fr++) {
      const ox = (dir * 3 + fr) * 6 + 1, oy = 1;
      const back = dir >= 2, flip = dir === 1 || dir === 2;
      const put = (x, y, c) => P.set(ox + (flip ? 3 - x : x), oy + y, c);
      // 头
      put(1, 0, hair); put(2, 0, hair);
      put(1, 1, back ? hair : skin); put(2, 1, back ? hair : skin); put(0, 1, hair); if (long) put(3, 1, hair);
      put(1, 2, back ? hair : skin); put(2, 2, back ? mul(hair, 0.9) : mul(skin, 0.9)); if (long) put(0, 2, hair);
      if (masked && !back) { put(1, 2, C('#eef4f6')); put(2, 2, C('#cfdde2')); }
      // 身体
      for (let x = 0; x < 4; x++) { put(x, 3, x === 3 ? mul(shirt, 0.75) : shirt); put(x, 4, x === 3 ? mul(shirt, 0.75) : shirt); }
      if (accent && !back) put(1, 3, accent);
      put(1, 5, shirt); put(2, 5, mul(shirt, 0.8));
      put(0, 5, skin); // 手
      // 腿
      if (fr === 0) { put(1, 6, pants); put(2, 6, mul(pants, 0.8)); put(1, 7, pants); put(2, 7, mul(pants, 0.8)); }
      else if (fr === 1) { put(1, 6, pants); put(2, 6, mul(pants, 0.8)); put(0, 7, pants); put(3, 7, mul(pants, 0.8)); }
      else { put(1, 6, pants); put(2, 6, mul(pants, 0.8)); put(1, 7, pants); put(2, 7, mul(pants, 0.8)); put(0, 6, null); }
    }
    const im = g.createImageData(cv.width, cv.height); im.data.set(P.d); g.putImageData(im, 0, 0);
    return { cv, fw: 6, fh: 11 };
  }

  // ---------- 车 ----------
  const CAR_COLORS = ['#e8e4dc', '#2f3640', '#c0392b', '#3a7bd5', '#e8b52a', '#7a8a96', '#3f9a6a', '#f2f2f2', '#9b59b6'];
  function car(color, axis, kind) {
    // axis 'x'：沿 x 方向开；'y'：沿 y 方向开
    const L = kind === 'truck' ? 0.62 : kind === 'bus' ? 0.85 : 0.44, Wd = kind === 'bus' ? 0.26 : 0.24;
    const w = axis === 'x' ? L : Wd, d = axis === 'x' ? Wd : L;
    const S = new Spr(1, 1, 16, 3);
    const c = C(color);
    const ox = (1 - w) / 2, oy = (1 - d) / 2;
    if (kind === 'truck') {
      const cab = 0.18;
      if (axis === 'x') { S.box(ox, oy, w - cab, d, 7, 1, flat('#d8d4c8', { top: '#ebe7dc' })); S.box(ox + w - cab, oy, cab, d, 5, 1, flat(c)); }
      else { S.box(ox, oy, w, d - cab, 7, 1, flat('#d8d4c8', { top: '#ebe7dc' })); S.box(ox, oy + d - cab, w, cab, 5, 1, flat(c)); }
    } else if (kind === 'bus') {
      S.box(ox, oy, w, d, 7, 1, { top: () => C('#f2f2ee'), left: (u, v) => shade(v > 3 && v < 6 ? '#3d5468' : c, 'l'), right: (u, v) => shade(v > 3 && v < 6 ? '#3d5468' : c, 'r'), eLeft: (u, v) => v > 3 && v < 6 ? [255, 236, 190, 0] : null, eRight: (u, v) => v > 3 && v < 6 ? [255, 236, 190, 0] : null });
    } else {
      S.box(ox, oy, w, d, 3, 1, flat(c));
      const iw = axis === 'x' ? w * 0.55 : w * 0.8, id = axis === 'x' ? d * 0.8 : d * 0.55;
      S.box(ox + (w - iw) / 2, oy + (d - id) / 2, iw, id, 2, 4, { top: () => mix(c, [255, 255, 255], 0.15), left: () => shade('#3d5468', 'l'), right: () => shade('#3d5468', 'r') });
    }
    // 轮子
    return S.done();
  }

  // ---------- 小图标（7×7） ----------
  const ICONS = {
    coin: ['..YYY..', '.YyyyY.', 'YyYYYyY', 'YyYyYyY', 'YyYYYyY', '.YyyyY.', '..YYY..'],
    paper: ['.WWWW..', '.WggWW.', '.WWWWW.', '.WggWW.', '.WWWWW.', '.WggWW.', '.WWWWW.'],
    bell: ['...Y...', '..YYY..', '.YYYYY.', '.YYYYY.', '.YYYYY.', 'YYYYYYY', '...y...'],
    yes: ['......G', '.....GG', 'G...GG.', 'GG.GG..', '.GGG...', '..G....', '.......'],
    no: ['R.....R', '.R...R.', '..R.R..', '...R...', '..R.R..', '.R...R.', 'R.....R'],
    stamp: ['..RRR..', '..RRR..', '...R...', '.RRRRR.', 'RRRRRRR', '.......', 'RRRRRRR'],
    alert: ['...R...', '..RRR..', '..RWR..', '.RRWRR.', '.RRRRR.', 'RRRWRRR', 'RRRRRRR'],
    tag: ['..YYYY.', '.YYYYYY', 'YYYyYYY', 'YYYYYY.', 'YYYYY..', '.YYY...', '..Y....'],
    wrench: ['.W...W.', '.WW.WW.', '..WWW..', '...W...', '...W...', '...W...', '...W...'],
    spark: ['...Y...', '.Y.Y.Y.', '..YYY..', 'YYYWYYY', '..YYY..', '.Y.Y.Y.', '...Y...'],
    bolt: ['....Y..', '...YY..', '..YY...', '.YYYYY.', '...YY..', '..YY...', '..Y....'],
    up: ['...R...', '..RRR..', '.RRRRR.', 'RRRRRRR', '..RRR..', '..RRR..', '..RRR..'],
    down: ['..GGG..', '..GGG..', '..GGG..', 'GGGGGGG', '.GGGGG.', '..GGG..', '...G...'],
    order: ['WWWWWW.', 'WbbbbW.', 'WWWWWW.', 'WbbbWW.', 'WWWWWW.', 'WbbWWW.', 'WWWWWW.'],
    think: ['.......', '.WWWWW.', 'WWWWWWW', 'WWWWWWW', '.WWWWW.', '..W....', '.W.....'],
    sun: ['Y..Y..Y', '..YYY..', '.YYYYY.', 'YYYYYYY', '.YYYYY.', '..YYY..', 'Y..Y..Y'],
    cloud: ['.......', '..WW...', '.WWWWW.', 'WWWWWWW', 'WWWWWWW', '.......', '.......'],
    rain: ['..WW...', '.WWWWW.', 'WWWWWWW', '.......', '.b.b.b.', 'b.b.b..', '.......'],
    snow: ['.W...W.', '..W.W..', 'W..W..W', '.WWWWW.', 'W..W..W', '..W.W..', '.W...W.'],
    hot: ['..R....', '.RRR...', '.RRR.R.', 'RRRRRRR', 'RRRRRRR', '.RRRRR.', '..RRR..'],
    cold: ['...b...', '.b.b.b.', '..bbb..', 'bbbbbbb', '..bbb..', '.b.b.b.', '...b...'],
    mask: ['.......', 'W.....W', '.WWWWW.', 'WbWbWbW', '.WWWWW.', '..WWW..', '.......'],
    lantern: ['...Y...', '..RRR..', '.RRRRR.', 'RRRRRRR', '.RRRRR.', '..RRR..', '...Y...'],
    moon: ['..YYY..', '.YYYYY.', 'YYYYYYY', 'YYYYYYY', 'YYYYYYY', '.YYYYY.', '..YYY..'],
    flag: ['R......', 'RRR....', 'RRRRR..', 'RRR....', 'R......', 'y......', 'y......'],
  };
  const ICON_PAL = { Y: '#f6c945', y: '#c99a1c', W: '#f8f6ef', g: '#9aa3ad', G: '#3fbf6a', R: '#e0443c', b: '#3a7bd5' };
  function icons() {
    const out = {};
    for (const k in ICONS) {
      const rows = ICONS[k], P = new Pix(9, 9);
      rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ICON_PAL[ch]) P.set(x + 1, y + 1, C(ICON_PAL[ch])); }));
      // 描一圈深色边，在哪都看得清
      const Q = new Pix(9, 9); Q.d.set(P.d);
      for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) if (!P.alpha(x, y) && (P.alpha(x - 1, y) || P.alpha(x + 1, y) || P.alpha(x, y - 1) || P.alpha(x, y + 1))) Q.set(x, y, [30, 30, 40], 0.75);
      out[k] = Q.canvas();
    }
    return out;
  }

  // 3×5 点阵字（LED 大屏用）
  const FONT3 = {
    '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
    '5': '111100111001111', '6': '111100111101111', '7': '111001010010010', '8': '111101111101111', '9': '111101111001111',
    '.': '000000000000010', '+': '000010111010000', '-': '000000111000000', '%': '101001010100101', ' ': '000000000000000',
    'A': '010101111101101', 'B': '110101110101110', 'C': '011100100100011', 'D': '110101101101110', 'E': '111100110100111',
    'F': '111100110100100', 'G': '011100101101011', 'H': '101101111101101', 'I': '111010010010111', 'K': '101101110101101',
    'L': '100100100100111', 'M': '101111111101101', 'N': '110101101101101', 'O': '010101101101010', 'P': '110101110100100',
    'R': '110101110101101', 'S': '011100010001110', 'T': '111010010010010', 'U': '101101101101111', 'V': '101101101101010',
    'W': '101101111111101', 'X': '101101010101101', 'Y': '101101010010010', 'Z': '111001010100111', ':': '000010000010000',
  };

  window.Art = { TW, TH, HX, HY, C, mix, mul, shade, hash, rng, Pix, Spr, BUILDERS, tree, lamp, lantern, pylon, hill, personSheet, car, CAR_COLORS, icons, FONT3, FRAC };
})();
