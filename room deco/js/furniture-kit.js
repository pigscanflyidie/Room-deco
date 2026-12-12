/* Room Deco furniture builders. Depends on the global THREE from vendor/three.min.js. */
(function () {
  "use strict";

  var CATALOG = [
    { id: "sofa", label: "Sofa", w: 2.1, h: 0.86, d: 0.94 },
    { id: "chair", label: "Chair", w: 0.72, h: 0.94, d: 0.74 },
    { id: "table", label: "Table", w: 1.4, h: 0.75, d: 0.8 },
    { id: "bed", label: "Bed", w: 1.6, h: 1.05, d: 2.15 },
    { id: "lamp", label: "Lamp", w: 0.4, h: 1.52, d: 0.4 },
    { id: "rug", label: "Rug", w: 2.2, h: 0.025, d: 1.5 },
    { id: "shelf", label: "Shelf", w: 0.92, h: 1.86, d: 0.34 },
    { id: "cabinet", label: "Cabinet", w: 1.2, h: 0.84, d: 0.48 },
    { id: "plant", label: "Plant", w: 0.48, h: 1.18, d: 0.48 },
    { id: "art", label: "Art", w: 0.92, h: 0.72, d: 0.06 },
    { id: "tv", label: "Screen", w: 1.28, h: 0.86, d: 0.36 }
  ];

  var DEFAULT_COLORS = {
    sofa: "#8d9a86",
    chair: "#c4785a",
    table: "#b0845a",
    bed: "#e4ddd2",
    lamp: "#efe2cc",
    rug: "#8d4540",
    shelf: "#a67c52",
    cabinet: "#efe6d6",
    plant: "#3f6b45",
    art: "#d9c7a4",
    tv: "#1b1b1b",
    object: "#c4b5a0"
  };

  var RULES = [
    ["rug", /\brug\b|\bcarpet\b|\brunner\b/],
    ["tv", /\btv\b|television|\bmonitor\b|\bscreen\b/],
    ["lamp", /\blamp\b|\bsconce\b|chandelier|light fixture|\bpendant\b|\bshade\b/],
    ["plant", /\bplant\b|planter|\bfern\b|\bcactus\b|\btree\b|\bvase\b/],
    ["sofa", /\bsofa bed\b|\bchaise\b|\brecliner\b|\bsettee\b|\bsectional\b|\bloveseat\b|\bsofa\b|\bcouch\b|\bdivan\b/],
    ["bed", /\bdaybed\b|\bfuton\b|\bbunk\b|\bcrib\b|\bbed\b|mattress|headboard/],
    ["shelf", /bookshelf|bookcase|etagere|shelving|\bshelf\b|\bshelves\b|\brack\b/],
    ["cabinet", /nightstand|night stand|bedside|dresser|sideboard|wardrobe|armoire|credenza|vanity|tv stand|media console|chest of|drawer|\bcabinet\b/],
    ["chair", /\bchair\b|\bstool\b|\bottoman\b|\bbench\b|\bpouf\b|\bpouffe\b|bean\s?bag/],
    ["table", /\btable\b|\bdesk\b/],
    ["art", /\bart\b|\bposter\b|\bmirror\b|\bframe\b|painting|\bprint\b|\bcanvas\b/]
  ];

  var STOP_WORDS = {
    with: 1, the: 1, and: 1, for: 1, from: 1, your: 1, this: 1, that: 1,
    p: 1, dp: 1, gp: 1, ref: 1, product: 1, products: 1, shop: 1, item: 1,
    html: 1, htm: 1, php: 1, aspx: 1, com: 1, www: 1, sku: 1, pid: 1
  };

  function hash(str) {
    var h = 2166136261;
    var s = String(str || "");
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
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

  function shade(hex, amt) {
    var raw = String(hex || "#888888").replace("#", "");
    if (raw.length === 3) raw = raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2];
    var n = parseInt(raw, 16);
    if (!isFinite(n)) n = 0x888888;
    function ch(shift) {
      return Math.max(0, Math.min(255, ((n >> shift) & 255) + amt));
    }
    return "#" + [ch(16), ch(8), ch(0)].map(function (v) {
      return v.toString(16).padStart(2, "0");
    }).join("");
  }

  function defaults(category) {
    for (var i = 0; i < CATALOG.length; i++) {
      if (CATALOG[i].id === category) return CATALOG[i];
    }
    return { id: "object", label: "Piece", w: 0.75, h: 0.78, d: 0.48 };
  }

  function label(category) {
    var found = defaults(category);
    return found.label || "Piece";
  }

  function defaultColor(category) {
    return DEFAULT_COLORS[category] || DEFAULT_COLORS.object;
  }

  function detectCategory(text) {
    var t = String(text || "").toLowerCase();
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i][1].test(t)) return RULES[i][0];
    }
    return "object";
  }

  function defaultElevation(category, h) {
    if (category === "art") return Math.max(0.35, 1.45 - h / 2);
    return 0;
  }

  function toMeters(n, unit) {
    var v = parseFloat(n);
    if (!isFinite(v) || v <= 0) return 0;
    var u = String(unit || "").toLowerCase();
    if (u === "mm") return v / 1000;
    if (u === "in" || u === "inch" || u === "inches" || u === "\"") return v * 0.0254;
    if (u === "m" || u === "meter" || u === "meters") return v;
    if (v > 20) return v / 100;
    return v;
  }

  function clampMeasure(v, min, max) {
    if (!isFinite(v) || v <= 0) return 0;
    return Math.min(max, Math.max(min, v));
  }

  function resolve(text) {
    var t = String(text || "").toLowerCase().replace(/[_+]+/g, " ");
    var category = detectCategory(t);
    var base = defaults(category);
    var w = base.w;
    var h = base.h;
    var d = base.d;

    if (/coffee/.test(t) && /table|ottoman/.test(t)) {
      category = "table"; w = 1.15; h = 0.4; d = 0.64;
    } else if (/dining/.test(t) && /table/.test(t)) {
      category = "table"; w = 1.85; h = 0.76; d = 0.95;
    } else if (/end table|side table|nesting/.test(t)) {
      category = "table"; w = 0.5; h = 0.52; d = 0.5;
    } else if (/\bconsole\b/.test(t)) {
      category = "table"; w = 1.4; h = 0.78; d = 0.38;
    } else if (/\bdesk\b/.test(t)) {
      category = "table"; w = 1.4; h = 0.75; d = 0.65;
    } else if (/sectional|\bchaise\b/.test(t)) {
      category = "sofa"; w = 2.7; h = 0.86; d = 1.55;
    } else if (/loveseat|sofa bed/.test(t)) {
      category = "sofa"; w = 1.6; h = 0.86; d = 0.94;
    } else if (/armchair|accent chair|lounge chair/.test(t)) {
      category = "chair"; w = 0.86; h = 0.94; d = 0.86;
    } else if (/office chair|desk chair/.test(t)) {
      category = "chair"; w = 0.68; h = 1.12; d = 0.68;
    } else if (/bar stool/.test(t)) {
      category = "chair"; w = 0.42; h = 0.75; d = 0.42;
    } else if (/stool|ottoman|pouf|bean\s?bag/.test(t)) {
      category = "chair"; w = 0.5; h = 0.46; d = 0.5;
    } else if (/\bbench\b/.test(t)) {
      category = "chair"; w = 1.28; h = 0.5; d = 0.42;
    } else if (/night\s?stand|bedside/.test(t)) {
      category = "cabinet"; w = 0.5; h = 0.56; d = 0.4;
    } else if (/wardrobe|armoire/.test(t)) {
      category = "cabinet"; w = 1.15; h = 1.95; d = 0.6;
    } else if (/dresser|chest of/.test(t)) {
      category = "cabinet"; w = 1.2; h = 0.9; d = 0.48;
    } else if (/book\s?shelf|bookcase|shelving|etagere/.test(t)) {
      category = "shelf"; w = 0.95; h = 1.9; d = 0.34;
    } else if (/floor\s?lamp/.test(t)) {
      category = "lamp"; w = 0.42; h = 1.62; d = 0.42;
    } else if (/table\s?lamp|desk\s?lamp/.test(t)) {
      category = "lamp"; w = 0.28; h = 0.52; d = 0.28;
    } else if (/pendant|chandelier/.test(t)) {
      category = "lamp"; w = 0.5; h = 0.7; d = 0.5;
    } else if (/\bking\b/.test(t) && (category === "bed" || /bed|mattress|frame/.test(t))) {
      category = "bed"; w = 1.93; h = 1.05; d = 2.05;
    } else if (/\bqueen\b/.test(t) && (category === "bed" || /bed|mattress|frame/.test(t))) {
      category = "bed"; w = 1.6; h = 1.05; d = 2.05;
    } else if (/\btwin\b|\bsingle\b/.test(t) && /bed|mattress|frame/.test(t)) {
      category = "bed"; w = 1.0; h = 0.95; d = 2.0;
    } else if (/\bfull\b|\bdouble\b/.test(t) && /bed|mattress|frame/.test(t)) {
      category = "bed"; w = 1.37; h = 1.0; d = 2.0;
    } else if (/\brunner\b/.test(t)) {
      category = "rug"; w = 0.8; h = 0.02; d = 2.4;
    }

    var seats = t.match(/(\d)\s?-?\s?seat/) || t.match(/\bseats?\s?-?\s?(\d)\b/);
    var seatWord = t.match(/\b(two|three|four|five|six|seven|eight)\s?-?\s?seat/) || t.match(/\bseats?\s?-?\s?(two|three|four|five|six|seven|eight)\b/);
    var seatMap = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
    var seatCount = seats ? parseInt(seats[1], 10) : (seatWord ? seatMap[seatWord[1]] : 0);
    if (seatCount >= 2 && seatCount <= 8) {
      if (category === "sofa" || /sofa|couch|sectional|loveseat/.test(t)) {
        category = "sofa";
        w = clampMeasure(0.72 * seatCount, 1.2, 3.4);
        d = seatCount > 3 && /chaise|sectional/.test(t) ? 1.55 : 0.94;
      } else if (category === "table" || /table|dining/.test(t)) {
        category = "table";
        w = clampMeasure(0.48 * seatCount, 0.9, 3.2);
        d = seatCount > 4 ? 0.95 : 0.85;
        h = 0.76;
      }
    }

    var pair = t.match(/(\d+(?:\.\d+)?)\s*(cm|mm|in|inch|inches|")?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(cm|mm|in|inches|inch|")?/i);
    if (pair) {
      var a = toMeters(pair[1], pair[2] || pair[4]);
      var b = toMeters(pair[3], pair[4] || pair[2]);
      var longer = Math.max(a, b);
      var shorter = Math.min(a, b);
      if (longer > 0.2 && longer < 6 && shorter > 0.15) {
        if (category === "bed") {
          w = clampMeasure(shorter, 0.8, 2.2);
          d = clampMeasure(longer, 1.6, 2.4);
        } else if (category === "rug") {
          w = clampMeasure(longer, 0.6, 4.5);
          d = clampMeasure(shorter, 0.4, 3.5);
          h = 0.02;
        } else if (category === "table" || category === "desk") {
          w = clampMeasure(longer, 0.4, 3.4);
          d = clampMeasure(shorter, 0.35, 1.8);
        } else if (category === "shelf" || category === "cabinet") {
          w = clampMeasure(longer, 0.3, 2.4);
          h = clampMeasure(shorter > 1.1 ? shorter : h, 0.4, 2.4);
        } else {
          w = clampMeasure(longer, 0.3, 3.6);
          d = clampMeasure(shorter, 0.25, 2.2);
        }
      }
    } else {
      var one = t.match(/(\d{2,3}(?:\.\d+)?)\s*(cm|mm|in|inch|inches|")/);
      if (one && (category === "lamp" || category === "shelf" || category === "plant")) {
        var tall = toMeters(one[1], one[2]);
        if (tall > 0.25 && tall < 3) h = tall;
      }
    }

    if (!CATALOG.some(function (c) { return c.id === category; }) && category !== "object") {
      category = "object";
    }
    return {
      category: category,
      w: w,
      h: h,
      d: d,
      elevation: defaultElevation(category, h)
    };
  }

  function tidyTitle(slug) {
    var seen = Object.create(null);
    var words = [];
    String(slug || "").replace(/[-_]+/g, " ").split(/\s+/).forEach(function (word) {
      var key = word.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!key || STOP_WORDS[key] || seen[key]) return;
      if ((key.match(/\d/g) || []).length >= 4) return;
      if (/^\d+(cm|mm|in|inch|inches|m)?$/.test(key)) return;
      seen[key] = true;
      words.push(word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
    });
    return (words.slice(0, 6).join(" ") || "Furniture").slice(0, 48);
  }

  function describeLink(url) {
    try {
      var u = new URL(url);
      var segs = u.pathname.split("/").filter(Boolean).map(function (part) {
        try { return decodeURIComponent(part); } catch (err) { return part; }
      });
      var queries = [];
      ["k", "keywords", "q", "query", "title", "search", "field-keywords", "name"].forEach(function (key) {
        var value = u.searchParams.get(key);
        if (value) queries.push(value);
      });
      var best = "";
      var bestScore = -1;
      segs.concat(queries).forEach(function (seg) {
        var clean = seg.replace(/\.(html?|php|aspx|amp)$/i, "").replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim();
        var letters = (clean.match(/[a-z]/gi) || []).length;
        if (letters < 3) return;
        var score = letters;
        if (detectCategory(clean) !== "object") score += 50;
        if (/\d+\s*[x×]\s*\d+/.test(clean)) score += 15;
        if (/^[a-z]?\d+$/i.test(seg.replace(/[-_]/g, ""))) score = -1;
        if (score > bestScore) {
          bestScore = score;
          best = clean;
        }
      });
      var text = (best + " " + queries.join(" ") + " " + url).replace(/\s+/g, " ").trim();
      return { title: tidyTitle(best), text: text };
    } catch (err) {
      return { title: "Furniture", text: String(url || "") };
    }
  }

  function titleFromUrl(url) {
    return describeLink(url).title;
  }

  function guessPicture(image, text) {
    var named = detectCategory(text);
    var blank = { category: named === "object" ? "object" : named, color: "" };
    if (!image || !image.width) return blank;
    var W = 80;
    var H = Math.max(16, Math.round((image.height || 1) * (W / Math.max(1, image.width))));
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, W, H);
    var data = ctx.getImageData(0, 0, W, H).data;
    function at(x, y) {
      var i = (y * W + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    }
    var corners = [at(1, 1), at(W - 2, 1), at(1, H - 2), at(W - 2, H - 2)];
    var br = 0, bg = 0, bb = 0;
    corners.forEach(function (c) { br += c[0]; bg += c[1]; bb += c[2]; });
    br /= 4; bg /= 4; bb /= 4;
    var minX = W, minY = H, maxX = 0, maxY = 0, n = 0;
    var sr = 0, sg = 0, sb = 0, green = 0;
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var p = at(x, y);
        var dist = Math.hypot(p[0] - br, p[1] - bg, p[2] - bb);
        var col = hsvOfRgb(p[0], p[1], p[2]);
        var light = col.v > 0.93 && col.s < 0.08;
        if (dist < 30 || light) continue;
        n++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        sr += p[0]; sg += p[1]; sb += p[2];
        if (col.h > 70 && col.h < 165 && col.s > 0.18) green++;
      }
    }
    if (n < 12) return blank;
    var fw = Math.max(1, maxX - minX);
    var fh = Math.max(1, maxY - minY);
    var aspect = fw / fh;
    var category = "object";
    if (green / n > 0.38 && aspect < 1.15) category = "plant";
    else if (aspect > 2.5 && fh / H < 0.38) category = "rug";
    else if (aspect > 1.7) category = "sofa";
    else if (aspect > 1.28) category = "table";
    else if (aspect < 0.42) category = "lamp";
    else if (aspect < 0.75) category = "shelf";
    else category = "chair";
    if (named !== "object") category = named;
    function hex(v) { return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"); }
    return {
      category: category,
      color: "#" + hex(sr / n) + hex(sg / n) + hex(sb / n)
    };
  }

  function hsvOfRgb(r, g, b) {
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

  function std(color, rough, metal, extra) {
    var params = {
      color: new THREE.Color(color),
      roughness: rough == null ? 0.75 : rough,
      metalness: metal == null ? 0.04 : metal
    };
    if (extra) {
      Object.keys(extra).forEach(function (key) { params[key] = extra[key]; });
    }
    return new THREE.MeshStandardMaterial(params);
  }

  function addBox(group, width, height, depth, x, yBottom, z, material, opts) {
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, yBottom + height / 2, z);
    if (opts && opts.noCast) mesh.userData.noCast = true;
    group.add(mesh);
    return mesh;
  }

  function addCyl(group, rTop, rBot, height, x, yBottom, z, material, opts) {
    var mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, height, 18), material);
    mesh.position.set(x, yBottom + height / 2, z);
    if (opts && opts.noCast) mesh.userData.noCast = true;
    group.add(mesh);
    return mesh;
  }

  function addSphere(group, r, x, yCenter, z, material) {
    var mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), material);
    mesh.position.set(x, yCenter, z);
    group.add(mesh);
    return mesh;
  }

  function ownedTexture(tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.owned = true;
    return tex;
  }

  function textureFromImage(image) {
    var tex = new THREE.Texture(image);
    tex.needsUpdate = true;
    return ownedTexture(tex);
  }

  function textureFromCanvas(canvas) {
    return ownedTexture(new THREE.CanvasTexture(canvas));
  }

  function rugCanvas(color) {
    var c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    var g = c.getContext("2d");
    g.fillStyle = color;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = shade(color, 36);
    g.lineWidth = 14;
    g.strokeRect(16, 16, 224, 224);
    g.strokeStyle = shade(color, -28);
    g.lineWidth = 2;
    g.strokeRect(28, 28, 200, 200);
    g.fillStyle = shade(color, 18);
    g.beginPath();
    g.moveTo(128, 58);
    g.lineTo(198, 128);
    g.lineTo(128, 198);
    g.lineTo(58, 128);
    g.closePath();
    g.fill();
    return c;
  }

  function abstractCanvas(seed) {
    var rng = mulberry32(hash(seed));
    var c = document.createElement("canvas");
    c.width = 320;
    c.height = 320;
    var g = c.getContext("2d");
    var palette = ["#e7dcc8", "#c4622d", "#2f5d50", "#1e1914", "#d7c4a3", "#8d9a86", "#6f8f9a"];
    g.fillStyle = "#f4efe6";
    g.fillRect(0, 0, 320, 320);
    for (var i = 0; i < 6; i++) {
      g.fillStyle = palette[Math.floor(rng() * palette.length)];
      g.globalAlpha = 0.85;
      g.fillRect(24 + rng() * 180, 24 + rng() * 180, 40 + rng() * 140, 28 + rng() * 90);
    }
    g.globalAlpha = 1;
    return c;
  }

  function buildSofa(group, w, h, d, color) {
    var legH = Math.min(0.09, h * 0.12);
    var armW = Math.min(0.16, Math.max(0.08, w * 0.08));
    var backT = Math.min(0.2, d * 0.24);
    var fabric = std(color, 0.9);
    var fabricDeep = std(shade(color, -22), 0.92);
    var fabricLite = std(shade(color, 14), 0.88);
    var wood = std("#5a3b28", 0.55, 0.05);
    var insetX = w / 2 - 0.09;
    var insetZ = d / 2 - 0.09;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      addCyl(group, 0.035, 0.028, legH, s[0] * insetX, 0, s[1] * insetZ, wood);
    });
    var seatY = legH;
    addBox(group, w * 0.94, 0.1, d * 0.9, 0, seatY, 0.02, fabricDeep);
    var armH = h * 0.58;
    addBox(group, armW, armH, d * 0.86, -w / 2 + armW / 2, seatY + 0.06, 0.03, fabric);
    addBox(group, armW, armH, d * 0.86, w / 2 - armW / 2, seatY + 0.06, 0.03, fabric);
    addBox(group, Math.max(0.2, w - armW * 2.1), h - seatY - 0.02, backT, 0, seatY, -d / 2 + backT / 2 + 0.03, fabric);
    var innerW = Math.max(0.2, w - armW * 2 - 0.06);
    var n = w > 1.85 ? 3 : 2;
    var gap = 0.025;
    var cw = (innerW - gap * (n - 1)) / n;
    var seatH = Math.max(0.1, h * 0.26);
    var seatD = Math.max(0.2, d * 0.62);
    for (var i = 0; i < n; i++) {
      var x = -innerW / 2 + cw / 2 + i * (cw + gap);
      addBox(group, cw, seatH, seatD, x, seatY + 0.1, 0.08, i % 2 ? fabricLite : fabric);
    }
  }

  function buildChair(group, w, h, d, color) {
    var legH = Math.min(h * 0.48, Math.max(0.28, h * 0.46));
    if (h < 0.6) legH = h * 0.55;
    var wood = std("#6a4630", 0.52, 0.05);
    var fabric = std(color, 0.9);
    var ix = Math.max(0.04, w / 2 - 0.06);
    var iz = Math.max(0.04, d / 2 - 0.06);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      var tall = s[1] < 0 && h > 0.6;
      addBox(group, 0.045, tall ? h : legH, 0.045, s[0] * ix, 0, s[1] * iz, wood);
    });
    var seatH = Math.min(0.09, h * 0.16);
    addBox(group, w * 0.86, seatH, d * 0.84, 0, legH - seatH * 0.15, 0.02, fabric);
    if (h > 0.6) {
      addBox(group, w * 0.68, Math.max(0.16, h - legH - 0.08), 0.055, 0, legH + 0.04, -d / 2 + 0.09, fabric);
    }
  }

  function buildTable(group, w, h, d, color) {
    var topH = Math.min(0.055, Math.max(0.028, h * 0.08));
    var legH = Math.max(0.08, h - topH);
    var top = std(color, 0.46, 0.08);
    var leg = std(shade(color, -48), 0.52, 0.06);
    addBox(group, w, topH, d, 0, legH, 0, top);
    var ix = w / 2 - Math.min(0.1, w * 0.12);
    var iz = d / 2 - Math.min(0.1, d * 0.12);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      addBox(group, 0.065, legH, 0.065, s[0] * ix, 0, s[1] * iz, leg);
    });
    if (h > 0.5) {
      var apron = Math.min(0.08, legH * 0.18);
      addBox(group, Math.max(0.1, w - 0.16), apron, 0.035, 0, legH - apron, d / 2 - 0.05, leg);
      addBox(group, Math.max(0.1, w - 0.16), apron, 0.035, 0, legH - apron, -d / 2 + 0.05, leg);
    }
  }

  function buildBed(group, w, h, d, color, image) {
    var frame = std("#f4f1ea", 0.55, 0.04);
    var side = std(color, 0.94);
    var top = image
      ? new THREE.MeshStandardMaterial({ map: textureFromCanvas(composePhoto(image, color)), roughness: 0.94, metalness: 0, color: "#ffffff" })
      : side;
    var mattress = image ? [side, side, top, side, side, side] : side;
    var pillow = std("#f6f3ee", 0.96);
    var baseH = Math.min(0.14, h * 0.16);
    addBox(group, w, baseH, d, 0, 0, 0, frame);
    var mattH = Math.max(0.16, Math.min(h * 0.42, h - 0.2));
    addBox(group, w * 0.94, mattH, d * 0.9, 0, baseH, d * 0.03, mattress);
    addBox(group, w * 1.01, h, 0.08, 0, 0, -d / 2 + 0.04, frame);
    var py = baseH + mattH;
    addBox(group, w * 0.28, 0.1, 0.2, -w * 0.18, py, -d / 2 + 0.28, pillow);
    addBox(group, w * 0.28, 0.1, 0.2, w * 0.18, py, -d / 2 + 0.28, pillow);
  }

  function buildLamp(group, w, h, d, color) {
    var radius = Math.min(w, d) * 0.42;
    var metal = std("#c9c3b8", 0.32, 0.62);
    var dark = std("#4e453e", 0.48, 0.2);
    addCyl(group, radius, radius * 0.82, Math.min(0.045, h * 0.06), 0, 0, 0, dark);
    var poleH = h * 0.62;
    addCyl(group, 0.016, 0.02, poleH, 0, 0.04, 0, metal);
    var shadeH = Math.max(0.12, h * 0.26);
    var shade = std(color, 0.55, 0, {
      emissive: new THREE.Color("#ffb15a"),
      emissiveIntensity: 0.55,
      side: THREE.DoubleSide
    });
    addCyl(group, radius * 0.72, radius, shadeH, 0, h - shadeH, 0, shade);
    var bulb = new THREE.PointLight(0xffc58a, 0.45, 3.4, 2);
    bulb.position.set(0, h - shadeH * 0.45, 0);
    group.add(bulb);
  }

  function buildRug(group, w, h, d, color, image) {
    var thick = Math.min(0.04, Math.max(0.015, h));
    var map = image ? textureFromImage(image) : textureFromCanvas(rugCanvas(color));
    var top = new THREE.MeshStandardMaterial({ map: map, roughness: 0.96, metalness: 0 });
    var edge = std(shade(color, -20), 0.9);
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, thick, d), [edge, edge, top, edge, edge, edge]);
    mesh.position.y = thick / 2;
    mesh.userData.noCast = true;
    group.add(mesh);
  }

  function buildShelf(group, w, h, d, color) {
    var wood = std(color, 0.62, 0.04);
    var woodD = std(shade(color, -24), 0.66, 0.04);
    var side = Math.min(0.045, w * 0.08);
    addBox(group, side, h, d, -w / 2 + side / 2, 0, 0, wood);
    addBox(group, side, h, d, w / 2 - side / 2, 0, 0, wood);
    addBox(group, w, h, 0.02, 0, 0, -d / 2 + 0.01, woodD);
    var shelves = 5;
    var rng = mulberry32(hash(color + ":" + w + ":" + h));
    var bookColors = ["#8c3d3d", "#2f4f6f", "#e6d7bc", "#3f6b45", "#c47a3a", "#222222", "#f4efe6", "#6f4e7c"];
    for (var i = 0; i < shelves; i++) {
      var y = 0.04 + (h - 0.1) * (i / (shelves - 1));
      addBox(group, w - side * 2, 0.022, d * 0.92, 0, y, 0.01, woodD);
      if (i === shelves - 1 || rng() < 0.25) continue;
      var x = -w / 2 + side + 0.02;
      var limit = w / 2 - side - 0.03;
      var guard = 0;
      while (x < limit && guard < 24) {
        var bw = 0.02 + rng() * 0.035;
        var bh = Math.min(h / shelves * 0.7, 0.28 + rng() * 0.08);
        addBox(group, bw, bh, d * 0.62, x + bw / 2, y + 0.022, 0.03, std(bookColors[Math.floor(rng() * bookColors.length)], 0.72));
        x += bw + 0.006;
        guard += 1;
      }
    }
  }

  function buildCabinet(group, w, h, d, color) {
    var body = std(color, 0.55, 0.05);
    var trim = std(shade(color, -28), 0.48, 0.08);
    var wood = std("#5a3b28", 0.55, 0.05);
    var foot = Math.min(0.1, h * 0.12);
    var ix = w / 2 - 0.07;
    var iz = d / 2 - 0.07;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      addBox(group, 0.055, foot, 0.055, s[0] * ix, 0, s[1] * iz, wood);
    });
    addBox(group, w, h - foot, d, 0, foot, 0, body);
    addBox(group, 0.012, (h - foot) * 0.72, 0.016, 0, foot + (h - foot) * 0.14, d / 2, trim);
    var handle = std("#e7e0d4", 0.35, 0.55);
    var hy = foot + (h - foot) * 0.55;
    addBox(group, 0.1, 0.016, 0.02, -w * 0.18, hy, d / 2, handle);
    addBox(group, 0.1, 0.016, 0.02, w * 0.18, hy, d / 2, handle);
  }

  function buildPlant(group, w, h, d, color) {
    var potH = Math.max(0.12, h * 0.26);
    var potR = Math.min(w, d) * 0.36;
    addCyl(group, potR * 0.82, potR * 0.62, potH, 0, 0, 0, std("#c36b43", 0.72));
    addCyl(group, potR, potR * 0.9, potH * 0.16, 0, potH * 0.78, 0, std("#d48962", 0.68));
    var leaf = color && color !== DEFAULT_COLORS.plant ? color : "#3f6b45";
    var a = std(leaf, 0.86);
    var b = std(shade(leaf, -28), 0.88);
    var c = std(shade(leaf, 30), 0.84);
    var top = potH + (h - potH) * 0.42;
    addSphere(group, potR * 0.95, 0, top, 0, a);
    addSphere(group, potR * 0.72, -potR * 0.55, top + potR * 0.35, potR * 0.1, b);
    addSphere(group, potR * 0.66, potR * 0.5, top + potR * 0.45, -potR * 0.05, c);
    addSphere(group, potR * 0.48, 0.02, top + potR * 0.85, 0, a);
  }

  function buildArt(group, w, h, d, color, image) {
    var depth = Math.max(0.035, d);
    var frame = std("#3a312a", 0.48, 0.1);
    addBox(group, w, h, depth, 0, 0, 0, frame);
    var map = image ? textureFromImage(image) : textureFromCanvas(abstractCanvas(color + ":" + w + ":" + h));
    var face = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 0.82, h * 0.78),
      new THREE.MeshBasicMaterial({ map: map })
    );
    face.position.set(0, h / 2, depth / 2 + 0.004);
    face.userData.noCast = true;
    group.add(face);
  }

  function buildTv(group, w, h, d, color, image) {
    var bezel = std("#171717", 0.4, 0.35);
    var screenH = Math.max(0.2, h * 0.72);
    var standH = Math.max(0.08, h - screenH);
    addBox(group, w * 0.28, 0.02, Math.min(0.22, d), 0, 0, 0, bezel);
    addBox(group, 0.06, standH, 0.06, 0, 0, 0, bezel);
    addBox(group, w, screenH, Math.max(0.045, Math.min(d, 0.08)), 0, standH, 0, bezel);
    var map = image ? textureFromImage(image) : null;
    var screenMat = map
      ? new THREE.MeshBasicMaterial({ map: map })
      : new THREE.MeshStandardMaterial({
        color: "#9ec0cf",
        emissive: "#7eabbf",
        emissiveIntensity: 0.4,
        roughness: 0.22
      });
    var screen = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.9, screenH * 0.8), screenMat);
    screen.position.set(0, standH + screenH / 2, Math.max(0.045, Math.min(d, 0.08)) / 2 + 0.005);
    screen.userData.noCast = true;
    group.add(screen);
  }

  function buildObject(group, w, h, d, color) {
    var body = std(color, 0.7);
    var lid = std(shade(color, 18), 0.62);
    var wood = std("#5a3b28", 0.55, 0.05);
    var foot = Math.min(0.1, h * 0.16);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
      addBox(group, 0.05, foot, 0.05, s[0] * (w / 2 - 0.06), 0, s[1] * (d / 2 - 0.06), wood);
    });
    addBox(group, w, Math.max(0.12, h - foot), d, 0, foot, 0, body);
    addBox(group, w * 1.02, 0.028, d * 1.02, 0, h - 0.028, 0, lid);
  }

  function buildPhoto(group, w, h, d, color, image, cutout) {
    var depth = Math.max(cutout ? 0.22 : 0.05, d);
    if (cutout) {
      var bodyH = h * 0.78;
      var body = std(color, 0.84);
      var box = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, bodyH, depth), body);
      box.position.y = bodyH / 2;
      box.castShadow = true;
      box.receiveShadow = true;
      group.add(box);
      var face = new THREE.MeshBasicMaterial({
        map: textureFromImage(image),
        alphaTest: 0.28,
        side: THREE.DoubleSide
      });
      var plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), face);
      plane.position.set(0, h / 2, depth / 2 + 0.012);
      plane.castShadow = true;
      group.add(plane);
      return;
    }
    var side = std(color, 0.82);
    var back = std(shade(color, -18), 0.86);
    var front = new THREE.MeshBasicMaterial({ map: textureFromImage(image) });
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), [side, side, side, side, front, back]);
    mesh.position.y = h / 2;
    group.add(mesh);
  }

  function prepareDecal(image) {
    if (image.__decal) return image.__decal;
    var maxEdge = 640;
    var scale = Math.min(1, maxEdge / Math.max(image.width || 1, image.height || 1));
    var W = Math.max(1, Math.round((image.width || 1) * scale));
    var H = Math.max(1, Math.round((image.height || 1) * scale));
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, W, H);
    var imageData = ctx.getImageData(0, 0, W, H);
    var d = imageData.data;
    function corner(x, y) {
      var i = (y * W + x) * 4;
      if (d[i + 3] < 24) return null;
      return [d[i], d[i + 1], d[i + 2]];
    }
    var samples = [corner(1, 1), corner(W - 2, 1), corner(1, H - 2), corner(W - 2, H - 2)].filter(Boolean);
    if (samples.length >= 3) {
      var br = 0, bg = 0, bb = 0;
      samples.forEach(function (c) { br += c[0]; bg += c[1]; bb += c[2]; });
      br /= samples.length; bg /= samples.length; bb /= samples.length;
      var spread = 0;
      samples.forEach(function (c) { spread = Math.max(spread, Math.hypot(c[0] - br, c[1] - bg, c[2] - bb)); });
      if (spread < 42) {
        var seen = new Uint8Array(W * H);
        var stack = [];
        function push(x, y) {
          if (x < 0 || y < 0 || x >= W || y >= H) return;
          var i = y * W + x;
          if (seen[i]) return;
          var o = i * 4;
          if (d[o + 3] < 24) { seen[i] = 1; return; }
          var dist = Math.hypot(d[o] - br, d[o + 1] - bg, d[o + 2] - bb);
          var col = hsvOfRgb(d[o], d[o + 1], d[o + 2]);
          var light = col.v > 0.94 && col.s < 0.07;
          if (dist > 38 && !light) return;
          seen[i] = 1;
          stack.push(i);
        }
        for (var x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
        for (var y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
        var cleared = 0;
        while (stack.length) {
          var i = stack.pop();
          var o = i * 4;
          if (d[o + 3] >= 24) { d[o + 3] = 0; cleared++; }
          var cx = i % W;
          var cy = (i / W) | 0;
          push(cx - 1, cy); push(cx + 1, cy); push(cx, cy - 1); push(cx, cy + 1);
        }
        if (cleared > W * H * 0.08 && cleared < W * H * 0.72) {
          ctx.putImageData(imageData, 0, 0);
        } else {
          ctx.drawImage(image, 0, 0, W, H);
        }
      }
    }
    image.__decal = canvas;
    return canvas;
  }

  function composePhoto(image, color) {
    var src = prepareDecal(image);
    var canvas = document.createElement("canvas");
    canvas.width = src.width;
    canvas.height = src.height;
    var g = canvas.getContext("2d");
    g.fillStyle = color || "#cccccc";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(src, 0, 0);
    return canvas;
  }

  function skinWithPhoto(group, image, color) {
    var canvas = composePhoto(image, color);
    var tex = textureFromCanvas(canvas);
    var target = new THREE.Color(color || "#cccccc");
    var used = false;
    group.traverse(function (mesh) {
      if (!mesh.isMesh || !mesh.material) return;
      var mats = [].concat(mesh.material);
      mats.forEach(function (m) {
        if (!m || !m.color || m.map) return;
        var dr = m.color.r - target.r;
        var dg = m.color.g - target.g;
        var db = m.color.b - target.b;
        if (dr * dr + dg * dg + db * db > 0.15) return;
        var map = used ? tex.clone() : tex;
        used = true;
        map.colorSpace = THREE.SRGBColorSpace;
        map.userData.owned = true;
        m.map = map;
        m.color.set("#ffffff");
        m.needsUpdate = true;
      });
    });
  }

  function addDecal(group, image, w, h, z) {
    var canvas = prepareDecal(image);
    var aspect = canvas.width / Math.max(1, canvas.height);
    var pw = w;
    var ph = pw / aspect;
    if (ph > h) {
      ph = h;
      pw = ph * aspect;
    }
    var tex = textureFromCanvas(canvas);
    var face = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.05, pw), Math.max(0.05, ph)), new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.7,
      metalness: 0.02,
      alphaTest: 0.18,
      side: THREE.DoubleSide
    }));
    face.position.set(0, ph / 2, z);
    face.castShadow = true;
    group.add(face);
  }

  function build(piece, image) {
    var group = new THREE.Group();
    var w = Math.max(0.05, piece.size.w);
    var h = Math.max(0.02, piece.size.h);
    var d = Math.max(0.02, piece.size.d);
    var color = piece.color || defaultColor(piece.category);
    var builders = {
      sofa: buildSofa,
      chair: buildChair,
      table: buildTable,
      bed: buildBed,
      lamp: buildLamp,
      rug: buildRug,
      shelf: buildShelf,
      cabinet: buildCabinet,
      plant: buildPlant,
      art: buildArt,
      tv: buildTv
    };
    var cat = piece.category;
    var detailed = builders[cat] || buildObject;
    if (piece.cutout && image) {
      if (cat === "shelf" || cat === "cabinet") {
        detailed(group, w, h, d, color, image);
        addDecal(group, image, w * 0.98, h * 0.98, d / 2 + 0.02);
      } else {
        buildPhoto(group, w, h, d, color, image, true);
      }
      return group;
    }
    detailed(group, w, h, d, color, image);
    if (image && piece.form === "photo" && cat !== "art" && cat !== "tv" && cat !== "rug" && cat !== "bed") {
      skinWithPhoto(group, image, color);
    }
    return group;
  }

  window.FurnitureKit = {
    CATALOG: CATALOG,
    defaults: defaults,
    label: label,
    defaultColor: defaultColor,
    detectCategory: detectCategory,
    defaultElevation: defaultElevation,
    resolve: resolve,
    titleFromUrl: titleFromUrl,
    describeLink: describeLink,
    guessPicture: guessPicture,
    shade: shade,
    build: build
  };
})();
