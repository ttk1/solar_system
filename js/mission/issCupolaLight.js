// キューポラの座標は +Z が天頂。窓・船内の口・操作卓の位置は固定なので、
// 面ごとの光の届き方を頂点に焼き、軌道上で変わる色と太陽の向きだけを渡す。
import * as THREE from '../../vendor/three/three.module.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from '../render/engine.js';
import { discReflection } from './issReflection.js';
import { EARTH_TINT } from './lighting.js';

const varying = `
  varying vec4 vCupFlux;
  varying vec4 vCupAxis;
`;

// 外観と同じ近景にある。太陽は影を含めて標準材質の計算を使い、環境光・半球光の
// 合計だけを、窓を通った地球照と口や操作卓から来る光で置き換える。
const indirect = `
  vec3 cupUp = vCupAxis.xyz;
  float rim = vCupFlux.w;
  float forward = smoothstep(0.38, 0.99, vCupAxis.w);
  vec3 hatch = vec3(1.0, 0.84, 0.68) * (vCupFlux.y * cupLamp);
  vec3 sky = cupEarth * vCupFlux.x;
  vec3 limb = cupLimb * (forward * forward * rim);
  // 地平線の光は太陽側の縁にだけ回る。窓と平行な枠の正面には回さない。
  #if NUM_DIR_LIGHTS > 0
    float sunFacing = dot(geometryNormal, directionalLights[0].direction);
    limb *= smoothstep(-0.38, 0.20, sunFacing);
  #endif
  // 主照明が消えている時は目が暗さに慣れる。操作卓を向いた縁で画面の光を拾い、
  // 表示器のすぐ近くでも、点灯の時の口の光より明るくはしない。外の光が増えた分は引く
  // （太陽が出た途端に切ると、枠が夜より暗くなる）。
  float adapted = (1.0 - cupLamp) * rim * min(min(0.26, vCupFlux.y), 10.0 * vCupFlux.z);
  vec3 consoleLight = max(vec3(0.0), vec3(0.68, 0.86, 1.0) * adapted - sky - limb);
  irradiance = sky + hatch + vec3(0.42, 0.72, 1.0) * vCupFlux.z + limb + consoleLight;
  #include <lights_fragment_end>

  #ifndef USE_SHADOWMAP
    // 影を省く端末でも、窓の上の船体を突き抜けて真上から直射が入るのを防ぐ。
    float throughWindow = 1.0 - smoothstep(0.0, 0.55, cupSun.z);
    reflectedLight.directDiffuse *= throughWindow;
    reflectedLight.directSpecular *= throughWindow;
  #endif

  vec3 F = material.specularColorBlended;   // 金属の色を混ぜた反射率（specularColor は非金属の分だけ）
  float rough = material.roughness;
  vec3 N = geometryNormal;
  vec3 V = geometryViewDir;
  reflectedLight.indirectSpecular += issDiscReflection(
    -cupUp, 0.34, 0.36 * cupEarth * min(1.0, vCupFlux.x + 0.32 * rim), N, V, F, rough);
  reflectedLight.indirectSpecular += issDiscReflection(
    cupUp, 0.76, 0.29 * hatch, N, V, F, rough);
  // 光を受けた銀色の断面が、すぐ隣の塗装にも細く映る。縁をかすめる時ほど強い。
  float grazing = 1.0 - clamp(dot(N, V), 0.0, 1.0);
  float sheen = (0.23 + 0.77 * grazing * grazing) * (1.0 - 0.75 * rough);
  reflectedLight.indirectSpecular += (cupEarth * rim * rim + limb) * (F + vec3(0.075)) * sheen;
  reflectedLight.indirectSpecular += consoleLight * (F + vec3(0.11)) * (sheen + 0.12);
  reflectedLight.directSpecular *= 1.0 + 0.55 * rim;
`;

