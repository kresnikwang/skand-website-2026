/**
 * B-side record: the world.
 *
 * Owns the renderer, every object in the scene and the finishing passes. It
 * knows nothing about the story: main.js sets the numbers in `look`, places the
 * camera and calls render().
 */

import * as THREE from '../../play/vendor/three/three.module.min.js';
import { DISC, CUT_W } from './score.js?v=1';
import * as S from './shaders.js?v=1';

const LABEL_SIZE = 84;   // the label texture also covers the run-out ring
const RIBBON_N = 140;

function gemPlanes(sides) {
  const planes = [];
  const add = (nx, ny, nz, d) => {
    const l = Math.hypot(nx, ny, nz);
    planes.push(new THREE.Vector4(nx / l, ny / l, nz / l, d / l));
  };
  const ring = (count, turn, slope, d) => {
    for (let i = 0; i < count; i++) {
      const a = ((i + turn) / count) * Math.PI * 2;
      add(Math.cos(a) * Math.cos(slope), Math.sin(slope), Math.sin(a) * Math.cos(slope), d);
    }
  };
  // A long point below, a short faceted crown above, a flat table on top.
  ring(sides, 0, -0.262, 0);
  ring(sides, 0.5, -0.17, 0.33);
  ring(sides, 0.5, 0.62, 3.62);
  ring(sides, 0, 0.98, 4.62);
  add(0, 1, 0, 5.05);
  return planes;
}

