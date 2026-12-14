// 主照明を消した船内。光源の数と位置、機器ごとの色は写真の印象からの推定。
// 表示灯だけを一度に描き、周囲に落ちる光は組み立てる時に面と頂点へ焼く。
import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from '../render/engine.js';
import { canvasTexture, rng } from './kit.js';

const green = [0.14, 1, 0.21], lime = [0.52, 1, 0.08], blue = [0.09, 0.46, 1];
const amber = [1, 0.66, 0.06], white = [1, 0.92, 0.77], red = [1, 0.09, 0.025];

// 表示灯の発光面と近くに見えるにじみ。細長い目印は同じ絵の中で角を残す。
function indicators(pos, uv, colors, indices) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('signal', new THREE.Float32BufferAttribute(colors, 4));
  g.setIndex(indices);
  return new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    extensions: { derivatives: true },
    vertexShader: `
      ${LOGDEPTH_VERT_PARS}
      attribute vec4 signal;
      varying vec4 vSignal;
      varying vec2 vUV;
      void main() {
        vSignal = signal;
        vUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: `
      ${LOGDEPTH_FRAG_PARS}
      varying vec4 vSignal;
      varying vec2 vUV;
      void main() {
        ${LOGDEPTH_FRAG}
        vec2 p = abs(vUV);
        float r = length(p);
        // 遠くや斜めから見た時は光点の縁を画素の幅でぼかす。
        vec2 pixel = fwidth(vUV);
        float blur = clamp(0.42 * max(pixel.x, pixel.y), 0.09, 0.72);
        float core = (1.0 - smoothstep(0.26 - blur, 0.26 + blur, r)) * min(1.0, 0.35 / blur);
        float halo = max(0.0, 1.0 - r);
        float tab = 1.0 - smoothstep(0.29, 0.36, max(p.x, p.y));
        gl_FragColor = vec4(vSignal.rgb * mix(core + 0.10 * halo * halo, tab, vSignal.a), 1.0);
      }
    `,
  }));
}

export function cabinNight(layout) {
  const rand = rng(5831), pos = [], uv = [], colors = [], indices = [];
  const local = [], cells = new Map();
  // 1 m ごとの区画に届く光だけを登録する。多数のケーブルの頂点で全表示灯を探さずに済む。
  const key = (x, y, z) => x + 64 * (y + 32 * z);
  function source(p, rgb, power, radius, falloff, small = false, front = null) {
    const s = { p, rgb, power, radius, inv: 1 / (radius * radius), falloff, small, front };
    if (small) local.push(s);
    // 画面は机の周囲だけを照らすが、床や手すりにはもう少し遠くまで映る。
    const reach = front ? 2.5 : radius;
    for (let z = Math.floor(p.z - reach); z <= p.z + reach; z++) {
      for (let y = Math.floor(p.y - reach); y <= p.y + reach; y++) {
        for (let x = Math.floor(p.x - reach); x <= p.x + reach; x++) {
          const k = key(x, y, z);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(s);
        }
      }
    }
  }

  // 周囲で散った光。ハーモニーの奥には弱い暖色、ユニティには緑、実験棟には
  // 機器の並びに沿って異なる色の光が残る。距離は機体の座標で測る。
  const { unityX: u, harmonyX: h, axisY: y } = layout;
  const pool = (x, dy, z, rgb, power, radius, falloff = 0.32) =>
    source(new THREE.Vector3(x, y + dy, z), rgb, power, radius, falloff);
  pool(u + 0.84, 0.65, -0.67, [0.31, 1, 0.55], 0.88, 3.15, 0.77);
  pool(u + 0.48, 0.55, -4.18, blue, 0.34, 3.1);
  pool(u - 0.66, 0.18, layout.node3Z - 0.3, [0.34, 0.8, 0.63], 0.20, 2.6);
  pool(-1.36, 0.6, 0.71, green, 0.38, 2.7);
  pool(0.56, 0.37, -0.68, blue, 0.4, 3.1);
  pool(3.68, 0.65, 0.61, [0.36, 0.92, 0.64], 0.32, 2.9);
  // 暖色は奥のハッチの左上に残る作業灯の光。手前の個室側は機器の青緑だけが回る。
  pool(h - 2.2, -0.27, 0.68, [0.13, 0.75, 0.89], 0.23, 2.6);
  pool(h + 0.7, 0.72, -0.61, [1, 0.72, 0.47], 1.48, 2.68, 0.87);
  pool(h - 0.58, 0.32, -4.36, [0.12, 0.76, 1], 0.42, 3.3);
  pool(h + 0.69, 0.51, -8.42, green, 0.34, 3.4);
  pool(h - 0.49, -0.22, -12.24, blue, 0.28, 2.6);
  pool(h + 0.69, 0.57, 4.42, green, 0.43, 3.2);
  pool(h - 0.63, 0.43, 7.56, blue, 0.35, 2.7);

  function spot(p, ex, ey, rgb, power, w, h, tab = 0) {
    const i = pos.length / 3;
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      pos.push(p.x + a * w * ex.x + b * h * ey.x, p.y + a * w * ex.y + b * h * ey.y, p.z + a * w * ex.z + b * h * ey.z);
      colors.push(rgb[0] * power, rgb[1] * power, rgb[2] * power, tab);
      uv.push(a, b);
    }
    indices.push(i, i + 2, i + 3, i, i + 3, i + 1);
  }

  function mark(p, ex, ey) {
    spot(p, ex, ey, green, 0.076, 0.064, 0.015, 1);
  }
  function cluster(p, ex, ey, n, pitch, cool = false) {
    const t = rand(), rgb = t < (cool ? 0.27 : 0.06) ? blue : t < 0.72 ? green : t < 0.94 ? lime : white;
    for (let i = 0; i < n; i++) {
      const r = rand(), color = r < 0.009 ? red : r < 0.09 ? amber : r < 0.14 ? lime : rgb;
      const q = p.clone().addScaledVector(ex, (i - (n - 1) / 2) * pitch);
      const size = 0.012 + 0.005 * rand();
      spot(q, ex, ey, color, 0.57 + 0.64 * rand(), size, size);
    }
    source(p, rgb, 0.28 + 0.078 * n, 0.37, 78, true);
  }
  function equipment(p, ex, ey, cool) {
    if (rand() < 0.79) cluster(p, ex, ey, 1 + Math.floor(rand() * 5), 0.019, cool);
  }
  function screen(p, ex, ey, w, kind, lab = false) {
    const front = new THREE.Vector3().crossVectors(ex, ey);
    const power = (kind === 0 ? 5.6 : 3.5) * w;
    source(p.clone().addScaledVector(front, 0.065), kind === 1 ? [0.61, 0.79, 1] : white,
      lab ? power * 1.28 : power, 1.1, lab ? 14 : 19, true, front);
    // 机や金具で散って背後のラックに戻る光。画面の近くだけに残す。
    if (lab) source(p, white, 0.19 * power, 0.78, 8, true);
  }

  // 広い板には頂点の間にも光が落ちる。点灯時と同じ配置を縦横 1/4 に縮め、
  // 画面と表示灯から届く分だけを別の絵にする。暗い部分の階調を優先する。
  function spill(panels, map) {
    const { width, height } = map.image;
    const d = new THREE.Vector3();
    const t = canvasTexture(width / 4, Math.ceil(height / 4), (c, w, h) => {
      c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
      c.scale(w / width, h / height);
      c.globalCompositeOperation = 'lighter';
      for (const p of panels) {
        c.save();
        c.beginPath(); c.rect(p.x - 3, p.y - 3, p.nx + 6, p.ny + 6); c.clip();
        c.translate(p.x + p.nx / 2, p.y + p.ny / 2);
        c.scale(p.nx / p.w, -p.ny / p.h);
        for (const s of local) {
          d.subVectors(s.p, p.o);
          const z = Math.abs(d.dot(p.normal)), x = d.dot(p.ex), y = d.dot(p.ey);
          if (z >= s.radius || Math.abs(x) > p.w / 2 + s.radius || Math.abs(y) > p.h / 2 + s.radius) continue;
          if (s.front && d.dot(p.normal) * s.front.dot(p.normal) > 0.09) continue;
          const r = s.radius, gradient = c.createRadialGradient(x, y, 0, x, y, r);
          const rgb = s.rgb.map(a => Math.round(a * 255)).join(',');
          for (const a of [0, 0.12, 0.26, 0.5, 0.78, 1]) {
            const d2 = z * z + a * a * r * r;
            const f = Math.max(0, 1 - d2 * s.inv);
            gradient.addColorStop(a, 'rgba(' + rgb + ',' + 0.52 * s.power * f * f / (1 + d2 * s.falloff) + ')');
          }
          c.fillStyle = gradient; c.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
        c.restore();
      }
    }, { srgb: false, repeat: false });
    t.anisotropy = 2;
    return t;
  }

  // 点灯時の陰を薄く残し、消灯時の照度と、最も強い照り返しの方向を加える。
  function shade(g, b, mapped) {
    const night = new Float32Array(b.p.length / 3 * 4), direction = new Float32Array(b.p.length);
    for (let i = 0; i < b.p.length; i += 3) {
      const x = b.p[i], y = b.p[i + 1], z = b.p[i + 2];
      const list = cells.get(key(Math.floor(x), Math.floor(y), Math.floor(z)));
      let r = 0.052, green = 0.079, blue = 0.091, peak = 0, reflection = 0;
      direction[i + 1] = 1;
      if (list) for (const s of list) {
        if (mapped && s.small && !s.front) continue;
        const a = s.p.x - x, d = s.p.y - y, c = s.p.z - z;
        const d2 = a * a + d * d + c * c, f = 1 - d2 * s.inv;
        if (s.front) {
          if (d2 >= 6.25 || a * s.front.x + d * s.front.y + c * s.front.z > 0.09) continue;
        } else if (f <= 0) continue;
        const weight = s.power * f * f / (1 + d2 * s.falloff);
        const specular = s.front ? 0.56 * s.power * (1 - d2 / 6.25) ** 2 : weight;
        const inv = 1 / Math.sqrt(d2 + 0.001);
        if (specular > peak && (!s.small || s.front)) {
          peak = specular;
          reflection = s.front ? specular : 0;
          direction[i] = a * inv; direction[i + 1] = d * inv; direction[i + 2] = c * inv;
        }
        if (f <= 0 || (mapped && s.small)) continue;
        const dot = (a * b.n[i] + d * b.n[i + 1] + c * b.n[i + 2]) * inv;
        const k = weight * (0.33 + 0.67 * Math.max(0, dot));
        r += k * s.rgb[0]; green += k * s.rgb[1]; blue += k * s.rgb[2];
      }
      const j = i / 3 * 4;
      night[j] = r; night[j + 1] = green; night[j + 2] = blue; night[j + 3] = reflection;
    }
    g.setAttribute('nightLight', new THREE.BufferAttribute(night, 4));
    g.setAttribute('nightDir', new THREE.BufferAttribute(direction, 3));
  }
  function mesh() {
    const lights = indicators(pos, uv, colors, indices);
    cells.clear();
    local.length = pos.length = uv.length = colors.length = indices.length = 0;
    return lights;
  }
  return { mark, cluster, equipment, screen, spill, shade, mesh };
}
