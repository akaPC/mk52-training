// Anatomical muscle map for the Workout and Overview pages.
//
// Geometry: Z-Anatomy (CC BY-SA 4.0), itself derived from BodyParts3D
// (CC BY 4.0). Each of the map's regions is one mesh per side, joined from
// the muscles that make up that region, so highlighting stays region-level
// exactly as the SVG map does.
//
// Source data is Y-up, millimetres, +X anatomical left, +Z anterior, which is
// already three.js convention apart from scale.
//
// Loaded as an ES module because three.js ships only in that form.
import * as THREE from "./vendor/three.module.min.js";

var host = null, renderer = null, scene = null, camera = null;
var mats = {};            // region -> material (shared by both sides)
var geos = [];            // {region, geo} kept for the thumbnail renderer
var bodyXform = null;     // the scaled, centred body group, reused for thumbnails
var yMin = 0, yMax = 1;   // figure bounds in geometry space, for the shape morph
var shapeFemale = false;
var boneMain = null, boneCard = null;
var ready = false, dirty = true, animating = false;
var highlights = {};
var cam = { az: 0, pol: Math.PI / 2, rad: 3.1 };
var want = { az: 0, pol: Math.PI / 2 };
var reduce = false;
try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

var IDLE_D = 0x40404c, IDLE_L = 0xc3c7d1;
// Brighter (dark theme) / stronger (light theme) idle tones for the small card model.
var CARD_IDLE_D = 0x8e8ea0, CARD_IDLE_L = 0x9aa0b0;
var HOT = new THREE.Color(0xe8642a);

function isLight() { return document.documentElement.classList.contains("light"); }

function makeHost() {
  host = document.createElement("div");
  host.id = "mm3d";
  host.innerHTML = '<div class="mm3d-face">' +
    '<button type="button" data-face="front" class="on">Front</button>' +
    '<button type="button" data-face="back">Back</button></div>';
  host.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("[data-face]") : null;
    if (!b) return;
    face(b.getAttribute("data-face"));
  });
  return host;
}

function face(which) {
  want.az = which === "back" ? Math.PI : 0;
  want.pol = Math.PI / 2;
  var bs = host.querySelectorAll("[data-face]");
  for (var i = 0; i < bs.length; i++) {
    var on = bs[i].getAttribute("data-face") === which;
    bs[i].className = on ? "on" : "";
  }
  animating = true; tick();
}

async function boot() {
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
  catch (e) { return false; }
  if (!renderer || !renderer.getContext()) return false;

  var manifest = await fetch("/muscles/manifest.json").then(function (r) {
    if (!r.ok) throw new Error("manifest"); return r.json();
  });
  var names = Object.keys(manifest.parts);
  var bufs = await Promise.all(names.map(function (n) {
    return fetch("/muscles/" + manifest.parts[n].file)
      .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
      .catch(function () { return null; });
  }));
  if (!bufs.some(function (b) { return b; })) throw new Error("no meshes");

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  var key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(0.6, 1, 1.4);
  scene.add(key);
  var rim = new THREE.DirectionalLight(0xffffff, 0.8); rim.position.set(-0.8, 0.4, -1);
  scene.add(rim);

  var c = manifest.center, S = 0.001;
  yMin = manifest.bounds.min[1]; yMax = manifest.bounds.max[1];
  var body = new THREE.Group();
  // Centre on the figure in X and Z, stand it on the floor in Y.
  body.position.set(-c[0] * S, -manifest.bounds.min[1] * S, -c[2] * S);
  body.scale.setScalar(S);
  var root = new THREE.Group(); root.add(body); scene.add(root);
  bodyXform = body;

  // A dim skeleton gives the muscles a body to hang on, and a head: without
  // it the figure reads as a floating cluster.
  var boneMat = new THREE.MeshStandardMaterial({
    color: 0x6a6a76, roughness: 0.9, metalness: 0,
    transparent: true, opacity: 0.22, side: THREE.FrontSide, depthWrite: false
  });
  boneMain = boneMat;

  names.forEach(function (n, i) {
    var buf = bufs[i]; if (!buf) return;
    var meta = manifest.parts[n], nv = meta.verts, nt = meta.tris;
    var pos = new Float32Array(buf, 0, nv * 3);
    var nrm = new Float32Array(buf, nv * 12, nv * 3);
    var idx = new Uint32Array(buf, nv * 24, nt * 3);
    var g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    geos.push({ region: meta.region, geo: g, base: pos.slice(0) });
    if (meta.region === "skeleton") {
      var bm = new THREE.Mesh(g, boneMat); bm.renderOrder = -1; body.add(bm); return;
    }
    if (!mats[meta.region]) {
      mats[meta.region] = new THREE.MeshStandardMaterial({
        color: isLight() ? IDLE_L : IDLE_D, roughness: 0.72, metalness: 0,
        side: THREE.FrontSide
      });
    }
    body.add(new THREE.Mesh(g, mats[meta.region]));
  });

  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.domElement.style.display = "block";
  renderer.domElement.style.position = "absolute";
  renderer.domElement.style.top = "0";
  renderer.domElement.style.left = "0";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.touchAction = "pan-y";
  host.insertBefore(renderer.domElement, host.firstChild);
  drag(renderer.domElement);

  if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
  addEventListener("resize", resize);
  ready = true;
  apply(); resize(); place(); tick();
  return true;
}

