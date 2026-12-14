/* 像素小城 · 启动、播放、事件分发、输入 */
(function () {
  'use strict';
  const MIN = 60000, HOUR = 3600000;
  const qs = new URLSearchParams(location.search);
  const RUN = qs.get('run') || (window.TOWN_DEFAULT_RUN || 'v7-full-01');
  const dataDir = 'data/' + RUN;
  const status = (s) => { const el = document.getElementById('loadmsg'); if (el) el.textContent = s; };

  let introVideo = null;

  const App = {
    t: 0, speed: 60, playing: true, skipIdle: true, eff: 60,
    setSpeed(v) { if (v === 0) this.playing = !this.playing; else { this.speed = v; this.playing = true; } this.ui.syncTop(); },
    seek(t, user) {
      if (user === 'user' && this.tour && this.tour.active) { this.tour.stop(); this.ui.syncTop(); }
      this.t = Math.max(0, Math.min(this.feed.end, t));
      this.lastIdx = this.feed.indexAt(this.t);
      this.r.bubbles = []; this.r.fx = []; this.r.coins = []; this.r.trucks = []; this.r.floats = [];
      this.ui.resetFeed(this.t);
      this.lastSnap = this.snapIndex(this.t);
      if (this.ui.cur) this.ui.refreshInspector(true);
    },
    select(sel, focus, ev) {
      this.r.sel = sel;
      if (!sel) this.r.follow = null;
      else if (this.r.follow && (sel.type !== 'p' || this.r.follow.id !== sel.id)) this.r.follow = null;
      this.ui.show(sel, ev);
      if (sel && focus) this.focusSel();
    },
    focusSel() {
      const sel = this.r.sel; if (!sel) return;
      if (sel.type === 'b') { const b = this.city.buildings[sel.id]; this.r.focusTile(b.x + b.w / 2, b.y + b.h / 2, 40); }
      else { const s = this.sim.byId[sel.id]; const st = s && this.sim.state(s, this.t); if (!st) return; if (st.x != null) this.r.focusTile(st.x, st.y, 6); else if (st.vehicle != null) { const p = this.sim.vehiclePos(st.vehicle, this.t); this.r.focusTile(p[0], p[1], 6); } else { const b = this.city.buildings[st.inside]; if (b) this.r.focusTile(b.x + b.w / 2, b.y + b.h / 2, 30); } }
    },
    snapIndex(t) { const s = this.feed.series; if (!s) return -1; let k = -1; for (let i = 0; i < s.t.length; i++) if (s.t[i] <= t) k = i; return k; },
  };
  window.App = App;

  // 哪些事件算“有事”（空档快进看它）
  const interesting = (e) => (e.type === 'think' && !e.auto && e.tool !== 'role.reading.start') || e.type === 'order' || e.type === 'trade' || e.type === 'doc' || (e.type === 'board' && e.tool === 'board.convene');

  function priority(e) {
    const tool = e.tool || '';
    if (/^personal\.order/.test(tool)) return 6;
    if (tool === 'board.vote' || tool === 'board.proposeAppointment' || tool === 'board.proposeBudget') return 5;
    if (/\.act$|^engineering\.|^bank\./.test(tool)) return 5;
    if (tool === 'platform.post' || /^periodic\./.test(tool)) return 4;
    if (tool === 'role.wait') return 3;
    return 2;
  }

  function dispatch(evs, t) {
    const r = App.r, ui = App.ui, f = App.feed, cfg = App.cfg, city = App.city;
    let wages = 0, bills = 0;
    for (const e of evs) {
      ui.pushFeed(e);
      if (e.type === 'think') {
        const ch = App.tour && App.tour.active ? App.tour.chapters[App.tour.i] : null;
        const p0 = f.person[e.who] || {};
        const focusOK = !ch || (ch.follow ? e.who === ch.follow : !ch.groups || ch.groups.includes(p0.group));   // 导览时只冒这一章主角（或这一章关心的人）的气泡
        if (focusOK && !e.auto && e.tool !== 'role.reading.start' && !/^（未说明理由）$/.test(e.text)) {
          const p = p0;
          const sym = e.symbol ? ' ' + ((f.orgs.find(o => o.symbol === e.symbol) || {}).name || e.symbol) : '';
          r.addBubble({ who: e.who, title: (p.name || e.who) + ' · ' + e.label + sym + (e.ok ? '' : ' · 被拒' + (e.reason ? '：' + e.reason : '')), text: App.text.short(e.text, 66), pri: priority(e), color: window.UI_GROUP_COLOR[p.group], bg: e.ok ? null : '#fbe9e5', max: 6,
            meta: e.model ? (window.MODEL_NAMES[e.model] || e.model) + (e.cost ? ' ¥' + e.cost.toFixed(4) : '') : null, max: ch ? 3 : 6 });
        }
        const fx = (e.act && cfg.acts[e.act]) || cfg.tools[e.tool];
        if (fx) {
          const b = city.buildingOfOrg(e.org || (f.person[e.who] || {}).org);
          if (fx === 'vote') r.spawnAtBuilding(b, /YES|同意/.test(e.text) || e.ok ? 'yes' : 'no');
          else if (fx === 'paper' && e.tool === 'platform.post') r.spawnAtBuilding(city.buildingOfOrg((f.person[e.who] || {}).org), 'paper');
          else r.spawnAtBuilding(b, fx);
        }
      } else if (e.type === 'order') {
        const s = App.sim.byId[e.who];
        const an = r.bubbleAnchor(e.who);
        const nm = (f.orgs.find(o => o.symbol === e.symbol) || {}).name || e.symbol;
        if (an) { r.spawn('icon', { x: an[0], y: an[1] + 6, icon: 'order' }); if (e.ok) r.addFloat(an[0], an[1], (e.side === 'BUY' ? '挂买 ' : '挂卖 ') + nm + ' ' + (e.price != null ? e.price.toFixed(2) : '市价') + '×' + e.qty, e.side === 'BUY' ? '#ff8a7a' : '#7fe0a0'); }
      } else if (e.type === 'trade') {
        const b = city.buildings[city.placeB.exchange];
        if (b) {
          const [x, y] = r.proj(b.x + b.w / 2, b.y + b.h / 2, 48);
          r.spawn('burst', { x, y });
          r.addFloat(x, y - 6, '成交 ' + ((f.orgs.find(o => o.symbol === e.symbol) || {}).name || e.symbol) + ' ' + e.price.toFixed(2) + ' × ' + e.qty, '#ffcf6b');
          r._ledFlash = performance.now();
          r.coin({ person: e.buyer }, { person: e.seller });
        }
      } else if (e.type === 'doc') {
        ui.toast('【公告】' + e.title.replace(/^【公告】/, '').replace(/（EXP）/g, ''), '#f6c945');
        r.spawnAtBuilding(city.buildingOfOrg(e.org), 'paper');
      } else if (e.type === 'board') {
        if (e.tool === 'board.convene') r.spawnAtBuilding(city.buildingOfOrg(e.org), 'bell');
        if (e.tool === 'board.implement' && e.ok) r.spawnAtBuilding(city.buildingOfOrg(e.org), 'stamp');
      } else if (e.type === 'money') {
        if (e.cat === 'wage' && wages++ < 36) r.coin(e.src, e.dst, wages * 60);
        else if (e.cat === 'bill' && bills++ < 36) r.coin(e.src, e.dst, bills * 60);
      }
    }
    if (wages > 3) ui.toast('发工资：镇集市给 ' + wages + ' 户人家发了这周的工资', '#f6c945');
    if (bills > 3) ui.toast('交账单：' + bills + ' 户人家付了这周的生活开销', '#c9a27e');
  }

  // 每天的账户快照：公司现金涨跌飘字
  function snapshots(t) {
    const k = App.snapIndex(t);
    if (k === App.lastSnap || k < 0) return;
    const prev = App.lastSnap; App.lastSnap = k;
    if (prev < 0 || k !== prev + 1) return;
    const s = App.feed.series;
    for (const oid in s.org) {
      const b = App.city.buildingOfOrg(oid); if (!b || App.feed.org[oid].kind !== 'company') continue;
      const dv = s.org[oid][k] - s.org[oid][prev]; if (Math.abs(dv) < 1) continue;
      const [x, y] = App.r.proj(b.x + b.w / 2, b.y + b.h / 2, 40);
      App.r.addFloat(x, y, (dv > 0 ? '+¥' : '−¥') + Math.round(Math.abs(dv)).toLocaleString(), dv > 0 ? '#ff7b6b' : '#5fe08f');
    }
  }

  async function boot() {
    status('读数据…');
    await document.fonts.load('12px FusionPixel').catch(() => {});
    const feed = await ReplaySource(dataDir).load();
    const cfg = window.CITY_CONFIG;
    status('排城市…');
    await new Promise(r => setTimeout(r, 10));
    const city = new City(cfg, feed);
    const sim = new Sim(feed, city, cfg);
    status('画地面、盖楼（第一次要几秒）…');
    await new Promise(r => setTimeout(r, 10));
    const cv = document.getElementById('world');
    const r = new Renderer(cv, feed, city, sim, cfg);
    Object.assign(App, { feed, cfg, city, sim, r, text: new Text(feed, cfg) });
    App.interestT = feed.events.filter(interesting).map(e => e.t);
    r.resize();
    const ui = new UI(App); App.ui = ui;
    // 开场：第一天早上 7:40，大家出门上班，然后 9 点董事会开局
    const op = cfg.opening || { hour: 7.66, cam: [30, 30, 20], zoomCss: 1.5 };
    const start = qs.get('t') != null ? +qs.get('t') * HOUR : op.hour * HOUR;
    App.seek(start);
    const [cx, cy] = r.proj(op.cam[0], op.cam[1], op.cam[2] || 0); r.cam.x = cx; r.cam.y = cy;
    r.zoom = Math.max(1, Math.round(op.zoomCss * r.dpr));
    if (qs.get('capture')) { setupCapture(op); return; }
    if (qs.get('zoom')) r.zoom = +qs.get('zoom');
    if (qs.get('speed')) App.speed = +qs.get('speed');
    if (qs.get('paused')) App.playing = false;
    App.tour = new Tour(App);
    ui.buildChapters();
    ui.syncTop();
    document.getElementById('loading').remove();
    if (!qs.get('nohelp') && !qs.get('notitle')) App.showTitle();
    bindInput();
    window.addEventListener('resize', () => r.resize());
    let last = performance.now();
    function loop(now) {
      const dt = Math.max(0, Math.min(100, now - last)); last = now;
      // 全屏片头盖住小城时，暂停模拟和画布，字幕片头仍需要实时画面。
      if (introVideo) {
        requestAnimationFrame(loop);
        return;
      }
      if (App.playing && !App.dragging) {
        let eff = App.speed;
        if (App.skipIdle) {
          const k = bsearch(App.interestT, App.t + 1);
          const next = k < App.interestT.length ? App.interestT[k] : Infinity;
          const gap = next - App.t, c = feed.clock(App.t);
          const quietNight = c.min < 6.3 * 60 || c.min > 22.5 * 60;
          let target = App.speed;
          if (gap > 20 * MIN) target = Math.max(App.speed, quietNight ? 7200 : gap > 2 * HOUR ? 1800 : 600);
          App.eff += (target - App.eff) * Math.min(1, dt / 250);
          eff = App.eff;
          // 别一下冲过下一件事
          if (eff > App.speed && App.t + dt * eff > next - 3 * MIN) eff = Math.max(App.speed, (next - 3 * MIN - App.t) / dt);
        } else App.eff = eff;
        const t0 = App.t, t1 = Math.min(feed.end, App.t + dt * eff);
        App.t = t1;
        if (t1 - t0 < 6 * HOUR) {
          const k0 = App.lastIdx, k1 = feed.indexAt(t1);
          if (k1 > k0) dispatch(feed.events.slice(k0, k1), t1);
          App.lastIdx = k1;
        } else App.lastIdx = feed.indexAt(t1);
        snapshots(t1);
        if (t1 >= feed.end) App.playing = false;
      }
      if (App.tour) { App.tour.tick(App.t); r.touring = App.tour.active; }
      r._t = App.t;
      r.frame(App.t, now, dt);
      ui.tick(App.t, App.playing ? (App.skipIdle ? App.eff : App.speed) : 0);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
    window.__ready = true;
  }
  // ---------- 开场：标题页 → 片头（视频部的成片；没有就用内置的三行字幕）→ 第 1 章 ----------
  App.showTitle = function () {
    const f = App.feed, cfg = App.cfg, op = cfg.opening;
    App.tour.stop(); App.select(null);
    App.seek(op.hour * HOUR); App.speed = 10; App.playing = true; App.skipIdle = false;
    const [x, y] = App.r.proj(op.cam[0], op.cam[1], op.cam[2] || 0); App.r.camTarget = { x, y }; App.r.zoom = Math.max(1, Math.round(op.zoomCss * App.r.dpr));
    const n = f.people.filter(p => p.group !== 'system').length;
    const dec = f.events.filter(e => e.type === 'think' && !e.auto).length;
    const old = document.getElementById('title'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'title';
    el.innerHTML = '<div class="tbox"><h1>像素小城</h1><div class="tag">一座由 ' + n + ' 个 AI 自己运转的小镇</div><div class="sub">一次真实运行的回放 · 小镇过了 ' + Math.ceil(f.end / f.dayMs) + ' 天 · AI 一共做了 ' + dec.toLocaleString() + ' 次决定 · 运行中没有人替他们做决定</div><div class="go">点击开始</div></div>';
    el.addEventListener('click', () => App.playIntro());
    document.body.append(el); document.body.classList.add('intro');
    if (window.IntroHLS) IntroHLS.prepare(cfg.intro);           // 标题页一出来就测网速、预加载片头前几秒
    App.ui.syncTop();
  };
  App.playIntro = function () {
    const t = document.getElementById('title'); if (t) t.remove();
    const cfg = App.cfg, intro = cfg.intro || {};
    App.introOn = true;
    App._labels = App.r.opt.labels; App.r.opt.labels = false;
    const done = () => App.finishIntro();
    // 默认按配置顺序播放，视频出错就试下一档，最后回退到内置字幕。
    let list = (intro.sources || (intro.video ? [{ src: intro.video }] : [])).slice();
    if (qs.get('intro') !== '4k') list = list.filter(x => !/4k/i.test(x.src));
    if (list.length) {
      const v = (window.IntroHLS && IntroHLS.take()) || document.createElement('video'); v.id = 'intro-video'; v.autoplay = true; v.playsInline = true; v.preload = 'auto';
      introVideo = v;
      const tryNext = () => {
        if (introVideo !== v) return;
        if (v._introHls) { v._introHls = false; App.introSource = 'hls'; const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); return; }     // HLS 出错时 IntroHLS 会再触发一次这里，接着试 mp4
        while (list.length) { const x = list.shift(); if (!x.type || v.canPlayType(x.type)) { v.src = x.src; App.introSource = x.src; const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); return; } }
        introVideo = null; v.remove(); App.introFallback();
      };
      v.onended = done;
      v.onerror = tryNext;
      document.body.append(v);
      tryNext();
      return;
    }
    App.introFallback();
  };
  // 内置的简版片头：镜头从全城慢慢推向中心，三行字依次出现（视频部的成片到了就换掉）
  App.introFallback = function () {
    const f = App.feed, op = App.cfg.opening;
    const n = f.people.filter(p => p.group !== 'system').length;
    const lines = (App.cfg.intro && App.cfg.intro.lines) || ['这座小镇住着 ' + n + ' 个人，每一个都是 AI', '他们自己开会、开公司、买卖股票，没有剧本', '你看到的每一句话，都是他们当时的原话'];
    App.seek(op.hour * HOUR - 50 * 60000); App.speed = 60; App.playing = true;
    App.r.zoom = Math.max(1, Math.round(1 * App.r.dpr));
    const [x0, y0] = App.r.proj(24, 20, 60); App.r.cam.x = x0; App.r.cam.y = y0;
    const [x1, y1] = App.r.proj(op.cam[0], op.cam[1], op.cam[2] || 0); App.r.camTarget = { x: x1, y: y1 };
    App.introTimers = [];
    lines.forEach((ln, i) => App.introTimers.push(setTimeout(() => { document.querySelectorAll('.introcap').forEach(e => e.remove()); const c = document.createElement('div'); c.className = 'introcap'; const sp = document.createElement('span'); sp.textContent = ln; c.append(sp); document.body.append(c); }, 400 + i * 3000)));
    App.introTimers.push(setTimeout(() => App.finishIntro(), 400 + lines.length * 3000 + 800));
  };
  App.finishIntro = function () {
    if (!App.introOn) return;
    App.introOn = false;
    (App.introTimers || []).forEach(clearTimeout);
    if (introVideo) {
      introVideo.onended = introVideo.onerror = null;
      introVideo.pause();
      if (window.IntroHLS) IntroHLS.release(introVideo);
      introVideo.removeAttribute('src');
      introVideo.load();
      introVideo.remove();
      introVideo = null;
    }
    document.querySelectorAll('.introcap').forEach(e => e.remove());
    document.body.classList.remove('intro');
    if (App._labels != null) App.r.opt.labels = App._labels;
    App.r.zoom = Math.max(1, Math.round(App.cfg.opening.zoomCss * App.r.dpr));
    App.tour.go(0);
  };

  // ---------- 片头渲染接口（?capture=1）----------
  // 不开界面、不自己播放；外部脚本逐帧调用 CINE.frame() 再截图。说明见 docs/片头渲染接口.md
  function setupCapture(op) {
    document.body.classList.add('capture');
    const loading = document.getElementById('loading'); if (loading) loading.remove();
    // 随机数固定下来：同一组参数每次渲染完全一样
    let seed = 20261209; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const r = App.r, f = App.feed;
    r.opt.labels = qs.get('labels') === '1'; r.opt.bubbles = qs.get('bubbles') !== '0'; r.opt.money = false;
    let lastT = null;
    window.CINE = {
      opening: { t: op.hour * HOUR, cam: op.cam, zoom: op.zoomCss * r.dpr },
      dayMs: f.dayMs,
      // t：世界毫秒；now：片头里的毫秒（驱动动画、气泡寿命）；cam：[格x, 格y, 抬高像素]；zoom：屏幕像素/世界像素（可以是小数）
      frame(o) {
        const t = o.t != null ? o.t : (lastT != null ? lastT : this.opening.t);
        if (o.events && lastT != null && t > lastT && t - lastT < 6 * HOUR) { const k0 = f.indexAt(lastT), k1 = f.indexAt(t); if (k1 > k0) dispatch(f.events.slice(k0, k1), t); }
        lastT = t; App.t = t;
        if (o.cam) { const [x, y] = r.proj(o.cam[0], o.cam[1], o.cam[2] || 0); r.cam.x = x; r.cam.y = y; }
        if (o.zoom) r.zoom = o.zoom;
        if (o.labels != null) r.opt.labels = !!o.labels;
        if (o.bubbles != null) r.opt.bubbles = !!o.bubbles;
        if (o.cars != null) r.opt.cars = !!o.cars;
        r._t = t; r.frame(t, o.now || 0, o.dt || 33);
        return true;
      },
      // 让某人头上冒一条他真实说过的话（默认取 t 之前他最近的一次决定）
      bubble(who, o) {
        o = o || {};
        const p = f.person[who]; if (!p) return false;
        const L = (f.byPerson[who] || []).filter(e => e.type === 'think' && !e.auto && e.t <= (o.before || App.t + 1));
        const e = L[L.length - 1]; if (!e && !o.text) return false;
        r._now = o.now || r._now || 0;
        r.addBubble({ who, title: p.name + ' · ' + (e ? e.label : ''), text: o.text || App.text.short(e.text, 70), pri: 9, color: window.UI_GROUP_COLOR[p.group], max: 12, meta: e && e.model ? (window.MODEL_NAMES[e.model] || e.model) + (e.cost ? ' · ¥' + e.cost.toFixed(4) : ' · 本地') : null });
        return e ? { t: e.t, text: e.text, model: e.model, cost: e.cost } : true;
      },
      clear() { r.bubbles = []; r.fx = []; r.floats = []; r.coins = []; r.trucks = []; r.fireworks = []; },
      people() { return f.people.map(p => ({ id: p.id, name: p.name, group: p.group, org: p.org, title: p.title })); },
      buildings() { return App.city.buildings.filter(b => b.name).map(b => ({ id: b.id, name: b.name, x: b.x, y: b.y, w: b.w, h: b.h, style: b.style })); },
      where(who, t) { const s = App.sim.byId[who]; if (!s) return null; const st = App.sim.state(s, t); return st; },
    };
    window.__ready = true;
  }
  function bsearch(a, t) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < t) lo = m + 1; else hi = m; } return lo; }

  function bindInput() {
    const cv = document.getElementById('world'), r = App.r;
    let down = null, moved = false;
    cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, cx: r.cam.x, cy: r.cam.y }; moved = false; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) { moved = true; r.follow = null; r.camTarget = null; }
        if (moved) { r.cam.x = down.cx - dx * r.dpr / r.zoom; r.cam.y = down.cy - dy * r.dpr / r.zoom; r.clampCam(); cv.style.cursor = 'grabbing'; }
        return;
      }
      const p = r.pick(e.clientX, e.clientY);
      r.hover = p && p.type !== 'bubble' ? p : null;
      cv.style.cursor = p ? 'pointer' : 'grab';
      let tip = null;
      if (p && p.type === 'p') { const pp = App.feed.person[p.id]; tip = pp.name + ' · ' + App.ui.groupLabel(pp.group) + (pp.title ? ' · ' + pp.title : ''); }
      else if (p && p.type === 'b') { const b = App.city.buildings[p.id]; tip = b.name; }
      else if (p && p.type === 'bubble') tip = '点开看完整想法';
      App.ui.hoverTip(e.clientX, e.clientY, tip);
    });
    cv.addEventListener('pointerup', e => {
      cv.style.cursor = 'grab';
      if (down && !moved) {
        const p = r.pick(e.clientX, e.clientY);
        if (p && p.type === 'bubble') App.select({ type: 'p', id: p.b.who }, false);
        else App.select(p, false);
      }
      down = null;
    });
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const before = r.toWorld(e.clientX, e.clientY);
      const z = Math.max(1, Math.min(12, r.zoom + (e.deltaY < 0 ? 1 : -1)));
      if (z === r.zoom) return;
      r.zoom = z;
      const after = r.toWorld(e.clientX, e.clientY);
      r.cam.x += before[0] - after[0]; r.cam.y += before[1] - after[1]; r.clampCam();
    }, { passive: false });
    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      const fwd = e.key === 'PageDown' || (e.key === 'ArrowRight' && !e.shiftKey) || e.key === 'Enter';
      const back = e.key === 'PageUp' || (e.key === 'ArrowLeft' && !e.shiftKey);
      // 标题页 / 片头：翻页笔任意键往前
      if (document.getElementById('title') && (fwd || e.key === ' ')) { e.preventDefault(); App.playIntro(); return; }
      if (App.introOn && (fwd || e.key === ' ' || e.key === 'Escape')) { e.preventDefault(); App.finishIntro(); return; }
      if (App.tour.active && (fwd || back)) { e.preventDefault(); fwd ? App.tour.next() : App.tour.prev(); return; }
      if (e.key === ' ') { e.preventDefault(); App.playing = !App.playing; App.tour.held = false; App.ui.syncTop(); }
      else if (e.key === 'PageDown') App.tour.next();
      else if (e.key === 'ArrowRight') App.seek(App.t + (e.shiftKey ? HOUR : 10 * MIN));
      else if (e.key === 'ArrowLeft') App.seek(App.t - (e.shiftKey ? HOUR : 10 * MIN));
      else if (e.key === '+' || e.key === '=') r.zoom = Math.min(12, r.zoom + 1);
      else if (e.key === '-') r.zoom = Math.max(1, r.zoom - 1);
      else if (e.key === 'Escape') { App.select(null); App.ui.closeModal(); App.ui.help(false); if (App.tour.active) { App.tour.stop(); App.ui.syncTop(); } App.ui.closeRecap(); }
      else if (e.key === 'f' && App.r.sel && App.r.sel.type === 'p') { r.follow = r.follow ? null : { type: 'p', id: App.r.sel.id }; App.ui.refreshInspector(true); }
      else if (/^[0-5]$/.test(e.key)) App.setSpeed([0, 10, 60, 300, 1800, 7200][+e.key]);
      else if (e.key === 't' || e.key === 'T') { App.tour.active ? App.tour.stop() : App.tour.go(0); App.ui.syncTop(); }
    });
  }

  boot().catch(err => { status('出错了：' + err.message); console.error(err); });
})();