// 内側から見たガラス。平面上で反射した視線が船内の口や操作卓へ向く時だけ、
// 暗い映り込みを薄く重ねる。円と台形の判別には窓の面の高さを使う。
function glass(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      ${LOGDEPTH_VERT_PARS}
      varying vec2 vUv;
      varying vec3 vEye, vPos, vNormal;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vEye = -mv.xyz * normalMatrix;
        vPos = position;
        vNormal = normal;
        vUv = uv;
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: `
      ${LOGDEPTH_FRAG_PARS}
      uniform float cupLamp;
      uniform vec3 cupEarth, cupLimb, cupSun;
      varying vec2 vUv;
      varying vec3 vEye, vPos, vNormal;
      void main() {
        ${LOGDEPTH_FRAG}
        vec3 V = vEye * inversesqrt(max(dot(vEye,vEye), 1e-8));
        vec3 R = reflect(-V, vNormal);
        vec2 q = abs(2.0 * vUv - 1.0);
        float edge = smoothstep(0.94, 1.0, vPos.z < -0.78 ? length(q) : max(q.x, q.y));
        float angle = 1.0 - clamp(dot(V, vNormal), 0.0, 1.0);
        // 反射した視線と口・表示器の面との交点。方向余弦を両辺に掛け、面と平行でも割らない。
        vec2 h = abs(vPos.xy * R.z + R.xy * (0.7 - vPos.z));
        float port = smoothstep(0.0, 0.15, R.z) * (1.0 - smoothstep(-0.08, 0.08, max(h.x, h.y) - 0.63 * R.z));
        vec2 p = vPos.xz * (-R.y) + R.xz * (vPos.y + 0.94);
        float x = min(abs(p.x), abs(abs(p.x) + 0.39 * R.y));
        float screen = smoothstep(0.0, 0.15, -R.y) * (1.0 - smoothstep(-0.03, 0.04,
          max(x + 0.12 * R.y, abs(p.y - 0.2 * R.y) + 0.09 * R.y)));
        float sun = smoothstep(0.74, 0.99, dot(-V, cupSun));
        vec3 tint = vec3(0.48, 0.39, 0.30) * (port * cupLamp) + vec3(0.21, 0.38, 0.64) * screen;
        tint += edge * (cupEarth * 0.26 + vec3(0.025, 0.048, 0.055) + sun * cupLimb);
        gl_FragColor = vec4(tint, 0.011 + 0.03 * angle * angle + 0.044 * edge);
      }
    `,
  });
}

