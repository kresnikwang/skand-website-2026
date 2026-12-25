/* ============================================================
   SKAND — THE GALLERY HALL
   ------------------------------------------------------------
   A classic script (not a module) on purpose: PROJECTS,
   IMAGE_MANIFEST, T and `lang` live in the top-level lexical
   scope of the catalog and inline scripts loaded by index.html, and a classic
   script can read them directly. A module would force us to
   move the data out first.
   ============================================================ */
(() => {
  'use strict';

  const gallery = document.getElementById('work');
  if (!gallery) return;

  const room      = document.getElementById('galleryRoom');
  const scene     = document.getElementById('galleryScene');
  const railFill  = document.getElementById('galleryRailFill');
  const railKnob  = document.getElementById('galleryRailKnob');
  const railTrack = document.getElementById('galleryRailTrack');
  const railCount = document.getElementById('galleryRailCount');
  const railTotal = document.getElementById('galleryRailTotal');
  const railTicks = document.getElementById('galleryRailTicks');
  const hintEl    = document.getElementById('galleryHint');
  const catsEl    = document.getElementById('galleryCats');
  const nowEl     = document.getElementById('galleryNow');
  const copyEl    = gallery.querySelector('.gallery-copy');

  const LQIP = m => (m && m.blur) || '';
  const basename = img => img.split('?')[0].split('/').pop().replace(/\.[^.]+$/, '');
  const pad2 = n => String(n).padStart(2, '0');

  /* ---------- layout ----------
     Every measure is derived from the viewport in computeLayout(). The wall
     leaves room for a deep floor beneath it, because the floor is where the
     works are mirrored; without it the hall reads as a flat billboard. */
  const L = { wallH: 594, floorY: 693, base: 50, top: 30, gap: 20, bay: 50, lead: 120, textW: 210, PAD_X: 640, END_W: 430, hallW: 20000 };
  const PANEL = 640;     // width of one wall panel; the wall repeats at this pitch

  const total   = PROJECTS.length;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- categories ----------
     The hall shows either everything (`all`, hung as one chapter per category)
     or one category. What is on the wall is a list, `visArts`, in hang order;
     every loop below walks that list rather than the complete catalog, and the works
     that are off the wall are display:none. */
  const CATS = [];
  PROJECTS.forEach((p) => { if (!CATS.includes(p.cat)) CATS.push(p.cat); });
  const catCount = {};
  PROJECTS.forEach((p) => { catCount[p.cat] = (catCount[p.cat] || 0) + 1; });
  let activeCat = 'all';
  let visArts = [];
  let chapters = [];
  const catName  = (c) => ((FILTER_LABELS[c] || {})[lang]) || c;
  const catShort = (c) => ((FILTER_SHORT[c] || {})[lang]) || catName(c);
  const worksLabel = (n) => n + ' ' + T.gallery[n === 1 ? 'work1' : 'works'][lang];

  /* The gallery is rehung every day. The visitor's calendar date seeds every
     shuffle, so reload, language changes, filters, resizing and returning from a
     work all keep today's hang. The date itself is set in index.html's <head>,
     which has to know it first to preload the opening work. */
  const today = window.SKAND_DAY;   // { key: '2026-12-25', n: days since 1970 }
  function shuffleFor(key, list) {
    let seed = 2166136261;
    for (const char of key + today.key) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
    const random = () => {
      seed += 0x6D2B79F5;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pool = list.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
  }

  /* Phones: six works a day, covering categories and favouring distinct brands. */
  function selectDailyWorks(projects) {
    const pool = shuffleFor('SKAND-mobile-', projects.map((_, i) => i));
    const selected = [], brands = new Set();
    const take = candidates => {
      const i = candidates.find(i => !brands.has(projects[i].brand)) ?? candidates[0];
      if (i === undefined) return;
      selected.push(i);
      brands.add(projects[i].brand);
    };
    const categories = [...new Set(pool.map(i => projects[i].cat))];
    categories.slice(0, 6).forEach(cat => take(pool.filter(i => projects[i].cat === cat)));
    while (selected.length < Math.min(6, projects.length)) take(pool.filter(i => !selected.includes(i)));
    // Keep visual, keyboard and viewer navigation in the dataset's reading order.
    return selected.sort((a, b) => a - b);
  }
  const dailySelection = new Set(selectDailyWorks(PROJECTS));
  // The same query the stylesheet uses. innerWidth is not: on a phone it reports
  // the width of whatever overflows, and the two layouts would disagree.
  const hallQuery = window.matchMedia('(min-width: 1024px)');
  const isHall = () => hallQuery.matches;
  const featuredArts = () => arts.filter(r => dailySelection.has(r.i));
  const archive = {
    el: document.getElementById('workIndex'),
    close: document.getElementById('workIndexClose'),
    language: document.getElementById('workIndexLanguage'),
    filters: document.getElementById('workIndexFilters'),
    grid: document.getElementById('workIndexGrid'),
    scroll: document.getElementById('workIndexScroll'),
    more: document.getElementById('workIndexMore'),
    status: document.getElementById('workIndexStatus'),
    cat: 'all', items: [], shown: 0, built: false, open: false, lastFocus: null
  };
  const ARCHIVE_BATCH = 12;

  function computeLayout() {
    const pinH = gallery.querySelector('.gallery-pin').offsetHeight || window.innerHeight;
    const pinW = scene.clientWidth;
    L.pinH = pinH;
    L.pinW = pinW;
    L.floorY = Math.round(pinH * 0.77);
    // a tall, narrow window would otherwise get a wall its works cannot fill
    L.wallH = Math.round(Math.min(pinH * 0.66, pinW * 0.62));
    const H = L.wallH;
    L.base  = Math.round(H * 0.085);   // clear wall under the lowest works
    L.top   = Math.round(H * 0.05);
    L.gap   = Math.round(H * 0.034);   // between works in one group
    L.bay   = Math.round(H * 0.095);   // between groups
    L.lead  = Math.round(H * 0.26);    // quiet wall before a new chapter
    L.textW = Math.round(Math.min(250, Math.max(180, H * 0.36)));
    // the opening wall text needs clear wall before the first centrepiece
    L.PAD_X = Math.round(Math.max(430, pinW * 0.445));
    L.END_W = Math.round(Math.min(520, Math.max(300, pinW * 0.3)));
  }

  /* ---------- the hang ----------
     A group is a small composition of works that share one stretch of wall.
     Each returns its width and one [x, y, width] box per work, in the order the
     visitor meets them, and optionally `turn`: how far along the group each one
     becomes the current work (evenly spread if absent). Works are always 16:9 and never cropped, so the height
     follows from the width. */
  const R = 9 / 16;
  const HANGS = {
    // one monumental work, low on the wall so the floor can mirror it
    centrepiece() {
      const w = Math.min(L.wallH * 0.70 / R, L.pinW * 0.54);
      return { w, boxes: [[0, L.wallH - L.base - w * R, w]] };
    },
    // one large work over two small ones
    salon() {
      const avail = L.wallH - L.base - L.top, g = L.gap;
      const w = Math.min((avail - g + g * R / 2) / (R * 1.5), L.pinW * 0.5);
      const s = (w - g) / 2, y = L.wallH - L.base - (w * R + g + s * R);
      return { w, boxes: [[0, y, w], [0, y + w * R + g, s], [s + g, y + w * R + g, s]], turn: [0, 0.5, 0.75] };
    },
    // the same, turned over
    salonFlip() {
      const { w, boxes } = HANGS.salon();
      const g = L.gap, s = (w - g) / 2, y = boxes[0][1];
      return { w, boxes: [[0, y, s], [s + g, y, s], [0, y + s * R + g, w]], turn: [0, 0.25, 0.5] };
    },
    stack(n) {
      const avail = L.wallH - L.base - L.top, g = L.gap;
      const w = Math.min((avail - g * (n - 1)) / n / R, L.pinW * 0.5);
      const y = L.wallH - L.base - (n * w * R + (n - 1) * g);
      return { w, boxes: Array.from({ length: n }, (_, k) => [0, y + k * (w * R + g), w]) };
    }
  };

  /* Which groups follow a chapter's centrepiece. Threes alternate between a
     salon group and a column so no two neighbours repeat; what does not divide
     by three hangs in pairs, so a chapter never ends on a gap. */
  function groupsFor(n) {
    if (n === 1) return ['solo'];
    const pairs = [0, 2, 1][n % 3];
    const threes = Array.from({ length: (n - pairs * 2) / 3 }, (_, k) => ['salon', 'trio', 'salonFlip', 'trio'][k % 4]);
    if (pairs) threes.splice(1, 0, 'pair');
    if (pairs > 1) threes.push('pair');
    return threes;
  }
  const hang = (kind) => kind === 'trio' ? HANGS.stack(3) : kind === 'pair' ? HANGS.stack(2)
    : kind === 'solo' ? HANGS.stack(1) : HANGS[kind]();

  /* Today's order for one chapter. The works marked `hero` take turns as the
     centrepiece, one a day, so it is never the same two days running; the rest
     are shuffled. index.html repeats the turn-taking for its preload. */
  function todaysHang(cat) {
    const works = arts.filter(r => PROJECTS[r.i].cat === cat);
    const heroes = works.filter(r => PROJECTS[r.i].hero);
    const lead = heroes.length ? heroes[today.n % heroes.length] : works[0];
    return { works, lead, rest: shuffleFor('SKAND-hall-' + cat + '-', works.filter(r => r !== lead)) };
  }

  /* Decide what is on the wall and where. `visArts` ends up in walking order:
     each chapter's centrepiece first, then the rest in today's order. */
  function planWall() {
    groups = [];
    chapters = [];
    if (!isHall()) {
      visArts = featuredArts();
      arts.forEach(r => {
        r.on = visArts.includes(r);
        r.el.classList.toggle('is-off', !r.on);
      });
      return;
    }
    const cats = activeCat === 'all' ? CATS : [activeCat];
    visArts = [];
    arts.forEach((r) => { r.on = false; });

    let x = L.PAD_X;
    cats.forEach((cat) => {
      const { works, lead, rest } = todaysHang(cat);
      if (!works.length) return;
      if (chapters.length) x += L.lead;
      const ch = { cat, count: works.length, x, lead };

      const place = (kind, recs) => {
        const { w, boxes, turn } = hang(kind);
        const group = { x, w, n: groups.length, centre: x + w / 2 };
        groups.push(group);
        recs.forEach((r, k) => {
          const [bx, by, bw] = boxes[k];
          Object.assign(r, { on: true, group, order: turn ? turn[k] : k / recs.length, x: x + bx, y: by, w: bw, h: bw * R, centre: x + bx + bw / 2 });
          visArts.push(r);
        });
        x += w;
      };

      place('centrepiece', [lead]);
      ch.textX = x + Math.round(L.bay * 0.9);
      x = ch.textX + L.textW + L.bay;
      let at = 0;
      groupsFor(rest.length).forEach((kind) => {
        if (!rest.length) return;
        const n = kind === 'pair' ? 2 : kind === 'solo' ? 1 : 3;
        place(kind, rest.slice(at, at + n));
        at += n;
        x += L.bay;
      });
      chapters.push(ch);
    });
    L.hallW = x + L.bay + L.END_W;
    arts.forEach((r) => r.el.classList.toggle('is-off', !r.on));
  }

  /* chapter lettering and wall texts depend on the plan, so they are rebuilt
     with it */
  let dyn = [];
  function applyLayout() {
    computeLayout();
    planWall();
    dyn.forEach((el) => el.remove());
    dyn = [];
    arts.forEach((r) => {
      [r.el, r.glow, r.mirror, r.pool].forEach((el) => { el.style.cssText = el === r.glow || el === r.pool ? 'background-image:' + (r.light || 'none') : ''; });
      // forget what the camera last decided; the mobile book has no camera
      [r.el, r.glow, r.mirror, r.pool].forEach((el) => el.classList.remove('is-far', 'is-near'));
      r.lit = -1;
      r.near = null;
    });

    if (!isHall()) {
      arts.forEach(r => {
        r.btn.appendChild(r.captionEl);
        r.el.prepend(r.glow);
        track.appendChild(r.el);
      });
      planes.forEach(([el]) => { el.style.transform = ''; });
      copyEl.style.transform = '';
      observeArtwork();
      return;
    }

    gallery.style.setProperty('--wall-h', L.wallH + 'px');
    gallery.style.setProperty('--floor-y', L.floorY + 'px');
    gallery.style.setProperty('--end-w', L.END_W + 'px');
    // The wall and floor are a fixed stretch of panels that slides back by one
    // panel at a time, so the hall can be any length without a layer to match.
    [wallEl, floorEl].forEach((el) => {
      el.style.left = -Math.ceil(L.pinW * 1.2 / PANEL) * PANEL + 'px';
      el.style.width = Math.ceil(L.pinW * 3 / PANEL + 1) * PANEL + 'px';
    });

    const add = (cls, left, html) => {
      const el = document.createElement('div');
      el.className = cls;
      el.style.left = left + 'px';
      el.innerHTML = html;
      wallPlane.append(el);   // under the light, which is added below
      dyn.push(el);
      return el;
    };
    chapters.forEach((ch) => {
      ch.signEl = add('hall-sign', ch.x, '<h2></h2><span></span>');
      // the lettering stands on the centrepiece's top edge, a little behind it
      ch.signEl.style.bottom = (L.wallH - ch.lead.y + L.wallH * 0.006) + 'px';
      ch.textEl = add('hall-text', ch.textX, '');
      ch.textEl.style.width = L.textW + 'px';
    });
    paintSigns();
    endWall.style.left = (L.hallW - L.END_W) + 'px';
    endLight.style.left = (L.hallW - L.END_W * 1.3) + 'px';

    const floorDepth = L.pinH - L.floorY;
    visArts.forEach((r) => {
      const px = (el, x, y, w, h) => Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
      r.frame.appendChild(r.captionEl);
      Object.assign(r.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px' });
      px(r.glow, r.x - r.w * 0.42, r.y - r.h * 0.6, r.w * 1.84, r.h * 2.2);
      // only works low on the wall have a reflection that lands on screen
      const clear = L.wallH - r.y - r.h;
      r.low = clear < floorDepth;
      if (r.low) {
        px(r.mirror, r.x, L.wallH + clear, r.w, Math.min(r.h, floorDepth * 1.3));
        px(r.pool, r.x - r.w * 0.3, 0, r.w * 1.6, Math.min(620, r.w * 0.95));
      }
      // tab order and reading order follow the walk
      wallPlane.append(r.glow);
      mirrorPlane.append(r.mirror);
      floorPlane.append(r.pool);
      track.insertBefore(r.el, endWall);
    });
    observeArtwork();
  }

  function paintSigns() {
    const loc = v => (v && typeof v === 'object' ? (v[lang] || v.en || '') : (v || ''));
    chapters.forEach((ch) => {
      if (!ch.signEl) return;
      const p = PROJECTS[ch.lead.i];
      ch.signEl.lang = ch.textEl.lang = lang === 'zh' ? 'zh-CN' : 'en';
      ch.signEl.firstChild.textContent = catName(ch.cat);
      ch.signEl.lastChild.textContent = worksLabel(ch.count);
      ch.textEl.textContent = loc(p.summary);
    });
  }
  // museum label convention: the title, then the year
  const workTitle = (p) => p.name + (p.year ? ', ' + p.year : '');

  /* ============================================================
     BUILD THE HALL
     ============================================================ */
  const arts = [];
  let groups = [];
  let track, wallPlane, mirrorPlane, floorPlane, wallEl, floorEl, endWall, endLight;
  let planes = [];   // [element, where it stands relative to the works]
  function buildRoom() {
    room.innerHTML =
      '<div class="hall-sheet"><div class="hall-plane hall-plane--wall"><div class="hall-wall"></div></div></div>' +
      '<div class="hall-sheet"><div class="hall-plane hall-plane--mirror"></div></div>' +
      '<div class="hall-sheet"><div class="hall-plane hall-plane--floor"><div class="hall-floor"></div><i class="hall-endlight"></i></div></div>' +
      '<div class="hall-sheet hall-sheet--works"><div class="hall-plane hall-track">' +
      // The last light in the hall is SKAND's own, and it is a way through:
      // it hands the visitor on to About.
      '<a class="hall-endwall" href="#about" draggable="false"><span class="hall-endwall-title"></span></a></div></div>';
    [track, wallPlane, mirrorPlane, floorPlane, wallEl, floorEl, endWall, endLight] =
      ['track', 'plane--wall', 'plane--mirror', 'plane--floor', 'wall', 'floor', 'endwall', 'endlight'].map(c => room.querySelector('.hall-' + c));
    // the works hang 42px proud of the wall, so they drift against it as you walk
    planes = [[wallPlane, '-42px)'], [mirrorPlane, '0px)'], [floorPlane, '-42px) rotateX(90deg)'], [track, '0px)']];
    if (!reduced.matches) room.classList.add('is-out');

    PROJECTS.forEach((p, i) => {
      const art = document.createElement('div');
      art.className = 'hall-art' + (p.hero ? ' is-lead' : '');
      const man = IMAGE_MANIFEST[basename(p.img)] || {};

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hall-art-btn';
      btn.dataset.idx = i;
      // The caption is only shown in the mobile book. In the hall the works
      // hang clean and one large label names whichever you are standing at.
      btn.innerHTML =
        '<span class="hall-art-frame">' +
          '<i class="hall-art-lqip" style="background-image:url(' + LQIP(man) + ')"></i>' +
          // draggable="false": a press on an <img> otherwise starts a native
          // image drag, which swallows every pointermove after it — the hall
          // would stop following the cursor 40px in and the drag would commit
          '<img alt="" decoding="async" draggable="false" width="1000" height="563">' +
          '<span class="hall-art-caption">' +
            '<span class="hall-art-brand"></span>' +
            '<span class="hall-art-name"></span>' +
          '</span>' +
        '</span>';
      art.appendChild(btn);

      const layer = (cls) => { const el = document.createElement('div'); el.className = cls; return el; };
      const rec = {
        i, el: art, btn, on: true, shown: false, lit: -1, near: null, light: '',
        img: btn.querySelector('img'), frame: btn.querySelector('.hall-art-frame'),
        captionEl: btn.querySelector('.hall-art-caption'),
        brandEl: btn.querySelector('.hall-art-brand'), nameEl: btn.querySelector('.hall-art-name'),
        // what the work does to the room: light on the wall, its reflection in
        // the floor, and light across the floor
        glow: layer('hall-glow'), mirror: layer('hall-mirror'), pool: layer('hall-pool')
      };
      rec.mirror.innerHTML = '<img alt="" decoding="async" draggable="false">';
      arts.push(rec);
    });

    buildChips();
    applyLayout();
    renderCaptions();
  }

  /* ---------- category chips ---------- */
  function buildChips() {
    if (!catsEl) return;
    const list = ['all'].concat(CATS);
    catsEl.innerHTML = list.map((c) =>
      '<button type="button" class="gallery-cat" data-cat="' + c + '" aria-pressed="false">' +
        '<span class="gallery-cat-name"></span><span class="gallery-cat-n">' +
        (c === 'all' ? total : catCount[c]) + '</span>' +
      '</button>').join('');
    catsEl.addEventListener('click', (e) => {
      const b = e.target.closest('.gallery-cat');
      if (b) setCategory(b.dataset.cat);
    });
  }

  function paintChips() {
    if (!catsEl) return;
    catsEl.setAttribute('aria-label', T.gallery.filter[lang]);
    catsEl.querySelectorAll('.gallery-cat').forEach((b) => {
      const c = b.dataset.cat;
      b.querySelector('.gallery-cat-name').textContent = c === 'all' ? FILTER_LABELS.all[lang] : catShort(c);
      b.classList.toggle('is-active', c === activeCat);
      b.setAttribute('aria-pressed', c === activeCat ? 'true' : 'false');
    });
  }

  function renderCaptions() {
    arts.forEach((rec, i) => {
      const p = PROJECTS[i];
      rec.brandEl.textContent = p.brand;
      rec.nameEl.textContent = p.name;
      rec.btn.setAttribute('aria-label', p.brand + ' — ' + p.name + ' — ' + catName(p.cat));
    });
    endWall.firstChild.innerHTML = T.gallery.end[lang];
    endWall.lang = lang === 'zh' ? 'zh-CN' : 'en';
    paintSigns();
    paintChips();
    paintMobileLabels();
    focused = -1;      // repaint the label and the chapter in the next frame
    shownCat = null;
    labelled = -1;
  }

  /* ---------- artwork loading ----------
     In the hall the camera decides (see render): a work is fetched when it is
     within about a screen and a half. The mobile book is ordinary scrolling
     content, so an observer does it there. */
  let io = null;
  function observeArtwork() {
    if (io) io.disconnect();
    io = null;
    const first = visArts[0];
    if (first && !first.shown) {
      first.img.fetchPriority = 'high';   // the largest thing on the first screen
      loadArtwork(first);
    }
    if (isHall()) return;
    if (!('IntersectionObserver' in window)) { visArts.forEach(loadArtwork); return; }
    io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const rec = arts.find(r => r.el === e.target);
        if (rec) { loadArtwork(rec); io.unobserve(e.target); }
      });
    }, { rootMargin: '600px 0px' });
    visArts.forEach(r => io.observe(r.el));
  }
  function loadArtwork(rec) {
    if (rec.shown) return;
    rec.shown = true;
    const p = PROJECTS[rec.i];
    const man = IMAGE_MANIFEST[basename(p.img)] || {};
    const settle = () => {
      rec.frame.classList.add('is-loaded');
      rec.mirror.firstChild.src = rec.img.src;   // same file, already decoded
    };
    rec.img.addEventListener('load', settle, { once: true });
    rec.img.addEventListener('error', settle, { once: true });
    rec.img.src = (isHall() && man.wall) || man.webp || p.img;
    rec.img.alt = p.brand + ' — ' + p.name;
    lightOf(rec);
  }

  /* ---------- the light a work gives off ----------
     Read from the 20x11 placeholder every work already carries, so it costs no
     request: lift the saturation, melt it by scaling through a few pixels, and
     fade it to nothing at the edges. The left of the picture lights the left of
     the wall, the way a real lightbox would. */
  function lightOf(rec) {
    if (rec.lightWork) return rec.lightWork;
    rec.lightWork = new Promise((done) => {
      const src = LQIP(IMAGE_MANIFEST[basename(PROJECTS[rec.i].img)]);
      if (!src) { done(''); return; }
      const im = new Image();
      im.onerror = () => done('');
      im.onload = () => {
        const canvas = (w, h) => {
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const x = c.getContext('2d', { willReadFrequently: w < 30 });
          x.imageSmoothingQuality = 'high';
          return [c, x];
        };
        const [a, ax] = canvas(20, 11);
        ax.drawImage(im, 0, 0, 20, 11);
        const data = ax.getImageData(0, 0, 20, 11), px = data.data;
        let peak = 1;
        for (let k = 0; k < px.length; k += 4) peak = Math.max(peak, px[k], px[k + 1], px[k + 2]);
        const gain = Math.min(2.2, 300 / peak);
        for (let k = 0; k < px.length; k += 4) {
          const l = px[k] * 0.3 + px[k + 1] * 0.59 + px[k + 2] * 0.11;
          for (let c = 0; c < 3; c++) px[k + c] = (l + (px[k + c] - l) * 2) * gain;
        }
        ax.putImageData(data, 0, 0);
        let from = a;
        [[6, 4], [12, 8], [24, 16], [48, 32]].forEach(([w, h]) => {
          const [c, x] = canvas(w, h);
          x.drawImage(from, 0, 0, w, h);
          from = c;
        });
        const [out, ox] = canvas(96, 64);
        ox.drawImage(from, 0, 0, 96, 64);
        ox.globalCompositeOperation = 'destination-in';
        ox.scale(96, 64);
        const fade = ox.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5);
        // eased, so the light has no visible rim
        for (let s = 0; s <= 10; s++) fade.addColorStop(s / 10, 'rgba(0,0,0,' + Math.pow(Math.cos(s / 10 * Math.PI / 2), 1.5).toFixed(3) + ')');
        ox.fillStyle = fade;
        ox.fillRect(0, 0, 1, 1);
        rec.light = 'url(' + out.toDataURL() + ')';
        rec.glow.style.backgroundImage = rec.pool.style.backgroundImage = rec.light;
        done(rec.light);
      };
      im.src = src;
    });
    return rec.lightWork;
  }

  /* ============================================================
     MOBILE WORK BOOK / COMPLETE INDEX
     ============================================================ */
  function paintMobileLabels() {
    document.getElementById('mobileWorkTitle').textContent = T.gallery.selected[lang];
    document.getElementById('mobileWorkCount').textContent = worksLabel(featuredArts().length);
    document.querySelectorAll('.mobile-work-entry-label').forEach(el => { el.textContent = T.gallery.viewAll[lang]; });
    document.querySelectorAll('.mobile-work-entry-count').forEach(el => { el.textContent = pad2(total); });
    document.getElementById('workIndexTitleLabel').textContent = T.gallery.allWork[lang];
    document.getElementById('workIndexTotal').textContent = pad2(total);
    archive.close.setAttribute('aria-label', T.gallery.closeIndex[lang]);
    archive.language.textContent = lang === 'en' ? '中文' : 'EN';
    archive.language.setAttribute('aria-label', lang === 'en' ? 'Switch to Chinese' : '切换到英文');
    archive.language.lang = lang === 'en' ? 'zh' : 'en';
    archive.more.textContent = T.gallery.loadMore[lang];
    archive.filters.setAttribute('aria-label', T.gallery.filter[lang]);
    archive.filters.querySelectorAll('[data-cat]').forEach(b => {
      const c = b.dataset.cat;
      b.querySelector('.work-index-filter-label').textContent = c === 'all' ? FILTER_LABELS.all[lang] : catShort(c);
      b.classList.toggle('is-active', c === archive.cat);
      b.setAttribute('aria-pressed', String(c === archive.cat));
    });
    archive.grid.querySelectorAll('[data-idx]').forEach(b => {
      const p = PROJECTS[Number(b.dataset.idx)];
      b.setAttribute('aria-label', p.brand + ' — ' + p.name + ' — ' + catName(p.cat));
      b.querySelector('.work-index-category').textContent = catShort(p.cat);
    });
    if (archive.built) {
      archive.status.textContent = T.gallery.showing[lang].replace('{shown}', archive.shown).replace('{total}', archive.items.length);
      archive.more.hidden = archive.shown >= archive.items.length;
    }
  }

  function buildArchiveFilters() {
    archive.filters.innerHTML = ['all'].concat(CATS).map(c =>
      '<button type="button" class="work-index-filter" data-cat="' + c + '" aria-pressed="false">' +
      '<span class="work-index-filter-label"></span><span class="work-index-filter-count">' +
      (c === 'all' ? total : catCount[c]) + '</span></button>').join('');
  }

  function resetArchive() {
    archive.items = arts.filter(r => archive.cat === 'all' || PROJECTS[r.i].cat === archive.cat);
    archive.grid.replaceChildren();
    archive.shown = 0;
    archive.scroll.scrollTop = 0;
    archive.built = true;
    appendArchive();
  }

  function appendArchive() {
    const next = archive.items.slice(archive.shown, archive.shown + ARCHIVE_BATCH);
    const frag = document.createDocumentFragment();
    next.forEach(rec => {
      const p = PROJECTS[rec.i];
      const man = IMAGE_MANIFEST[basename(p.img)] || {};
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'work-index-card';
      b.dataset.idx = rec.i;
      b.innerHTML = '<span class="work-index-frame"><img alt="" loading="lazy" decoding="async" draggable="false" width="1000" height="563"></span>' +
        '<span class="work-index-brand"></span><span class="work-index-name"></span><span class="work-index-category"></span>';
      b.querySelector('img').src = man.webp || p.img;
      b.querySelector('.work-index-brand').textContent = p.brand;
      b.querySelector('.work-index-name').textContent = p.name;
      frag.appendChild(b);
    });
    archive.grid.appendChild(frag);
    archive.shown += next.length;
    paintMobileLabels();
    return next;
  }

  // Both overlays share one iOS-safe scroll lock. Closing a work leaves the
  // index locked and keeps its own scroll position until the index closes.
  let lockDepth = 0, lockedY = 0, previousScrollBehavior = '', restorationTimer = 0;
  function lockPage() {
    if (lockDepth++ > 0) return;
    lockedY = window.scrollY;
    frozenScrollY = lockedY;
    previousScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    Object.assign(document.body.style, { position: 'fixed', top: '-' + lockedY + 'px', left: '0', right: '0', width: '100%', overflow: 'hidden' });
  }
  function unlockPage() {
    if (!lockDepth || --lockDepth > 0) return;
    ['position', 'top', 'left', 'right', 'width', 'overflow'].forEach(k => { document.body.style[k] = ''; });
    window.scrollTo(0, lockedY);
    document.documentElement.style.scrollBehavior = previousScrollBehavior;
    frozenScrollY = null;
    // Not straight away: this often runs inside popstate, and Safari restores
    // the old position after it if it finds 'auto' by then.
    clearTimeout(restorationTimer);
    restorationTimer = setTimeout(() => { if (!lockDepth) history.scrollRestoration = 'auto'; }, 400);
  }
  function syncOverlayInert() {
    document.getElementById('pageWrapper').inert = archive.open || viewer.open;
    document.querySelector('nav').inert = archive.open || viewer.open;
    archive.el.inert = viewer.open;
  }
  function pushOverlay(kind, source, i) {
    // The overlays restore the page themselves (lockPage), sometimes to a new
    // place: closing a work you paged to walks the hall there. Left on auto, the
    // browser would put the old position back right after. Reset in unlockPage.
    history.scrollRestoration = 'manual';
    history.pushState({ ...history.state, skandWorkOverlay: kind, skandWorkSource: source, skandWorkId: i,
      skandWorkSelection: source === 'featured' ? viewer.items.map(r => r.i) : null,
      skandWorkCategory: source === 'hall' ? activeCat : archive.cat }, '', location.href);
  }
  function openArchive(push = true) {
    if (archive.open) return;
    if (typeof closeMobileNav === 'function') closeMobileNav();
    archive.lastFocus = document.activeElement?.matches('button, a')
      ? document.activeElement
      : document.querySelector(isHall() ? '.nav-logo a' : '.mobile-work-entry-top');
    if (!archive.built) resetArchive();
    archive.open = true;
    archive.el.hidden = false;
    lockPage();
    syncOverlayInert();
    if (push) pushOverlay('index', 'index');
    archive.close.focus({ preventScroll: true });
  }
  function closeArchive(fromHistory = false) {
    if (!archive.open || viewer.open) return;
    if (!fromHistory && history.state?.skandWorkOverlay === 'index') { history.back(); return; }
    archive.open = false;
    archive.el.hidden = true;
    syncOverlayInert();
    unlockPage();
    const returnFocus = archive.lastFocus?.getClientRects().length ? archive.lastFocus
      : document.querySelector(isHall() ? '.nav-logo a' : '.mobile-work-entry-top');
    returnFocus?.focus({ preventScroll: true });
  }

  document.querySelectorAll('[data-open-work-index]').forEach(b => b.addEventListener('click', () => openArchive()));
  archive.close.addEventListener('click', () => closeArchive());
  archive.language.addEventListener('click', () => setLang(lang === 'en' ? 'zh' : 'en'));
  archive.more.addEventListener('click', () => {
    const added = appendArchive();
    // Move keyboard focus into the new batch, rather than leave it on a
    // button that moves down or disappears after the final batch.
    if (added.length) archive.grid.querySelector('[data-idx="' + added[0].i + '"]').focus({ preventScroll: true });
  });
  archive.filters.addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (!b || b.dataset.cat === archive.cat) return;
    archive.cat = b.dataset.cat;
    resetArchive();
    history.replaceState({ ...history.state, skandWorkCategory: archive.cat }, '', location.href);
  });
  archive.grid.addEventListener('click', e => {
    const b = e.target.closest('[data-idx]');
    if (b) openViewer(Number(b.dataset.idx), 'index');
  });
  document.addEventListener('keydown', e => {
    if (!archive.open || viewer.open) return;
    if (e.key === 'Escape') { e.preventDefault(); closeArchive(); return; }
    if (e.key !== 'Tab') return;
    const buttons = Array.from(archive.el.querySelectorAll('button')).filter(b => !b.hidden);
    const first = buttons[0], last = buttons[buttons.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ============================================================
     CAMERA
     ============================================================ */
  let maxCam = 0, walkTravel = 1, sectionTop = 0;
  let cam = 0, targetCam = 0, dragOffset = 0;
  let frozenScrollY = null;   // set while the viewer holds the page still
  let focused = -1, shownCat = null, rafId = 0, pinned = true;
  let hovered = null, labelled = -1;

  /* The visitor walks along the wall with their head turned slightly down the
     hall. The wall slides through a pivot fixed on screen (the vanishing point)
     and turns around it, so a work is the same size at the end of the walk as
     at the beginning. A hall coordinate x therefore does not land at x - cam on
     screen; project() and camAt() are the two directions of that mapping.
     persp, origin and yaw are read back off the CSS: one source of truth. */
  let persp = 1200, originX = 0, baseYaw = 0, viewW = 1440;
  let cosY = 1, sinY = 0;
  function readPerspective() {
    const cs = getComputedStyle(scene);
    viewW = scene.clientWidth;
    persp = parseFloat(cs.getPropertyValue('--hall-persp')) || 1200;
    originX = (parseFloat(cs.getPropertyValue('--hall-origin-x')) || 46) / 100 * viewW;
    baseYaw = parseFloat(cs.getPropertyValue('--hall-yaw')) || 0;
    cosY = Math.cos(baseYaw * Math.PI / 180);
    sinY = Math.sin(baseYaw * Math.PI / 180);
  }
  // screen x of hall coordinate x when the camera stands at c
  function project(x, c) {
    const s = x - c - originX;
    return originX + s * cosY * persp / (persp + s * sinY);
  }
  // the camera position that puts hall coordinate x at screenX
  function camAt(x, screenX) {
    const d = screenX - originX;
    return x - originX - d * persp / (persp * cosY - d * sinY);
  }
  const clampCam = (c) => Math.min(maxCam, Math.max(0, c));
  const camFacing = (x) => clampCam(camAt(x, viewW / 2));
  // Where to stand for one particular work: facing it, but no further than the
  // stretch in which it is the current one, so the label agrees.
  function camFor(r) {
    const next = visArts[visArts.indexOf(r) + 1];
    const to = Math.max(r.key + 2, next ? next.key - 2 : maxCam);
    return clampCam(Math.min(to, Math.max(r.key + 2, camFacing(r.centre))));
  }

  /* ---------- pace ----------
     Scroll position is still the single source of truth, but the walk is not
     uniform: it slows in front of every group of works, most of all at the
     centrepieces, and picks up between them, so it is easy to stop at one.
     `pace[k]` is the share of the scroll spent by the time the camera has
     covered k/N of the hall. It only ever rises, so it works both ways. */
  const PACE_N = 480;
  const pace = new Float64Array(PACE_N + 1);
  function buildPace() {
    const leads = new Set(chapters.map(ch => ch.lead.group));
    const stops = groups.map(g => leads.has(g) ? [camFacing(g.centre), viewW * 0.2, 1.7] : [camFacing(g.centre), viewW * 0.1, 1]);
    for (let k = 1; k <= PACE_N; k++) {
      const c = (k - 0.5) / PACE_N * maxCam;
      let slow = 1;
      stops.forEach(([s, reach, much]) => { const d = (c - s) / reach; slow += much * Math.exp(-d * d); });
      pace[k] = pace[k - 1] + slow;
    }
    const all = pace[PACE_N];
    for (let k = 1; k <= PACE_N; k++) pace[k] /= all;
  }
  function scrollShare(c) {
    const f = maxCam > 0 ? clampCam(c) / maxCam * PACE_N : 0;
    const k = Math.min(PACE_N - 1, Math.floor(f));
    return pace[k] + (pace[k + 1] - pace[k]) * (f - k);
  }
  function camAtShare(p) {
    let lo = 0, hi = PACE_N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pace[m] <= p) lo = m; else hi = m; }
    const span = pace[hi] - pace[lo];
    return (lo + (span > 0 ? (p - pace[lo]) / span : 0)) / PACE_N * maxCam;
  }

  let copyX = 0, copyRight = 0;
  function measure() {
    sectionTop = gallery.offsetTop;
    const pin = gallery.querySelector('.gallery-pin');
    readPerspective();

    // Scroll length follows the walk length: two pixels of wall for one of
    // scroll on average. Any faster and a small gesture overshoots the work you
    // meant to stop at. Below 1024 the section sizes itself.
    if (isHall()) {
      const pinH = pin.offsetHeight;
      maxCam = Math.max(0, camAt(L.hallW, viewW + 24));   // the end wall runs off the edge
      buildPace();
      const walk = maxCam <= 1 ? pinH * 0.25 : Math.max(pinH * 0.9, maxCam / 2);
      // Let the end wall settle before normal scroll lifts the whole hall.
      const endHold = Math.round(pinH * 0.2);
      walkTravel = Math.round(walk);
      gallery.style.height = (pinH + walkTravel + endHold) + 'px';
      copyX = copyEl.offsetLeft + copyEl.offsetWidth / 2;
      copyRight = copyEl.offsetLeft + copyEl.offsetWidth;
    } else {
      maxCam = 0;
      gallery.style.height = '';
      walkTravel = Math.max(1, gallery.offsetHeight - pin.offsetHeight);
    }
    // When each work becomes "the current one": as its share of the group
    // crosses the middle of the screen. Clamped and non-decreasing, so the last
    // work is reachable and the counter only moves forward as the camera does.
    let prev = 0;
    visArts.forEach((r) => {
      if (r.group) prev = Math.max(prev, clampCam(camAt(r.group.x + r.group.w * r.order - L.bay / 2, viewW / 2)));
      r.key = prev;
    });
    paintRail();
  }

  function scrollCam() {
    // The viewer's scroll lock pins body with position:fixed, which collapses
    // the document — window.scrollY reads 0 while it is held. Without this the
    // hall would snap back to work 01 behind the overlay and jump on close.
    const y = frozenScrollY !== null ? frozenScrollY : window.scrollY;
    return camAtShare(Math.min(1, Math.max(0, (y - sectionTop) / walkTravel)));
  }

  /* index into visArts of the work the camera has most recently reached */
  function focusIndexFor(c) {
    let f = 0;
    for (let k = 0; k < visArts.length; k++) {
      if (visArts[k].key <= c + 0.5) f = k; else break;
    }
    return f;
  }

  /* the parts of the rail that depend on what is on the wall: totals, and
     where each chapter's centrepiece hangs along the track */
  function paintRail() {
    const n = visArts.length;
    if (railTotal) railTotal.textContent = pad2(n);
    if (viewer.total && !viewer.open) viewer.total.textContent = pad2(n);
    if (railTrack) railTrack.setAttribute('aria-valuemax', String(n));
    if (!railTicks) return;
    railTicks.innerHTML = chapters.length < 2 || maxCam <= 0 ? '' : chapters.map(ch =>
      '<i style="left:' + (camFacing(ch.lead.centre) / maxCam * 100).toFixed(2) + '%"></i>').join('');
  }

  /* One label for the whole hall: whichever work is under the pointer, or else
     the one you are standing at. It waits for the camera to slow down, so it
     never flickers through names mid-stride. */
  function paintLabel(rec) {
    if (!rec || rec.i === labelled) return;
    labelled = rec.i;
    const p = PROJECTS[rec.i];
    nowEl.children[0].textContent = p.brand;
    nowEl.children[1].textContent = workTitle(p);
    if (!reduced.matches && nowEl.animate) nowEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
  }

  let pull = 0, yaw = 0, speed = 0;    // how the camera is held; see tick()
  let lastPose = '', dimming = false, panelAt = NaN;
  // dt in seconds; left out, everything lands at once (first paint, jumps)
  function render(dt = Infinity) {
    if (!isHall()) {
      gallery.classList.remove('is-walking', 'is-away', 'is-fast');
      return;
    }
    const pose = [cam.toFixed(2), pull.toFixed(4), yaw.toFixed(3), focused, labelled, hovered && hovered.i, activeCat].join();
    if (pose === lastPose && !dimming) return;     // standing still costs nothing
    lastPose = pose;

    // Written straight onto the few elements that move. As custom properties
    // they would restyle every work in the hall on every frame.
    const pose3d = 'translate3d(' + originX + 'px,0,' + (-170 * pull).toFixed(2) + 'px) rotateY(' + (baseYaw + yaw).toFixed(3) + 'deg) translate3d(' + (-cam - originX).toFixed(2) + 'px,0,';
    planes.forEach(([el, stand]) => { el.style.transform = pose3d + stand; });
    const panel = originX + Math.floor(cam / PANEL) * PANEL;
    if (panel !== panelAt) {
      panelAt = panel;
      wallEl.style.transform = floorEl.style.transform = 'translate3d(' + panel + 'px,0,0)';
    }

    // The opening text is lettered on the same wall, so it is walked past.
    const shift = project(copyX, cam) - project(copyX, 0);
    const away = copyRight + shift < -40;
    copyEl.style.transform = away ? '' : 'translate3d(' + shift.toFixed(2) + 'px,0,0)';
    gallery.classList.toggle('is-away', away);

    const f = focusIndexFor(cam);
    if (f !== focused) {
      focused = f;
      if (railCount) railCount.textContent = pad2(f + 1);
      if (railTrack) railTrack.setAttribute('aria-valuenow', String(f + 1));
    }

    const half = viewW / 2, settle = ease(5.5, dt);
    dimming = false;
    for (let i = 0; i < visArts.length; i++) {
      const r = visArts[i];
      const sx = project(r.centre, cam);
      const reach = r.w * 0.95;        // the light is wider than the work
      const near = sx > -reach - 120 && sx < viewW + reach + 120;
      if (!r.shown && sx > -viewW && sx < viewW * 2.4) loadArtwork(r);
      if (near !== r.near) {
        r.near = near;
        if (near) r.lit = -1;
        r.el.classList.toggle('is-far', !near);
        r.glow.classList.toggle('is-near', near);
        r.mirror.classList.toggle('is-near', near && r.low);
        r.pool.classList.toggle('is-near', near && r.low);
      }
      if (!near) continue;
      // Full light in front of you, falling to standby at the edges; the work
      // you are standing at is a step brighter than its neighbours.
      const d = Math.abs(sx - half) / (half * 1.25);
      const here = i === focused || r === hovered;
      const goal = here ? 1 : Math.max(0.24, Math.min(0.68, 1.12 - d * 0.95));
      // Eased here rather than with a CSS transition: the goal moves with the
      // camera, and restarting dozens of transitions a frame is what costs.
      let lit = r.lit < 0 ? goal : r.lit + (goal - r.lit) * settle;
      if (Math.abs(goal - lit) < 0.008) lit = goal; else dimming = true;
      if (lit !== r.lit) {
        r.lit = lit;
        r.el.style.opacity = lit.toFixed(3);
        r.glow.style.opacity = (Math.pow(lit, 1.4) * 0.92).toFixed(3);
        if (r.low) {
          r.mirror.style.opacity = lit.toFixed(3);
          r.pool.style.opacity = (Math.pow(lit, 1.4) * 0.8).toFixed(3);
        }
      }
    }

    const fast = Math.abs(speed) > 1500;
    gallery.classList.toggle('is-fast', fast && !hovered);
    if (!fast || hovered) paintLabel(hovered || visArts[focused]);

    // Name the next chapter shortly before its centrepiece reaches the middle.
    const at = visArts[focusIndexFor(Math.min(maxCam, cam + viewW * 0.12))];
    const showHere = activeCat === 'all' && at ? PROJECTS[at.i].cat : '';
    if (showHere !== shownCat) {
      shownCat = showHere;
      if (catsEl) catsEl.querySelectorAll('.gallery-cat').forEach((b) => b.classList.toggle('is-here', !!showHere && b.dataset.cat === showHere));
    }
    const frac = maxCam > 0 ? cam / maxCam : 0;
    if (railFill) railFill.style.transform = 'scaleX(' + frac.toFixed(4) + ')';
    if (railKnob) railKnob.style.left = (frac * 100).toFixed(2) + '%';
    gallery.classList.toggle('is-walking', cam > 60);
    gallery.classList.toggle('is-arriving', maxCam > 0 && maxCam - cam < L.END_W);
  }

  /* ---------- how the camera is held ----------
     At speed the visitor steps back from the wall and turns to look where they
     are going; as they slow, the hall comes back up close. Standing still, the
     pointer turns the head a degree or so. All of it is relative to the pivot,
     so none of it moves the walk itself. */
  let look = 0, lastTick = 0, pointerX = -1, pointerY = -1;
  const ease = (k, dt) => 1 - Math.exp(-k * dt);   // same feel at 60 and 120Hz
  function tick(now) {
    const dt = Math.min(0.05, lastTick ? (now - lastTick) / 1000 : 1 / 60);
    lastTick = now;
    targetCam = clampCam(scrollCam() + dragOffset);
    const before = cam;
    cam = reduced.matches ? targetCam : cam + (targetCam - cam) * ease(11, dt);
    if (Math.abs(targetCam - cam) < 0.4) cam = targetCam;
    if (!reduced.matches && dt > 0) {
      speed += ((cam - before) / dt - speed) * ease(9, dt);
      const pace = Math.max(-1, Math.min(1, speed / 5200));
      pull += (Math.abs(pace) - pull) * ease(3.2, dt);
      yaw += (pace * 3 + (dragging ? 0 : look * 1.1) - yaw) * ease(3.6, dt);
      if (Math.abs(speed) < 1) {
        // The wall has come to rest under a pointer that did not move: light the
        // work it is now over, which is the one a click would open.
        if (speed && !dragging && pointerX >= 0) hovered = recAt(document.elementFromPoint(pointerX, pointerY));
        speed = 0;
      }
      if (pull < 0.0004) pull = 0;
    }
    render(reduced.matches ? Infinity : dt);
    rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!isHall()) return;
    if (rafId) return;
    lastTick = 0;
    rafId = requestAnimationFrame(tick);
  }
  function stopLoop() {
    if (!rafId) return;
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  // put the camera where the page is, with no walk in between
  function snapCam() {
    cam = targetCam = scrollCam();
    speed = 0;
    lastPose = '';
    render();
  }

  /* ---------- lights ----------
     The hall opens dark and the works come on one group after another, walking
     away from you. Used once on arrival and again when a category re-hangs. */
  let lightsTimer = 0;
  function lightsOn() {
    if (!room.classList.contains('is-out')) return;
    clearTimeout(lightsTimer);
    const lit = isHall() ? visArts.filter(r => r.near) : [];
    const first = lit.length ? lit[0].group.n : 0;
    lit.forEach((r) => [r.el, r.glow, r.mirror, r.pool].forEach((el, k) => {
      el.style.transitionDelay = ((r.group.n - first) * 170 + r.order * 150 + (k ? 90 : 0)).toFixed(0) + 'ms';
    }));
    room.classList.add('is-lighting');
    void room.offsetWidth;
    room.classList.remove('is-out');
    lightsTimer = setTimeout(() => {
      room.classList.remove('is-lighting');
      lit.forEach((r) => [r.el, r.glow, r.mirror, r.pool].forEach((el) => { el.style.transitionDelay = ''; }));
    }, 2200);
  }

  /* ============================================================
     INPUT — scroll position is the single source of truth.
     Keys and the rail scroll the page; drag previews live and
     commits on release. Nothing fights the scroll position.
     ============================================================ */
  /* `smooth: false` must be 'instant', not 'auto': 'auto' defers to the CSS
     scroll-behavior, and html sets `scroll-behavior: smooth` (index.html:33),
     so 'auto' would still animate. */
  function scrollToCam(c, smooth = true) {
    window.scrollTo({ top: sectionTop + scrollShare(c) * walkTravel, behavior: smooth && !reduced.matches ? 'smooth' : 'instant' });
  }

  let dragging = false, dragX = 0, startX = 0, startY = 0, didDrag = false;
  let flick = 0, flickAt = 0;   // px/ms of the last stretch of a drag
  let pressed = null;           // the work under the pointer when it went down

  const DRAG_SLOP = 8;   // px from the press point before it is a drag, not a click

  scene.addEventListener('pointerdown', (e) => {
    if (!isHall() || e.button !== 0) return;
    dragging = true;
    dragX = startX = e.clientX;
    startY = e.clientY;
    didDrag = false;
    flick = 0;
    flickAt = e.timeStamp;
    // Pressing stops the walk where it stands, and the work that was under the
    // pointer is the one a click opens, even if the wall slid on a little before
    // the release (the browser then reports the click on neither work).
    pressed = recAt(e.target);
    if (Math.abs(targetCam - cam) > 1) scrollToCam(cam, false);
    // No setPointerCapture anywhere in this drag. Capturing on press retargets
    // pointerup/click to .gallery-scene, so a tap on a work never opens it;
    // capturing later (once past the slop) silently starves pointermove of
    // everything after the first event. Release is listened for on window
    // instead (below), so letting go over the nav or outside the page still
    // ends the drag.
  });

  scene.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (!didDrag) {
      // straight-line distance from the press, not accumulated movement: a slow
      // press with a little hand jitter must still count as a click
      if (Math.hypot(e.clientX - startX, e.clientY - startY) <= DRAG_SLOP) return;
      didDrag = true;
      dragX = startX;   // pan from the press point so the hall tracks the cursor 1:1
      scene.classList.add('is-dragging');
    }
    const dx = e.clientX - dragX;
    dragX = e.clientX;
    flick += (dx / Math.max(1, e.timeStamp - flickAt) - flick) * 0.4;
    flickAt = e.timeStamp;
    dragOffset -= dx;
    const raw = scrollCam() + dragOffset;
    if (raw < 0) dragOffset -= raw;
    if (raw > maxCam) dragOffset -= raw - maxCam;
  });

  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    scene.classList.remove('is-dragging');
    // didDrag must outlive this pointerup so the click that follows it can be
    // recognised as the tail of a drag, but not longer: a later keyboard
    // Enter on a work is also a click and must open it.
    setTimeout(() => { didDrag = false; }, 0);
    if (!didDrag || dragOffset === 0) { dragOffset = 0; return; }
    // Hand the drag over to the page scroll in the same frame. The old smooth
    // scroll ran with dragOffset already zeroed, so the target fell back to the
    // pre-drag scroll position and then crawled forward again: the rebound.
    // An instant scroll plus a zeroed offset leaves the target unchanged, and
    // the camera's own easing does the settling. A flick just moves the target
    // further on in the direction of the throw.
    const thrown = !reduced.matches && e.type === 'pointerup' && e.timeStamp - flickAt < 70
      ? Math.max(-1100, Math.min(1100, -flick * 420)) : 0;
    scrollToCam(clampCam(scrollCam() + dragOffset + thrown), false);
    dragOffset = 0;
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', endDrag);

  // a click on an artwork is a click, not a drag (dragging back to the press
  // point is still a drag, hence a latched flag rather than a distance test)
  scene.addEventListener('click', (e) => {
    if (didDrag) { e.preventDefault(); return; }
    // detail is 0 for a click made with the keyboard, which has no press
    const btn = isHall() && e.detail && pressed ? pressed.btn : e.target.closest('.hall-art-btn');
    pressed = null;
    if (!btn) return;
    openViewer(Number(btn.dataset.idx));
  });

  const recAt = (el) => { const b = el && el.closest && el.closest('.hall-art-btn'); return b ? arts[Number(b.dataset.idx)] : null; };
  scene.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse' && isHall() && !dragging) hovered = recAt(e.target); });
  scene.addEventListener('pointerleave', () => { hovered = null; });
  gallery.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !isHall()) return;
    look = Math.max(-1, Math.min(1, e.clientX / viewW * 2 - 1));
    pointerX = e.clientX;
    pointerY = e.clientY;
  }, { passive: true });
  gallery.addEventListener('pointerleave', () => { look = 0; pointerX = -1; });

  /* A sideways swipe (or shift + wheel) moves the wall with the fingers, pixel
     for pixel. The first event settles which way a gesture runs, so a slightly
     crooked vertical scroll stays a scroll. Swiping back at the entrance is left
     to the browser, which uses it to go back a page. */
  let swipe = '', swipeAt = 0, swipeCam = 0;
  scene.addEventListener('wheel', (e) => {
    if (!isHall() || !pinned || viewer.open || archive.open || e.ctrlKey) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewW : 1;
    const dx = e.deltaX * unit;
    if (e.timeStamp - swipeAt > 160) {
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      swipeCam = scrollCam();
      swipe = sideways && !(dx < 0 && swipeCam <= 0) ? 'wall' : 'page';
    }
    swipeAt = e.timeStamp;
    if (swipe !== 'wall') return;
    e.preventDefault();
    swipeCam = clampCam(swipeCam + dx);
    scrollToCam(swipeCam, false);
  }, { passive: false });

  // Focusing a work that is far down the hall makes the browser scroll whatever
  // box clips it, even one with overflow hidden, and the hall slides out of
  // view. The camera does the walking, so nothing here may scroll sideways.
  gallery.addEventListener('scroll', (e) => { if (isHall() && e.target.scrollLeft) e.target.scrollLeft = 0; }, true);

  // Tabbing to a work further down the hall walks there.
  scene.addEventListener('focusin', (e) => {
    const rec = recAt(e.target);
    if (!isHall() || viewer.open) return;
    if (rec && rec.btn.matches(':focus-visible')) {
      const sx = project(rec.centre, scrollCam());
      if (sx < viewW * 0.2 || sx > viewW * 0.8) scrollToCam(camFor(rec));
    } else if (e.target === endWall && endWall.matches(':focus-visible')) scrollToCam(maxCam);
  });

  let keyCam = 0, keyAt = 0;
  document.addEventListener('keydown', (e) => {
    if (!pinned || !isHall() || gallery.hidden) return;
    if (viewer.open || archive.open) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    // One group of works per press. While a glide is still running, count from
    // where it is heading, so quick presses add up.
    const from = performance.now() - keyAt < 900 ? keyCam : scrollCam();
    const stops = [0, ...groups.map(g => camFacing(g.centre)), maxCam];
    const next = e.key === 'ArrowRight' ? stops.find(c => c > from + 12) : stops.reverse().find(c => c < from - 12);
    if (next === undefined) return;
    keyCam = next;
    keyAt = performance.now();
    scrollToCam(next);
  });

  /* ---------- progress rail: click and drag ---------- */
  if (railTrack) {
    let railDrag = false;
    // a tap glides; a drag follows the pointer exactly, otherwise every move
    // restarts a smooth scroll and the knob trails the cursor
    const railTo = (clientX, smooth) => {
      const r = railTrack.getBoundingClientRect();
      scrollToCam(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * maxCam, smooth);
    };
    const railEnd = (e) => {
      railDrag = false;
      try { railTrack.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    railTrack.addEventListener('pointerdown', (e) => {
      railDrag = true;
      railTrack.setPointerCapture(e.pointerId);
      railTo(e.clientX, true);
    });
    railTrack.addEventListener('pointermove', (e) => { if (railDrag) railTo(e.clientX, false); });
    railTrack.addEventListener('pointerup', railEnd);
    railTrack.addEventListener('pointercancel', railEnd);
  }

  /* ---------- category filter ----------
     Fade the wall out, re-hang it, walk back to the entrance, fade in. The
     fade is on the works and their light, so the room itself stays put. */
  let switchTimer = 0;
  function setCategory(cat) {
    if (cat === activeCat || (cat !== 'all' && !catCount[cat])) return;
    activeCat = cat;
    paintChips();
    focused = -1;
    shownCat = null;

    const relayout = () => {
      applyLayout();
      measure();
      dragOffset = 0;
      hovered = null;
      if (isHall()) window.scrollTo({ top: sectionTop, behavior: 'instant' });
      snapCam();
      lightsOn();
    };

    clearTimeout(switchTimer);
    if (!isHall() || reduced.matches) { relayout(); return; }
    room.classList.remove('is-lighting');
    room.classList.add('is-out');
    switchTimer = setTimeout(relayout, 260);
  }

  /* ============================================================
     WORK VIEWER — full-res 3840x2160 original, contain, no crop
     ============================================================ */
  const viewer = {
    el: document.getElementById('viewer'),
    frame: document.getElementById('viewerFrame'),
    img: document.getElementById('viewerImage'),
    lqip: document.getElementById('viewerLqip'),
    loading: document.getElementById('viewerLoading'),
    kicker: document.getElementById('viewerKicker'),
    brand: document.getElementById('viewerBrand'),
    name: document.getElementById('viewerName'),
    cat: document.getElementById('viewerCategory'),
    summary: document.getElementById('viewerSummary'),
    yearRow: document.getElementById('viewerYearRow'),
    year: document.getElementById('viewerYear'),
    scopeRow: document.getElementById('viewerScopeRow'),
    scope: document.getElementById('viewerScope'),
    current: document.getElementById('viewerCurrent'),
    total: document.getElementById('viewerTotal'),
    close: document.getElementById('viewerClose'),
    prev: document.getElementById('viewerPrev'),
    next: document.getElementById('viewerNext'),
    idx: 0,
    open: false,
    items: [],
    source: 'hall',
    lastFocus: null,
    from: 0,          // the work it was opened on
    lifted: null,     // the frame on the wall it was taken from
    flight: null,
    hideTimer: 0
  };

  /* Three stages, so the picture is on screen almost immediately and then
     sharpens, instead of showing a stall until a 2.4MB original lands:
       1. LQIP  — already inline, zero network
       2. webp  — 1000px, usually warm from the wall
       3. jpg   — the 3840x2160 original, so it is never upscaled
     The token guards against a slow stage-3 decode landing on a newer index
     when someone mashes the arrow keys. */
  let loadToken = 0;

  /* viewer.idx is an index into PROJECTS (so the 'SK / NN' id is stable); the
     counter and the arrows work on the works currently on the wall, so a
     filtered visitor never gets walked out of the category they chose */
  const viewerPos = () => Math.max(0, viewer.items.findIndex(r => r.i === viewer.idx));

  function paintPanel() {
    const p = PROJECTS[viewer.idx];
    const pos = viewerPos() + 1;
    // The kicker is the work's stable catalogue id; the position in the current
    // set lives only in the counter by the arrows.
    viewer.kicker.textContent = 'SK / ' + pad2(viewer.idx + 1);
    viewer.brand.textContent = p.brand;
    viewer.name.textContent = p.name;
    viewer.cat.textContent = catName(p.cat);
    // Optional catalogue fields (see scripts/portfolio/build.js). A plain string
    // or an {en, zh} pair both work; a missing field hides its row.
    const loc = v => (v && typeof v === 'object' ? (v[lang] || v.en || '') : (v || ''));
    const opt = (row, el, v) => { const t = String(loc(v)); row.hidden = !t; el.textContent = t; };
    opt(viewer.summary, viewer.summary, p.summary);
    opt(viewer.yearRow, viewer.year, p.year);
    opt(viewer.scopeRow, viewer.scope, p.scope);
    viewer.current.textContent = pad2(pos);
    viewer.total.textContent = pad2(viewer.items.length);
    viewer.img.alt = p.brand + ' — ' + p.name;
  }

  function fillViewer(i) {
    viewer.idx = i;
    const p = PROJECTS[viewer.idx];
    const man = IMAGE_MANIFEST[basename(p.img)] || {};
    const token = ++loadToken;

    viewer.frame.classList.remove('is-loaded');
    viewer.img.classList.remove('is-loaded');
    viewer.img.removeAttribute('src');
    viewer.lqip.src = LQIP(man);
    viewer.loading.hidden = true;
    paintPanel();
    lightOf(arts[i]).then((light) => {
      if (token === loadToken) viewer.el.style.setProperty('--viewer-light', light || 'none');
    });

    const settle = () => {
      if (token !== loadToken) return;
      viewer.frame.classList.add('is-loaded');
      viewer.img.classList.add('is-loaded');
    };

    // stage 2 — the 1000px webp, so there is something sharp-ish fast
    let fullLoaded = false;
    const warm = new Image();
    warm.decoding = 'async';
    warm.onload = () => {
      if (token !== loadToken || fullLoaded) return;
      viewer.img.src = warm.src;
      settle();
    };
    warm.onerror = () => {};
    warm.src = man.webp || p.img;

    // stage 3 — the full-resolution lossless WebP. Skipped for save-data / 2G, where the preview is
    // the honest thing to show rather than a 2.4MB stall.
    const conn = navigator.connection || {};
    if (conn.saveData || /^(slow-2g|2g)$/.test(conn.effectiveType || '')) return;

    viewer.loading.hidden = false;
    const full = new Image();
    full.decoding = 'async';
    full.onload = () => {
      if (token !== loadToken) return;
      fullLoaded = true;
      viewer.img.src = full.src;
      viewer.loading.hidden = true;
      requestAnimationFrame(settle);
    };
    full.onerror = () => { if (token === loadToken) viewer.loading.hidden = true; };
    full.src = man.full || p.img;
  }

  /* ---------- lifting a work off the wall ----------
     The picture travels between its place on the wall (or in the index) and the
     viewer, so opening a work reads as stepping up to it. Measured from the
     real, already projected frame, and skipped when there is nothing on screen
     to travel from or motion is reduced. */
  function placeOf(i) {
    if (viewer.source === 'index') return archive.grid.querySelector('[data-idx="' + i + '"] .work-index-frame');
    return arts[i] && arts[i].on ? arts[i].frame : null;
  }
  function fly(place, out) {
    if (viewer.flight) viewer.flight.cancel();
    viewer.flight = null;
    viewer.el.classList.remove('is-flying');
    if (!place || reduced.matches || !viewer.frame.animate) return null;
    const a = place.getBoundingClientRect(), b = viewer.frame.getBoundingClientRect();
    if (!a.width || !b.width || a.right < 0 || a.left > window.innerWidth || a.bottom < 0 || a.top > window.innerHeight) return null;
    const there = 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px) scale(' + a.width / b.width + ')';
    viewer.el.classList.add('is-flying');
    viewer.flight = viewer.frame.animate(
      out ? [{ transform: 'none' }, { transform: there }] : [{ transform: there }, { transform: 'none' }],
      { duration: out ? 460 : 640, easing: out ? 'cubic-bezier(.5,0,.2,1)' : 'cubic-bezier(.2,.75,.2,1)', fill: out ? 'forwards' : 'none' });
    return viewer.flight;
  }
  function putBack() {
    if (viewer.lifted) viewer.lifted.classList.remove('is-lifted');
    viewer.lifted = null;
  }

  function openViewer(i, source = isHall() ? 'hall' : 'featured', push = true) {
    if (!viewer.el || viewer.open) return;
    clearTimeout(viewer.hideTimer);
    putBack();
    viewer.source = source;
    viewer.from = i;
    viewer.items = (source === 'index' ? archive.items : source === 'featured' ? featuredArts() : visArts).slice();
    // Reopening history on a later day keeps the original six-work context.
    const saved = history.state?.skandWorkSelection;
    if (!push && source === 'featured' && Array.isArray(saved) && saved.length <= 6 &&
        saved.includes(i) && new Set(saved).size === saved.length &&
        saved.every(id => Number.isInteger(id) && arts[id])) {
      viewer.items = saved.map(id => arts[id]);
    }
    fillViewer(i);
    viewer.lastFocus = source === 'index'
      ? archive.grid.querySelector('[data-idx="' + i + '"]') || archive.close
      : arts[i].btn;
    viewer.el.hidden = false;
    const place = placeOf(i);
    if (fly(place, false)) {
      viewer.lifted = place;
      place.classList.add('is-lifted');
      // the wall already holds this picture decoded: carry it, don't reload it
      const onWall = place.querySelector('img');
      if (onWall && onWall.complete && onWall.naturalWidth) {
        viewer.img.src = onWall.currentSrc || onWall.src;
        viewer.frame.classList.add('is-loaded');
        viewer.img.classList.add('is-loaded');
      }
    }
    requestAnimationFrame(() => { if (viewer.open) viewer.el.classList.add('is-open'); });

    viewer.open = true;
    hovered = null;
    lockPage();
    syncOverlayInert();
    if (push) pushOverlay('viewer', source, i);
    viewer.close.focus({ preventScroll: true });
  }

  function closeViewer(fromHistory = false) {
    if (!viewer.open) return;
    if (!fromHistory && history.state?.skandWorkOverlay === 'viewer') { history.back(); return; }
    viewer.open = false;
    loadToken++;   // abandon any in-flight original
    viewer.el.classList.remove('is-open');
    putBack();

    // If the visitor paged on to another work, walk the hall there behind the
    // viewer, so the picture goes home to its own place on the wall.
    const inHall = viewer.source === 'hall' && isHall() && arts[viewer.idx].on;
    if (inHall && viewer.idx !== viewer.from) {
      lockedY = Math.round(sectionTop + scrollShare(camFor(arts[viewer.idx])) * walkTravel);
      viewer.lastFocus = arts[viewer.idx].btn;
    }
    syncOverlayInert();
    unlockPage();
    if (inHall) snapCam();
    const returnFocus = viewer.lastFocus?.getClientRects().length ? viewer.lastFocus
      : archive.open ? archive.close : document.querySelector('.nav-logo a');
    returnFocus?.focus({ preventScroll: true });

    const place = placeOf(viewer.idx);
    const flying = fly(place, true);
    if (flying) { viewer.lifted = place; place.classList.add('is-lifted'); }
    viewer.hideTimer = setTimeout(() => {
      if (viewer.open) return;
      putBack();
      viewer.el.hidden = true;
      if (viewer.flight) viewer.flight.cancel();
      viewer.flight = null;
      viewer.el.classList.remove('is-flying');
    }, flying ? 460 : 320);
  }

  function step(dir) {
    if (!viewer.open || !viewer.items.length) return;
    const n = viewer.items.length;
    fillViewer(viewer.items[(viewerPos() + dir + n) % n].i);
    if (history.state?.skandWorkOverlay === 'viewer') {
      history.replaceState({ ...history.state, skandWorkId: viewer.idx }, '', location.href);
    }
  }

  if (viewer.el) {
    viewer.close.addEventListener('click', () => closeViewer());
    viewer.prev.addEventListener('click', () => step(-1));
    viewer.next.addEventListener('click', () => step(1));
    // Close on any click that is not on the picture, the panel or a control.
    // Testing e.target === viewer.el was not enough: .viewer-stage sits
    // between them and swallowed every click on the backdrop.
    viewer.el.addEventListener('click', (e) => {
      if (e.target.closest('.viewer-frame, .viewer-panel, .viewer-close')) return;
      closeViewer();
    });

    document.addEventListener('keydown', (e) => {
      if (!viewer.open) return;
      if (e.key === 'Escape') { closeViewer(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1); return; }
      if (e.key === 'ArrowLeft')  { e.preventDefault(); step(-1); return; }
      if (e.key !== 'Tab') return;
      // focus trap
      const f = [viewer.close, viewer.prev, viewer.next].filter(Boolean);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    // swipe between works
    let sx = 0, sy = 0, swiping = false;
    viewer.el.addEventListener('pointerdown', (e) => {
      swiping = false;
      if (e.target.closest('button') || !e.isPrimary || e.button !== 0) return;
      swiping = true; sx = e.clientX; sy = e.clientY;
    });
    viewer.el.addEventListener('pointercancel', () => { swiping = false; });
    viewer.el.addEventListener('pointerup', (e) => {
      if (!swiping) return;
      swiping = false;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.25) step(dx < 0 ? 1 : -1);
    });
  }

  // Browser Back dismisses one layer at a time; Forward can reopen it.
  function restoreOverlayHistory() {
    const state = history.state || {};
    const target = state.skandWorkOverlay;
    // Language changes inside an overlay remain selected when Back closes it.
    if (archive.open || viewer.open || target) {
      const url = new URL(location.href);
      url.searchParams.set('lang', lang);
      history.replaceState(state, '', url);
    }
    if (viewer.open && target !== 'viewer') closeViewer(true);
    const needsIndex = target === 'index' || (target === 'viewer' && state.skandWorkSource === 'index');
    if (needsIndex) {
      const cat = catCount[state.skandWorkCategory] ? state.skandWorkCategory : 'all';
      if (archive.cat !== cat) { archive.cat = cat; if (archive.built) resetArchive(); }
    }
    if (archive.open && !needsIndex) closeArchive(true);
    if (!archive.open && needsIndex) openArchive(false);
    if (target === 'viewer' && !viewer.open && PROJECTS[state.skandWorkId]) {
      if (state.skandWorkSource === 'hall' && isHall()) {
        activeCat = catCount[state.skandWorkCategory] ? state.skandWorkCategory : 'all';
        applyLayout(); measure(); paintChips();
      }
      openViewer(state.skandWorkId, state.skandWorkSource, false);
    }
  }
  window.addEventListener('popstate', restoreOverlayHistory);

  /* ============================================================
     i18n — captions and the viewer panel follow the language toggle
     ============================================================ */
  const _applyLang = window.applyLang;
  if (typeof _applyLang === 'function') {
    window.applyLang = function () {
      _applyLang();
      renderCaptions();
      // relabel only — re-running fillViewer would restart the image fetch
      if (viewer.open) paintPanel();
    };
  }
  if (hintEl) hintEl.textContent = T.gallery.hint[lang];

  /* ============================================================
     BOOT
     ============================================================ */
  buildArchiveFilters();
  buildRoom();
  measure();
  pull = reduced.matches ? 0 : 0.9;   // arrive a few steps back, and walk up
  snapCam();
  startLoop();
  restoreOverlayHistory();

  // Bring the lights up once the first work is ready to be seen, but never
  // keep a visitor on a slow line waiting in the dark for it.
  {
    const first = visArts.find(r => r.near) || visArts[0];
    const ready = first && !first.img.complete
      ? new Promise((r) => { first.img.addEventListener('load', r, { once: true }); first.img.addEventListener('error', r, { once: true }); })
      : Promise.resolve();
    Promise.race([ready, new Promise((r) => setTimeout(r, 900))]).then(lightsOn);
  }

  // Stop the rAF loop whenever the hall is off-screen. scripts/logo/* runs a
  // Pixi app with its own ticker, and the two must not compete for the frame.
  // While the hall is on screen the page must not snap: html carries
  // `scroll-snap-type: y proximity`, and a snap point near the pin fights both
  // the wheel walk and the scroll a drag hands over to.
  const hasIO = 'IntersectionObserver' in window;
  function syncHallActive() {
    document.documentElement.classList.toggle('hall-active', hasIO && pinned && isHall());
  }
  if (hasIO) {
    new IntersectionObserver((entries) => {
      pinned = entries[0].isIntersecting;
      syncHallActive();
      if (pinned) startLoop(); else stopLoop();
    }, { rootMargin: '200px 0px' }).observe(gallery);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (pinned) { snapCam(); startLoop(); }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      applyLayout();
      measure();
      if (!isHall()) {
        stopLoop();
      } else if (pinned) startLoop();
      snapCam();
      syncHallActive();
    }, 140);
  }, { passive: true });

  window.addEventListener('pagehide', stopLoop);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && pinned && !document.hidden) { measure(); startLoop(); }
  });
})();
