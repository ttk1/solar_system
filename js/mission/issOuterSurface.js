// ISS の外装。板の割り付けや留め具の並び、布の縫い方などの細部は推定。
// 寄った時にだけ見える細い線は、縮小すると地の色に溶け込むようにする。
import * as THREE from '../../vendor/three/three.module.min.js';
import { canvasTexture, rng } from './kit.js';
import { outerReflection } from './issReflection.js';

function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

// デブリよけの板。約 4 m 四方の中に、長い板と小さな板を交ぜる。
// 色の差を小さくし、わずかな取り付け角の差や端の折り返しが光を受けた時に境目が分かるようにする。
function shields() {
  const rgb = (r, g, b) => 'rgb(' + r + ',' + g + ',' + b + ')';
  const random = rng(238), panels = [];
  const xs = [0, 163, 312, 586, 768];
  const cuts = [[0, 310, 544, 768], [0, 310, 768], [0, 166, 473, 638, 768], [0, 166, 473, 768]];
  for (let i = 0; i < cuts.length; i++) {
    const ys = cuts[i];
    for (let j = 1; j < ys.length; j++) {
      const g = 219 + Math.floor(13 * random());
      panels.push({
        x: xs[i], y: ys[j - 1], w: xs[i + 1] - xs[i], h: ys[j] - ys[j - 1],
        color: rgb(g, g + 1, g + 2), normal: rgb(122 + Math.floor(12 * random()), 123 + Math.floor(10 * random()), 255),
        rough: rgb(0, 101 + Math.floor(37 * random()), 0), cover: random() < 0.22,
      });
    }
  }
  const map = canvasTexture(768, 768, c => {
    rect(c, '#69747d', 0, 0, 768, 768);
    for (const { x, y, w, h, color, cover } of panels) {
      rect(c, '#b3babd', x + 1.5, y + 1.5, w - 3, h - 3);
      rect(c, color, x + 3, y + 3, w - 6, h - 6);
      for (const u of [x + 9, x + w - 9]) {
        const n = Math.ceil(h / 76);
        for (let k = 0; k <= n; k++) {
          const v = y + 10 + k * (h - 20) / n;
          rect(c, '#8f969b', u - 2, v - 2, 4, 4);
          rect(c, '#eeeeeb', u - 1, v - 1, 2, 2);
        }
      }
      if (cover) {
        rect(c, '#91989b', x + 24, y + 18, 34, 19);
        rect(c, '#cbd0d0', x + 26, y + 19, 30, 16);
        rect(c, '#72797a', x + 32, y + 23, 9, 6);
      }
    }
  });
  const normalMap = canvasTexture(768, 768, c => {
    for (const { x, y, w, h, normal } of panels) {
      rect(c, normal, x, y, w, h);
      rect(c, '#6480fc', x, y, 2, h);
      rect(c, '#9c80fc', x + w - 2, y, 2, h);
      rect(c, '#809cfc', x, y, w, 2);
      rect(c, '#8064fc', x, y + h - 2, w, 2);
    }
  }, { srgb: false });
  const roughnessMap = canvasTexture(256, 256, c => {
    rect(c, '#009400', 0, 0, 256, 256);
    c.scale(1 / 3, 1 / 3);
    for (const { x, y, w, h, rough } of panels) rect(c, rough, x + 2, y + 2, w - 4, h - 4);
  }, { srgb: false });
  return { map, normalMap, roughnessMap, roughness: 1 };
}

// 機器のふた。粗さの絵は緑の成分を使う。
function lid() {
  function draw(c, relief) {
    const paint = (color, height, x, y, w, h) => rect(c, relief ? height : color, x, y, w, h);
    paint('#454c52', '#10ed00', 0, 0, 512, 512);
    paint('#92989c', '#58bc00', 2, 2, 508, 508);
    paint('#f5f4ef', '#c9a000', 4, 4, 504, 504);
    paint('#d6d7d8', '#a6a100', 6, 6, 500, 500);
    for (const x of [12, 500]) for (let y = 12; y < 512; y += 49) {
      paint('#707579', '#46dc00', x - 3, y - 3, 6, 6);
      paint('#e4e4de', '#ee7900', x - 2, y - 2, 3, 3);
    }
    paint('#80888e', '#40cf00', 24, 25, 464, 462);
    paint('#b3b9bd', '#749c00', 29, 30, 454, 451);
    paint('#d6d8d7', '#9eb600', 38, 39, 436, 433);
    for (const x of [75, 388]) for (const y of [14, 443]) {
      paint('#555d65', '#4ca700', x, y, 49, 55);
      paint('#eeeee9', '#ea8c00', x + 6, y + 5, 37, 36);
    }
    paint('#727a82', '#36c200', 54, 305, 206, 113);
    paint('#343c47', '#26d800', 63, 314, 188, 95);
    for (const x of [109, 198]) {
      c.fillStyle = relief ? '#db7400' : '#b8bab7';
      c.beginPath(); c.arc(x, 361, 29, 0, Math.PI * 2); c.fill();
      c.fillStyle = relief ? '#49bb00' : '#535860';
      c.beginPath(); c.arc(x, 361, 18, 0, Math.PI * 2); c.fill();
    }
    for (let i = 0; i < 6; i++) paint('#91999c', '#64cd00', 291, 90 + i * 15, 139, 6);
  }
  const map = canvasTexture(512, 512, c => draw(c, false));
  const roughnessMap = canvasTexture(512, 512, c => draw(c, true), { srgb: false });
  return { map, roughnessMap, roughness: 1 };
}

