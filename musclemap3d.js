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
var ready = false, dirty = true, animating = false;
var highlights = {};
var cam = { az: 0, pol: Math.PI / 2, rad: 3.1 };
var want = { az: 0, pol: Math.PI / 2 };
var reduce = false;
try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

var IDLE_D = 0x40404c, IDLE_L = 0xc3c7d1;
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
    transparent: true, opacity: 0.30, side: THREE.FrontSide, depthWrite: false
  });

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
    if (meta.region === "skeleton") {
      var bm = new THREE.Mesh(g, boneMat); bm.renderOrder = -1; body.add(bm); return;
    }
    geos.push({ region: meta.region, geo: g });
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
function apply() {
  if (!ready) return;
  var idle = new THREE.Color(isLight() ? IDLE_L : IDLE_D);
  for (var r in mats) {
    var v = highlights[r] || 0;
    if (v > 1) v = 1;
    mats[r].color.copy(idle).lerp(HOT, v);
    mats[r].emissive.setHex(0x000000);
    if (v > 0) { mats[r].emissive.copy(HOT).multiplyScalar(0.10 * v); }
  }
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

// ---- thumbnails -------------------------------------------------------
// Exercise cards get a still image, not a canvas each: browsers cap WebGL
// contexts and several cards can be open at once. One offscreen context
// renders every card, and identical muscle sets share one cached image.
var TH_W = 220, TH_H = 300;
var thRend = null, thScene = null, thCam = null, thMats = {}, thCache = {};

// Which side of the body a region shows on, so a back-only exercise is not
// drawn from the front with nothing lit.
var POSTERIOR = {
  lats:1, traps:1, traps_upper:1, rear_delt:1, lower_back:1, glutes:1,
  hamstrings:1, calves:1, soleus:1, rotator_cuff:1, abductors:1,
  triceps:1, triceps_long:1
};

function thBoot() {
  if (thRend) return true;
  try { thRend = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); }
  catch (e) { return false; }
  if (!thRend || !thRend.getContext()) { thRend = null; return false; }
  thRend.setPixelRatio(1);
  thRend.setSize(TH_W, TH_H, false);
  thScene = new THREE.Scene();
  thScene.add(new THREE.AmbientLight(0xffffff, 1.6));
  var k = new THREE.DirectionalLight(0xffffff, 2.0); k.position.set(0.6, 1, 1.4); thScene.add(k);
  var r2 = new THREE.DirectionalLight(0xffffff, 0.8); r2.position.set(-0.8, 0.4, -1); thScene.add(r2);
  thCam = new THREE.PerspectiveCamera(30, TH_W / TH_H, 0.1, 100);

  if (!bodyXform) return false;
  var g2 = new THREE.Group();
  g2.position.copy(bodyXform.position); g2.scale.copy(bodyXform.scale);
  var boneM = new THREE.MeshStandardMaterial({
    color: 0x6a6a76, roughness: 0.9, metalness: 0, transparent: true,
    opacity: 0.30, side: THREE.FrontSide, depthWrite: false });
  for (var i = 0; i < geos.length; i++) {
    var r = geos[i].region, m;
    if (r === "skeleton") { m = boneM; }
    else {
      if (!thMats[r]) thMats[r] = new THREE.MeshStandardMaterial({
        color: 0x40404c, roughness: 0.72, metalness: 0, side: THREE.FrontSide });
      m = thMats[r];
    }
    var mesh = new THREE.Mesh(geos[i].geo, m);
    if (r === "skeleton") mesh.renderOrder = -1;
    g2.add(mesh);
  }
  var root2 = new THREE.Group(); root2.add(g2); thScene.add(root2);
  return true;
}

function sig(hl) {
  var ks = Object.keys(hl || {}).sort(), out = [];
  for (var i = 0; i < ks.length; i++) out.push(ks[i] + ":" + hl[ks[i]]);
  return out.join(",") + "|" + (isLight() ? "L" : "D");
}

function thumb(hl) {
  var key = sig(hl);
  if (thCache[key]) return thCache[key];
  if (!ready || !thBoot()) return null;
  var idle = new THREE.Color(isLight() ? IDLE_L : IDLE_D);
  var front = 0, back = 0;
  for (var r in thMats) {
    var v = (hl && hl[r]) || 0; if (v > 1) v = 1;
    thMats[r].color.copy(idle).lerp(HOT, v);
    thMats[r].emissive.setHex(0x000000);
    if (v > 0) {
      thMats[r].emissive.copy(HOT).multiplyScalar(0.10 * v);
      if (POSTERIOR[r]) back += v; else front += v;
    }
  }
  var az = back > front ? Math.PI : 0;
  thCam.position.set(Math.sin(az) * 3.1, 0.86, Math.cos(az) * 3.1);
  thCam.lookAt(0, 0.86, 0);
  thRend.render(thScene, thCam);
  var url = thRend.domElement.toDataURL("image/png");
  thCache[key] = url;
  return url;
}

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
  thumb: thumb
};
document.dispatchEvent(new CustomEvent("musclemap:module"));
