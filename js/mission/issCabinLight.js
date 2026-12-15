// ISS の船内専用。動かない面の照り返しと遮蔽を、組み立て時にまとめて描く。
// 布や金具の模様は繰り返しても、光は場所ごとに変わるよう、別の UV を使う。
import * as THREE from '../../vendor/three/three.module.js';
import { canvasTexture } from './kit.js';
import { discReflection } from './issReflection.js';
import { cabinNight } from './issCabinNight.js';

// 高さ地図による法線の補正（同梱の版のチャンクの式を置き換える）。面を真横から見て微分がつぶれた時は元の法線を使う。
// 置き換え先が見つからない時は（Three.js の版で式が変わった）、黙って効かなくならないよう、コンソールにエラーを出す（e2e が拾う）。
const BUMP_RETURN = 'return normalize( abs( fDet ) * surf_norm - vGrad );';
if (!THREE.ShaderChunk.bumpmap_pars_fragment.includes(BUMP_RETURN)) console.error('issCabinLight: 高さ地図のチャンクに置き換え先の式が無い（Three.js の版で変わった）');
const safeBump = THREE.ShaderChunk.bumpmap_pars_fragment.replace(
  BUMP_RETURN, `
    vec3 slope = abs( fDet ) * surf_norm - vGrad;
    float len2 = dot(slope, slope);
    return len2 > 1e-30 ? slope * inversesqrt(max(len2, 1e-30)) : surf_norm;
  `);

// 入り口からの距離と面の向きで、地球照が届く範囲を絞る。天井の灯具は帯の集まりを
// 一つの広い光源で近似する。金具にはさらに周囲のラックや溝の映り込みが重なる。
const finish = `
  float off = 1.0 - cabinPower;
  vec3 night = vNightLight.rgb;
  #ifdef USE_LIGHTMAP
    if (cabinPower < 1.0) {
      // 消灯中は光の絵の暗い部分だけを根元の陰として使い、灯具の光だまりは残さない。
      night += 1.9 * texture2D(cabinSpill, vLightMapUv).rgb;
      night *= 0.47 + 0.53 * smoothstep(0.0, 0.23, lightMapTexel.g);
    }
    // 光の絵を使う面の頂点色は 1/4。消灯時の照度も同じだけ補う。
    float gain = 4.0;
  #else
    float gain = 1.0;
  #endif
  vec3 port = vec3(0.29, 0.57, 1.0) * vCabinLight.w;
  irradiance += port + off * (gain * night + (gain - 1.0) * port);
  #include <lights_fragment_end>
  #ifdef ISS_CABIN_METAL
    // 平行光の鋭い反射だけを圧縮する。色の比を保ち、弱い反射はそのまま残す。
    vec3 glint = reflectedLight.directSpecular;
    float peak = max(glint.r, max(glint.g, glint.b));
    reflectedLight.directSpecular = glint / (1.0 + 3.0 * max(0.0, peak - 0.08));
  #endif
  float lampGloss = 1.0 - smoothstep(0.64, 0.95, material.roughness);
  // 天井の帯と画面・隣室の光は一度の反射計算で切り替える。
  vec3 screen = vec3(0.38, 0.35, 0.31) * vNightLight.a;
  vec3 radianceLocal = mix(0.65 * night + 0.28 * port + screen, vec3(0.97, 0.96, 0.90), cabinPower);
  reflectedLight.indirectSpecular += lampGloss * issDiscReflection(
    vCabinLight.xyz, 0.84 + 0.13 * off, radianceLocal,
    geometryNormal, geometryViewDir, material.specularColorBlended, material.roughness * (1.0 - 0.29 * off));
`;