function drag(el) {
  var down = null;
  el.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    down = { x: e.clientX, az: cam.az, pol: cam.pol, y: e.clientY };
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
  });
  el.addEventListener("pointermove", function (e) {
    if (!down) return;
    want.az = cam.az = down.az - (e.clientX - down.x) * 0.012;
    want.pol = cam.pol = Math.max(0.6, Math.min(2.5, down.pol - (e.clientY - down.y) * 0.008));
    dirty = true; tick();
  });
  function up(e) { down = null; try { el.releasePointerCapture(e.pointerId); } catch (err) {} }
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

// Region colour: idle grey through to the app's accent at full intensity.
// Region colour: idle grey through to the app's accent at full intensity.
// Deep muscles (rectus abdominis, serratus) sit beneath superficial ones, so
// while anything is highlighted the rest is faded and stops writing depth;
// otherwise a lit deep muscle shows only as fragments through the gaps.
function shade(matMap, hl, idleHex, boneMat, card) {
  var idle = new THREE.Color(idleHex);
  var any = false, r;
  for (r in hl) { if (hl[r] > 0) { any = true; break; } }
  for (r in matMap) {
    var m = matMap[r], v = hl[r] || 0;
    if (v > 1) v = 1;
    m.color.copy(idle).lerp(HOT, v);
    m.emissive.setHex(0x000000);
    if (v > 0) m.emissive.copy(HOT).multiplyScalar((card ? 0.22 : 0.10) * v);
    var dim = any && v === 0;
    m.transparent = dim;
    // The card is small and always has something lit, so its faded muscles
    // are kept more solid than the big map's or the body all but vanishes.
    m.opacity = dim ? (card ? 0.5 : 0.26) : 1;
    m.depthWrite = !dim;
    m.needsUpdate = true;
  }
  // The skeleton is scenery: it must not out-read the muscles it sits behind.
  if (boneMat) {
    boneMat.opacity = any ? (card ? 0.14 : 0.07) : 0.22;
    boneMat.needsUpdate = true;
  }
}

function apply() {
  if (!ready) return;
  shade(mats, highlights, isLight() ? IDLE_L : IDLE_D, boneMain);
  dirty = true; tick();
}

function resize() {
  if (!ready || !host) return;
  var w = Math.min(host.clientWidth || 300, 2000);
  var h = Math.min(host.clientHeight || 400, 2000);
  if (w < 40 || h < 40) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  dirty = true; tick();
}

function place() {
  camera.position.set(
    Math.sin(cam.az) * Math.sin(cam.pol) * cam.rad,
    Math.cos(cam.pol) * cam.rad + 0.86,
    Math.cos(cam.az) * Math.sin(cam.pol) * cam.rad);
  camera.lookAt(0, 0.86, 0);
}