// 断熱材。縫い目をまたぐ細い帯と押さえ以外は、色を変えずに法線でたるみを付ける。
function insulation() {
  const map = canvasTexture(512, 512, c => {
    rect(c, '#edede9', 0, 0, 512, 512);
    for (let j = 0; j < 2; j++) {
      for (const x of [0, 250]) {
        rect(c, '#a7a7a0', x, 0, 3, 512);
        rect(c, '#d2d2cd', x + 3, 0, 15, 512);
        rect(c, '#fcfcf8', x + 4, 0, 10, 512);
        for (let y = 0; y < 512; y += 8) rect(c, '#babab3', x + 9, y, 1.6, 4);
        for (const y of [46, 211, 368]) {
          rect(c, '#a6a6a1', x, y, 40, 13);
          rect(c, '#fffffb', x + 1, y, 37, 10);
          rect(c, '#888a87', x + 26, y + 2, 6, 6);
        }
      }
      c.translate(512, 0); c.rotate(Math.PI / 2);
    }
  });
  const n = 256, data = new Uint8Array(n * n * 4), sin = Math.sin;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x * Math.PI / 128, v = y * Math.PI / 128, k = 4 * (y * n + x);
    const crease = sin(9 * u + 4 * v + 2 * sin(3 * v)) + 0.46 * sin(18 * u - 11 * v + 4 * sin(u));
    data[k] = 128 + 9 * sin(2 * u) + 8 * crease + 3 * sin(31 * u + v);
    data[k + 1] = 128 + 8 * sin(2 * v) + 6 * sin(12 * v - 3 * u + 4 * sin(u)) + 3 * crease;
    data[k + 2] = data[k + 3] = 255;
  }
  const normalMap = new THREE.DataTexture(data, n, n);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = map.anisotropy;
  normalMap.needsUpdate = true;
  return { map, normalMap };
}

// 金色の断熱材（カプトンの箔）の、細かなしわ。たるみの正弦波を強めると、規則的な斜めの筋が木目に見えるので、
// 不規則な小さな面（ボロノイの区画）ごとに向きを変え、それぞれが別の向きへ光を返すようにする。
// 区画は格子ごとに 2 点を置き、端でつながるように折り返して探す。
function foil() {
  // 傾きを強めると、黒い宇宙を映す面が増えて豹柄に見える。
  const n = 256, g = 20, cell = n / g, random = rng(91), pts = [];
  for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
    for (let k = 0; k < 2; k++) {
      pts.push({ x: (i + random()) * cell, y: (j + random()) * cell, i, j,
        nx: (random() - 0.5) * 0.36, ny: (random() - 0.5) * 0.36 });
    }
  }
  const at = (i, j) => ((j + g) % g) * g + ((i + g) % g);
  const data = new Uint8Array(n * n * 4), sin = Math.sin;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    let d1 = Infinity, d2 = Infinity, best = null;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const base = 2 * at(ci + di, cj + dj);
      for (let k = 0; k < 2; k++) {
        const p = pts[base + k];
        // 折り返した先の点は、格子の番号の差から位置をずらす。
        const px = p.x + (ci + di - p.i) * cell, py = p.y + (cj + dj - p.j) * cell;
        const d = (px - x) ** 2 + (py - y) ** 2;
        if (d < d1) { d2 = d1; d1 = d; best = p; } else if (d < d2) d2 = d;
      }
    }
    // 区画の境目（折り目）の近くは、向きを平らへ戻して稜線を細く見せる。
    const edge = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) / 1.5);
    const u = x * Math.PI / 128, v = y * Math.PI / 128, k = 4 * (y * n + x);
    data[k] = 128 + 127 * (best.nx * edge + 0.05 * sin(2 * u + v));
    data[k + 1] = 128 + 127 * (best.ny * edge + 0.05 * sin(2 * v - u));
    data[k + 2] = data[k + 3] = 255;
  }
  const normalMap = new THREE.DataTexture(data, n, n);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;
  return normalMap;
}