export function cabinLight(axisY, eye, layout) {
  const panels = [], shadows = [], lamps = [];
  const night = cabinNight(layout);
  const earth = { value: 0 }, power = { value: 1 }, spill = { value: null };
  const fixtures = [], materials = [];
  function reflect(mat) {
    const base = mat.onBeforeCompile;
    if (mat.lightMap || mat.envMap) materials.push([mat, mat.lightMapIntensity, mat.envMapIntensity]);
    if (mat.metalness > 0) mat.defines.ISS_CABIN_METAL = 1;
    mat.customProgramCacheKey = () => 'iss-cabin-2-' + !!mat.envMap + '-' + !!mat.bumpMap;
    mat.onBeforeCompile = shader => {
      base.call(mat, shader);
      shader.uniforms.cabinEarth = earth;
      shader.uniforms.cabinPower = power;
      if (mat.lightMap) shader.uniforms.cabinSpill = spill;
      shader.vertexShader = `
        attribute float cabinReach;
        attribute vec4 nightLight;
        attribute vec3 nightDir;
        uniform float cabinEarth, cabinPower;
        varying vec4 vCabinLight;
        varying vec4 vNightLight;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vCabinLight = vec4(mix(normalMatrix * nightDir, normalMatrix[1], cabinPower), cabinEarth * cabinReach);
        vNightLight = nightLight;
      `);
      if (mat.bumpMap) shader.fragmentShader = shader.fragmentShader.replace('#include <bumpmap_pars_fragment>', safeBump);
      shader.fragmentShader = `
        varying vec4 vCabinLight;
        varying vec4 vNightLight;
        uniform float cabinPower;
        #ifdef USE_LIGHTMAP
          uniform sampler2D cabinSpill;
        #endif
      ` + discReflection +
        shader.fragmentShader.replace('#include <lights_fragment_end>', finish);
      // 乳白のカバーは消灯すると周囲の光を受ける板になる。点灯時の色は灯具の絵から取る。
      if (mat.defines.ISS_LAMP) shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_fragment>', 'vec3 litCover = diffuseColor.rgb * vec3(3.4, 3.3, 3.12);\n#include <color_fragment>')
        .replace('#include <opaque_fragment>', 'outgoingLight = mix(0.42 * outgoingLight, litCover, cabinPower);\n#include <opaque_fragment>');
    };
  }
  const width = 1536, density = 42, pad = 4;
  // 壁の明るさの上下の勾配を測る「上」: 軸の上の点と天井の向き。軸が天頂を向くモジュールを作る間だけ替える
  let upBase = new THREE.Vector3(0, axisY, 0), upDir = new THREE.Vector3(0, 1, 0);
  function setUp(base = new THREE.Vector3(0, axisY, 0), dir = new THREE.Vector3(0, 1, 0)) { upBase = base; upDir = dir; }

  // 中心 o、横向き ex、縦向き ey。面を作った直後に、対応する頂点の範囲を記録する。
  function panel(o, ex, ey, w, h, kind = 'wall') {
    const p = { o, ex, ey, w, h, kind, normal: new THREE.Vector3().crossVectors(ex, ey), upBase, upDir,
      nx: Math.ceil(w * density), ny: Math.ceil(h * density) };
    panels.push(p);
    return (b, start) => {
      b.panels ??= [];
      b.panels.push({ p, start, end: b.p.length });
    };
  }

  // 影の中心は取り付け面の上。境目をまたぐ物は、隣の面にも続きを描く。
  function shadow(o, normal, w, h, spread, strength = 0.8, radius = 0.035) {
    shadows.push({ o, normal, w, h, spread, strength, radius });
  }

  function paint(ctx, p) {
    const { ex, ey, o, normal, w, h, kind } = p;
    const end = kind === 'end', corner = kind === 'corner';
    const d = new THREE.Vector3();
    ctx.save();
    ctx.translate(p.x + p.nx / 2, p.y + p.ny / 2);
    ctx.scale(p.nx / w, -p.ny / h);
    const a = w / 2 + pad * w / p.nx, b = h / 2 + pad * h / p.ny;
    ctx.beginPath(); ctx.rect(-a, -b, 2 * a, 2 * b); ctx.clip();
    const fill = style => { ctx.fillStyle = style; ctx.fillRect(-a, -b, 2 * a, 2 * b); };
    // これは線形の照度。上に行くほど直接光が多く、下は床で散った光が主になる。
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    const base = corner ? 50 : end ? 64 : 70;
    const y0 = d.subVectors(o, p.upBase).dot(p.upDir), ey0 = ey.dot(p.upDir);
    for (const t of [0, 1]) {
      const y = y0 + (t - 0.5) * ey0 * h;
      const v = Math.round(base + 11 * y);
      g.addColorStop(t, 'rgb(' + v + ',' + v + ',' + (v + 2) + ')');
    }
    fill(g);
    // 細長い灯具の光。壁の法線方向の距離で裾を広げる。灯具を収めた溝は縁まで明るくする。
    ctx.globalCompositeOperation = 'lighter';
    for (const l of lamps) {
      d.subVectors(l, o);
      const x = ex.dot(d), y = ey.dot(d), z = Math.abs(normal.dot(d));
      if (z > 1.55 || Math.abs(x) > a + 1.6 || Math.abs(y) > b + 1.6) continue;
      ctx.save(); ctx.translate(x, y);
      const r = 1.12 + 0.32 * z;
      // 軸方向は灯具と灯具の間で光が弱まり、壁に沿う方向には広がる。
      ctx.scale(end ? r : 1.18 + 0.29 * z, corner ? 0.42 : r);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      const f = (corner ? 0.88 : 0.72) / (1 + 2.2 * z * z);
      for (const [t, v] of [[0, 1], [0.27, 0.79], [0.55, 0.36], [0.8, 0.07], [1, 0]]) {
        glow.addColorStop(t, 'rgba(255,250,237,' + f * v + ')');
      }
      ctx.fillStyle = glow; ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
    // 斜めの配管の溝、壁際の入隅。側壁の軸方向は次の区画へ続くので切らない。
    for (const sign of [-1, 1]) {
      function edge(x, y, depth) {
        const shade = ctx.createLinearGradient(x, y, x * (1 - depth), y * (1 - depth));
        shade.addColorStop(0, '#030405e8');
        shade.addColorStop(0.21, '#0304059c');
        shade.addColorStop(0.58, '#0304052a');
        shade.addColorStop(1, '#03040500');
        fill(shade);
      }
      edge(0, sign * h / 2, corner ? 0.78 : 0.39);
      if (end) edge(sign * w / 2, 0, 0.34);
    }
    for (const s of shadows) {
      if (Math.abs(normal.dot(s.normal)) < 0.99) continue;
      d.subVectors(s.o, o);
      if (Math.abs(normal.dot(d)) > 0.035) continue;
      const x = ex.dot(d), y = ey.dot(d);
      if (Math.abs(x) > a + s.w / 2 + s.spread || Math.abs(y) > b + s.h / 2 + s.spread) continue;
      // 数段重ね、根元に近いほど濃く絞る。大きなぼかしフィルターは使わない。
      for (let i = 8; i >= 0; i--) {
        const f = i / 8, dx = s.spread * f * f;
        ctx.fillStyle = 'rgba(3,4,5,' + (0.39 - 0.36 * f) * s.strength + ')';
        ctx.beginPath();
        ctx.roundRect(x - s.w / 2 - dx, y - s.h / 2 - dx, s.w + dx * 2, s.h + dx * 2, s.radius + dx);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function bake() {
    // 高さの近い面を同じ段に詰める。ミップで隣の面の色がにじまないよう余白にも描く。
    let x = 0, y = 0, row = 0;
    for (const p of panels.sort((a, b) => b.ny - a.ny)) {
      if (x + p.nx + 2 * pad > width) { y += row; row = x = 0; }
      p.x = x + pad; p.y = y + pad;
      x += p.nx + 2 * pad;
      row = Math.max(row, p.ny + 2 * pad);
    }
    const map = canvasTexture(width, y + row, ctx => {
      for (const p of panels) paint(ctx, p);
    }, { srgb: false, repeat: false });
    map.channel = 1;
    map.anisotropy = 2;
    spill.value = night.spill(panels, map);
    return map;
  }

  // 小物は頂点に焼く。灯具のすぐ下の白飛びを避け、光に背を向けた側は照り返しだけにする。
  function shade(mesh, b, map) {
    const colors = new Float32Array(b.p.length);
    const reach = new Float32Array(b.p.length / 3);
    const uv = b.panels && new Float32Array(b.p.length / 3 * 2);
    const v = new THREE.Vector3();
    if (uv) {
      for (const { p, start, end } of b.panels) {
        for (let i = start; i < end; i += 3) {
          v.fromArray(b.p, i).sub(p.o);
          const j = i / 3 * 2;
          uv[j] = (p.x + (0.5 + v.dot(p.ex) / p.w) * p.nx) / width;
          uv[j + 1] = 1 - (p.y + (0.5 - v.dot(p.ey) / p.h) * p.ny) / map.image.height;
          colors[i] = colors[i + 1] = colors[i + 2] = 0.25;
        }
      }
      mesh.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
      mesh.material.lightMap = map;
      // 壁は頂点色 1/4 で共通の灯りを抑え、焼いた光は 16 × 1/4 = 4 倍で取り出す。
      // 同じ材質の小物は光の絵を使わず、頂点色だけで明暗を付ける。
      mesh.material.lightMapIntensity = 16;
    }
    for (let i = 0; i < b.p.length; i += 3) {
      const x = b.p[i], y = b.p[i + 1], z = b.p[i + 2];
      const dx = eye.x - x, dy = eye.y - y, dz = eye.z - z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 7.8) {
        const facing = Math.max(0, dx * b.n[i] + dy * b.n[i + 1] + dz * b.n[i + 2]) / Math.sqrt(Math.max(d2, 0.0001));
        reach[i / 3] = (1 - THREE.MathUtils.smoothstep(d2, 0.9, 7.8)) * (0.27 + 0.92 * facing);
      }
      if (colors[i]) continue;
      let f = 0.86 + 0.14 * b.n[i + 1];
      for (const l of lamps) {
        const dx = l.x - x, dy = l.y - y, dz = l.z - z, r2 = dx * dx + dy * dy + dz * dz;
        if (r2 > 4) continue;
        const dot = dx * b.n[i] + dy * b.n[i + 1] + dz * b.n[i + 2];
        f += (1 - 0.25 * r2) * (0.12 + 0.61 * Math.max(0, dot)) / (0.42 + r2);
      }
      colors[i] = colors[i + 1] = colors[i + 2] = Math.min(1.8, f);
    }
    reflect(mesh.material);
    night.shade(mesh.geometry, b, !!uv);
    mesh.material.vertexColors = true;
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    mesh.geometry.setAttribute('cabinReach', new THREE.BufferAttribute(reach, 1));
  }

  function install(group) {
    // 光沢と細かな凹凸を拾う光だけを残す。向きは ISS と一緒に回す。
    const ambient = new THREE.AmbientLight(0xfffdf9, 1.48);
    group.add(ambient, night.mesh());
    fixtures.push([ambient, ambient.intensity]);
    for (const [x, y, z, intensity] of [[0.65, 1, 0.49, 0.94], [-0.82, 0.24, -0.74, 0.65]]) {
      const light = new THREE.DirectionalLight(0xfffdfa, intensity);
      light.position.set(x, y, z);
      fixtures.push([light, intensity]);
      group.add(light, light.target);
    }
  }

  function setCabinLight(level) {
    power.value = level;
    for (const [light, intensity] of fixtures) light.intensity = intensity * level;
    for (const [mat, wall, env] of materials) {
      if (mat.lightMap) mat.lightMapIntensity = wall * level;
      if (mat.envMap) mat.envMapIntensity = env * level;
    }
  }
  function setEarthLight(x) { earth.value = x; }
  return { lamps, night, panel, shadow, bake, shade, install, setEarthLight, setCabinLight, setUp };
}
