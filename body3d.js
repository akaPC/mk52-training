// Anatomical body model for the injection site rotation view.
// Loaded as an ES module because three.js ships only as one; the rest of
// the app stays ES5-style inline script, per CLAUDE.md.
//
// Geometry is real: structures from BodyParts3D (c) The Database Center for
// Life Science, CC Attribution 4.0 International. Nothing here is sculpted or
// guessed. Injection points were derived by casting a ray outward from inside
// the target structure to the skin mesh, so each marker sits where the needle
// would enter with that structure directly beneath it.
//
// Source data is Z-up with anatomical left at +X and anterior at -Y, in mm.
// The group transform below maps that to the scene: Y-up, facing +Z, metres.
import * as THREE from "./vendor/three.module.min.js";

var host = document.getElementById("fig3d");
var fallback = document.getElementById("fig2d");
if (host) boot().catch(function () { if (host) host.hidden = true; });

var S = 0.001;        // mm to metres
var LIFT = 0.0777;    // put the soles on the floor

function toScene(p) {               // data mm -> scene metres
  return new THREE.Vector3(p[0] * S, p[2] * S + LIFT, -p[1] * S);
}

// Skin entry points, derived from the meshes. See sites.py in the build notes.
var SITES = {
  im: [
    { p: [151.5, -73.3, 884.0],  under: "gluteus medius and minimus" },
    { p: [-153.0, -74.1, 884.1], under: "gluteus medius and minimus" },
    { p: [153.9, -106.9, 545.1], under: "vastus lateralis" },
    { p: [-154.9, -107.1, 545.1], under: "vastus lateralis" }
  ],
  sq: [
    { p: [89.8, -179.2, 903.1],  under: "subcutaneous fat, lower abdomen" },
    { p: [-89.7, -178.8, 903.1], under: "subcutaneous fat, lower abdomen" },
    { p: [118.2, -53.7, 948.1],  under: "subcutaneous fat, flank" },
    { p: [-120.0, -54.0, 948.1], under: "subcutaneous fat, flank" }
  ]
};