function step() {
  if (animating && !reduce) {
    var moved = false;
    ["az", "pol"].forEach(function (k) {
      var d = want[k] - cam[k];
      if (Math.abs(d) > 0.002) { cam[k] += d * 0.16; moved = true; }
      else cam[k] = want[k];
    });
    if (!moved) animating = false;
  } else if (animating) { cam.az = want.az; cam.pol = want.pol; animating = false; }
  place();
  renderer.render(scene, camera);
  dirty = false;
  if (animating) requestAnimationFrame(step);
}
function tick() { if (ready && (dirty || animating)) requestAnimationFrame(step); }

// ---- figure proportions ------------------------------------------------
// This changes the figure's SHAPE, not its anatomy. The meshes are the same
// male-derived structures either way; only the proportions differ, the way
// the drawn figure already differs. It is not a female anatomical model.
// Lateral scale by height: narrower shoulders, wider hips, narrower waist.
var SHAPE_F = [
  [0.00, 1.00], [0.28, 1.00], [0.47, 1.05], [0.56, 1.07],
  [0.64, 0.96], [0.75, 0.93], [0.84, 0.89], [0.92, 0.93], [1.00, 0.96]
];
var SHAPE_F_Y = 0.96;     // slightly shorter overall

function lateral(t) {
  if (t <= SHAPE_F[0][0]) return SHAPE_F[0][1];
  for (var i = 1; i < SHAPE_F.length; i++) {
    if (t <= SHAPE_F[i][0]) {
      var a = SHAPE_F[i - 1], b = SHAPE_F[i];
      var f = (t - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * f;
    }
  }
  return SHAPE_F[SHAPE_F.length - 1][1];
}

function shape(female) {
  if (!ready) { shapeFemale = !!female; return; }
  if (!!female === shapeFemale && geos.length && geos[0].applied === !!female) return;
  shapeFemale = !!female;
  var H = yMax - yMin || 1;
  for (var i = 0; i < geos.length; i++) {
    var g = geos[i], base = g.base;
    var arr = g.geo.attributes.position.array;
    if (!female) {
      arr.set(base);
    } else {
      for (var j = 0; j < base.length; j += 3) {
        var y = base[j + 1];
        var sx = lateral((y - yMin) / H);
        arr[j]     = base[j] * sx;
        arr[j + 1] = yMin + (y - yMin) * SHAPE_F_Y;
        arr[j + 2] = base[j + 2] * (1 + (sx - 1) * 0.6);
      }
    }
    g.geo.attributes.position.needsUpdate = true;
    g.geo.computeVertexNormals();
    g.applied = !!female;
  }
  dirty = true; tick();
  cDirty = true; cTick();
}

// ---- the card view ---------------------------------------------------
// Only one exercise card is open at a time, so one extra live canvas serves
// them all: two WebGL contexts in total however many cards exist.
var cRend = null, cScene = null, cCam = null, cMats = {}, cHost = null;
var cCam2 = { az: 0, pol: Math.PI / 2, rad: 3.1 };
var cWant = { az: 0 };
var cDirty = true, cAnim = false, onCardTurn = null;

// Which side a region shows on, so a card opens facing the muscles it lit.
var POSTERIOR = {
  lats:1, traps:1, traps_upper:1, rear_delt:1, lower_back:1, glutes:1,
  hamstrings:1, calves:1, soleus:1, rotator_cuff:1, abductors:1,
  triceps:1, triceps_long:1
};

function cardBoot() {
  if (cRend) return true;
  if (!ready || !bodyXform) return false;
  try { cRend = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
  catch (e) { cRend = null; return false; }
  if (!cRend.getContext()) { cRend = null; return false; }
  cRend.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  cRend.domElement.style.display = "block";
  cRend.domElement.style.position = "absolute";
  cRend.domElement.style.top = "0";
  cRend.domElement.style.left = "0";
  cRend.domElement.style.width = "100%";
  cRend.domElement.style.height = "100%";
  cRend.domElement.style.touchAction = "pan-y";
  cRend.domElement.style.cursor = "grab";
  cRend.domElement.style.userSelect = "none";

  cScene = new THREE.Scene();
  cScene.add(new THREE.AmbientLight(0xffffff, 1.9));
  var k = new THREE.DirectionalLight(0xffffff, 2.0); k.position.set(0.6, 1, 1.4); cScene.add(k);
  var rm = new THREE.DirectionalLight(0xffffff, 0.8); rm.position.set(-0.8, 0.4, -1); cScene.add(rm);
  cCam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  var g2 = new THREE.Group();
  g2.position.copy(bodyXform.position); g2.scale.copy(bodyXform.scale);
  var bone = new THREE.MeshStandardMaterial({
    color: 0x6a6a76, roughness: 0.9, metalness: 0, transparent: true,
    opacity: 0.22, side: THREE.FrontSide, depthWrite: false });
  boneCard = bone;
  for (var i = 0; i < geos.length; i++) {
    var r = geos[i].region, m;
    if (r === "skeleton") m = bone;
    else {
      if (!cMats[r]) cMats[r] = new THREE.MeshStandardMaterial({
        color: 0x40404c, roughness: 0.72, metalness: 0, side: THREE.FrontSide });
      m = cMats[r];
    }
    var mesh = new THREE.Mesh(geos[i].geo, m);
    if (r === "skeleton") mesh.renderOrder = -1;
    g2.add(mesh);
  }
  var root = new THREE.Group(); root.add(g2); cScene.add(root);
  cardDrag(cRend.domElement);
  return true;
}

function cardDrag(el) {
  var down = null;
  el.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    down = { x: e.clientX, az: cWant.az };
    el.style.cursor = "grabbing";
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
  });
  el.addEventListener("pointermove", function (e) {
    if (!down) return;
    cWant.az = down.az + (e.clientX - down.x) * 0.012;
    cDirty = true; cTick();
    if (onCardTurn) onCardTurn(cWant.az);
  });
  function up(e) {
    down = null; el.style.cursor = "grab";
    try { el.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

function cTick() {
  if (cAnim || !cRend) return;
  cAnim = true;
  requestAnimationFrame(function step() {
    var d = cWant.az - cCam2.az;
    if (Math.abs(d) > 0.001) { cCam2.az += d * (reduce ? 1 : 0.18); cDirty = true; }
    else { cCam2.az = cWant.az; }
    if (cDirty && cHost) {
      var w = Math.min(cHost.clientWidth || 200, 1200);
      var h = Math.min(cHost.clientHeight || 260, 1200);
      if (w > 30 && h > 30) {
        cRend.setSize(w, h, false);
        cCam.aspect = w / h; cCam.updateProjectionMatrix();
        cCam.position.set(Math.sin(cCam2.az) * cCam2.rad, 0.86, Math.cos(cCam2.az) * cCam2.rad);
        cCam.lookAt(0, 0.86, 0);
        cRend.render(cScene, cCam);
      }
      cDirty = false;
    }
    if (Math.abs(cWant.az - cCam2.az) > 0.001) requestAnimationFrame(step);
    else cAnim = false;
  });
}

function mountCard(el, hl) {
  if (!cardBoot()) return false;
  cHost = el;
  if (cRend.domElement.parentNode !== el) el.appendChild(cRend.domElement);
  shade(cMats, hl || {}, isLight() ? CARD_IDLE_L : CARD_IDLE_D, boneCard, true);
  var front = 0, back = 0;
  for (var r in cMats) {
    var v = (hl && hl[r]) || 0; if (v > 1) v = 1;
    if (v > 0) { if (POSTERIOR[r]) back += v; else front += v; }
  }
  cWant.az = back > front ? Math.PI : 0;
  cCam2.az = cWant.az;              // open facing the right way, then animate
  cDirty = true; cTick();
  return true;
}

function cardFace(back) { cWant.az = back ? Math.PI : 0; cDirty = true; cTick(); }

function cardResize() { cDirty = true; cTick(); }

// ---- public surface, used by the inline ES5 script ----
window.MuscleMap3D = {
  el: function () { return host || makeHost(); },
  start: function () {
    if (!host) makeHost();
    return boot().catch(function () { return false; });
  },
  set: function (hl) { highlights = hl || {}; apply(); },
  theme: function () { apply(); },
  ready: function () { return ready; },
  resize: resize,
  mountCard: mountCard,
  shape: shape,
  cardFace: cardFace,
  onCardTurn: function (fn) { onCardTurn = fn; },
  cardResize: cardResize
};
document.dispatchEvent(new CustomEvent("musclemap:module"));