export function cupolaLight(bottom, radius) {
  const uniforms = {
    cupLamp: { value: 1 },
    cupSun: { value: new THREE.Vector3() },
    cupEarth: { value: new THREE.Color(0) },
    cupLimb: { value: new THREE.Color(0) },
  };
  function setEarthLight(day, { earthLight = day * (6371 / 6771) ** 2, sunDir, sunLight = 0, limbHeight = Infinity } = {}) {
    uniforms.cupEarth.value.copy(EARTH_TINT).multiplyScalar(0.9 * Math.max(0, earthLight));
    if (sunDir) uniforms.cupSun.value.copy(sunDir);
    // 太陽光線の最低高度が大気の中にある時だけ、明るい地平線からも光を拾う。
    const low = 1 - THREE.MathUtils.smoothstep(limbHeight, 0, 80000);
    uniforms.cupLimb.value.setRGB(1, 0.36, 0.125).multiplyScalar(low * Math.sqrt(Math.max(0, sunLight)) * 1.28);
  }
  const samples = [];
  const v = a => new THREE.Vector3().fromArray(a);
  // 面積が等しい同心円環。各点に、内向きの単位法線に小面積を掛けたものを持たせる。
  for (let j = 0; j < 3; j++) for (let i = 0; i < 12; i++) {
    const a = (i + 0.5 * j) * Math.PI / 6, r = radius * Math.sqrt((j + 0.5) / 3);
    samples.push({ x: r * Math.cos(a), y: r * Math.sin(a), z: bottom, nx: 0, ny: 0, nz: Math.PI * radius * radius / 36 });
  }
  function aperture(points) {
    const [a, b, c, d] = points.map(v);
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4, left = a.clone().lerp(d, t), right = b.clone().lerp(c, t);
      const n = right.clone().sub(left).cross(d.clone().sub(a)).multiplyScalar(1 / 16);
      for (let j = 0; j < 4; j++) {
        const p = left.clone().lerp(right, (j + 0.5) / 4);
        samples.push({ x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z });
      }
    }
  }

  // 窓の小面積が張る立体角 × 入射角の余弦。地球の縁（真下から約 70°）を
  // またぐ標本は滑らかに切る。ごく近くでは小面積の大きさで距離の下限を決める。
  function visible(p, n) {
    let sum = 0;
    for (const s of samples) {
      const z = s.z - p.z;
      if (z >= 0) continue;
      const x = s.x - p.x, y = s.y - p.y;
      const r2 = x * x + y * y + z * z, inv = 1 / Math.sqrt(Math.max(0.0001, r2));
      const disc = THREE.MathUtils.smoothstep(-z * inv, 0.28, 0.40);
      const area = Math.max(0, -x * s.nx - y * s.ny - z * s.nz);
      sum += disc * area * Math.max(0, n.x * x + n.y * y + n.z * z) / ((r2 + 0.006) * (r2 + 0.006));
    }
    return Math.min(1, 0.36 * sum);
  }

  function bake(mesh, kind) {
    const g = mesh.geometry, { position, normal, uv } = g.attributes;
    const light = new Float32Array(position.count * 4);
    const p = new THREE.Vector3(), n = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      if ((kind === 'band' || kind === 'top' || kind === 'reveal' || (kind === 'trim' && p.z > 0.55)) && n.dot(p) > 0) n.negate();
      // 窓と同一平面の押さえには、断面で散って戻る分も届く。奥の合わせ目は暗く残す。
      const rim = kind === 'frame' ? uv.getY(i) ** 1.5 :
        kind === 'ring' ? 1 - THREE.MathUtils.smoothstep(Math.hypot(p.x, p.y), radius, 0.69) :
        p.z > 0 ? 0 : kind === 'reveal' ? 1 : kind === 'bolt' || kind === 'trim' ? 0.81 : kind === 'rail' ? 0.57 : 0;
      const view = visible(p, n);
      light[4 * i] = view + (0.12 + 0.88 * rim) * (0.68 + 0.32 * Math.max(0, -n.z));
      d.set(0, 0, 0.7).sub(p);
      const h2 = d.lengthSq();
      light[4 * i + 1] = (0.23 + 1.48 * Math.max(0, d.dot(n)) / Math.sqrt(0.4 + h2)) / (0.74 + 0.52 * h2);
      d.set(THREE.MathUtils.clamp(p.x, -0.38, 0.38), -0.95, -0.14).sub(p);
      light[4 * i + 2] = 0.085 * (0.24 + Math.max(0, n.dot(d)) / Math.sqrt(0.02 + d.lengthSq())) / (0.1 + d.lengthSq());
      light[4 * i + 3] = rim;
    }
    g.setAttribute('cupFlux', new THREE.BufferAttribute(light, 4));
    mesh.material.customProgramCacheKey = () => 'iss-cupola-1';
    mesh.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = varying + 'attribute vec4 cupFlux; uniform vec3 cupSun;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vCupFlux = cupFlux;
          float alignment = dot(position, cupSun) * inversesqrt(max(0.0001, dot(position, position)));
          vCupAxis = vec4(normalMatrix[2], alignment);
        `);
      shader.fragmentShader = varying + discReflection + 'uniform vec3 cupEarth, cupLimb, cupSun; uniform float cupLamp;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_end>', indirect);
    };
  }
  function setCabinLight(level) { uniforms.cupLamp.value = level; }
  return { aperture, bake, setEarthLight, setCabinLight, glass: glass(uniforms) };
}
