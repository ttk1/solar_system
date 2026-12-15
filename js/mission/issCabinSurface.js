// ISS の船内の表面。寸法・使い込みの程度・細かな留め具の位置は写真の印象からの推定。
import * as THREE from '../../vendor/three/three.module.js';
import { canvasTexture, mottle, rng } from './kit.js';

// 船内の映り込み。天井の灯具と、その両側の暗い溝を分け、金属の上に細い帯を返す。
let environment, grain, keys;
export function cabinReflection() {
  environment ??= canvasTexture(256, 128, (c, w, h) => {
    c.fillStyle = '#858990'; c.fillRect(0, 0, w, h);
    const r = rng(237);
    for (let x = 0; x < w; x += 16) {
      c.fillStyle = r() < 0.4 ? '#666970' : '#d8d6cb'; c.fillRect(x, 33, 15, 58);
      c.fillStyle = '#323842'; c.fillRect(x + 1, 45 + r() * 26, 12, 14);
    }
    c.fillStyle = '#252a33'; c.fillRect(0, 14, w, 19); c.fillRect(0, 91, w, 6);
    c.fillStyle = '#ffffff';
    for (let x = 0; x < w; x += 32) c.fillRect(x + 2, 19, 26, 8);
  });
  environment.mapping = THREE.EquirectangularReflectionMapping;
  return { envMap: environment, envMapIntensity: 0.82, onBeforeCompile: stationReflection };
}

// Three.js の環境の参照方向（世界の軸）を、機体の軸へ戻す。モデル行列の左上は回転だけ。
// 近景と同じく、行列は Three.js が渡すので、視点を動かすたびに画像を作り直す必要は無い。
// 置き換え先は同梱の版のチャンクの文字列そのもの。版を上げて見つからなくなったら、黙って効かなくなるので、コンソールにエラーを出す（e2e が拾う）。
const ENV_DIRS = ['worldNormal', 'reflectVec', 'retroVec'];
function stationReflection(shader) {
  let chunk = THREE.ShaderChunk.envmap_physical_pars_fragment;
  for (const v of ENV_DIRS) {
    const from = `envMapRotation * ${v},`;
    if (!chunk.includes(from)) console.error(`issCabinSurface: 環境マップのチャンクに「${from}」が無い（Three.js の版で変わった）`);
    chunk = chunk.replace(from, `envMapRotation * ( ${v} * mat3( modelMatrix ) ),`);
  }
  shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', 'uniform mat4 modelMatrix;\n' + chunk);
}