async function boot() {
  var renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
  catch (e) { return; }
  if (!renderer || !renderer.getContext()) return;

  var note = document.getElementById("fig3d-loading");
  if (note) { note.hidden = false; note.textContent = "Loading anatomy"; }

  var manifest = await fetch("/anatomy/manifest.json").then(function (r) {
    if (!r.ok) throw new Error("manifest");
    return r.json();
  });

  // Load every structure, but do not let one bad response kill the model:
  // a missing muscle should cost that muscle, not the whole figure.
  var names = Object.keys(manifest.parts);
  var buffers = await Promise.all(names.map(function (n) {
    return fetch("/anatomy/" + manifest.parts[n].file)
      .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
      .catch(function () { return null; });
  }));
  var missing = names.filter(function (n, i) { return !buffers[i]; });
  if (missing.indexOf("skin") >= 0) throw new Error("skin mesh unavailable");

  host.hidden = false;
  if (fallback) fallback.hidden = true;
  if (note) note.hidden = true;

  var reduce = false;
  try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  var CYAN = 0xe8642a, DIM = 0x93a0bd;

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "pan-y";
  renderer.domElement.setAttribute("aria-label",
    "Anatomical body model. Drag to rotate, control and scroll to zoom, click a marker to select a site.");

  scene.add(new THREE.HemisphereLight(0xc3d2ee, 0x121726, 2.0));
  var key = new THREE.DirectionalLight(0xfff4e8, 2.6); key.position.set(2.2, 3.2, 2.6); scene.add(key);
  var rim = new THREE.DirectionalLight(0x4fd8ec, 1.5); rim.position.set(-2.6, 1.4, -2.2); scene.add(rim);
  var fill = new THREE.DirectionalLight(0xc8d6f0, 0.9); fill.position.set(-1.4, 0.7, 2.4); scene.add(fill);

  // Anatomical convention: grey skin, red muscle, ivory bone.
  function mat(hex, rough, side) {
    return new THREE.MeshStandardMaterial({
      color: hex, roughness: rough, metalness: 0.0,
      transparent: true, opacity: 1, side: side || THREE.DoubleSide
    });
  }
  // Front faces only on the skin: the source mesh has a few inverted patches,
  // and showing their backs reads as dirt on the surface.
  var skinMat = mat(0x9aa3b8, 0.78, THREE.FrontSide);
  var muscleMat = mat(0xa8443c, 0.66);
  var boneMat = mat(0xe3dcc6, 0.80);

  var PICK = { skin: [], muscle_im: [], muscle_sq: [], bone: [] };
  var GROUPS = {
    skin: new THREE.Group(),
    muscle_im: new THREE.Group(),
    muscle_sq: new THREE.Group(),
    bone: new THREE.Group()
  };

  names.forEach(function (n, i) {
    var meta = manifest.parts[n];
    var buf = buffers[i];
    if (!buf) return;
    var vCount = meta.verts, tCount = meta.tris;
    var pos = new Float32Array(buf, 0, vCount * 3);
    var nrm = new Float32Array(buf, vCount * 12, vCount * 3);
    var idx = new Uint32Array(buf, vCount * 24, tCount * 3);
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    var m = new THREE.Mesh(geo,
      meta.group === "skin" ? skinMat : (meta.group === "bone" ? boneMat : muscleMat));
    m.name = n;
    m.userData.label = meta.label;
    m.userData.kind = meta.group;
    if (meta.group === "skin") { GROUPS.skin.add(m); PICK.skin.push(m); }
    else if (meta.group === "bone") { GROUPS.bone.add(m); PICK.bone.push(m); }
    else {
      var g2 = meta.route === "sq" ? "muscle_sq" : "muscle_im";
      GROUPS[g2].add(m);
      PICK[g2].push(m);
    }
  });

  // One transform carries every structure from source space into the scene.
  var body = new THREE.Group();
  body.rotation.x = -Math.PI / 2;
  body.scale.setScalar(S);
  body.position.y = LIFT;
  Object.keys(GROUPS).forEach(function (k) { body.add(GROUPS[k]); });
  scene.add(body);

  var floor = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.62, 56),
    new THREE.MeshBasicMaterial({ color: 0x2a3550, transparent: true, opacity: 0.3, side: THREE.DoubleSide })
  );
  floor.rotation.x = -Math.PI / 2; floor.position.y = 0.002;
  scene.add(floor);

  // Markers, in scene space, nudged clear of the skin so they do not z-fight.
  function numberSprite(text) {
    var c = document.createElement("canvas");
    c.width = c.height = 128;
    var g = c.getContext("2d");
    g.fillStyle = "#f2f6ff";
    g.font = "600 78px ui-monospace, monospace";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 64, 70);
    var tex = new THREE.CanvasTexture(c); tex.anisotropy = 4;
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sp.scale.set(0.055, 0.055, 1);
    return sp;
  }

  var markerGeo = new THREE.SphereGeometry(0.019, 20, 16);
  var ringGeo = new THREE.TorusGeometry(0.030, 0.0042, 8, 28);
  var markers = [];
  for (var i = 0; i < 4; i++) {
    var g = new THREE.Group();
    var mm = new THREE.MeshStandardMaterial({ color: DIM, emissive: 0x000000, roughness: 0.35, transparent: true, opacity: 0.9 });
    var ball = new THREE.Mesh(markerGeo, mm);
    ball.userData.index = i;
    var rmat = new THREE.MeshBasicMaterial({ color: DIM, transparent: true, opacity: 0.8 });
    var ring = new THREE.Mesh(ringGeo, rmat);
    var sp = numberSprite(String(i + 1));
    sp.position.set(0, 0, 0.038);
    g.add(ball); g.add(ring); g.add(sp);
    scene.add(g);
    markers.push({ group: g, ball: ball, mat: mm, ringMat: rmat, sprite: sp });
  }

  var target = new THREE.Vector3(0, 0.95, 0);
  var cam = { az: Math.PI * 0.80, pol: Math.PI * 0.50, rad: 3.3 };
  var want = { az: cam.az, pol: cam.pol, rad: cam.rad };
  var dirty = true, animating = false;

  var viewLbl = document.getElementById("fig3d-view");
  var ASPECTS = ["your front", "your left front", "your left side", "your left back",
                 "your back", "your right back", "your right side", "your right front"];
  function sideLabels() {
    if (!viewLbl) return;
    var a = cam.az % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    viewLbl.textContent = "Viewing " + ASPECTS[Math.round(a / (Math.PI / 4)) % 8];
  }

  function applyCamera() {
    var sp2 = Math.sin(cam.pol), cp = Math.cos(cam.pol);
    camera.position.set(
      target.x + cam.rad * sp2 * Math.sin(cam.az),
      target.y + cam.rad * cp,
      target.z + cam.rad * sp2 * Math.cos(cam.az)
    );
    camera.lookAt(target);
    camera.updateMatrixWorld();
    sideLabels();
  }

  function resize() {
    var w = host.clientWidth || 300;
    var h = Math.max(320, Math.round(w * 1.34));
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + "px";
    renderer.domElement.style.height = h + "px";
    camera.aspect = w / h; camera.updateProjectionMatrix();
    dirty = true; tick();
  }

  var down = null, moved = 0, el = renderer.domElement;
  el.addEventListener("pointerdown", function (e) {
    down = { x: e.clientX, y: e.clientY, az: cam.az, pol: cam.pol };
    moved = 0; el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", function (e) {
    if (!down) {
      var over = hit(e) >= 0 || !!hitStructure(e);
      el.style.cursor = over ? "pointer" : "grab";
    }
    if (!down) return;
    var dx = e.clientX - down.x, dy = e.clientY - down.y;
    moved = Math.max(moved, Math.abs(dx) + Math.abs(dy));
    want.az = cam.az = down.az - dx * 0.0085;
    want.pol = cam.pol = Math.min(Math.PI - 0.22, Math.max(0.22, down.pol - dy * 0.0065));
    animating = false; dirty = true; tick();
  });
  el.addEventListener("pointerup", function (e) {
    if (down && moved < 6) {
      var idx = hit(e);
      if (idx >= 0) document.dispatchEvent(new CustomEvent("site:pick", { detail: { index: idx } }));
      else { selectStructure(hitStructure(e)); tick(); }
    }
    down = null;
    try { el.releasePointerCapture(e.pointerId); } catch (err) {}
  });
  el.addEventListener("pointercancel", function () { down = null; });
  el.addEventListener("wheel", function (e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    want.rad = cam.rad = Math.min(5.2, Math.max(1.4, cam.rad + (e.deltaY > 0 ? 0.22 : -0.22)));
    animating = false; dirty = true; tick();
  }, { passive: false });

  var ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function aim(e) {
    var r = el.getBoundingClientRect();
    ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
  }
  function hit(e) {
    aim(e);
    var hits = ray.intersectObjects(markers.map(function (m) { return m.ball; }), false);
    return hits.length ? hits[0].object.userData.index : -1;
  }
  // Only structures the current layer actually shows can be picked, so a
  // click lands on what you can see rather than on a hidden shell.
  function pickable() {
    if (layer === "skin") return PICK.skin;
    var muscles = PICK[activeRoute === "sq" ? "muscle_sq" : "muscle_im"];
    return layer === "muscle" ? muscles : muscles.concat(PICK.bone);
  }
  function hitStructure(e) {
    aim(e);
    var hits = ray.intersectObjects(pickable(), false);
    return hits.length ? hits[0].object : null;
  }

  var activeRoute = "im", activeIndex = 0;
  var LAYER_KEY = "protocol-start-plan.layer", layer = "skin";
  try {
    var sv = localStorage.getItem(LAYER_KEY);
    if (sv === "muscle" || sv === "bone") layer = sv;
  } catch (e) {}

  var LEGEND = {
    skin: { im: "Skin surface. Each marker is where the needle goes in.",
            sq: "Skin surface. Each marker is where the needle goes in." },
    muscle: { im: "Gluteus medius, minimus and maximus; vastus lateralis.",
              sq: "External oblique. Subcutaneous sites sit in the fat above it." },
    bone: { im: "Hip bone, sacrum, femur with greater trochanter, patella, tibia.",
            sq: "Hip bone and iliac crest, the landmark these sites sit against." }
  };

  var picked = null;           // { mesh, base }
  var pickLbl = document.getElementById("fig3d-pick");

  function syncPicked() {
    if (!picked) return;
    var b = picked.base, m = picked.mesh.material;
    m.opacity = b.opacity; m.transparent = b.transparent;
    m.depthWrite = b.depthWrite; m.side = b.side;
    m.needsUpdate = true;
  }

  function selectStructure(mesh) {
    if (picked) { picked.mesh.material = picked.base; picked = null; }
    if (mesh) {
      var base = mesh.material;
      var hi = base.clone();
      hi.emissive = new THREE.Color(0xe8642a);
      hi.emissiveIntensity = 0.55;
      hi.color = base.color.clone().lerp(new THREE.Color(0xf5b48e), 0.35);
      mesh.material = hi;
      picked = { mesh: mesh, base: base };
      syncPicked();
    }
    if (pickLbl) {
      pickLbl.textContent = mesh ? mesh.userData.label : "";
      pickLbl.hidden = !mesh;
    }
    dirty = true;
  }

  function applyLayer() {
    var skin = layer === "skin", muscle = layer === "muscle";
    // Fully opaque in skin view: the source mesh has small holes, and any
    // translucency turns them into dark freckles.
    skinMat.opacity = skin ? 1 : (muscle ? 0.16 : 0.09);
    skinMat.transparent = !skin;
    skinMat.depthWrite = skin;
    skinMat.needsUpdate = true;
    GROUPS.muscle_im.visible = !skin && activeRoute === "im";
    GROUPS.muscle_sq.visible = !skin && activeRoute === "sq";
    muscleMat.opacity = muscle ? 0.95 : 0.22;
    muscleMat.depthWrite = muscle;
    GROUPS.bone.visible = layer === "bone";
    markers.forEach(function (m) {
      m.mat.depthTest = skin; m.ringMat.depthTest = skin;
      m.group.renderOrder = skin ? 0 : 3;
    });
    if (picked && pickable().indexOf(picked.mesh) < 0) selectStructure(null);
    else syncPicked();
    var lg = document.getElementById("fig3d-layer");
    if (lg) lg.textContent = (LEGEND[layer] || LEGEND.skin)[activeRoute] || "";
    document.querySelectorAll("#fig3d-layers button").forEach(function (b) {
      var on = b.dataset.layer === layer;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("on", on);
    });
    dirty = true;
  }

  var layerBox = document.getElementById("fig3d-layers");
  if (layerBox) layerBox.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("button[data-layer]") : null;
    if (!b) return;
    layer = b.dataset.layer;
    try { localStorage.setItem(LAYER_KEY, layer); } catch (err) {}
    applyLayer(); tick();
  });

  function place() {
    applyLayer();
    var set = SITES[activeRoute] || SITES.im;
    markers.forEach(function (m, idx) {
      var world = toScene(set[idx].p);
      // Lift the marker clear of the surface along the outward horizontal.
      var out = new THREE.Vector3(world.x, 0, world.z).normalize().multiplyScalar(0.012);
      m.group.position.copy(world).add(out);
      m.group.lookAt(new THREE.Vector3().copy(m.group.position).add(
        new THREE.Vector3(world.x, 0, world.z).normalize()));
      var on = idx === activeIndex;
      m.mat.color.setHex(on ? CYAN : DIM);
      m.mat.emissive.setHex(on ? 0x064652 : 0x000000);
      m.mat.opacity = on ? 1 : 0.5;
      m.ringMat.color.setHex(on ? CYAN : DIM);
      m.ringMat.opacity = on ? 0.95 : 0.3;
      m.sprite.material.opacity = on ? 1 : 0.45;
      m.group.scale.setScalar(on ? 1.2 : 0.9);
    });
    dirty = true;
  }

  function faceActive() {
    var w = toScene((SITES[activeRoute] || SITES.im)[activeIndex].p);
    want.az = Math.atan2(w.x, w.z);
    want.pol = Math.PI * 0.49;
    if (reduce) { cam.az = want.az; cam.pol = want.pol; dirty = true; tick(); }
    else { animating = true; tick(); }
  }

  var framed = false;
  document.addEventListener("site:state", function (e) {
    var changed = !framed || e.detail.route !== activeRoute || e.detail.index !== activeIndex;
    framed = true;
    activeRoute = e.detail.route; activeIndex = e.detail.index;
    place();
    if (changed && e.detail.move !== false) faceActive();
    tick();
  });

  function step() {
    var moving = false;
    if (animating) {
      var dAz = ((want.az - cam.az + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(dAz) > 0.002) { cam.az += dAz * 0.12; moving = true; } else cam.az = want.az;
      if (Math.abs(want.pol - cam.pol) > 0.002) { cam.pol += (want.pol - cam.pol) * 0.12; moving = true; }
      if (!moving) animating = false;
    }
    applyCamera();
    renderer.render(scene, camera);
    dirty = false;
    if (moving) requestAnimationFrame(step);
  }
  function tick() { if (dirty || animating) requestAnimationFrame(step); }

  if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
  addEventListener("resize", resize);

  place(); resize(); applyCamera(); tick();
  document.dispatchEvent(new CustomEvent("site:ready"));
  if (missing.length && note) {
    note.hidden = false;
    note.textContent = missing.length + " structure" + (missing.length > 1 ? "s" : "") +
      " did not load. Reload for the complete model.";
  }
}