export function createWorld({ canvas, tier }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the finish pass encodes
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.info.autoReset = true;
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
    renderer.dispose();
    throw new Error('No float render targets');
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.15, 4000);

  /* ---------- the cut, as a texture ---------- */
  const half = new Uint16Array(CUT_W * 2 * 4);
  const cutTex = new THREE.DataTexture(half, CUT_W, 2, THREE.RGBAFormat, THREE.HalfFloatType);
  cutTex.minFilter = cutTex.magFilter = THREE.LinearFilter;
  cutTex.wrapS = cutTex.wrapT = THREE.ClampToEdgeWrapping;
  cutTex.generateMipmaps = false;
  cutTex.needsUpdate = true;
  const toHalf = THREE.DataUtils.toHalfFloat;
  let synced = 0;
  /** Copy newly cut columns to the GPU. Pass nothing to copy all of it. */
  function syncCut(data, upTo = CUT_W - 1, all = false) {
    const from = all ? 0 : Math.max(0, synced - 4);
    const to = Math.min(CUT_W - 1, upTo);
    for (let row = 0; row < 2; row++) {
      for (let i = (row * CUT_W + from) * 4; i < (row * CUT_W + to + 1) * 4; i++) half[i] = toHalf(data[i]);
    }
    synced = to;
    cutTex.needsUpdate = true;
  }

  /* ---------- shared uniforms ---------- */
  const u = (value) => ({ value });
  const look = {
    uCut: u(cutTex), uNow: u(0), uSpin: u(0), uTime: u(0), uSwell: u(0),
    uDawn: u(0), uFlood: u(0), uKey: u(1), uHeat: u(0), uGem: u(new THREE.Vector3()),
    uWipe: u(0),
    uBack: u(0.05), uAhead: u(0.05), uHeadOffset: u(0), uPatchOn: u(0),
    uKickAge: u(9), uKickAmp: u(0), uGlow: u(0), uFuse: u(-9), uFuseAmp: u(0), uFog: u(0), uGemLight: u(1),
    uLabel: u(null), uLabelSize: u(LABEL_SIZE),
    uGemRot: u(new THREE.Matrix3()), uGemPos: u(new THREE.Vector3()), uGemScale: u(1.25), uGemGlow: u(1),
    uSong: u(0), uPx: u(1000), uDust: u(0), uFlare: u(0),
  };
  const finish = { bloom: 0.55, rush: 0, split: 0.02, vignette: 0.55, grain: 0.035, fade: 0, centre: new THREE.Vector2(0.5, 0.5) };

  const mat = (vert, frag, opts = {}) => new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: S.COMMON + vert,
    fragmentShader: S.COMMON + S.ENV + frag,
    uniforms: { ...look, ...(opts.uniforms || {}) },
    defines: opts.defines || {},
    transparent: Boolean(opts.transparent),
    blending: opts.blending ?? THREE.NormalBlending,
    depthTest: opts.depthTest ?? true,
    depthWrite: opts.depthWrite ?? !opts.transparent,
    side: opts.side ?? THREE.FrontSide,
    polygonOffset: Boolean(opts.lift),
    polygonOffsetFactor: -(opts.lift || 0),
    polygonOffsetUnits: -8 * (opts.lift || 0),
  });
  const add = (obj, order) => { obj.frustumCulled = false; obj.renderOrder = order; scene.add(obj); return obj; };
  const additive = { transparent: true, blending: THREE.AdditiveBlending };

  /* ---------- sky ---------- */
  add(new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), mat(S.SKY_VERT, S.SKY_FRAG, { depthTest: false, depthWrite: false, side: THREE.BackSide })), -10);

  /* ---------- disc ---------- */
  const rings = 72;
  const spokes = 360;
  {
    const pos = new Float32Array((rings + 1) * (spokes + 1) * 3);
    const idx = [];
    let o = 0;
    for (let i = 0; i <= rings; i++) {
      const r = 1.6 + (DISC.R - 1.6) * (i / rings);
      for (let j = 0; j <= spokes; j++) {
        const a = (j / spokes) * Math.PI * 2;
        pos[o++] = Math.cos(a) * r; pos[o++] = 0; pos[o++] = -Math.sin(a) * r;
        if (i < rings && j < spokes) {
          const p = i * (spokes + 1) + j;
          idx.push(p, p + spokes + 1, p + 1, p + 1, p + spokes + 1, p + spokes + 2);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    add(new THREE.Mesh(g, mat(S.DISC_VERT, S.SURFACE_FRAG, { defines: { IS_DISC: 1 } })), 0);
  }

  /* ---------- the strip that follows the groove ---------- */
  let patch;
  {
    const half_ = [0, 0.1, 0.22, 0.36, 0.52, 0.7, 0.88, 1.02, 1.14, 1.24, 1.33, 1.42, 1.52, 1.66, 1.9];
    const xs = [...half_.slice(1).map((v) => -v).reverse(), ...half_];
    const n = tier.patch;
    const pos = new Float32Array((n + 1) * xs.length * 3);
    const idx = [];
    let o = 0;
    for (let i = 0; i <= n; i++) {
      // Three quarters of the detail goes behind the needle, where the camera is.
      const v = i / n;
      const s = v < 0.75 ? (v / 0.75) * 0.3 : 0.3 + Math.pow((v - 0.75) / 0.25, 1.6) * 0.7;
      for (let j = 0; j < xs.length; j++) {
        pos[o++] = s; pos[o++] = 0; pos[o++] = xs[j];
        if (i < n && j < xs.length - 1) {
          const p = i * xs.length + j;
          idx.push(p, p + xs.length, p + 1, p + 1, p + xs.length, p + xs.length + 1);
        }
      }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.instanceCount = 2;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    patch = add(new THREE.Mesh(g, mat(S.PATCH_VERT, S.SURFACE_FRAG, { side: THREE.DoubleSide })), 1);
    patch.visible = false;
  }

  /* ---------- label ---------- */
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = labelCanvas.height = tier.label;
  const labelTex = new THREE.CanvasTexture(labelCanvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  labelTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  look.uLabel.value = labelTex;
  {
    const g = new THREE.PlaneGeometry(LABEL_SIZE, LABEL_SIZE, 20, 20);
    g.rotateX(-Math.PI / 2);
    add(new THREE.Mesh(g, mat(S.LABEL_VERT, S.LABEL_FRAG, { transparent: true, lift: 6 })), 2);
  }

  /* ---------- light over the label ---------- */
  const quad = new THREE.PlaneGeometry(2, 2);
  const halo = add(new THREE.Mesh(quad, mat(S.HALO_VERT, S.HALO_FRAG, { ...additive, depthTest: false })), 3);

  /* ---------- the diamond ---------- */
  const planes = gemPlanes(tier.gemSides);
  let gem;
  {
    const g = new THREE.CylinderGeometry(1.5, 0.12, 5.35, 20, 1);
    g.translate(0, 2.5, 0);
    gem = add(new THREE.Mesh(g, mat(S.GEM_VERT, S.gemFrag(planes.length, tier.gemBounces), { transparent: true, uniforms: { uPlanes: u(planes) } })), 6);
  }
  const flare = add(new THREE.Mesh(quad, mat(S.FLARE_VERT, S.FLARE_FRAG, { ...additive, depthTest: false })), 7);

  /* ---------- the ribbon ---------- */
  const ribbon = (() => {
    const here = new Float32Array(RIBBON_N * 2 * 4);
    const next = new Float32Array(RIBBON_N * 2 * 4);
    const info = new Float32Array(RIBBON_N * 2 * 3);
    const idx = [];
    for (let i = 0; i < RIBBON_N; i++) {
      info[i * 6 + 2] = -1;
      info[i * 6 + 5] = 1;
      here[i * 8 + 3] = here[i * 8 + 7] = next[i * 8 + 3] = next[i * 8 + 7] = -99;
      if (i < RIBBON_N - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RIBBON_N * 2 * 3), 3));
    const aHere = new THREE.BufferAttribute(here, 4).setUsage(THREE.DynamicDrawUsage);
    const aNext = new THREE.BufferAttribute(next, 4).setUsage(THREE.DynamicDrawUsage);
    const aInfo = new THREE.BufferAttribute(info, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aHere', aHere);
    g.setAttribute('aNext', aNext);
    g.setAttribute('aInfo', aInfo);
    g.setIndex(idx);
    const mesh = add(new THREE.Mesh(g, mat(S.RIBBON_VERT, S.RIBBON_FRAG, { ...additive, side: THREE.DoubleSide })), 8);
    mesh.visible = false;
    let lastPush = -99;
    return {
      mesh,
      /** Keep the newest piece at the needle; start another every 1/70 s. */
      push(p, time, tone, pen) {
        // After a long frame, fill the gap so the ribbon stays a curve.
        const gap = time - lastPush;
        const pieces = gap > 0 && gap < 0.3 ? Math.floor(gap * 70) : 1;
        const a = [here[0], here[1], here[2], here[3]];
        for (let k = 1; k <= Math.max(1, pieces); k++) {
          if (pieces > 0) {
            lastPush = time;
            here.copyWithin(8, 0, (RIBBON_N - 1) * 8);
            info.copyWithin(6, 0, (RIBBON_N - 1) * 6);
          }
          const f = pieces > 1 ? k / pieces : 1;
          for (let s = 0; s < 2; s++) {
            here.set([a[0] + (p.x - a[0]) * f, a[1] + (p.y - a[1]) * f, a[2] + (p.z - a[2]) * f, a[3] + (time - a[3]) * f], s * 4);
            info.set([tone, pen, s ? 1 : -1], s * 3);
          }
        }
        next.set(here.subarray(8), 0);
        aHere.needsUpdate = aNext.needsUpdate = aInfo.needsUpdate = true;
      },
      clear() {
        for (let i = 0; i < RIBBON_N * 2; i++) { here[i * 4 + 3] = -99; next[i * 4 + 3] = -99; info[i * 3 + 1] = 0; }
        aHere.needsUpdate = aNext.needsUpdate = aInfo.needsUpdate = true;
      },
    };
  })();

  /* ---------- sparks ---------- */
  const sparks = (() => {
    const n = tier.sparks;
    const here = new Float32Array(n * 4).fill(-99);
    const vel = new Float32Array(n * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const aHere = new THREE.BufferAttribute(here, 4).setUsage(THREE.DynamicDrawUsage);
    const aVel = new THREE.BufferAttribute(vel, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aHere', aHere);
    g.setAttribute('aVel', aVel);
    const pts = add(new THREE.Points(g, mat(S.SPARK_VERT, S.SPARK_FRAG, additive)), 9);
    pts.visible = false;
    let head = 0;
    return {
      mesh: pts,
      emit(count, p, time, along, power) {
        for (let k = 0; k < count; k++) {
          const i = head++ % n;
          const a = Math.random() * Math.PI * 2;
          const out = (1.5 + Math.random() * 5) * power;
          here.set([p.x, p.y + 0.15, p.z, time - Math.random() * 0.016], i * 4);
          vel.set([
            Math.cos(a) * out + along.x * (6 + Math.random() * 14),
            (2.5 + Math.random() * 8.5) * power,
            Math.sin(a) * out + along.z * (6 + Math.random() * 14),
            0.3 + Math.random() * 0.75,
          ], i * 4);
        }
        aHere.needsUpdate = aVel.needsUpdate = true;
      },
    };
  })();

  /* ---------- dust ---------- */
  {
    const seeds = new Float32Array(tier.dust * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seeds.length), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    add(new THREE.Points(g, mat(S.DUST_VERT, S.DUST_FRAG, additive)), 10);
  }

  /* ---------- finishing passes ---------- */
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postScene = new THREE.Scene();
  const postGeo = new THREE.BufferGeometry();
  postGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const postMesh = new THREE.Mesh(postGeo);
  postMesh.frustumCulled = false;
  postScene.add(postMesh);
  const postMat = (frag, uniforms, blending = THREE.NoBlending) => new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: S.POST_VERT.replace('out vec2', 'in vec3 position;\nout vec2'),
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending,
    transparent: blending !== THREE.NoBlending,
  });
  const down = postMat(S.DOWN_FRAG, { uTex: u(null), uTexel: u(new THREE.Vector2()), uFirst: u(0) });
  const upMat = postMat(S.UP_FRAG, { uTex: u(null), uTexel: u(new THREE.Vector2()), uGain: u(1) }, THREE.AdditiveBlending);
  const last = postMat(S.FINISH_FRAG, {
    uScene: u(null), uBloom: u(null), uBloomAmt: u(0), uRush: u(0), uSplit: u(0), uVignette: u(0),
    uGrain: u(0), uSeed: u(0), uFade: u(0), uCentre: u(finish.centre),
  });
  const pass = (material, target) => {
    postMesh.material = material;
    renderer.setRenderTarget(target);
    renderer.render(postScene, postCam);
  };

  function makeChain(w, h) {
    const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    const main = new THREE.WebGLRenderTarget(w, h, { ...opts, samples: tier.msaa, depthBuffer: true });
    const levels = [];
    let lw = w;
    let lh = h;
    for (let i = 0; i < tier.bloomLevels; i++) {
      lw = Math.max(2, Math.ceil(lw / 2));
      lh = Math.max(2, Math.ceil(lh / 2));
      levels.push(new THREE.WebGLRenderTarget(lw, lh, { ...opts, depthBuffer: false }));
    }
    return {
      run(target) {
        renderer.setRenderTarget(main);
        renderer.setClearColor(0x000000, 1);
        renderer.clear();
        renderer.render(scene, camera);
        let src = main;
        levels.forEach((lv, i) => {
          down.uniforms.uTex.value = src.texture;
          down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
          down.uniforms.uFirst.value = i === 0 ? 1 : 0;
          pass(down, lv);
          src = lv;
        });
        for (let i = levels.length - 1; i > 0; i--) {
          upMat.uniforms.uTex.value = levels[i].texture;
          upMat.uniforms.uTexel.value.set(1 / levels[i].width, 1 / levels[i].height);
          upMat.uniforms.uGain.value = 0.92;
          pass(upMat, levels[i - 1]);
        }
        const f = last.uniforms;
        f.uScene.value = main.texture;
        f.uBloom.value = levels[0].texture;
        f.uBloomAmt.value = finish.bloom;
        f.uRush.value = finish.rush;
        f.uSplit.value = finish.split;
        f.uVignette.value = finish.vignette;
        f.uGrain.value = finish.grain;
        f.uSeed.value = Math.random();
        f.uFade.value = finish.fade;
        pass(last, target);
      },
      dispose() { main.dispose(); levels.forEach((l) => l.dispose()); },
    };
  }

  let chain = null;
  let ratio = 1;
  const size = { w: 1, h: 1 };
  function resize(w, h, scale = 1) {
    size.w = w;
    size.h = h;
    ratio = Math.min(window.devicePixelRatio || 1, tier.maxRatio) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    look.uPx.value = h * ratio;
    chain?.dispose();
    chain = makeChain(Math.max(2, Math.floor(w * ratio)), Math.max(2, Math.floor(h * ratio)));
  }

  function setFlight(on) {
    patch.visible = on;
    look.uPatchOn.value = on ? 1 : 0;
    ribbon.mesh.visible = on;
    sparks.mesh.visible = on;
  }

  function render() {
    halo.visible = look.uDawn.value > 0.002 && look.uFlood.value < 0.99;
    flare.visible = look.uFlare.value > 0.002;
    gem.visible = look.uGemGlow.value > 0.002;
    // From high up, spend the depth buffer where the record is.
    const near = Math.max(0.15, camera.position.y * 0.05);
    if (Math.abs(near - camera.near) > camera.near * 0.02) { camera.near = near; camera.updateProjectionMatrix(); }
    chain.run(null);
  }

  /** Compile everything up front, so the first dive does not stutter. */
  function warm() {
    const vis = [patch, ribbon.mesh, sparks.mesh, halo, flare].map((o) => [o, o.visible]);
    vis.forEach(([o]) => { o.visible = true; });
    renderer.compile(scene, camera);
    // Drivers finish the job on the first real draw, so do one in the dark.
    const fade = finish.fade;
    finish.fade = 1;
    chain.run(null);
    finish.fade = fade;
    vis.forEach(([o, v]) => { o.visible = v; });
  }

  /** The finished record from straight above, as a square canvas. */
  function portrait(px, spinTurns) {
    const keep = {
      pos: camera.position.clone(), quat: camera.quaternion.clone(), up: camera.up.clone(), fov: camera.fov, aspect: camera.aspect, view: camera.view ? { ...camera.view } : null,
      spin: look.uSpin.value, now: look.uNow.value, flood: look.uFlood.value, key: look.uKey.value, wipe: look.uWipe.value, fuse: look.uFuseAmp.value, glow: look.uGemGlow.value, flare: look.uFlare.value, dust: look.uDust.value, light: look.uGemLight.value, patch: look.uPatchOn.value, px: look.uPx.value, dawn: look.uDawn.value,
      finish: { ...finish },
    };
    const flying = patch.visible;
    setFlight(false);
    camera.clearViewOffset();
    camera.position.set(0, 330, 0.001);
    camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    camera.fov = 43.3;             // wide enough for the whole shadow
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    look.uSpin.value = spinTurns;
    look.uNow.value = DISC.TURNS + 1;
    look.uFlood.value = 1; look.uKey.value = 1; look.uWipe.value = 1e4; look.uFuseAmp.value = 0; look.uDawn.value = 0;
    look.uGemGlow.value = 0; look.uFlare.value = 0; look.uDust.value = 0; look.uGemLight.value = 0; look.uPx.value = px;
    Object.assign(finish, { rush: 0, split: 0, vignette: 0, grain: 0.012, fade: 0, bloom: 0.2 });
    halo.visible = false; flare.visible = false; gem.visible = false;

    const c = document.createElement('canvas');
    c.width = c.height = px;
    const out = new THREE.WebGLRenderTarget(px, px, { type: THREE.UnsignedByteType, depthBuffer: false });
    const tmp = makeChain(px, px);
    tmp.run(out);
    const buf = new Uint8Array(px * px * 4);
    renderer.readRenderTargetPixels(out, 0, 0, px, px, buf);
    const img = new ImageData(px, px);
    for (let y = 0; y < px; y++) img.data.set(buf.subarray((px - 1 - y) * px * 4, (px - y) * px * 4), y * px * 4);
    c.getContext('2d').putImageData(img, 0, 0);
    tmp.dispose();
    out.dispose();
    renderer.setRenderTarget(null);

    camera.position.copy(keep.pos); camera.quaternion.copy(keep.quat); camera.up.copy(keep.up);
    camera.fov = keep.fov; camera.aspect = keep.aspect;
    if (keep.view && keep.view.enabled) camera.setViewOffset(keep.view.fullWidth, keep.view.fullHeight, keep.view.offsetX, keep.view.offsetY, keep.view.width, keep.view.height);
    camera.updateProjectionMatrix();
    look.uSpin.value = keep.spin; look.uNow.value = keep.now; look.uFlood.value = keep.flood; look.uKey.value = keep.key; look.uWipe.value = keep.wipe; look.uDawn.value = keep.dawn;
    look.uFuseAmp.value = keep.fuse; look.uGemGlow.value = keep.glow; look.uFlare.value = keep.flare; look.uDust.value = keep.dust; look.uGemLight.value = keep.light; look.uPx.value = keep.px;
    Object.assign(finish, keep.finish);
    setFlight(flying);
    return c;
  }

  /* ---------- the printed label ---------- */
  function drawLabel(art) {
    const c = labelCanvas;
    const x = c.getContext('2d');
    const k = c.width / LABEL_SIZE;
    const font = '"Outfit", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    const ink = '#0a0a0a';
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2);
    x.scale(k, k);

    // Etched by hand into the run-out, the way pressing plants sign a record.
    x.fillStyle = 'rgba(240,237,232,0.34)';
    ringText(x, art.etch, 36.2, 1.5, `400 1.5px ${font}`, -Math.PI * 0.72, 0.16);

    x.beginPath();
    x.arc(0, 0, DISC.LABEL, 0, Math.PI * 2);
    x.arc(0, 0, 1.7, 0, Math.PI * 2, true);
    x.fillStyle = '#f0ede8';
    x.fill();
    x.lineWidth = 0.16;
    x.strokeStyle = 'rgba(10,10,10,0.5)';
    x.beginPath(); x.arc(0, 0, 11.4, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.arc(0, 0, 1.8, 0, Math.PI * 2); x.stroke();

    x.fillStyle = ink;
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    if (art.logo) {
      const w = 34;
      const h = (w * art.logo.height) / art.logo.width;
      x.drawImage(art.logo, -w / 2, -20.4 - h / 2 + 1.6, w, h);
    }
    x.font = `600 6.4px ${font}`;
    x.fillText(art.side, 0, 18.2);
    if (art.title) {
      fit(x, art.title, 40, 2.7, 500, font);
      x.fillText(art.title, 0, 22.4);
    }
    if (art.date) {
      x.font = `400 1.9px ${font}`;
      x.fillText(art.date, 0, 25.6);
    }
    labelTex.needsUpdate = true;
  }

  return {
    renderer, scene, camera, look, finish, size, ribbon, sparks,
    syncCut, resize, render, warm, setFlight, drawLabel, portrait,
    resetCut() { synced = 0; half.fill(0); cutTex.needsUpdate = true; },
  };
}

export function fit(x, text, maxWidth, size, weight, font) {
  let s = size;
  x.font = `${weight} ${s}px ${font}`;
  const w = x.measureText(text).width;
  if (w > maxWidth) { s *= maxWidth / w; x.font = `${weight} ${s}px ${font}`; }
  return s;
}

function ringText(x, text, radius, size, font, start, gap) {
  x.save();
  x.font = font;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  let a = start;
  for (const ch of text) {
    const w = x.measureText(ch).width + gap;
    a += w / 2 / radius;
    x.save();
    x.rotate(a);
    x.translate(0, -radius);
    x.fillText(ch, 0, 0);
    x.restore();
    a += w / 2 / radius;
  }
  x.restore();
}