// 赤に細かい凹凸、緑に粗さ。織物は縦横交互に糸が浮き、金具には磨いた筋が残る。
export function surfaceGrain(cloth) {
  if (!cloth && grain) return grain;
  const r = rng(cloth ? 763 : 205);
  const t = canvasTexture(256, 256, (c, w, h) => {
    const img = c.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const line = r() - 0.5;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, v = r() - 0.5;
        const thread = ((x ^ y) & 2 ? x : y) & 1;
        img.data[i] = 128 + v * 52 + (cloth ? 68 * thread : 32 * line);
        img.data[i + 1] = cloth ? 228 + v * 48 : 188 + v * 86 + line * 42;
        img.data[i + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    if (!cloth) mottle(c, w, h, r, 45, q => [128, 50 + q() * 190, 0], 0.55, 5, 42);
  }, { srgb: false });
  t.anisotropy = 2;
  if (!cloth) grain = t;
  return t;
}

// たるみは布の色に描き込まず、縫い目から寄る短いひだと緩い波の傾きを法線にする。
// 同じ布を繰り返してもつながるよう、高さの差は反対の端まで回り込んで取る。
export function clothNormal() {
  const n = 256, r = rng(762), height = new Float32Array(n * n);
  const texels = new Uint8Array(n * n * 4);
  const index = (x, y) => ((y + n) % n) * n + (x + n) % n;
  const wave = t => Math.sin(t * 2 * Math.PI / n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    height[index(x, y)] = 1.6 * wave(x + 2 * y) + 0.7 * wave(3 * x - y) + 0.035 * (r() - 0.5);
  }
  for (let i = 0; i < 36; i++) {
    const along = r() * n, slope = r() - 0.5, length = 25 + 58 * r(), width = 3 + 7 * r();
    for (let j = 0; j < length; j++) {
      const t = j / length, center = along + j * slope, radius = width * (1 - 0.55 * t);
      const depth = 1.7 * Math.sin(Math.PI * t) * (1 - t);
      for (let k = Math.ceil(center - radius); k < center + radius; k++) {
        const u = (k - center) / radius, a = i % 4 < 2 ? j : n - 1 - j;
        height[i % 2 ? index(k, a) : index(a, k)] -= depth * (1 - u * u) * (1 - u * u);
      }
    }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = (height[index(x - 1, y)] - height[index(x + 1, y)]) / 2;
    const b = (height[index(x, y - 1)] - height[index(x, y + 1)]) / 2;
    const i = index(x, y) * 4, scale = 127 / Math.sqrt(1 + a * a + b * b);
    texels[i] = 128 + a * scale; texels[i + 1] = 128 + b * scale;
    texels[i + 2] = 128 + scale; texels[i + 3] = 255;
  }
  const map = new THREE.DataTexture(texels, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function seam(c, x, y, w, h, rad) {
  c.save();
  c.beginPath(); c.roundRect(x, y, w, h, rad);
  for (const [color, line] of [['#60584c4a', 9], ['#fffef6aa', 6], ['#706552aa', 2]]) {
    c.strokeStyle = color; c.lineWidth = line; c.stroke();
  }
  c.strokeStyle = '#776d5b9c'; c.lineWidth = 1.4;
  c.setLineDash([4, 3]);
  c.beginPath(); c.roundRect(x + 7, y + 7, w - 14, h - 14, rad); c.stroke();
  c.restore();
}

// 織りの明暗は色の絵に重ねておく。離れるとミップで平均され、糸のちらつきが残らない。
export function threads(c, w, h, brown = false) {
  c.save();
  c.fillStyle = '#433b3410';
  for (let x = 0; x < w; x += 3) c.fillRect(x, 0, 1, h);
  c.fillStyle = brown ? '#d6af8015' : '#fffef820';
  for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
  c.restore();
}

export function bagTexture() {
  // 左半分がふた、右半分が側面。縁の玉ぶち、ファスナー、縫いつけた持ち手と荷札。
  return canvasTexture(1024, 512, c => {
    const r = rng(949);
    for (let i = 0; i < 2; i++) {
      c.save(); c.translate(i * 512, 0);
      c.fillStyle = '#e4e1d6'; c.fillRect(0, 0, 512, 512);
      // 縁取りを何重にも描くと、硬い箱のふたに見える。ふたは縁の玉ぶちだけ、側面は口のファスナーだけにする
      if (!i) seam(c, 11, 11, 490, 490, 40);
      else {
        c.strokeStyle = '#8a8475'; c.lineWidth = 5;
        c.beginPath(); c.roundRect(34, 34, 444, 444, 30); c.stroke();
        c.strokeStyle = '#d3cebf'; c.lineWidth = 3; c.setLineDash([2, 2]); c.stroke();
        c.setLineDash([]);
      }
      // 使い込んだ布の、ゆるい色むらと折りじわ
      for (let j = 0; j < 46; j++) {
        const x = r() * 512, y = r() * 512, q = r() * Math.PI, l = 26 + r() * 74, dark = r() < 0.55;
        c.strokeStyle = dark ? '#6d665510' : '#fffef81c'; c.lineWidth = 5 + r() * 15; c.lineCap = 'round';
        c.beginPath(); c.moveTo(x, y);
        c.quadraticCurveTo(x + Math.cos(q) * l / 2 + r() * 20 - 10, y + Math.sin(q) * l / 2 + r() * 20 - 10, x + Math.cos(q) * l, y + Math.sin(q) * l);
        c.stroke();
      }
      c.lineCap = 'butt';
      threads(c, 512, 512);
      for (const y of [92, 384]) {
        const x = i ? 145 : 77, w = i ? 222 : 116;
        c.fillStyle = '#635a4a80'; c.fillRect(x, y + 5, w, 32);
        c.fillStyle = '#f7f6ed'; c.fillRect(x, y, w, 31);
        for (const a of [x, x + w - 30]) {
          c.strokeStyle = '#938e7c'; c.lineWidth = 1.5;
          c.strokeRect(a, y, 30, 31); c.beginPath();
          c.moveTo(a, y); c.lineTo(a + 30, y + 31); c.moveTo(a + 30, y); c.lineTo(a, y + 31); c.stroke();
        }
      }
      if (!i) {
        // 締め帯の両わきの影
        const g = c.createLinearGradient(208, 0, 304, 0);
        g.addColorStop(0, '#37362c00'); g.addColorStop(0.5, '#37362ca8'); g.addColorStop(1, '#37362c00');
        c.fillStyle = g; c.fillRect(208, 0, 96, 512);
        c.fillStyle = '#b3afa1'; c.fillRect(302, 115, 137, 94);
        c.fillStyle = '#fffef7'; c.fillRect(305, 117, 131, 88);
        c.fillStyle = '#373838';
        for (let x = 315; x < 421; x += 3 + r() * 4) c.fillRect(x, 129, 1 + r() * 3, 29);
        for (let j = 0; j < 3; j++) c.fillRect(315, 165 + j * 10, 40 + r() * 62, 3);
      }
      c.restore();
    }
  }, { repeat: false });
}

// 角にだけ分割を寄せた箱。丸みの中心から表面までの向きを法線にし、平らな面と角をつなぐ。
export function softBox(w, h, d, radius) {
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const { position: p, normal, uv } = g.attributes;
  const r = Math.min(radius, w * 0.45, h * 0.45, d * 0.45);
  const edge = (a, size) => Math.abs(a) < size * 0.05 ? 0 :
    Math.sign(a) * (size / 2 - (Math.abs(a) < size * 0.45 ? r : 0));
  const delta = (a, size) => Math.sign(a) * Math.max(0, Math.abs(a) - size / 2 + r);
  const out = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = edge(p.getX(i), w), y = edge(p.getY(i), h), z = edge(p.getZ(i), d);
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    out.set(delta(x, w), delta(y, h), delta(z, d));
    const len = out.length();
    if (len > 0) out.divideScalar(len);
    else out.fromBufferAttribute(normal, i);
    p.setXYZ(i, x + out.x * (r - len), y + out.y * (r - len), z + out.z * (r - len));
    normal.setXYZ(i, out.x, out.y, out.z);
    // 角だけに縫い目が集まらないよう、丸める前の各面の向きと寸法で展開する。
    uv.setXY(i, 0.5 + (nx ? -nx * z / d : (nz || 1) * x / w), 0.5 + (ny ? -ny * z / d : y / h));
  }
  return g;
}

const STRAP_HALF = 0.022;            // 荷袋の締め帯の半分の幅 ＋ 余裕 [m]
/**
 * 布の荷袋。中央（x = 0）を締め帯が絞り、その両わきが中身でふくらむ。底（z = −d/2）は壁に付くので平ら。
 * 角の丸みは radius、ふくらみの偏りと布のたるみは r（乱数）で袋ごとに変える。締め帯の通る x = 0 の断面は変えない
 */
export function stowBag(w, h, d, radius, r) {
  const g = new THREE.BoxGeometry(w, h, d, 14, 12, 4);
  const { position: p, normal, uv } = g.attributes;
  const lean = [r() - 0.5, r() - 0.5], full = [0.75 + 0.5 * r(), 0.75 + 0.5 * r()];      // 傾き、左右の詰まり具合
  const wave = Array.from({ length: 4 }, () => [(r() - 0.5) * 14, (r() - 0.5) * 14, (r() - 0.5) * 10, r() * 6.28]);
  // 分割を縁へ寄せ、丸みに頂点を使う
  const spread = t => Math.sign(t) * (1 - Math.max(0, 1 - Math.abs(t)) ** 1.5);
  const out = new THREE.Vector3(), core = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    // 中央の隣の列は、締め帯（幅 38 mm）のすぐ外に置く（布のふくらみが、帯に食い込まないように）
    const column = Math.round(p.getX(i) / w * 14);
    const X = Math.abs(column) === 1 ? column * 2 * STRAP_HALF / w : spread(2 * p.getX(i) / w), Y = spread(2 * p.getY(i) / h), Z = spread(2 * p.getZ(i) / d);
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);
    uv.setXY(i, (0.5 + (nx ? -nx * Z / 2 : (nz || 1) * X / 2) + (nz > 0 ? 0 : 1)) * 0.5, 0.5 + (ny ? -ny * Z / 2 : Y / 2));
    const x = X * w / 2, y = Y * h / 2, z = Z * d / 2;
    core.set(Math.sign(X) * Math.min(Math.abs(x), w / 2 - radius), Math.sign(Y) * Math.min(Math.abs(y), h / 2 - radius), Math.sign(Z) * Math.min(Math.abs(z), d / 2 - radius));
    out.set(x, y, z).sub(core);
    if (out.lengthSq() > 1e-12) out.normalize(); else out.set(nx, ny, nz);
    core.addScaledVector(out, radius);
    const loose = 1 - Math.exp(-((Math.max(0, Math.abs(x) - STRAP_HALF) / 0.05) ** 2));         // 締め帯から離れるほど、布が自由にふくらむ
    const lobe = Math.sin(Math.PI * Math.min(1, Math.abs(X))) ** 0.7 * full[X < 0 ? 0 : 1], up = (Z + 1) / 2;
    const bow = a => Math.sqrt(Math.max(0, 1 - a * a));
    let sag = 0;
    for (const [a, b, c, q] of wave) sag += Math.sin(a * x + b * y + c * z + q);
    core.z += nz > 0 ? loose * d * (0.15 * lobe * bow(Y) + 0.07 * lean[0] * X + 0.05 * lean[1] * Y) : 0;
    if (ny) core.y += ny * loose * 0.05 * h * lobe * bow(Z);
    if (nx) core.x += nx * 0.045 * w * bow(Y) * bow(Z);
    core.addScaledVector(out, loose * up * sag * 0.0035);
    if (nz <= 0 && core.z < -d / 2) core.z = -d / 2;
    p.setXYZ(i, core.x, core.y, core.z);
  }
  weldEdges(g);
  return g;
}