// 左半分は表のセル、右半分は裏の基板。
function cells(kind) {
  const roll = kind === 'rosa', ru = kind === 'ru', random = rng(47);
  return canvasTexture(512, 512, c => {
    rect(c, roll ? '#bdbebc' : ru ? '#c6af7d' : '#ba6c26', 256, 0, 256, 512);
    rect(c, roll ? '#272e39' : '#495b7b', 0, 0, 256, 512);
    const w = roll ? 8 : 16, h = roll ? 16 : 32;
    for (let y = 0; y < 512; y += h) {
      const strip = random() * 8;
      for (let x = 0; x < 256; x += w) {
        const a = Math.floor(strip + random() * 11);
        const rgb = roll ? [6 + a / 3, 10 + a / 3, 19 + a] : [12 + a, 31 + a, (ru ? 79 : 72) + 2 * a];
        rect(c, 'rgb(' + rgb.join(',') + ')', x + 0.5, y + 0.6, w - 1, h - 1.2);
        rect(c, 'rgba(212,221,229,0.16)', x + w / 2, y + 1, 0.7, h - 2);
      }
    }
    for (let x = 256; x < 512; x += 16) rect(c, 'rgba(64,44,23,0.4)', x, 0, 1, 512);
    for (let y = 0; y < 512; y += 64) {
      rect(c, 'rgba(25,20,14,0.27)', 0, y, 512, 2);
      rect(c, 'rgba(250,235,209,0.24)', 0, y + 2, 512, 1);
      for (const x of [5, 245, 261, 501]) rect(c, '#aaaba6', x, y + 6, 5, 13);
    }
  });
}

export function outerMaterials() {
  // 数値は順に地球の映り込み、直射の照り返し、その上限。材質の違いを出すための近似。
  const std = (o, earth, sun, peak, glass = false) => outerReflection(
    new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true, ...o }), earth, sun, peak, glass);
  const cloth = insulation();
  // セルの面のつやはゆっくり変える。裏の基板にはガラスのような強い反射を出さない。
  const sheen = canvasTexture(64, 128, c => {
    rect(c, '#00d300', 0, 0, 64, 128);
    for (let y = 0; y < 128; y++) {
      const g = Math.round(85 + 3 * Math.sin(y * Math.PI / 64) + 2 * Math.sin(y * Math.PI / 16));
      rect(c, 'rgb(0,' + g + ',0)', 0, y, 32, 1);
    }
  }, { srgb: false });
  const solar = kind => {
    const roll = kind === 'rosa';
    return std({ map: cells(kind), roughnessMap: sheen, roughness: roll ? 0.82 : 1 }, 1.22, roll ? 0.52 : 0.74, roll ? 0.078 : 0.14, true);
  };
  const radiator = canvasTexture(256, 256, c => {
    rect(c, '#e5e6e3', 0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      rect(c, '#c0c6c6', 0, y, 256, 2);
      rect(c, '#fafaf7', 0, y + 2, 256, 2);
    }
    for (const x of [0, 243]) {
      rect(c, '#c5cacb', x, 0, 13, 256);
      rect(c, '#949ea2', x + (x ? 6 : 0), 0, 7, 256);
      rect(c, '#616d77', x + (x ? 10 : 0), 0, 3, 256);
    }
    for (const y of [6, 240]) {
      rect(c, '#797f82', 0, y, 256, 11);
      rect(c, '#fbfbfa', 0, y + 2, 256, 6);
      for (const x of [12, 215]) rect(c, '#585e63', x, y - 5, 29, 20);
    }
  });
  const channels = canvasTexture(256, 256, c => {
    rect(c, '#80ae00', 0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      rect(c, '#549900', 0, y, 256, 2);
      rect(c, '#9c9d00', 0, y + 2, 256, 2);
    }
    for (const x of [0, 249]) rect(c, '#388a00', x, 0, 7, 256);
  }, { srgb: false });
  return {
    white: std({ ...cloth, roughness: 0.90 }, 0.12, 0.46, 0.2),
    // 外板は両面で影を落とす。反対側の壁だけだと、結合部の口から光が中へ素通りする。
    panel: std({ ...shields(), metalness: 0.18, shadowSide: THREE.DoubleSide }, 1.26, 0.91, 0.86),
    russian: std({ ...cloth, color: 0xf2eee0, roughness: 0.94, normalScale: new THREE.Vector2(1.45, 1.45) }, 0.08, 0.35, 0.16),
    fabric: std({ ...cloth, roughness: 0.97 }, 0.08, 0.3, 0.16),
    truss: std({ color: 0xc7ccd1, roughness: 0.36, metalness: 0.51 }, 1.28, 0.94, 1.18),
    detail: std({ roughness: 0.37, metalness: 0.43 }, 1.14, 0.86, 0.75),
    plain: std({ color: 0xcfcfca }, 0.38, 0.75, 0.4),
    arm: std({ color: 0xe3e4e2, roughness: 0.38, metalness: 0.17 }, 1.14, 0.9, 0.96),
    box: std(lid(), 0.52, 0.88, 0.64),
    dark: std({ color: 0x30343a, roughness: 0.39, metalness: 0.17 }, 1.45, 1, 0.72),
    glass: std({ color: 0x05070c, roughness: 0.18 }, 1.28, 1, 1.2, true),
    gold: std({ map: cloth.map, normalMap: foil(), color: 0xe2b361, normalScale: new THREE.Vector2(1, 1), roughness: 0.31, metalness: 0.66 }, 1.22, 1, 1.65),
    solar: solar('us'), rosa: solar('rosa'), solarRu: solar('ru'),
    radiator: std({ map: radiator, roughnessMap: channels, roughness: 1, side: THREE.DoubleSide }, 0.38, 0.72, 0.32),
  };
}
