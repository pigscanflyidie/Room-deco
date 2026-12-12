/* Room Deco
   A photo of a room is read into walls, a floor, and movable 3D furniture.
   Links become a shape from their words, and pictures become pieces you can slide.
*/
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var FT = 3.280839895;

  var state = {
    room: defaultRoom(),
    photoUrl: null,
    wallUrl: null,
    photoImage: null,
    wallImage: null,
    pieces: [],
    selectedId: null,
    armed: null,
    snap: true,
    unit: "m",
    undo: [],
    redo: [],
    imageCache: new Map(),
    view: "perspective"
  };

  var inspectorFor = null;
  var sceneToken = 0;
  var saveTimer = 0;
  var nudgeBurst = null;
  var resetArmed = false;
  var uiLock = false;
  var maxAniso = 8;

  var scene, camera, renderer, raycaster;
  var roomGroup, piecesGroup, shadowGroup;
  var orbit, ghost, boxHelper, shadowGeo, shadowMat;
  var meshById = new Map();
  var shadowById = new Map();
  var floorCache = new Map();
  var drag = null;
  var tracerDraft = null;
  var tracerRect = null;

  function defaultRoom() {
    return { width: 5, depth: 4.2, height: 2.7, floor: "oak", wall: "#f4efe6", sideMode: "flat", showPhoto: true };
  }

  function uid() {
    return "p" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  function toast(message) {
    var el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 3400);
  }

  function formatLen(meters) {
    if (state.unit === "ft") return (meters * FT).toFixed(1) + " ft";
    return meters.toFixed(2) + " m";
  }

  function num(value, fallback, min, max) {
    var n = Number(value);
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function safeHttpUrl(value) {
    try {
      var url = new URL(String(value || "").trim());
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch (err) { /* not a url */ }
    return null;
  }

  function asColor(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(hex || "") ? hex : "#8d9a86";
  }

  function clonePieces(pieces) {
    return pieces.map(function (p) {
      return {
        id: p.id,
        name: p.name,
        source: p.source,
        href: p.href,
        category: p.category,
        form: p.form,
        size: { w: p.size.w, h: p.size.h, d: p.size.d },
        position: { x: p.position.x, y: 0, z: p.position.z },
        rotationY: p.rotationY,
        elevation: p.elevation,
        color: p.color,
        imageDataUrl: p.imageDataUrl,
        cutout: !!p.cutout,
        locked: !!p.locked
      };
    });
  }

  function snapshot() {
    return {
      pieces: clonePieces(state.pieces),
      wallUrl: state.wallUrl,
      photoUrl: state.photoUrl,
      room: {
        width: state.room.width,
        depth: state.room.depth,
        height: state.room.height,
        floor: state.room.floor,
        wall: state.room.wall,
        sideMode: state.room.sideMode,
        showPhoto: state.room.showPhoto !== false
      }
    };
  }

  function pushUndo(before) {
    state.undo.push(before);
    if (state.undo.length > 30) state.undo.shift();
    state.redo = [];
  }

  function selectedPiece() {
    for (var i = 0; i < state.pieces.length; i++) {
      if (state.pieces[i].id === state.selectedId) return state.pieces[i];
    }
    return null;
  }

  function uniqueName(base) {
    var names = {};
    state.pieces.forEach(function (p) { names[p.name] = true; });
    if (!names[base]) return base;
    var i = 2;
    while (names[base + " " + i]) i += 1;
    return base + " " + i;
  }

  function sanitizePiece(raw) {
    var category = raw && raw.category ? raw.category : "object";
    var known = FurnitureKit.defaults(category);
    if (known.id === "object" && category !== "object") category = "object";
    var def = FurnitureKit.defaults(category);
    var size = raw && raw.size ? raw.size : {};
    var pos = raw && raw.position ? raw.position : {};
    return {
      id: String((raw && raw.id) || uid()),
      name: String((raw && raw.name) || def.label || "Piece").slice(0, 60),
      source: (raw && raw.source) || "catalog",
      href: safeHttpUrl(raw && raw.href) || null,
      category: category,
      form: raw && raw.form === "photo" ? "photo" : "model",
      size: {
        w: num(size.w, def.w, 0.05, 8),
        h: num(size.h, def.h, 0.02, 4),
        d: num(size.d, def.d, 0.02, 8)
      },
      position: {
        x: num(pos.x, 0, -20, 20),
        y: 0,
        z: num(pos.z, 0, -20, 20)
      },
      rotationY: num(raw && raw.rotationY, 0, -20, 20),
      elevation: num(raw && raw.elevation, 0, 0, 3),
      color: asColor(raw && raw.color) === (raw && raw.color) ? raw.color : FurnitureKit.defaultColor(category),
      imageDataUrl: typeof (raw && raw.imageDataUrl) === "string" ? raw.imageDataUrl : null,
      cutout: !!(raw && raw.cutout),
      locked: !!(raw && raw.locked)
    };
  }

  function makePiece(partial) {
    return sanitizePiece(partial);
  }

  function clampPiece(p) {
    var margin = 0.04;
    var maxX = state.room.width / 2 - p.size.w / 2 - margin;
    var maxZ = state.room.depth / 2 - p.size.d / 2 - margin;
    p.position.x = maxX > 0 ? THREE.MathUtils.clamp(p.position.x, -maxX, maxX) : 0;
    p.position.z = maxZ > 0 ? THREE.MathUtils.clamp(p.position.z, -maxZ, maxZ) : 0;
  }

  function loadImageElement(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("image")); };
      img.src = url;
    });
  }

  function loadCorsImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var timer = setTimeout(function () {
        img.onload = null;
        img.onerror = null;
        img.src = "";
        reject(new Error("timeout"));
      }, 8000);
      img.crossOrigin = "anonymous";
      img.onload = function () { clearTimeout(timer); resolve(img); };
      img.onerror = function () { clearTimeout(timer); reject(new Error("blocked")); };
      img.src = url;
    });
  }

  function fileToImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("read")); };
      reader.onload = function () {
        loadImageElement(reader.result).then(resolve, reject);
      };
      reader.readAsDataURL(file);
    });
  }

  function canvasToJpeg(img, maxEdge, quality) {
    var iw = img.naturalWidth || img.width;
    var ih = img.naturalHeight || img.height;
    var scale = Math.min(1, maxEdge / Math.max(iw, ih));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(iw * scale));
    canvas.height = Math.max(1, Math.round(ih * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  }

  function averageHex(source) {
    var canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, 8, 8);
    var data = ctx.getImageData(0, 0, 8, 8).data;
    var r = 0, g = 0, b = 0, n = data.length / 4;
    for (var i = 0; i < data.length; i += 4) {
      r += data[i]; g += data[i + 1]; b += data[i + 2];
    }
    return "#" + [r, g, b].map(function (v) {
      return Math.round(v / n).toString(16).padStart(2, "0");
    }).join("");
  }

  function sampleWallColor(img) {
    var canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    ctx.drawImage(img, 0, 0, w * 0.08, h, 0, 0, 8, 16);
    ctx.drawImage(img, w * 0.92, 0, w * 0.08, h, 8, 0, 8, 16);
    return averageHex(canvas);
  }

  function cropToCanvas(img, rect, maxEdge) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var sx = rect.x * w;
    var sy = rect.y * h;
    var sw = Math.max(1, rect.w * w);
    var sh = Math.max(1, rect.h * h);
    var scale = Math.min(1, maxEdge / Math.max(sw, sh));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function patchRegion(sourceImg, rect) {
    var w = sourceImg.naturalWidth || sourceImg.width;
    var h = sourceImg.naturalHeight || sourceImg.height;
    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(sourceImg, 0, 0, w, h);
    var x = Math.max(0, Math.round(rect.x * w));
    var y = Math.max(0, Math.round(rect.y * h));
    var rw = Math.max(1, Math.min(Math.round(rect.w * w), w - x));
    var rh = Math.max(1, Math.min(Math.round(rect.h * h), h - y));
    var imgData = ctx.getImageData(0, 0, w, h);
    var d = imgData.data;
    function idx(px, py) { return (py * w + px) * 4; }
    var leftX = Math.max(0, x - 2);
    var rightX = Math.min(w - 1, x + rw + 1);
    var topY = Math.max(0, y - 2);
    for (var py = y; py < y + rh; py++) {
      for (var px = x; px < x + rw; px++) {
        var tx = (px - x) / rw;
        var ty = (py - y) / rh;
        var li = idx(leftX, py);
        var ri = idx(rightX, py);
        var ti = idx(px, topY);
        var topMix = (1 - ty) * 0.62;
        var i = idx(px, py);
        d[i] = (d[li] * (1 - tx) + d[ri] * tx) * (1 - topMix) + d[ti] * topMix;
        d[i + 1] = (d[li + 1] * (1 - tx) + d[ri + 1] * tx) * (1 - topMix) + d[ti + 1] * topMix;
        d[i + 2] = (d[li + 2] * (1 - tx) + d[ri + 2] * tx) * (1 - topMix) + d[ti + 2] * topMix;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    var pad = 10;
    var bx = Math.max(0, x - pad);
    var by = Math.max(0, y - pad);
    var bw = Math.min(w - bx, rw + pad * 2);
    var bh = Math.min(h - by, rh + pad * 2);
    var small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(bw / 12));
    small.height = Math.max(1, Math.round(bh / 12));
    small.getContext("2d").drawImage(canvas, bx, by, bw, bh, 0, 0, small.width, small.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, rw, rh);
    ctx.clip();
    ctx.drawImage(small, 0, 0, small.width, small.height, bx, by, bw, bh);
    ctx.restore();
    return canvas;
  }

  function floorFromPhoto(img) {
    var canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    var ctx = canvas.getContext("2d");
    ctx.filter = "blur(28px)";
    ctx.drawImage(img, -40, -40, 592, 592);
    ctx.filter = "none";
    ctx.fillStyle = "rgba(62, 44, 24, 0.42)";
    ctx.fillRect(0, 0, 512, 512);
    return canvas;
  }

  function makeFloorCanvas(kind) {
    var canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    var g = canvas.getContext("2d");
    var rng = mulberry32(kind === "walnut" ? 11 : 7);
    if (kind === "stone") {
      g.fillStyle = "#d9d3c9";
      g.fillRect(0, 0, 512, 512);
      g.strokeStyle = "rgba(110, 102, 92, 0.4)";
      g.lineWidth = 3;
      for (var y = 0; y < 512; y += 128) {
        for (var x = 0; x < 512; x += 128) {
          var ox = (y / 128) % 2 ? 64 : 0;
          g.strokeRect(x + ox, y, 128, 128);
        }
      }
      return canvas;
    }
    if (kind === "concrete") {
      g.fillStyle = "#c5c2bb";
      g.fillRect(0, 0, 512, 512);
      for (var i = 0; i < 2200; i++) {
        g.fillStyle = "rgba(70,70,70," + (rng() * 0.09) + ")";
        g.fillRect(rng() * 512, rng() * 512, 2, 2);
      }
      return canvas;
    }
    var walnut = kind === "walnut";
    g.fillStyle = walnut ? "#6d4c34" : "#c6a36a";
    g.fillRect(0, 0, 512, 512);
    var plank = 64;
    for (var py = 0; py < 512; py += plank) {
      g.strokeStyle = walnut ? "#4a3122" : "#a07d45";
      g.lineWidth = 2;
      g.strokeRect(0.5, py + 0.5, 511, plank);
      var seams = 2;
      var sx = (py * 3) % 90;
      for (var s = 0; s < seams; s++) {
        sx += 120 + rng() * 70;
        g.beginPath();
        g.moveTo(sx, py);
        g.lineTo(sx, py + plank);
        g.stroke();
      }
      g.strokeStyle = "rgba(70,45,20,0.18)";
      g.lineWidth = 1;
      for (var n = 0; n < 3; n++) {
        var gy = py + 12 + rng() * (plank - 24);
        g.beginPath();
        g.moveTo(0, gy);
        g.bezierCurveTo(140, gy + 6, 280, gy - 5, 512, gy + 2);
        g.stroke();
      }
    }
    return canvas;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function ownedTextureFromCanvas(canvas, repeatX, repeatY) {
    var tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.owned = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    if (repeatX) tex.repeat.set(repeatX, repeatY);
    return tex;
  }

  function disposeObject(obj) {
    var geos = new Set();
    var mats = new Set();
    obj.traverse(function (o) {
      if (o.geometry && !o.geometry.userData.shared) geos.add(o.geometry);
      if (o.material) {
        var list = [].concat(o.material);
        list.forEach(function (m) {
          if (m && !m.userData.shared) mats.add(m);
        });
      }
    });
    geos.forEach(function (g) { g.dispose(); });
    mats.forEach(function (m) {
      if (m.map && m.map.userData.owned) m.map.dispose();
      if (m.emissiveMap && m.emissiveMap.userData.owned) m.emissiveMap.dispose();
      m.dispose();
    });
  }

  function initThree() {
    if (!window.THREE) {
      $("webgl-fail").hidden = false;
      $("webgl-fail").textContent = "The 3D library did not load. Keep the js folder next to this file.";
      return false;
    }
    var viewport = $("viewport");
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xd2c6b4);
    scene.fog = new THREE.Fog(0xd2c6b4, 14, 28);
    camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    maxAniso = renderer.capabilities.getMaxAnisotropy();
    viewport.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xfff6ea, 0.42));
    scene.add(new THREE.HemisphereLight(0xfff4e5, 0xcbb89a, 0.72));
    var sun = new THREE.DirectionalLight(0xfff1dd, 1.25);
    sun.position.set(4.5, 7.5, 3.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 0.4;
    sun.shadow.camera.far = 28;
    sun.shadow.camera.left = -10;
    sun.shadow.camera.right = 10;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -10;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    scene.add(sun);
    var fill = new THREE.DirectionalLight(0xd7e4f2, 0.38);
    fill.position.set(-5, 3.2, -2);
    scene.add(fill);

    var ground = new THREE.Mesh(
      new THREE.CircleGeometry(16, 72),
      new THREE.MeshStandardMaterial({ color: 0xd2c6b4, roughness: 1, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.08;
    ground.receiveShadow = true;
    scene.add(ground);

    var grid = new THREE.GridHelper(22, 44, 0xb7aa96, 0xc9bfae);
    grid.position.y = -0.075;
    grid.raycast = function () {};
    scene.add(grid);

    roomGroup = new THREE.Group();
    piecesGroup = new THREE.Group();
    shadowGroup = new THREE.Group();
    scene.add(roomGroup);
    scene.add(shadowGroup);
    scene.add(piecesGroup);

    shadowGeo = new THREE.CircleGeometry(1, 28);
    shadowGeo.userData.shared = true;
    shadowMat = new THREE.MeshBasicMaterial({
      color: 0x2a2118,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    });
    shadowMat.userData.shared = true;

    ghost = new THREE.Group();
    ghost.visible = false;
    var ghostGeo = new THREE.BoxGeometry(1, 1, 1);
    ghost.add(new THREE.Mesh(ghostGeo, new THREE.MeshBasicMaterial({
      color: 0xc4622d, transparent: true, opacity: 0.18, depthWrite: false
    })));
    ghost.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(ghostGeo),
      new THREE.LineBasicMaterial({ color: 0xc4622d })
    ));
    ghost.traverse(function (o) { o.raycast = function () {}; });
    scene.add(ghost);

    boxHelper = new THREE.BoxHelper(new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01)), 0xc4622d);
    boxHelper.visible = false;
    boxHelper.raycast = function () {};
    scene.add(boxHelper);

    raycaster = new THREE.Raycaster();
    orbit = createOrbit(camera, renderer.domElement);
    setView("perspective", true);
    var observer = new ResizeObserver(resize);
    observer.observe(viewport);
    resize();
    renderer.domElement.addEventListener("pointerdown", onCanvasDown, true);
    renderer.domElement.addEventListener("pointermove", onCanvasMove);
    renderer.domElement.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    return true;
  }

  function resize() {
    var viewport = $("viewport");
    var w = viewport.clientWidth;
    var h = viewport.clientHeight;
    if (!renderer || !w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
  }

  function createOrbit(cam, dom) {
    var target = new THREE.Vector3(0, 1.05, 0);
    var spherical = new THREE.Spherical();
    var offset = new THREE.Vector3();
    var enabled = true;
    var mode = null;
    var lastX = 0;
    var lastY = 0;
    var downX = 0;
    var downY = 0;
    var moved = false;
    var active = false;

    function sync() {
      offset.copy(cam.position).sub(target);
      spherical.setFromVector3(offset);
    }
    function apply() {
      spherical.phi = THREE.MathUtils.clamp(spherical.phi, 0.08, Math.PI - 0.08);
      spherical.radius = THREE.MathUtils.clamp(spherical.radius, 0.75, 18);
      offset.setFromSpherical(spherical);
      cam.position.copy(target).add(offset);
      cam.lookAt(target);
    }

    dom.addEventListener("pointerdown", function (e) {
      if (!enabled || e.button > 2) return;
      active = true;
      mode = (e.button === 2 || e.button === 1 || e.altKey) ? "pan" : "rot";
      lastX = downX = e.clientX;
      lastY = downY = e.clientY;
      moved = false;
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener("pointermove", function (e) {
      if (!active || !enabled) return;
      var dx = e.clientX - lastX;
      var dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) moved = true;
      if (mode === "rot") {
        spherical.theta -= dx * 0.0055;
        spherical.phi -= dy * 0.0055;
      } else {
        var pan = spherical.radius * 0.00115;
        var right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
        var up = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1);
        target.addScaledVector(right, -dx * pan);
        target.addScaledVector(up, dy * pan);
      }
      apply();
    });
    function endPointer(e) {
      if (!active) return;
      active = false;
      if (e && e.pointerId != null && dom.hasPointerCapture && dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId);
      }
      if (!moved && mode === "rot") {
        state.selectedId = null;
        refreshUI();
      }
    }
    dom.addEventListener("pointerup", endPointer);
    dom.addEventListener("pointercancel", endPointer);
    dom.addEventListener("wheel", function (e) {
      if (!enabled) return;
      e.preventDefault();
      var scale = Math.exp(e.deltaY * 0.0011);
      spherical.radius *= scale;
      apply();
    }, { passive: false });

    cam.position.set(3.6, 2.35, 4.3);
    sync();
    apply();
    return {
      target: target,
      spherical: spherical,
      sync: sync,
      apply: apply,
      set enabled(v) { enabled = v; if (!v) active = false; },
      get enabled() { return enabled; }
    };
  }

  function setView(name, silent) {
    state.view = name;
    var room = state.room;
    if (name === "plan") {
      camera.position.set(0, 11, 0.01);
      orbit.target.set(0, 0, 0);
    } else if (name === "eye") {
      camera.position.set(0, 1.55, room.depth * 0.5 - 0.2);
      orbit.target.set(0, 1.2, -room.depth * 0.22);
    } else {
      camera.position.set(room.width * 0.72, room.height * 0.92, room.depth * 0.98);
      orbit.target.set(0, room.height * 0.36, 0);
    }
    orbit.sync();
    orbit.apply();
    ["perspective", "eye", "plan"].forEach(function (key) {
      var btn = $("view-" + key);
      if (btn) btn.setAttribute("aria-pressed", key === name ? "true" : "false");
    });
  }

  function standardMat(color, rough) {
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: rough == null ? 0.92 : rough,
      metalness: 0.02
    });
  }

  function clearGroup(group) {
    disposeObject(group);
    var children = group.children.slice();
    children.forEach(function (child) { group.remove(child); });
  }

  function rebuildRoom() {
    clearGroup(roomGroup);
    var W = state.room.width;
    var D = state.room.depth;
    var H = state.room.height;
    var wall = state.room.wall || "#f4efe6";
    var photo = state.wallImage;
    var thick = 0.08;

    var floorMat;
    if (state.room.floor === "photo" && photo) {
      floorMat = new THREE.MeshStandardMaterial({
        map: ownedTextureFromCanvas(floorFromPhoto(photo), 1, 1),
        roughness: 0.94,
        metalness: 0
      });
      floorMat.map.wrapS = THREE.ClampToEdgeWrapping;
      floorMat.map.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      var kind = state.room.floor === "photo" ? "oak" : state.room.floor;
      if (!floorCache.has(kind)) {
        var tex = ownedTextureFromCanvas(makeFloorCanvas(kind), 1, 1);
        tex.userData.owned = false;
        floorCache.set(kind, tex);
      }
      var texFloor = floorCache.get(kind);
      texFloor.repeat.set(W / 1.15, D / 1.15);
      texFloor.needsUpdate = true;
      floorMat = new THREE.MeshStandardMaterial({ map: texFloor, roughness: 0.9, metalness: 0.02 });
    }
    var floor = new THREE.Mesh(new THREE.BoxGeometry(W, thick, D), floorMat);
    floor.position.y = -thick / 2;
    floor.receiveShadow = true;
    floor.name = "floor";
    roomGroup.add(floor);

    var sideMat = standardMat(wall, 0.96);
    var leftWall = new THREE.Mesh(new THREE.BoxGeometry(thick, H, D), sideMat);
    leftWall.position.set(-W / 2 - thick / 2, H / 2, 0);
    leftWall.receiveShadow = true;
    var rightWall = new THREE.Mesh(new THREE.BoxGeometry(thick, H, D), sideMat);
    rightWall.position.set(W / 2 + thick / 2, H / 2, 0);
    rightWall.receiveShadow = true;
    roomGroup.add(leftWall, rightWall);

    var back = new THREE.Mesh(new THREE.BoxGeometry(W + thick * 2, H, thick), sideMat);
    back.position.set(0, H / 2, -D / 2 - thick / 2);
    back.receiveShadow = true;
    roomGroup.add(back);

    if (photo && state.room.showPhoto !== false) {
      var photoTex = new THREE.Texture(photo);
      photoTex.needsUpdate = true;
      photoTex.colorSpace = THREE.SRGBColorSpace;
      photoTex.userData.owned = true;
      var photoMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(W, H),
        new THREE.MeshBasicMaterial({ map: photoTex })
      );
      photoMesh.position.set(0, H / 2, -D / 2 + 0.02);
      photoMesh.receiveShadow = false;
      photoMesh.name = "wall-photo";
      roomGroup.add(photoMesh);
    } else if (state.room.showPhoto !== false) {
      addEmptyWindow(W, H, D);
    }

    var board = standardMat(FurnitureKit.shade(wall, -18), 0.7);
    var boardH = 0.09;
    var frontBoard = new THREE.Mesh(new THREE.BoxGeometry(W, boardH, 0.03), board);
    frontBoard.position.set(0, boardH / 2, -D / 2 + 0.045);
    var leftBoard = new THREE.Mesh(new THREE.BoxGeometry(0.025, boardH, D), board);
    leftBoard.position.set(-W / 2 + 0.02, boardH / 2, 0);
    var rightBoard = new THREE.Mesh(new THREE.BoxGeometry(0.025, boardH, D), board);
    rightBoard.position.set(W / 2 - 0.02, boardH / 2, 0);
    roomGroup.add(frontBoard, leftBoard, rightBoard);
  }

  function addEmptyWindow(W, H, D) {
    var frame = standardMat("#f7f3ec", 0.6);
    var glass = new THREE.MeshStandardMaterial({
      color: "#d5e6ee",
      emissive: "#c5dce8",
      emissiveIntensity: 0.45,
      roughness: 0.18,
      metalness: 0.04
    });
    var ww = Math.min(1.7, W * 0.36);
    var wh = Math.min(1.35, H * 0.48);
    var z = -D / 2 + 0.03;
    var y = H * 0.58;
    var opening = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, 0.02), glass);
    opening.position.set(-W * 0.16, y, z);
    var mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.045, wh, 0.03), frame);
    mullionV.position.set(-W * 0.16, y, z + 0.01);
    var mullionH = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.045, 0.03), frame);
    mullionH.position.set(-W * 0.16, y, z + 0.01);
    var trim = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.12, wh + 0.12, 0.04), frame);
    trim.position.set(-W * 0.16, y, z - 0.02);
    roomGroup.add(trim, opening, mullionV, mullionH);
  }

  function pieceImage(p) {
    if (!p.imageDataUrl) return null;
    return state.imageCache.get(p.imageDataUrl) || null;
  }

  function addMesh(p) {
    var group = FurnitureKit.build(p, pieceImage(p));
    group.userData.pieceId = p.id;
    group.traverse(function (o) {
      if (!o.isMesh) return;
      o.castShadow = !o.userData.noCast;
      o.receiveShadow = true;
      var mats = [].concat(o.material || []);
      mats.forEach(function (m) {
        if (m && m.map) m.map.anisotropy = maxAniso;
      });
    });
    piecesGroup.add(group);
    meshById.set(p.id, group);
    var shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.userData.ignorePick = true;
    shadowGroup.add(shadow);
    shadowById.set(p.id, shadow);
    syncTransform(p);
  }

  function removeMesh(id) {
    var group = meshById.get(id);
    if (group) {
      disposeObject(group);
      piecesGroup.remove(group);
      meshById.delete(id);
    }
    var shadow = shadowById.get(id);
    if (shadow) {
      shadowGroup.remove(shadow);
      shadowById.delete(id);
    }
  }

  function rebuildPieces() {
    meshById.forEach(function (group, id) { removeMesh(id); });
    meshById.clear();
    shadowById.clear();
    clearGroup(piecesGroup);
    clearGroup(shadowGroup);
    state.pieces.forEach(addMesh);
    updateSelection();
  }

  function rebuildPiece(p) {
    removeMesh(p.id);
    addMesh(p);
    updateSelection();
  }

  function syncTransform(p) {
    var group = meshById.get(p.id);
    if (group) {
      group.position.set(p.position.x, p.elevation, p.position.z);
      group.rotation.y = p.rotationY;
    }
    var shadow = shadowById.get(p.id);
    if (shadow) {
      shadow.position.set(p.position.x, 0.012, p.position.z);
      shadow.scale.set(Math.max(0.18, p.size.w * 0.46), Math.max(0.18, p.size.d * 0.46), 1);
      shadow.visible = p.elevation < 0.2 && p.category !== "rug" && p.category !== "art";
    }
  }

  function updateSelection() {
    var p = selectedPiece();
    var group = p ? meshById.get(p.id) : null;
    if (!group) {
      boxHelper.visible = false;
      return;
    }
    boxHelper.setFromObject(group);
    boxHelper.visible = true;
  }

  function showGhost(w, h, d, elevation, point) {
    ghost.visible = true;
    ghost.scale.set(w, h, d);
    var x = point ? point.x : 0;
    var z = point ? point.z : 0.4;
    ghost.position.set(x, elevation + h / 2, z);
  }

  function hideGhost() {
    ghost.visible = false;
  }

  async function reloadImages() {
    state.photoImage = null;
    state.wallImage = null;
    if (state.photoUrl) {
      try { state.photoImage = await loadImageElement(state.photoUrl); }
      catch (err) {
        state.photoUrl = null;
        toast("The room photo could not be read.");
      }
    }
    if (state.wallUrl) {
      try { state.wallImage = await loadImageElement(state.wallUrl); }
      catch (err) { state.wallUrl = null; }
    }
    if (!state.wallImage) state.wallImage = state.photoImage;
    await Promise.all(state.pieces.map(async function (p) {
      if (!p.imageDataUrl || state.imageCache.has(p.imageDataUrl)) return;
      try {
        state.imageCache.set(p.imageDataUrl, await loadImageElement(p.imageDataUrl));
      } catch (err) {
        p.imageDataUrl = null;
        p.form = "model";
      }
    }));
  }

  async function refreshScene() {
    var token = ++sceneToken;
    await reloadImages();
    if (token !== sceneToken || !renderer) return;
    rebuildRoom();
    rebuildPieces();
    refreshUI();
  }

  function mutate(fn) {
    var before = snapshot();
    fn();
    pushUndo(before);
    scheduleSave();
    return refreshScene();
  }

  function applySnapshot(entry) {
    state.pieces = clonePieces(entry.pieces);
    state.wallUrl = entry.wallUrl;
    state.photoUrl = entry.photoUrl;
    state.room = {
      width: entry.room.width,
      depth: entry.room.depth,
      height: entry.room.height,
      floor: entry.room.floor,
      wall: entry.room.wall,
      sideMode: entry.room.sideMode || "flat",
      showPhoto: entry.room.showPhoto !== false
    };
    if (!state.pieces.some(function (p) { return p.id === state.selectedId; })) state.selectedId = null;
    inspectorFor = null;
  }

  function undo() {
    var entry = state.undo.pop();
    if (!entry) { toast("Nothing to undo."); return; }
    state.redo.push(snapshot());
    applySnapshot(entry);
    scheduleSave();
    refreshScene();
  }

  function redo() {
    var entry = state.redo.pop();
    if (!entry) { toast("Nothing to redo."); return; }
    state.undo.push(snapshot());
    applySnapshot(entry);
    scheduleSave();
    refreshScene();
  }

  function ndcFromEvent(event) {
    var rect = renderer.domElement.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((event.clientY - rect.top) / rect.height) * 2 + 1
    };
  }

  function floorPoint(event) {
    var ndc = ndcFromEvent(event);
    raycaster.setFromCamera(ndc, camera);
    var hit = new THREE.Vector3();
    var ok = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit);
    return ok ? hit : null;
  }

  function pickPiece(event) {
    var ndc = ndcFromEvent(event);
    raycaster.setFromCamera(ndc, camera);
    var hits = raycaster.intersectObjects(piecesGroup.children, true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object;
      while (o) {
        if (o.userData.pieceId) {
          return state.pieces.find(function (p) { return p.id === o.userData.pieceId; }) || null;
        }
        o = o.parent;
      }
    }
    return null;
  }

  function onCanvasDown(event) {
    if (!renderer || event.button !== 0) return;
    if (!$("tracer").hidden || !$("camera-modal").hidden) return;
    if (state.armed) {
      var point = floorPoint(event);
      if (!point) return;
      event.preventDefault();
      event.stopPropagation();
      placeArmed(point);
      return;
    }
    var piece = pickPiece(event);
    if (!piece) return;
    event.preventDefault();
    event.stopPropagation();
    state.selectedId = piece.id;
    refreshUI();
    if (piece.locked) {
      toast("This piece is locked. Unlock it in the panel to move it.");
      return;
    }
    var hit = floorPoint(event);
    drag = {
      id: piece.id,
      before: snapshot(),
      moved: false,
      startX: event.clientX,
      startRot: piece.rotationY,
      offsetX: hit ? piece.position.x - hit.x : 0,
      offsetZ: hit ? piece.position.z - hit.z : 0
    };
    orbit.enabled = false;
    window.addEventListener("pointermove", onDrag);
    window.addEventListener("pointerup", endDrag);
  }

  function onDrag(event) {
    if (!drag) return;
    var piece = state.pieces.find(function (p) { return p.id === drag.id; });
    if (!piece) return;
    if (event.shiftKey) {
      var rot = drag.startRot + (event.clientX - drag.startX) * 0.01;
      if (state.snap) {
        var step = Math.PI / 12;
        rot = Math.round(rot / step) * step;
      }
      piece.rotationY = rot;
    } else {
      var hit = floorPoint(event);
      if (!hit) return;
      piece.position.x = hit.x + drag.offsetX;
      piece.position.z = hit.z + drag.offsetZ;
      if (state.snap) {
        piece.position.x = Math.round(piece.position.x / 0.05) * 0.05;
        piece.position.z = Math.round(piece.position.z / 0.05) * 0.05;
      }
      clampPiece(piece);
    }
    drag.moved = true;
    syncTransform(piece);
    updateSelection();
  }

  function endDrag() {
    window.removeEventListener("pointermove", onDrag);
    window.removeEventListener("pointerup", endDrag);
    orbit.enabled = true;
    if (drag && drag.moved) {
      pushUndo(drag.before);
      scheduleSave();
    }
    drag = null;
  }

  function onCanvasMove(event) {
    if (!state.armed) return;
    var point = floorPoint(event);
    if (!point) return;
    var def = FurnitureKit.defaults(state.armed);
    var h = def.h;
    var elevation = FurnitureKit.defaultElevation(state.armed, h);
    showGhost(def.w, h, def.d, elevation, point);
  }

  function placeArmed(point) {
    var category = state.armed;
    var def = FurnitureKit.defaults(category);
    var name = uniqueName(def.label || "Piece");
    disarm();
    mutate(function () {
      var piece = makePiece({
        name: name,
        category: category,
        source: "catalog",
        form: "model",
        size: { w: def.w, h: def.h, d: def.d },
        position: { x: point.x, y: 0, z: point.z },
        elevation: FurnitureKit.defaultElevation(category, def.h),
        color: FurnitureKit.defaultColor(category)
      });
      clampPiece(piece);
      state.pieces.push(piece);
      state.selectedId = piece.id;
    });
  }

  function arm(category) {
    if (state.armed === category) {
      disarm();
      return;
    }
    state.armed = category;
    var def = FurnitureKit.defaults(category);
    showGhost(def.w, def.h, def.d, FurnitureKit.defaultElevation(category, def.h), null);
    $("viewport").classList.add("is-placing");
    refreshUI();
  }

  function disarm() {
    state.armed = null;
    hideGhost();
    $("viewport").classList.remove("is-placing");
    refreshUI();
  }

  function sourceLine(source) {
    if (source === "room") return "Read from your room photo";
    if (source === "lift") return "Lifted from your room photo";
    if (source === "link") return "Built from a link";
    if (source === "image") return "Built from a picture";
    return "Catalog shape";
  }

  async function addFromImage(img, meta) {
    var dataUrl = canvasToJpeg(img, 1400, 0.84);
    var stored = await loadImageElement(dataUrl);
    state.imageCache.set(dataUrl, stored);
    var text = ((meta && meta.name) || "") + " " + ((meta && meta.href) || "");
    var spec = FurnitureKit.resolve(text);
    var guess = FurnitureKit.guessPicture(stored, text);
    var category = (meta && meta.category) || (spec.category !== "object" ? spec.category : guess.category);
    var sized = spec.category !== "object" ? spec : FurnitureKit.resolve(category);
    var aspect = stored.width / Math.max(1, stored.height);
    var w = sized.w;
    var h = sized.h;
    var d = sized.d;
    if (category === "rug") {
      w = Math.max(w, 1.4);
      d = THREE.MathUtils.clamp(w / Math.max(0.3, aspect), 0.4, 4);
      h = 0.02;
    } else if (category === "art" || category === "tv") {
      h = THREE.MathUtils.clamp(w / aspect, 0.28, 2.3);
    }
    var name = uniqueName((meta && meta.name) || FurnitureKit.label(category));
    var color = guess.color || averageHex(stored);
    if (!(meta && meta.quiet)) {
      toast(name + " added as a " + FurnitureKit.label(category).toLowerCase() + ", " + formatLen(w) + " wide. The picture is on the 3D piece.");
    }
    mutate(function () {
      var piece = makePiece({
        name: name,
        category: category,
        source: (meta && meta.source) || "image",
        href: (meta && meta.href) || null,
        form: "photo",
        size: { w: w, h: h, d: d },
        position: { x: 0, y: 0, z: 0.35 },
        elevation: FurnitureKit.defaultElevation(category, h),
        color: color,
        imageDataUrl: dataUrl
      });
      clampPiece(piece);
      state.pieces.push(piece);
      state.selectedId = piece.id;
    });
  }

  async function addFromText(text) {
    var url = safeHttpUrl(text);
    if (!url) {
      toast("Paste a full link, starting with http:// or https://.");
      return;
    }
    var looksLikeImage = /\.(png|jpe?g|gif|webp|avif)(\?|#|$)/i.test(url);
    if (looksLikeImage) {
      try {
        var img = await loadCorsImage(url);
        var name = imageName(url);
        await addFromImage(img, { href: url, source: "image", name: name || "Pasted picture", preferPhotoSize: true });
        return;
      } catch (err) {
        toast("That site will not share the picture. Save it, then drop the file on the room.");
      }
    }
    var described = FurnitureKit.describeLink(url);
    var page = await readProductPage(url);
    var pageTitle = page && page.title ? page.title : "";
    var reading = (pageTitle + " " + described.text).trim();
    var spec = FurnitureKit.resolve(reading);
    var title = pageTitle ? pageTitle.split(/\s+[|\-–—]\s+/)[0].trim().slice(0, 48) : described.title;
    if (page && page.image) {
      try {
        var product = await loadCorsImage(new URL(page.image, url).href);
        var pageName = pageTitle ? pageTitle.split(/\s+[|\-–—]\s+/)[0].trim().slice(0, 48) : described.title;
        await addFromImage(product, {
          href: url,
          source: "link",
          name: pageName,
          category: spec.category !== "object" ? spec.category : undefined
        });
        return;
      } catch (err) { /* the picture was blocked; the named shape still gets added */ }
    }
    var name = uniqueName(title);
    mutate(function () {
      var piece = makePiece({
        name: name,
        category: spec.category,
        source: "link",
        href: url,
        form: "model",
        size: { w: spec.w, h: spec.h, d: spec.d },
        position: { x: 0, y: 0, z: 0.2 },
        elevation: spec.elevation,
        color: FurnitureKit.defaultColor(spec.category)
      });
      clampPiece(piece);
      state.pieces.push(piece);
      state.selectedId = piece.id;
    });
    var kind = FurnitureKit.label(spec.category).toLowerCase();
    var measure = formatLen(spec.w) + " wide";
    if (spec.category === "object") {
      toast("The link did not name a furniture type. A plain piece was added. Drop a photo of it to put the real details on it.");
    } else {
      toast(title + " added as a " + kind + ", " + measure + ". Drop a photo of it to put the real details on the piece.");
    }
  }

  function decodeBasic(value) {
    return String(value || "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); });
  }

  function metaContent(html, name) {
    var re = new RegExp("<meta[^>]+(?:property|name)=[\"']" + name + "[\"'][^>]*content=[\"']([^\"']+)[\"']", "i");
    var alt = new RegExp("<meta[^>]+content=[\"']([^\"']+)[\"'][^>]*(?:property|name)=[\"']" + name + "[\"']", "i");
    var match = html.match(re) || html.match(alt);
    return match ? decodeBasic(match[1]) : "";
  }

  async function readProductPage(url) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 4500);
    try {
      var res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, credentials: "omit" });
      clearTimeout(timer);
      if (!res.ok) return null;
      var html = await res.text();
      if (html.length > 400000) html = html.slice(0, 400000);
      var title = metaContent(html, "og:title") || metaContent(html, "twitter:title");
      if (!title) {
        var tm = html.match(/<title[^>]*>([^<]{2,160})<\/title>/i);
        title = tm ? decodeBasic(tm[1]) : "";
      }
      title = title.replace(/\s+/g, " ").trim();
      var image = metaContent(html, "og:image") || metaContent(html, "twitter:image") || metaContent(html, "og:image:url");
      return { title: title, image: image };
    } catch (err) {
      clearTimeout(timer);
      return null;
    }
  }

  function imageName(url) {
    try {
      var base = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
      return base.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 48);
    } catch (err) {
      return "";
    }
  }

  async function skinSelected(img) {
    var piece = selectedPiece();
    if (!piece) {
      await addFromImage(img, { source: "image", name: "Pasted picture", preferPhotoSize: true });
      return;
    }
    var dataUrl = canvasToJpeg(img, 1400, 0.84);
    var stored = await loadImageElement(dataUrl);
    state.imageCache.set(dataUrl, stored);
    var before = snapshot();
    var aspect = stored.width / Math.max(1, stored.height);
    var guess = FurnitureKit.guessPicture(stored, piece.name + " " + piece.category);
    piece.imageDataUrl = dataUrl;
    piece.form = "photo";
    piece.color = guess.color || averageHex(stored);
    if (piece.category === "rug") piece.size.d = THREE.MathUtils.clamp(piece.size.w / aspect, 0.3, 6);
    else if (piece.category === "art" || piece.category === "tv") piece.size.h = THREE.MathUtils.clamp(piece.size.w / aspect, 0.2, 2.6);
    pushUndo(before);
    inspectorFor = null;
    rebuildPiece(piece);
    refreshUI();
    scheduleSave();
    toast("Picture is on the 3D piece. Switch to Shape if you want the solid form only.");
  }

  function hsvOf(r, g, b) {
    var rr = r / 255, gg = g / 255, bb = b / 255;
    var max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
    var d = max - min;
    var h = 0;
    if (d > 1e-6) {
      if (max === rr) h = ((gg - bb) / d) % 6;
      else if (max === gg) h = (bb - rr) / d + 2;
      else h = (rr - gg) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max === 0 ? 0 : d / max, v: max };
  }

  function hueDist(a, b) {
    var d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  }

  function rgbHex(r, g, b) {
    function hex(v) {
      return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    }
    return "#" + hex(r) + hex(g) + hex(b);
  }

  function furnitureCutout(img, rect, wall) {
    var pad = {
      x: Math.max(0, rect.x - 0.01),
      y: Math.max(0, rect.y - 0.01),
      w: Math.min(1 - Math.max(0, rect.x - 0.01), rect.w + 0.02),
      h: Math.min(1 - Math.max(0, rect.y - 0.01), rect.h + 0.02)
    };
    var crop = cropToCanvas(img, pad, 680);
    var ctx = crop.getContext("2d", { willReadFrequently: true });
    var image = ctx.getImageData(0, 0, crop.width, crop.height);
    var d = image.data;
    for (var i = 0; i < d.length; i += 4) {
      var col = hsvOf(d[i], d[i + 1], d[i + 2]);
      var dist = Math.hypot(d[i] - wall[0], d[i + 1] - wall[1], d[i + 2] - wall[2]);
      var pinkish = (col.h > 270 || col.h < 18) && col.s > 0.04 && col.v > 0.4;
      var wood = col.h >= 8 && col.h <= 50 && col.s > 0.22 && col.v < 0.7 && dist > 30;
      var wallish = !pinkish && dist < 20 && col.s < 0.12 && col.v > 0.62;
      if (wood || wallish) d[i + 3] = 0;
    }
    ctx.putImageData(image, 0, 0);
    return crop.toDataURL("image/png");
  }

  function readRoomFromImage(img) {
    var srcW = img.naturalWidth || img.width;
    var srcH = img.naturalHeight || img.height;
    var W = 168;
    var H = Math.max(64, Math.round(srcH * (W / Math.max(1, srcW))));
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    var data = ctx.getImageData(0, 0, W, H).data;
    var cands = [];
    var y0 = (H * 0.1) | 0;
    var y1 = (H * 0.42) | 0;
    var x0 = (W * 0.38) | 0;
    var y, x, o, col, i;
    for (y = y0; y < y1; y++) {
      for (x = x0; x < (W * 0.92) | 0; x++) {
        o = (y * W + x) * 4;
        col = hsvOf(data[o], data[o + 1], data[o + 2]);
        if (col.s < 0.18 && col.v > 0.6 && col.v < 0.95) {
          cands.push({ v: col.v, r: data[o], g: data[o + 1], b: data[o + 2], h: col.h });
        }
      }
    }
    cands.sort(function (a, b) { return a.v - b.v; });
    var hueSet = cands.slice((cands.length / 3) | 0, (cands.length * 2 / 3) | 0);
    var paintSet = cands.slice((cands.length * 0.7) | 0);
    if (!hueSet.length) hueSet = [{ r: 200, g: 192, b: 180, h: 38, v: 0.78 }];
    if (!paintSet.length) paintSet = hueSet;
    function avg(list, key) {
      var s = 0;
      for (i = 0; i < list.length; i++) s += list[i][key];
      return s / list.length;
    }
    var wallH = avg(hueSet, "h");
    var wr = avg(paintSet, "r");
    var wg = avg(paintSet, "g");
    var wb = avg(paintSet, "b");
    var paint = [
      wr * 0.58 + 244 * 0.42,
      wg * 0.58 + 238 * 0.42,
      wb * 0.58 + 226 * 0.42
    ];

    var floorMask = new Uint8Array(W * H);
    var obj = new Uint8Array(W * H);
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        i = y * W + x;
        o = i * 4;
        col = hsvOf(data[o], data[o + 1], data[o + 2]);
        var dh = hueDist(col.h, wallH);
        var pinkish = (col.h > 270 || col.h < 18) && col.s > 0.045 && col.v > 0.5 && y > H * 0.38;
        if (y < H * 0.15) continue;
        if (y > H * 0.64 && dh < 30 && col.s > 0.16 && col.v > 0.1 && col.v < 0.78) {
          floorMask[i] = 1;
          continue;
        }
        if (pinkish) { obj[i] = 1; continue; }
        if (col.s < 0.11 && col.v > 0.42) continue;
        if (dh < 24 && col.s < 0.4 && col.v > 0.32) continue;
        obj[i] = 1;
      }
    }

    var hist = new Float64Array(W);
    for (x = 0; x < W; x++) {
      for (y = 0; y < H; y++) if (obj[y * W + x]) hist[x]++;
    }
    var smooth = new Float64Array(W);
    for (x = 0; x < W; x++) {
      var s = 0, n = 0;
      for (var k = Math.max(0, x - 3); k <= Math.min(W - 1, x + 3); k++) { s += hist[k]; n++; }
      smooth[x] = s / n;
    }
    var lo = (W * 0.15) | 0;
    var hi = (W * 0.8) | 0;
    var cut = lo;
    for (x = lo; x < hi; x++) if (smooth[x] < smooth[cut]) cut = x;
    var leftMax = 0, rightMax = 0;
    for (x = 0; x < cut; x++) if (smooth[x] > leftMax) leftMax = smooth[x];
    for (x = cut + 1; x < W; x++) if (smooth[x] > rightMax) rightMax = smooth[x];
    var split = leftMax > H * 0.08 && rightMax > H * 0.08 && smooth[cut] < 0.5 * Math.min(leftMax, rightMax);

    var grown = new Uint8Array(obj);
    var rad = 4;
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        if (!obj[y * W + x]) continue;
        for (var dy = -rad; dy <= rad; dy++) {
          var yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (var dx = -rad; dx <= rad; dx++) {
            var xx = x + dx;
            if (xx < 0 || xx >= W) continue;
            if (floorMask[yy * W + xx]) continue;
            grown[yy * W + xx] = 1;
          }
        }
      }
    }
    if (split) {
      for (y = 0; y < H; y++) {
        for (x = cut - 1; x <= cut + 1; x++) {
          if (x >= 0 && x < W) grown[y * W + x] = 0;
        }
      }
    }

    var labels = new Int32Array(W * H);
    var boxes = [];
    var stack = [];
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        var start = y * W + x;
        if (!grown[start] || labels[start]) continue;
        labels[start] = 1;
        stack.push(start);
        var box = {
          minX: x, maxX: x, minY: y, maxY: y, area: 0,
          pink: 0, vivid: 0, ac: 0, pr: 0, pg: 0, pb: 0
        };
        while (stack.length) {
          var pi = stack.pop();
          var cx = pi % W;
          var cy = (pi / W) | 0;
          box.area++;
          if (cx < box.minX) box.minX = cx;
          if (cx > box.maxX) box.maxX = cx;
          if (cy < box.minY) box.minY = cy;
          if (cy > box.maxY) box.maxY = cy;
          if (obj[pi]) {
            box.ac++;
            var po = pi * 4;
            var pc = hsvOf(data[po], data[po + 1], data[po + 2]);
            if ((pc.h > 270 || pc.h < 18) && pc.s > 0.04 && pc.v > 0.45) {
              box.pink++;
              box.pr += data[po];
              box.pg += data[po + 1];
              box.pb += data[po + 2];
            }
            if (pc.s > 0.28) box.vivid++;
          }
          if (cx > 0 && grown[pi - 1] && !labels[pi - 1]) { labels[pi - 1] = 1; stack.push(pi - 1); }
          if (cx + 1 < W && grown[pi + 1] && !labels[pi + 1]) { labels[pi + 1] = 1; stack.push(pi + 1); }
          if (cy > 0 && grown[pi - W] && !labels[pi - W]) { labels[pi - W] = 1; stack.push(pi - W); }
          if (cy + 1 < H && grown[pi + W] && !labels[pi + W]) { labels[pi + W] = 1; stack.push(pi + W); }
        }
        boxes.push(box);
      }
    }

    var portrait = srcH > srcW * 1.05;
    var roomW = portrait ? 3.6 : 5;
    var roomD = portrait ? 3.9 : 4.2;
    var roomHgt = portrait ? 2.55 : 2.65;
    var pieces = [];
    boxes.forEach(function (b) {
      if (b.area < W * H * 0.015 || b.ac < 30) return;
      var bw = (b.maxX - b.minX + 1) / W;
      var bh = (b.maxY - b.minY + 1) / H;
      var rect = { x: b.minX / W, y: b.minY / H, w: bw, h: bh };
      var pinkR = b.pink / b.ac;
      var vividR = b.vivid / b.ac;
      var wide = bw > bh * 1.15 && bw > 0.32;
      var category = "object";
      var name = "Furniture";
      var form = "photo";
      var cutout = true;
      var size;
      var color = "#c4b5a0";
      if (pinkR > 0.2 && wide) {
        category = "bed";
        name = "Bed";
        form = "model";
        cutout = false;
        size = { w: bw > 0.55 ? 1.35 : 1.15, h: 0.95, d: 2.05 };
        color = b.pink > 8 ? rgbHex(b.pr / b.pink, b.pg / b.pink, b.pb / b.pink) : "#e7b7c6";
      } else if (vividR > 0.1 || bh >= bw * 0.85) {
        category = bh > 0.2 ? "shelf" : "cabinet";
        name = category === "shelf" ? "Storage" : "Cabinet";
        size = {
          w: num(bw * roomW * 1.05, 0.78, 0.46, 1.15),
          h: bh > 0.2 ? num(Math.max(bh * roomHgt * 1.25, 1.42), 1.55, 0.9, 1.95) : 0.84,
          d: 0.38
        };
        color = "#e6e1d8";
      } else {
        size = {
          w: num(bw * roomW * 0.95, 0.8, 0.3, 2.1),
          h: num(bh * roomHgt * 1.1, 0.8, 0.24, 2.1),
          d: 0.36
        };
      }
      var cx = rect.x + rect.w / 2;
      var px = (cx - 0.5) * roomW * 0.7;
      if (cx < 0.42) px = -roomW / 2 + size.w / 2 + 0.12;
      if (cx > 0.58) px = roomW / 2 - size.w / 2 - 0.14;
      var pz = category === "bed"
        ? -roomD / 2 + size.d / 2 + 0.16
        : -roomD * 0.04;
      var partial = {
        name: name,
        category: category,
        source: "room",
        form: form,
        cutout: cutout,
        size: size,
        position: { x: px, y: 0, z: pz },
        rotationY: cutout ? (px < 0 ? 0.75 : -0.75) : 0,
        elevation: 0,
        color: asColor(color) === color ? color : "#c4b5a0"
      };
      if (cutout) partial.imageDataUrl = furnitureCutout(img, rect, [wr, wg, wb]);
      pieces.push(partial);
    });
    pieces.sort(function (a, b) { return (b.size.w * b.size.d) - (a.size.w * a.size.d); });
    if (pieces.length > 4) pieces = pieces.slice(0, 4);

    var floor = "oak";
    var names = pieces.map(function (p) { return p.name.toLowerCase(); });
    var toastText;
    if (!names.length) toastText = "Built the walls and floor from the photo. Use Lift a piece by hand if a piece was missed.";
    else if (names.length === 1) toastText = "Built a 3D room from the photo. Drag the " + names[0] + " to move it.";
    else toastText = "Built a 3D room from the photo. Drag the " + names.slice(0, -1).join(", ") + " and " + names[names.length - 1] + ".";
    return {
      wall: rgbHex(paint[0], paint[1], paint[2]),
      floor: floor,
      width: roomW,
      depth: roomD,
      height: roomHgt,
      pieces: pieces,
      toast: toastText
    };
  }

  function frameGeneratedRoom() {
    if (!camera || !orbit) return;
    var room = state.room;
    camera.position.set(room.width * 0.04, 1.86, room.depth * 0.62);
    orbit.target.set(0, 0.72, -room.depth * 0.14);
    orbit.sync();
    orbit.apply();
    state.view = "perspective";
    ["perspective", "eye", "plan"].forEach(function (key) {
      var btn = $("view-" + key);
      if (btn) btn.setAttribute("aria-pressed", key === "perspective" ? "true" : "false");
    });
  }

  function setRoomPhoto(img) {
    var url = canvasToJpeg(img, 1600, 0.84);
    var read;
    try {
      read = readRoomFromImage(img);
    } catch (err) {
      read = {
        wall: sampleWallColor(img),
        floor: "oak",
        width: state.room.width,
        depth: state.room.depth,
        height: state.room.height,
        pieces: [],
        toast: "Built the walls and floor from the photo. Use Lift a piece by hand if a piece was missed."
      };
    }
    mutate(function () {
      state.photoUrl = url;
      state.wallUrl = null;
      state.room.wall = read.wall;
      state.room.floor = read.floor;
      state.room.width = read.width;
      state.room.depth = read.depth;
      state.room.height = read.height;
      state.room.sideMode = "flat";
      state.room.showPhoto = false;
      state.pieces = state.pieces.filter(function (p) { return p.source !== "room"; });
      read.pieces.forEach(function (partial) {
        partial.name = uniqueName(partial.name);
        var piece = makePiece(partial);
        clampPiece(piece);
        state.pieces.push(piece);
      });
      state.selectedId = null;
    }).then(frameGeneratedRoom);
    toast(read.toast);
  }

  function liftRect(rect, name, category) {
    var src = state.wallImage || state.photoImage;
    if (!src) return;
    var crop = cropToCanvas(src, rect, 1200);
    var dataUrl = crop.toDataURL("image/jpeg", 0.85);
    var patched = patchRegion(src, rect);
    var wallUrl = patched.toDataURL("image/jpeg", 0.84);
    var aspect = crop.width / Math.max(1, crop.height);
    var def = FurnitureKit.defaults(category);
    var w = THREE.MathUtils.clamp(state.room.width * rect.w * 0.92, 0.25, Math.min(3.6, state.room.width * 0.95));
    var h, d, elevation, z;
    if (category === "rug") {
      d = THREE.MathUtils.clamp(w / aspect, 0.35, state.room.depth * 0.92);
      h = 0.02;
      elevation = 0;
      z = (0.5 - (rect.y + rect.h / 2)) * state.room.depth * 0.4;
    } else {
      h = THREE.MathUtils.clamp(w / aspect, 0.25, Math.min(2.4, state.room.height * 0.92));
      d = def.d;
      elevation = FurnitureKit.defaultElevation(category, h);
      z = -state.room.depth / 2 + d / 2 + 0.32;
    }
    var x = (rect.x + rect.w / 2 - 0.5) * state.room.width;
    var color = averageHex(crop);
    closeTracer();
    mutate(function () {
      state.wallUrl = wallUrl;
      var piece = makePiece({
        name: uniqueName(name || "Existing piece"),
        category: category,
        source: "lift",
        form: "photo",
        size: { w: w, h: h, d: d },
        position: { x: x, y: 0, z: z },
        elevation: elevation,
        color: color,
        imageDataUrl: dataUrl
      });
      clampPiece(piece);
      state.pieces.push(piece);
      state.selectedId = piece.id;
    });
    toast("Lifted. Drag it to a new spot. The wall behind it is filled in.");
  }

  function projectData() {
    return {
      version: 1,
      room: {
        width: state.room.width,
        depth: state.room.depth,
        height: state.room.height,
        floor: state.room.floor,
        wall: state.room.wall,
        sideMode: state.room.sideMode,
        showPhoto: state.room.showPhoto !== false
      },
      photoUrl: state.photoUrl,
      wallUrl: state.wallUrl,
      pieces: clonePieces(state.pieces),
      snap: state.snap,
      unit: state.unit
    };
  }

  function applyProject(data) {
    if (!data || data.version !== 1 || !data.room) throw new Error("bad project");
    state.room = {
      width: num(data.room.width, 5, 2.4, 10),
      depth: num(data.room.depth, 4.2, 2.4, 10),
      height: num(data.room.height, 2.7, 2.2, 4.2),
      floor: data.room.floor || "oak",
      wall: asColor(data.room.wall),
      sideMode: data.room.sideMode === "match" ? "match" : "flat",
      showPhoto: data.room.showPhoto !== false
    };
    state.photoUrl = typeof data.photoUrl === "string" ? data.photoUrl : null;
    state.wallUrl = typeof data.wallUrl === "string" ? data.wallUrl : null;
    state.pieces = (data.pieces || []).map(sanitizePiece);
    state.snap = data.snap !== false;
    state.unit = data.unit === "ft" ? "ft" : "m";
    state.selectedId = null;
    state.undo = [];
    state.redo = [];
    state.armed = null;
    inspectorFor = null;
    hideGhost();
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 400);
  }

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("room-deco", 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function persist() {
    var status = $("save-state");
    try {
      var db = await openDB();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(projectData(), "project");
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
      status.textContent = "Saved in this browser";
    } catch (err) {
      status.textContent = "Use Save a copy";
      if (!persist._warned) {
        persist._warned = true;
        toast("This browser would not keep the room. Use Save a copy.");
      }
    }
  }

  async function loadSaved() {
    try {
      var db = await openDB();
      var data = await new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readonly");
        var req = tx.objectStore("kv").get("project");
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
      db.close();
      if (!data) return false;
      applyProject(data);
      return true;
    } catch (err) {
      return false;
    }
  }

  function downloadProject() {
    var blob = new Blob([JSON.stringify(projectData())], { type: "application/json" });
    var a = document.createElement("a");
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = "room-deco.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast("Saved room-deco.json. Open it later with the Open button.");
  }

  function exportView() {
    if (!renderer) return;
    try {
      renderer.render(scene, camera);
      var a = document.createElement("a");
      a.href = renderer.domElement.toDataURL("image/png");
      a.download = "room-deco-view.png";
      a.click();
    } catch (err) {
      toast("The view could not be exported.");
    }
  }

  function refreshUI() {
    renderRoomControls();
    renderPreview();
    renderCatalogState();
    renderList();
    renderInspector();
    renderHint();
    $("snap").setAttribute("aria-pressed", state.snap ? "true" : "false");
    $("unit").textContent = state.unit === "m" ? "Feet" : "Meters";
    var restore = $("restore-wall");
    restore.disabled = !state.photoUrl;
    restore.textContent = state.room.showPhoto === false ? "Show the photo on the wall" : "Hide the wall photo";
  }

  function renderRoomControls() {
    uiLock = true;
    $("width").value = String(state.room.width);
    $("depth").value = String(state.room.depth);
    $("height").value = String(state.room.height);
    $("wall-color").value = asColor(state.room.wall);
    uiLock = false;
    $("width-out").textContent = formatLen(state.room.width);
    $("depth-out").textContent = formatLen(state.room.depth);
    $("height-out").textContent = formatLen(state.room.height);
    Array.prototype.forEach.call(document.querySelectorAll("[data-floor]"), function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-floor") === state.room.floor ? "true" : "false");
    });
  }

  function renderPreview() {
    var img = $("room-preview");
    var empty = $("room-preview-empty");
    var url = state.wallUrl || state.photoUrl;
    if (!url) {
      img.hidden = true;
      img.removeAttribute("src");
      delete img.dataset.src;
      empty.hidden = false;
      return;
    }
    if (img.dataset.src !== url) {
      img.src = url;
      img.dataset.src = url;
    }
    img.hidden = false;
    empty.hidden = true;
  }

  function renderCatalogState() {
    Array.prototype.forEach.call(document.querySelectorAll(".catalog-btn"), function (btn) {
      btn.classList.toggle("is-armed", btn.dataset.cat === state.armed);
    });
  }

  function renderList() {
    var root = $("piece-list");
    root.textContent = "";
    if (!state.pieces.length) {
      var empty = document.createElement("p");
      empty.className = "empty-copy";
      empty.textContent = "Nothing in the room yet.";
      root.appendChild(empty);
      return;
    }
    state.pieces.forEach(function (p) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "piece" + (p.id === state.selectedId ? " is-selected" : "");
      var sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = asColor(p.color);
      var name = document.createElement("span");
      name.textContent = p.name;
      var meta = document.createElement("small");
      var kind = FurnitureKit.label(p.category);
      meta.textContent = p.locked ? "Locked" : (kind === p.name ? "" : kind);
      btn.appendChild(sw);
      btn.appendChild(name);
      btn.appendChild(meta);
      btn.addEventListener("click", function () {
        state.selectedId = p.id;
        framePiece(p);
        refreshUI();
      });
      root.appendChild(btn);
    });
  }

  function framePiece(p) {
    orbit.target.set(p.position.x, p.elevation + Math.min(p.size.h * 0.45, 1.1), p.position.z);
    orbit.apply();
  }

  function renderHint() {
    var el = $("stage-hint");
    if (state.armed) {
      el.hidden = false;
      el.textContent = "Click the floor to place the " + FurnitureKit.label(state.armed).toLowerCase() + ". Right-drag to look around. Esc cancels.";
      return;
    }
    if (selectedPiece()) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    if (!state.photoUrl && !state.pieces.length) {
      el.textContent = "Upload a photo of your room. The furniture in it becomes pieces you can move.";
      return;
    }
    el.textContent = "Drag a piece to move it. Paste a link or drop a picture to add one.";
  }

  function renderInspector() {
    var host = $("inspector");
    var piece = selectedPiece();
    if (!piece) {
      inspectorFor = null;
      host.textContent = "";
      var p = document.createElement("p");
      p.className = "empty-copy";
      p.textContent = "Select a piece to change its size, color, height, picture, or link.";
      host.appendChild(p);
      return;
    }
    if (inspectorFor === piece.id) {
      syncInspector(piece);
      return;
    }
    inspectorFor = piece.id;
    host.textContent = "";
    var card = document.createElement("div");
    card.className = "inspector-card";

    var source = document.createElement("p");
    source.className = "source-line";
    source.textContent = sourceLine(piece.source);
    card.appendChild(source);

    card.appendChild(labeledInput("Name", "text", piece.name, function (value) {
      var next = value.trim().slice(0, 60);
      if (!next || next === piece.name) return;
      var before = snapshot();
      piece.name = next;
      pushUndo(before);
      renderList();
      scheduleSave();
    }));

    var kind = document.createElement("label");
    kind.className = "field";
    var kindLabel = document.createElement("span");
    kindLabel.className = "field-label";
    kindLabel.textContent = "Kind";
    var select = document.createElement("select");
    [{ id: "object", label: "Piece" }].concat(FurnitureKit.CATALOG).forEach(function (item) {
      var opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.label;
      select.appendChild(opt);
    });
    select.value = piece.category;
    select.addEventListener("change", function () {
      var before = snapshot();
      var next = select.value;
      var def = FurnitureKit.defaults(next);
      piece.category = next;
      if (next === "rug") piece.size.h = 0.02;
      else if (piece.size.h < 0.2) piece.size.h = def.h;
      if ((next === "art") && piece.elevation === 0) piece.elevation = FurnitureKit.defaultElevation(next, piece.size.h);
      pushUndo(before);
      inspectorFor = null;
      rebuildPiece(piece);
      refreshUI();
      scheduleSave();
    });
    kind.appendChild(kindLabel);
    kind.appendChild(select);
    card.appendChild(kind);

    var seg = document.createElement("div");
    seg.className = "seg";
    [["photo", "Photo"], ["model", "Shape"]].forEach(function (pair) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = pair[1];
      btn.setAttribute("aria-pressed", piece.form === pair[0] ? "true" : "false");
      btn.addEventListener("click", function () {
        if (pair[0] === "photo" && !piece.imageDataUrl) {
          toast("Add a picture first, then you can show it on the piece.");
          return;
        }
        var before = snapshot();
        piece.form = pair[0];
        pushUndo(before);
        inspectorFor = null;
        rebuildPiece(piece);
        refreshUI();
        scheduleSave();
      });
      seg.appendChild(btn);
    });
    card.appendChild(seg);

    var picture = document.createElement("button");
    picture.type = "button";
    picture.className = "btn";
    picture.textContent = piece.imageDataUrl ? "Replace picture" : "Add picture";
    var file = document.createElement("input");
    file.type = "file";
    file.accept = "image/*";
    file.hidden = true;
    picture.addEventListener("click", function () { file.click(); });
    file.addEventListener("change", function () {
      var chosen = file.files && file.files[0];
      file.value = "";
      if (!chosen) return;
      fileToImage(chosen).then(skinSelected).catch(function () {
        toast("That picture could not be read.");
      });
    });
    card.appendChild(picture);
    card.appendChild(file);

    card.appendChild(labeledInput("Product link", "url", piece.href || "", function (value) {
      var trimmed = value.trim();
      if (trimmed && !safeHttpUrl(trimmed)) {
        toast("Use a full http or https link.");
        inspectorFor = null;
        refreshUI();
        return;
      }
      var before = snapshot();
      piece.href = safeHttpUrl(trimmed);
      pushUndo(before);
      inspectorFor = null;
      refreshUI();
      scheduleSave();
    }));

    if (piece.href) {
      var open = document.createElement("a");
      open.textContent = "Open product link";
      open.href = piece.href;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.className = "text-btn";
      card.appendChild(open);
    }

    card.appendChild(rangeField("Width", piece.size.w, 0.15, 6, 0.01, function (v) { piece.size.w = v; }, function () { rebuildPiece(piece); }));
    card.appendChild(rangeField("Height", piece.size.h, 0.02, 3, 0.01, function (v) { piece.size.h = v; }, function () { rebuildPiece(piece); }));
    card.appendChild(rangeField("Depth", piece.size.d, 0.02, 6, 0.01, function (v) { piece.size.d = v; }, function () { rebuildPiece(piece); }));
    card.appendChild(rangeField("Turn", rotDeg(piece.rotationY), 0, 360, 1, function (v) {
      piece.rotationY = v * Math.PI / 180;
    }, function () { syncTransform(piece); updateSelection(); }));
    card.appendChild(rangeField("Off the floor", piece.elevation, 0, 2.2, 0.01, function (v) {
      piece.elevation = v;
    }, function () { syncTransform(piece); updateSelection(); }));

    var colorRow = document.createElement("div");
    colorRow.className = "color-row";
    var colorLabel = document.createElement("span");
    colorLabel.textContent = "Color";
    var color = document.createElement("input");
    color.type = "color";
    color.value = asColor(piece.color);
    color.addEventListener("input", function () {
      if (!color.dataset.before) color.dataset.before = "1";
      piece.color = color.value;
      rebuildPiece(piece);
      renderList();
    });
    var colorBefore = null;
    color.addEventListener("pointerdown", function () { colorBefore = snapshot(); });
    color.addEventListener("change", function () {
      if (colorBefore) pushUndo(colorBefore);
      colorBefore = null;
      scheduleSave();
    });
    colorRow.appendChild(colorLabel);
    colorRow.appendChild(color);
    card.appendChild(colorRow);

    var reset = document.createElement("button");
    reset.type = "button";
    reset.className = "text-btn";
    reset.textContent = "Reset size for this kind";
    reset.addEventListener("click", function () {
      var before = snapshot();
      var def = FurnitureKit.defaults(piece.category);
      piece.size = { w: def.w, h: def.h, d: def.d };
      piece.elevation = FurnitureKit.defaultElevation(piece.category, def.h);
      pushUndo(before);
      inspectorFor = null;
      rebuildPiece(piece);
      refreshUI();
      scheduleSave();
    });
    card.appendChild(reset);

    var actions = document.createElement("div");
    actions.className = "row";
    actions.appendChild(actionButton(piece.locked ? "Unlock" : "Lock", function () {
      var before = snapshot();
      piece.locked = !piece.locked;
      pushUndo(before);
      inspectorFor = null;
      refreshUI();
      scheduleSave();
    }));
    actions.appendChild(actionButton("Duplicate", duplicateSelected));
    var del = actionButton("Delete", deleteSelected);
    del.className = "danger";
    actions.appendChild(del);
    card.appendChild(actions);

    host.appendChild(card);
  }

  function syncInspector(piece) {
    var ranges = $("inspector").querySelectorAll("input[type=range]");
    if (ranges.length >= 5) {
      if (document.activeElement !== ranges[0]) ranges[0].value = String(piece.size.w);
      if (document.activeElement !== ranges[1]) ranges[1].value = String(piece.size.h);
      if (document.activeElement !== ranges[2]) ranges[2].value = String(piece.size.d);
      if (document.activeElement !== ranges[3]) ranges[3].value = String(rotDeg(piece.rotationY));
      if (document.activeElement !== ranges[4]) ranges[4].value = String(piece.elevation);
      var outs = $("inspector").querySelectorAll(".slider-label span:last-child");
      if (outs[0]) outs[0].textContent = formatLen(piece.size.w);
      if (outs[1]) outs[1].textContent = formatLen(piece.size.h);
      if (outs[2]) outs[2].textContent = formatLen(piece.size.d);
      if (outs[3]) outs[3].textContent = rotDeg(piece.rotationY) + "°";
      if (outs[4]) outs[4].textContent = formatLen(piece.elevation);
    }
  }

  function rotDeg(rad) {
    var d = Math.round(rad * 180 / Math.PI) % 360;
    if (d < 0) d += 360;
    return d;
  }

  function labeledInput(label, type, value, onCommit) {
    var wrap = document.createElement("label");
    var span = document.createElement("span");
    span.className = "field-label";
    span.textContent = label;
    var input = document.createElement("input");
    input.type = type;
    input.value = value;
    if (type === "url") input.placeholder = "https://";
    input.addEventListener("change", function () { onCommit(input.value); });
    wrap.appendChild(span);
    wrap.appendChild(input);
    return wrap;
  }

  function rangeField(label, value, min, max, step, assign, live) {
    var wrap = document.createElement("label");
    wrap.className = "slider";
    var row = document.createElement("span");
    row.className = "slider-label";
    var name = document.createElement("span");
    name.textContent = label;
    var out = document.createElement("span");
    var before = null;
    function show(v) {
      out.textContent = label === "Turn" ? Math.round(v) + "°" : formatLen(v);
    }
    show(value);
    var input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener("pointerdown", function () { before = snapshot(); });
    input.addEventListener("focus", function () { if (!before) before = snapshot(); });
    input.addEventListener("input", function () {
      var v = parseFloat(input.value);
      assign(v);
      show(label === "Turn" ? v : (label === "Off the floor" ? v : v));
      if (label === "Width" || label === "Height" || label === "Depth") show(v);
      live();
    });
    input.addEventListener("change", function () {
      if (before) pushUndo(before);
      before = null;
      clampPiece(selectedPiece() || { size: { w: 0, d: 0 }, position: { x: 0, z: 0 } });
      var current = selectedPiece();
      if (current) syncTransform(current);
      scheduleSave();
    });
    row.appendChild(name);
    row.appendChild(out);
    wrap.appendChild(row);
    wrap.appendChild(input);
    return wrap;
  }

  function actionButton(text, fn) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = text;
    btn.addEventListener("click", fn);
    return btn;
  }

  function duplicateSelected() {
    var piece = selectedPiece();
    if (!piece) return;
    var copy = sanitizePiece(piece);
    copy.id = uid();
    copy.name = uniqueName(piece.name);
    copy.position = { x: piece.position.x + 0.35, y: 0, z: piece.position.z };
    copy.locked = false;
    mutate(function () {
      clampPiece(copy);
      state.pieces.push(copy);
      state.selectedId = copy.id;
    });
  }

  function deleteSelected() {
    var piece = selectedPiece();
    if (!piece) return;
    var id = piece.id;
    mutate(function () {
      state.pieces = state.pieces.filter(function (p) { return p.id !== id; });
      if (state.selectedId === id) state.selectedId = null;
    });
  }

  function nudge(dx, dz) {
    var piece = selectedPiece();
    if (!piece || piece.locked) return;
    if (!nudgeBurst || nudgeBurst.id !== piece.id) {
      nudgeBurst = { id: piece.id };
      pushUndo(snapshot());
    }
    piece.position.x += dx;
    piece.position.z += dz;
    if (state.snap) {
      piece.position.x = Math.round(piece.position.x / 0.05) * 0.05;
      piece.position.z = Math.round(piece.position.z / 0.05) * 0.05;
    }
    clampPiece(piece);
    syncTransform(piece);
    updateSelection();
    scheduleSave();
    clearTimeout(nudgeBurst.timer);
    nudgeBurst.timer = setTimeout(function () { nudgeBurst = null; }, 450);
  }

  function turnSelected(degrees) {
    var piece = selectedPiece();
    if (!piece || piece.locked) return;
    if (!nudgeBurst || nudgeBurst.id !== piece.id || nudgeBurst.kind !== "turn") {
      nudgeBurst = { id: piece.id, kind: "turn" };
      pushUndo(snapshot());
    }
    piece.rotationY += degrees * Math.PI / 180;
    syncTransform(piece);
    updateSelection();
    inspectorFor = null;
    refreshUI();
    scheduleSave();
    clearTimeout(nudgeBurst.timer);
    nudgeBurst.timer = setTimeout(function () { nudgeBurst = null; }, 450);
  }

  function bindRoomSliders() {
    function apply() {
      if (uiLock) return;
      state.room.width = parseFloat($("width").value);
      state.room.depth = parseFloat($("depth").value);
      state.room.height = parseFloat($("height").value);
      state.pieces.forEach(clampPiece);
      rebuildRoom();
      state.pieces.forEach(syncTransform);
      updateSelection();
      $("width-out").textContent = formatLen(state.room.width);
      $("depth-out").textContent = formatLen(state.room.depth);
      $("height-out").textContent = formatLen(state.room.height);
    }
    var before = null;
    ["width", "depth", "height"].forEach(function (id) {
      var el = $(id);
      el.addEventListener("pointerdown", function () { if (!before) before = snapshot(); });
      el.addEventListener("focus", function () { if (!before) before = snapshot(); });
      el.addEventListener("input", apply);
      el.addEventListener("change", function () {
        apply();
        if (before) pushUndo(before);
        before = null;
        scheduleSave();
      });
    });
  }

  function bindFloors() {
    $("floors").addEventListener("click", function (event) {
      var btn = event.target.closest("[data-floor]");
      if (!btn) return;
      if (btn.dataset.floor === "photo" && !state.photoUrl) {
        toast("Add a room photo before using it as the floor.");
        return;
      }
      var before = snapshot();
      state.room.floor = btn.dataset.floor;
      pushUndo(before);
      rebuildRoom();
      refreshUI();
      scheduleSave();
    });
    $("wall-color").addEventListener("input", function () {
      if (uiLock) return;
      state.room.wall = $("wall-color").value;
      state.room.sideMode = "flat";
      rebuildRoom();
    });
    var wallBefore = null;
    $("wall-color").addEventListener("pointerdown", function () { wallBefore = snapshot(); });
    $("wall-color").addEventListener("change", function () {
      if (wallBefore) pushUndo(wallBefore);
      wallBefore = null;
      scheduleSave();
    });
    $("match-walls").addEventListener("click", function () {
      var img = state.wallImage || state.photoImage;
      if (!img) { toast("Add a room photo first."); return; }
      var before = snapshot();
      state.room.wall = sampleWallColor(img);
      state.room.sideMode = "flat";
      pushUndo(before);
      rebuildRoom();
      refreshUI();
      scheduleSave();
    });
  }

  function bindCatalog() {
    var root = $("catalog");
    FurnitureKit.CATALOG.forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "catalog-btn";
      btn.dataset.cat = item.id;
      var sw = document.createElement("span");
      sw.className = "swatch";
      sw.style.background = FurnitureKit.defaultColor(item.id);
      var label = document.createElement("span");
      label.textContent = item.label;
      btn.appendChild(sw);
      btn.appendChild(label);
      btn.addEventListener("click", function () { arm(item.id); });
      root.appendChild(btn);
    });
  }

  function fillKindSelect(select) {
    select.textContent = "";
    [{ id: "object", label: "Piece" }].concat(FurnitureKit.CATALOG).forEach(function (item) {
      var opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.label;
      select.appendChild(opt);
    });
  }

  function openTracer() {
    if (!state.photoImage && !state.wallImage) {
      toast("Add a room photo first.");
      return;
    }
    tracerDraft = null;
    tracerRect = null;
    $("tracer-form").hidden = true;
    $("tracer-name").value = "Existing piece";
    fillKindSelect($("tracer-kind"));
    var guess = FurnitureKit.detectCategory($("tracer-name").value);
    $("tracer-kind").value = guess === "object" ? "object" : guess;
    $("tracer-img").src = state.wallUrl || state.photoUrl;
    $("tracer").hidden = false;
    $("tracer-close").focus();
    requestAnimationFrame(function () { requestAnimationFrame(layoutTracer); });
  }

  function closeTracer() {
    $("tracer").hidden = true;
    tracerDraft = null;
    tracerRect = null;
  }

  function imageFrame() {
    var img = $("tracer-img");
    var stage = $("tracer-stage");
    if (!img.naturalWidth || !stage.clientWidth) return null;
    var scale = Math.min(stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight);
    var w = img.naturalWidth * scale;
    var h = img.naturalHeight * scale;
    return {
      x: (stage.clientWidth - w) / 2,
      y: (stage.clientHeight - h) / 2,
      w: w,
      h: h
    };
  }

  function layoutTracer() {
    var canvas = $("tracer-canvas");
    var stage = $("tracer-stage");
    if ($("tracer").hidden || !stage.clientWidth) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(stage.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(stage.clientHeight * dpr));
    drawTracer();
  }

  function drawTracer() {
    var canvas = $("tracer-canvas");
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var rect = tracerDraft || tracerRect;
    var frame = imageFrame();
    if (!rect || !frame || !canvas.clientWidth) return;
    var dpr = canvas.width / canvas.clientWidth;
    var x = (frame.x + rect.x * frame.w) * dpr;
    var y = (frame.y + rect.y * frame.h) * dpr;
    var w = rect.w * frame.w * dpr;
    var h = rect.h * frame.h * dpr;
    ctx.save();
    ctx.strokeStyle = "#c4622d";
    ctx.fillStyle = "rgba(196, 98, 45, 0.22)";
    ctx.lineWidth = Math.max(2, 2 * dpr);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  function normalizeRect(a, b) {
    var x = Math.min(a.x, b.x);
    var y = Math.min(a.y, b.y);
    return {
      x: x,
      y: y,
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y)
    };
  }

  function tracerPoint(event) {
    var canvas = $("tracer-canvas");
    var bounds = canvas.getBoundingClientRect();
    var frame = imageFrame();
    if (!frame) return null;
    var px = event.clientX - bounds.left;
    var py = event.clientY - bounds.top;
    var inside = px >= frame.x && px <= frame.x + frame.w && py >= frame.y && py <= frame.y + frame.h;
    return {
      x: THREE.MathUtils.clamp((px - frame.x) / frame.w, 0, 1),
      y: THREE.MathUtils.clamp((py - frame.y) / frame.h, 0, 1),
      inside: inside
    };
  }

  function bindTracer() {
    var canvas = $("tracer-canvas");
    var start = null;
    canvas.addEventListener("pointerdown", function (event) {
      if ($("tracer").hidden) return;
      var point = tracerPoint(event);
      if (!point || !point.inside) return;
      start = point;
      tracerRect = null;
      tracerDraft = { x: start.x, y: start.y, w: 0, h: 0 };
      $("tracer-form").hidden = true;
      canvas.setPointerCapture(event.pointerId);
      drawTracer();
    });
    canvas.addEventListener("pointermove", function (event) {
      if (!start) return;
      var now = tracerPoint(event);
      if (!now) return;
      tracerDraft = normalizeRect(start, now);
      drawTracer();
    });
    function finish() {
      if (!start) return;
      start = null;
      if (tracerDraft && tracerDraft.w > 0.02 && tracerDraft.h > 0.02) {
        tracerRect = tracerDraft;
        tracerDraft = null;
        $("tracer-form").hidden = false;
        drawTracer();
        var name = $("tracer-name");
        if (!name.value.trim()) name.value = "Existing piece";
        name.focus();
        name.select();
      } else {
        tracerDraft = null;
        drawTracer();
        toast("Draw a larger box around one piece.");
      }
    }
    canvas.addEventListener("pointerup", finish);
    canvas.addEventListener("pointercancel", finish);
    $("tracer-img").addEventListener("load", layoutTracer);
    $("tracer-close").addEventListener("click", closeTracer);
    $("tracer-redraw").addEventListener("click", function () {
      tracerRect = null;
      tracerDraft = null;
      $("tracer-form").hidden = true;
      drawTracer();
    });
    $("tracer-form").addEventListener("submit", function (event) {
      event.preventDefault();
      if (!tracerRect) return;
      var name = $("tracer-name").value.trim() || "Existing piece";
      var kind = $("tracer-kind").value || "object";
      liftRect(tracerRect, name, kind);
    });
    $("tracer-name").addEventListener("input", function () {
      var detected = FurnitureKit.detectCategory($("tracer-name").value);
      if (detected !== "object") $("tracer-kind").value = detected;
    });
    window.addEventListener("resize", layoutTracer);
  }

  var cameraStream = null;
  function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast("This page cannot open the camera. Upload a photo instead. Camera works when the page is served over http or https.");
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then(function (stream) {
      cameraStream = stream;
      $("camera-video").srcObject = stream;
      $("camera-modal").hidden = false;
    }).catch(function () {
      toast("Camera unavailable. Upload a photo, or allow camera access.");
    });
  }

  function closeCamera() {
    $("camera-modal").hidden = true;
    if (cameraStream) {
      cameraStream.getTracks().forEach(function (track) { track.stop(); });
      cameraStream = null;
    }
    $("camera-video").srcObject = null;
  }

  function takePhoto() {
    var video = $("camera-video");
    if (!video.videoWidth) {
      toast("The camera is not ready yet.");
      return;
    }
    var canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    loadImageElement(canvas.toDataURL("image/jpeg", 0.88)).then(function (img) {
      closeCamera();
      setRoomPhoto(img);
    });
  }

  function makeSampleWall() {
    var canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1000;
    var g = canvas.getContext("2d");
    var wall = g.createLinearGradient(0, 0, 0, 1000);
    wall.addColorStop(0, "#efe4d2");
    wall.addColorStop(1, "#e2d3bc");
    g.fillStyle = wall;
    g.fillRect(0, 0, 1600, 1000);
    for (var i = 0; i < 900; i++) {
      g.fillStyle = "rgba(120, 90, 50, 0.035)";
      g.fillRect(Math.random() * 1600, Math.random() * 1000, 2, 2);
    }
    roundFill(g, 150, 120, 460, 560, 8, "#f7f1e6");
    var sky = g.createLinearGradient(0, 140, 0, 640);
    sky.addColorStop(0, "#d5e6ef");
    sky.addColorStop(1, "#e7f0e4");
    g.fillStyle = sky;
    g.fillRect(174, 144, 412, 512);
    g.fillStyle = "#f7f1e6";
    g.fillRect(370, 144, 18, 512);
    g.fillRect(174, 390, 412, 16);
    g.fillStyle = "rgba(90, 120, 140, 0.28)";
    g.fillRect(190, 470, 70, 170);
    g.fillRect(280, 430, 50, 210);
    g.fillRect(470, 500, 90, 140);

    roundFill(g, 760, 170, 280, 340, 6, "#3a312a");
    g.fillStyle = "#f3ecdf";
    g.fillRect(780, 190, 240, 300);
    g.fillStyle = "#2f5d50";
    g.fillRect(810, 230, 90, 140);
    g.fillStyle = "#c4622d";
    g.beginPath();
    g.arc(930, 300, 46, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#1e1914";
    g.fillRect(820, 400, 160, 12);

    g.strokeStyle = "#8a8176";
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(1280, 860);
    g.lineTo(1280, 360);
    g.quadraticCurveTo(1280, 250, 1160, 250);
    g.stroke();
    g.fillStyle = "#f4e7c8";
    g.beginPath();
    g.moveTo(1160, 180);
    g.lineTo(1288, 250);
    g.lineTo(1160, 320);
    g.closePath();
    g.fill();

    g.fillStyle = "#c36b43";
    roundFill(g, 1380, 700, 150, 130, 16, "#c36b43");
    g.fillStyle = "#3f6b45";
    g.beginPath();
    g.arc(1455, 640, 70, 0, Math.PI * 2);
    g.arc(1400, 600, 48, 0, Math.PI * 2);
    g.arc(1505, 610, 42, 0, Math.PI * 2);
    g.fill();

    roundFill(g, 560, 640, 760, 230, 28, "#6e7f68");
    roundFill(g, 590, 600, 220, 120, 24, "#7f9178");
    roundFill(g, 830, 590, 220, 130, 24, "#87997f");
    roundFill(g, 1060, 610, 210, 110, 24, "#7f9178");
    g.fillStyle = "#5d6c58";
    g.fillRect(560, 820, 760, 36);

    g.fillStyle = "#f6f1e8";
    g.fillRect(0, 900, 1600, 100);
    g.fillStyle = "#d9cbb6";
    g.fillRect(0, 888, 1600, 18);
    return canvas;
  }

  function roundFill(ctx, x, y, w, h, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }

  function bindFilesAndPaste() {
    $("upload-btn").addEventListener("click", function () { $("room-file").click(); });
    $("room-file").addEventListener("change", function () {
      var file = $("room-file").files && $("room-file").files[0];
      $("room-file").value = "";
      if (!file) return;
      fileToImage(file).then(setRoomPhoto).catch(function () {
        toast("That picture could not be read. Try a JPEG or PNG.");
      });
    });
    $("sample-btn").addEventListener("click", function () {
      var src = window.SAMPLE_ROOM_JPEG || makeSampleWall().toDataURL("image/jpeg", 0.86);
      loadImageElement(src).then(setRoomPhoto).catch(function () {
        toast("The example room could not be opened.");
      });
    });
    $("camera-btn").addEventListener("click", openCamera);
    $("camera-close").addEventListener("click", closeCamera);
    $("shutter").addEventListener("click", takePhoto);
    $("lift-btn").addEventListener("click", openTracer);
    $("restore-wall").addEventListener("click", function () {
      if (!state.photoUrl) {
        toast("Upload a room photo first.");
        return;
      }
      var show = state.room.showPhoto === false;
      mutate(function () { state.room.showPhoto = show; });
      toast(show ? "The photo is on the far wall, behind the 3D pieces." : "The wall photo is hidden. Drag the 3D pieces.");
    });

    $("preview-frame").addEventListener("dragover", function (event) {
      event.preventDefault();
      event.stopPropagation();
    });
    $("preview-frame").addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      var file = firstImage(event.dataTransfer.files);
      if (!file) return;
      fileToImage(file).then(setRoomPhoto).catch(function () {
        toast("That picture could not be read.");
      });
    });

    var viewport = $("viewport");
    viewport.addEventListener("dragover", function (event) {
      event.preventDefault();
      viewport.classList.add("is-drop");
    });
    viewport.addEventListener("dragleave", function () { viewport.classList.remove("is-drop"); });
    viewport.addEventListener("drop", function (event) {
      event.preventDefault();
      event.stopPropagation();
      viewport.classList.remove("is-drop");
      var file = firstImage(event.dataTransfer.files);
      if (file) {
        fileToImage(file).then(function (img) {
          var name = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
          return addFromImage(img, { source: "image", name: name || "Dropped picture", preferPhotoSize: true });
        }).catch(function () { toast("That picture could not be read."); });
        return;
      }
      var text = event.dataTransfer.getData("text");
      if (text && safeHttpUrl(text.trim())) addFromText(text.trim());
    });
    window.addEventListener("dragover", function (event) { event.preventDefault(); });
    window.addEventListener("drop", function (event) {
      event.preventDefault();
      viewport.classList.remove("is-drop");
    });

    $("paste-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var value = $("paste-input").value.trim();
      if (!value) return;
      addFromText(value).then(function () { $("paste-input").value = ""; });
    });

    document.addEventListener("paste", function (event) {
      var items = event.clipboardData && event.clipboardData.items;
      if (items) {
        for (var i = 0; i < items.length; i++) {
          if (items[i].type.indexOf("image/") === 0) {
            var file = items[i].getAsFile();
            if (!file) continue;
            event.preventDefault();
            fileToImage(file).then(function (img) {
              if (selectedPiece()) return skinSelected(img);
              return addFromImage(img, { source: "image", name: "Pasted picture", preferPhotoSize: true });
            }).catch(function () { toast("That picture could not be read."); });
            return;
          }
        }
      }
      if (event.target.closest && event.target.closest("input, textarea")) return;
      var text = event.clipboardData ? event.clipboardData.getData("text") : "";
      if (text && safeHttpUrl(text.trim())) {
        event.preventDefault();
        addFromText(text.trim());
      }
    });
  }

  function firstImage(list) {
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].type && list[i].type.indexOf("image/") === 0) return list[i];
    }
    return null;
  }

  function bindKeys() {
    window.addEventListener("keydown", function (event) {
      var typing = event.target.closest && event.target.closest("input, textarea, select");
      var key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "s") {
        event.preventDefault();
        downloadProject();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key === "z") {
        if (typing) return;
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key === "y") {
        if (typing) return;
        event.preventDefault();
        redo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key === "d") {
        if (typing) return;
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (!$("tracer").hidden || !$("camera-modal").hidden) {
        if (event.key === "Escape") {
          closeTracer();
          closeCamera();
        }
        return;
      }
      if (typing) return;
      if (event.key === "Escape") {
        disarm();
        state.selectedId = null;
        refreshUI();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
        return;
      }
      var step = event.shiftKey ? 0.01 : (state.snap ? 0.05 : 0.02);
      if (event.key === "ArrowLeft") { event.preventDefault(); nudge(-step, 0); }
      if (event.key === "ArrowRight") { event.preventDefault(); nudge(step, 0); }
      if (event.key === "ArrowUp") { event.preventDefault(); nudge(0, -step); }
      if (event.key === "ArrowDown") { event.preventDefault(); nudge(0, step); }
      if (event.key === "r" || event.key === "R") turnSelected(event.shiftKey ? -15 : 15);
      if (event.key === "[") turnSelected(-5);
      if (event.key === "]") turnSelected(5);
    });
  }

  function bindChrome() {
    $("save-btn").addEventListener("click", downloadProject);
    $("export-view").addEventListener("click", exportView);
    $("open-btn").addEventListener("click", function () { $("open-file").click(); });
    $("open-file").addEventListener("change", function () {
      var file = $("open-file").files && $("open-file").files[0];
      $("open-file").value = "";
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          applyProject(JSON.parse(String(reader.result)));
          refreshScene().then(function () {
            scheduleSave();
            toast("Opened " + file.name);
          });
        } catch (err) {
          toast("That file is not a Room Deco project.");
        }
      };
      reader.readAsText(file);
    });
    $("reset-btn").addEventListener("click", function () {
      if (!resetArmed) {
        resetArmed = true;
        $("reset-btn").textContent = "Confirm reset";
        setTimeout(function () {
          resetArmed = false;
          $("reset-btn").textContent = "Reset";
        }, 2400);
        return;
      }
      resetArmed = false;
      $("reset-btn").textContent = "Reset";
      mutate(function () {
        state.pieces = [];
        state.photoUrl = null;
        state.wallUrl = null;
        state.room = defaultRoom();
        state.selectedId = null;
        state.armed = null;
      });
      hideGhost();
      toast("Room reset. Undo brings it back.");
    });
    $("unit").addEventListener("click", function () {
      state.unit = state.unit === "m" ? "ft" : "m";
      inspectorFor = null;
      refreshUI();
      scheduleSave();
    });
    $("snap").addEventListener("click", function () {
      state.snap = !state.snap;
      refreshUI();
      scheduleSave();
    });
    $("view-perspective").addEventListener("click", function () { setView("perspective"); });
    $("view-eye").addEventListener("click", function () { setView("eye"); });
    $("view-plan").addEventListener("click", function () { setView("plan"); });
  }

  function animate() {
    requestAnimationFrame(animate);
    if (!renderer) return;
    var piece = selectedPiece();
    var group = piece ? meshById.get(piece.id) : null;
    if (group) {
      boxHelper.setFromObject(group);
      boxHelper.visible = true;
    }
    var label = $("float-label");
    if (!piece) {
      label.hidden = true;
    } else {
      var v = new THREE.Vector3(piece.position.x, piece.elevation + piece.size.h + 0.08, piece.position.z);
      v.project(camera);
      var vw = $("viewport").clientWidth;
      var vh = $("viewport").clientHeight;
      if (v.z < -1 || v.z > 1) label.hidden = true;
      else {
        label.hidden = false;
        label.style.left = (v.x * 0.5 + 0.5) * vw + "px";
        label.style.top = (-v.y * 0.5 + 0.5) * vh + "px";
        label.textContent = piece.name + "  " + formatLen(piece.size.w) + " × " + formatLen(piece.size.d);
      }
    }
    renderer.render(scene, camera);
  }

  function boot() {
    bindCatalog();
    bindRoomSliders();
    bindFloors();
    bindFilesAndPaste();
    bindTracer();
    bindKeys();
    bindChrome();
    var ok = initThree();
    refreshUI();
    if (!ok) return;
    animate();
    loadSaved().then(function (found) {
      if (found) return refreshScene();
      return refreshScene();
    }).then(function () {
      if (state.photoUrl || state.pieces.length) $("save-state").textContent = "Saved in this browser";
    });
  }

  boot();
})();