/** 箱の 6 面の境で、同じ点のはずの頂点の位置と法線をそろえる（面ごとに別の頂点を持つので、そのままだと縁が割れて見える） */
function weldEdges(g) {
  const p = g.attributes.position, n = g.attributes.normal, seen = new Map();
  const box = new THREE.BoxGeometry(2, 2, 2, g.parameters.widthSegments, g.parameters.heightSegments, g.parameters.depthSegments).attributes.position;
  for (let i = 0; i < p.count; i++) {
    const key = [box.getX(i), box.getY(i), box.getZ(i)].map(v => Math.round(v * 1e4)).join();
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(i);
  }
  const each = (attribute, f) => {
    const v = new THREE.Vector3(), s = new THREE.Vector3();
    for (const same of seen.values()) {
      if (same.length < 2) continue;
      s.set(0, 0, 0);
      for (const i of same) s.add(v.fromBufferAttribute(attribute, i));
      f(s, same.length);
      for (const i of same) attribute.setXYZ(i, s.x, s.y, s.z);
    }
  };
  each(p, (s, k) => s.divideScalar(k));
  g.computeVertexNormals();
  each(n, s => s.normalize());
}

export function keyboardTexture() {
  return keys ??= canvasTexture(384, 192, c => {
    c.fillStyle = '#303239'; c.fillRect(0, 0, 384, 192);
    c.fillStyle = '#111217'; c.fillRect(6, 4, 372, 124);
    for (let j = 0; j < 6; j++) for (let i = 0; i < 15; i++) {
      if (j === 5 && i > 3 && i < 10) continue;
      const x = 11 + i * 24, y = 7 + j * 20, w = j === 5 && i === 3 ? 141 : 21;
      c.fillStyle = '#454950'; c.fillRect(x, y, w, 16);
      c.fillStyle = '#85898d'; c.fillRect(x, y, w, 2);
      c.fillStyle = '#babec1'; c.fillRect(x + 4, y + 6, 5, 2);
    }
    c.strokeStyle = '#14161a'; c.lineWidth = 3; c.strokeRect(133, 136, 112, 51);
    c.fillStyle = '#ba4238'; c.fillRect(172, 72, 7, 7);
  }, { repeat: false });
}
