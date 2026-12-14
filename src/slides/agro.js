// Diapositiva 4 · Agrotech
// Modelo digital del terreno real del Pico San Lorenzo (el mismo que usa la web)
// sobrevolado por un dron que recorre un plan de vuelo en pasadas; a su paso el
// terreno se pinta con un mapa de vigor vegetal (simulado).
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import terrain from "../../assets/data/terreno-san-lorenzo.json";

const SCALE = 0.01; // 1 unidad = 100 m
const W = terrain.widthM * SCALE;
const D = terrain.depthM * SCALE;
const RELIEF = (terrain.maxM - terrain.minM) * SCALE;
const COLS = terrain.cols;
const ROWS = terrain.rows;
const PASSES = 7; // pasadas del plan de vuelo
const PASS_S = 6.5; // segundos por pasada
const INTRO_MS = 1800;
const FOOT = { u: 0.055, v: 0.5 / PASSES }; // huella del sensor (en UV)
const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const H16 = new Uint16Array(bytes(terrain.heights).buffer);
const ROAD = bytes(terrain.roadDist);

// Altura del terreno (unidades) en u (oeste→este) y v (norte→sur), interpolada.
function heightAt(u, v) {
  const x = Math.min(COLS - 1.001, Math.max(0, u * (COLS - 1)));
  const y = Math.min(ROWS - 1.001, Math.max(0, v * (ROWS - 1)));
  const c = Math.floor(x);
  const r = Math.floor(y);
  const fx = x - c;
  const fy = y - r;
  const h = (rr, cc) => H16[rr * COLS + cc] / 65535;
  const top = h(r, c) * (1 - fx) + h(r, c + 1) * fx;
  const bot = h(r + 1, c) * (1 - fx) + h(r + 1, c + 1) * fx;
  return (top * (1 - fy) + bot * fy) * RELIEF;
}
const toWorld = (u, v, y) => new THREE.Vector3((u - 0.5) * W, y, (v - 0.5) * D);

const vertex = /* glsl */ `
attribute float aRoad;
attribute float aH;
varying vec3 vN;
varying vec3 vW;
varying vec2 vUV;
varying float vRoad;
varying float vH;
void main() {
  vUV = vec2(uv.x, 1.0 - uv.y);
  vRoad = aRoad;
  vH = aH;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const fragment = /* glsl */ `
uniform float uP;
uniform float uN;
uniform vec2 uDrone;
uniform vec2 uFoot;
uniform float uReliefM;
uniform float uMinM;
uniform float uScan;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying vec3 vN;
varying vec3 vW;
varying vec2 vUV;
varying float vRoad;
varying float vH;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}
vec3 vigor(float t) {
  vec3 a = vec3(0.80, 0.18, 0.14), b = vec3(0.95, 0.55, 0.12), c = vec3(0.97, 0.86, 0.28);
  vec3 d = vec3(0.50, 0.78, 0.24), e = vec3(0.10, 0.56, 0.24);
  t = clamp(t, 0.0, 1.0);
  if (t < 0.25) return mix(a, b, t / 0.25);
  if (t < 0.5) return mix(b, c, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c, d, (t - 0.5) / 0.25);
  return mix(d, e, (t - 0.75) / 0.25);
}

void main() {
  vec3 n = normalize(vN);
  float diff = max(dot(n, normalize(vec3(-0.45, 0.8, -0.35))), 0.0);
  float slope = 1.0 - n.y;
  float hM = uMinM + vH * uReliefM;

  // Base: terreno oscuro con curvas de nivel cada 50 m (más marcadas cada 250 m).
  vec3 base = vec3(0.04, 0.08, 0.15) * (0.35 + 0.9 * diff);
  float l1 = 1.0 - min(abs(fract(hM / 50.0 - 0.5) - 0.5) / fwidth(hM / 50.0), 1.0);
  float l2 = 1.0 - min(abs(fract(hM / 250.0 - 0.5) - 0.5) / fwidth(hM / 250.0), 1.0);
  base += vec3(0.03, 0.59, 1.0) * (l1 * 0.22 + l2 * 0.6);

  // Plan de vuelo: líneas discontinuas en las pasadas pendientes.
  float s = vUV.y * uN;
  float strip = floor(s);
  float i = floor(uP);
  float f = fract(uP);
  float lane = 1.0 - smoothstep(0.0, 0.035, abs(fract(s) - 0.5));
  float dash = step(0.5, fract(vUV.x * 36.0));
  float pending = strip > i ? 1.0 : 0.0;
  base += vec3(0.75, 0.85, 1.0) * lane * dash * pending * 0.45 * uScan;

  // Zona ya escaneada por el dron.
  bool even = mod(i, 2.0) < 0.5;
  float along = even ? vUV.x : 1.0 - vUV.x;
  float done = strip < i ? 1.0 : (strip > i ? 0.0 : smoothstep(f + 0.012, f - 0.012, along));
  if (uP >= uN) done = 1.0;
  done *= uScan;

  float t = 0.78 + (fbm(vUV * 9.0) - 0.5) * 1.25 - slope * 0.45 - vH * 0.12;
  vec3 veg = vigor(t) * (0.42 + 0.78 * diff);
  veg += vec3(0.03, 0.59, 1.0) * l2 * 0.15;

  vec3 col = mix(base, veg, done);

  // Pistas forestales.
  float road = 1.0 - smoothstep(0.0, 0.07, vRoad);
  col = mix(col, vec3(0.86, 0.91, 1.0) * (0.55 + 0.45 * diff), road * 0.5);

  // Huella del sensor bajo el dron.
  vec2 dd = abs(vUV - uDrone) / uFoot;
  float box = max(dd.x, dd.y);
  float edge = smoothstep(1.0, 0.95, box) * (1.0 - smoothstep(0.95, 0.88, box));
  float inside = 1.0 - step(1.0, box);
  col += vec3(0.3, 0.72, 1.0) * (edge * 0.9 + inside * 0.14) * uScan;

  float fog = smoothstep(uFogNear, uFogFar, length(vW - cameraPosition));
  gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
}
`;

function makeTerrain(uniforms) {
  const geo = new THREE.PlaneGeometry(W, D, COLS - 1, ROWS - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const aH = new Float32Array(COLS * ROWS);
  const aRoad = new Float32Array(COLS * ROWS);
  for (let i = 0; i < COLS * ROWS; i++) {
    aH[i] = H16[i] / 65535;
    aRoad[i] = ROAD[i] / 255;
    pos.setY(i, aH[i] * RELIEF);
  }
  geo.setAttribute("aH", new THREE.BufferAttribute(aH, 1));
  geo.setAttribute("aRoad", new THREE.BufferAttribute(aRoad, 1));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment }));
}

// Paredes laterales: el terreno queda como una maqueta recortada.
function makeSkirt() {
  const base = -1.2;
  const pts = [];
  const edge = (n, fn) => {
    for (let k = 0; k < n - 1; k++) {
      const [u0, v0] = fn(k / (n - 1));
      const [u1, v1] = fn((k + 1) / (n - 1));
      const a = toWorld(u0, v0, heightAt(u0, v0));
      const b = toWorld(u1, v1, heightAt(u1, v1));
      const a0 = toWorld(u0, v0, base);
      const b0 = toWorld(u1, v1, base);
      pts.push(a, a0, b, b, a0, b0);
    }
  };
  edge(COLS, (t) => [t, 0]);
  edge(COLS, (t) => [1 - t, 1]);
  edge(ROWS, (t) => [0, 1 - t]);
  edge(ROWS, (t) => [1, t]);
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x07111f, side: THREE.DoubleSide })));
  const rim = [toWorld(0, 0, base), toWorld(1, 0, base), toWorld(1, 1, base), toWorld(0, 1, base)];
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(rim), new THREE.LineBasicMaterial({ color: 0x0796fe, transparent: true, opacity: 0.7 })));
  return g;
}

function makeDrone() {
  const g = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: 0xe8edf4, roughness: 0.45, metalness: 0.15 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a2430, roughness: 0.6 });
  g.add(new THREE.Mesh(new RoundedBoxGeometry(0.55, 0.16, 0.7, 3, 0.06), shell));
  const rotors = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.05, 0.07), dark);
    arm.position.set(Math.cos(a) * 0.38, 0.02, Math.sin(a) * 0.38);
    arm.rotation.y = -a;
    g.add(arm);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 16), dark);
    motor.position.set(Math.cos(a) * 0.72, 0.06, Math.sin(a) * 0.72);
    g.add(motor);
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 32),
      new THREE.MeshBasicMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(Math.cos(a) * 0.72, 0.12, Math.sin(a) * 0.72);
    g.add(disc);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.01, 0.04), shell);
    blade.position.copy(disc.position);
    g.add(blade);
    rotors.push(blade);
  }
  const cam = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), dark);
  cam.position.set(0, -0.12, 0.2);
  g.add(cam);
  const leds = [0xff3b4a, 0x35e07a].map((color, k) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), new THREE.MeshBasicMaterial({ color }));
    m.position.set(k ? 0.2 : -0.2, 0, -0.36);
    g.add(m);
    return m;
  });
  g.scale.setScalar(2.3);
  return { g, rotors, leds };
}

const html = /* html */ `
<div class="vignette"></div>
<div class="scrim"></div>
<div class="stage">
  <div class="agro">
    <h2 class="title reveal" style="--d:.1s">Agrotech</h2>
    <div class="agro-item reveal" style="--d:.3s">
      <h3>Agricultura de precisión</h3>
      <p>Captura de datos, procesado e interpretación: un servicio llave en mano.</p>
    </div>
    <div class="agro-item reveal" style="--d:.5s">
      <h3>Drones</h3>
      <p>Flota propia con cámaras visibles, térmicas e infrarrojas para obtener mapas de vigor vegetal.</p>
    </div>
  </div>
  <div class="hud reveal" style="--d:1.2s">
    <div><span>Pasada</span><b data-k="pass">1 de ${PASSES}</b></div>
    <div><span>Cubierto</span><b data-k="cov">0 %</b></div>
    <div><span>Cota del terreno</span><b data-k="alt">— m</b></div>
  </div>
  <p class="agro-note reveal" style="--d:1.4s">Terreno real: Pico San Lorenzo, Sierra de la Demanda (La Rioja) · Mapa de vigor simulado</p>
</div>
`;

export function createAgro() {
  let renderer, scene, camera, uniforms, drone, frustum, frustumLines, hud;
  let raf = 0;
  let running = false;
  let t0 = 0;
  let last = 0;
  const dronePos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const mouse = new THREE.Vector2();

  function onPointer(e) {
    mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  }

  // Posición del dron en UV según el avance del plan de vuelo.
  function droneUV(p) {
    if (p >= PASSES) return [PASSES % 2 ? 1 : 0, (PASSES - 0.5) / PASSES];
    const i = Math.floor(p);
    const f = p - i;
    return [i % 2 === 0 ? f : 1 - f, (i + 0.5) / PASSES];
  }

  // Altura de vuelo: por encima del punto más alto bajo la huella del sensor.
  function flightY(u, v) {
    let m = 0;
    for (const du of [-FOOT.u, 0, FOOT.u]) for (const dv of [-FOOT.v, 0, FOOT.v]) m = Math.max(m, heightAt(u + du, v + dv));
    return m + 3.2;
  }

  function updateFrustum(apex, u, v) {
    const c = [
      [u - FOOT.u, v - FOOT.v], [u + FOOT.u, v - FOOT.v],
      [u + FOOT.u, v + FOOT.v], [u - FOOT.u, v + FOOT.v],
    ].map(([cu, cv]) => toWorld(cu, cv, heightAt(cu, cv) + 0.05));
    const tri = frustum.geometry.attributes.position;
    for (let k = 0; k < 4; k++) {
      const a = c[k];
      const b = c[(k + 1) % 4];
      tri.setXYZ(k * 3, apex.x, apex.y, apex.z);
      tri.setXYZ(k * 3 + 1, a.x, a.y, a.z);
      tri.setXYZ(k * 3 + 2, b.x, b.y, b.z);
    }
    tri.needsUpdate = true;
    const ln = frustumLines.geometry.attributes.position;
    for (let k = 0; k < 4; k++) {
      ln.setXYZ(k * 2, apex.x, apex.y, apex.z);
      ln.setXYZ(k * 2 + 1, c[k].x, c[k].y, c[k].z);
    }
    ln.needsUpdate = true;
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    const t = now - t0;

    const intro = Math.min(1, t / INTRO_MS);
    const ease = 1 - Math.pow(1 - intro, 3);
    const p = Math.max(0, (t - INTRO_MS) / 1000 / PASS_S);
    const pc = Math.min(PASSES, p);
    uniforms.uP.value = pc;
    uniforms.uScan.value = ease;

    const [u, v] = droneUV(pc);
    uniforms.uDrone.value.set(u, v);
    const target = toWorld(u, v, flightY(u, v));
    if (dronePos.lengthSq() === 0) dronePos.copy(target);
    dronePos.lerp(target, 1 - Math.pow(0.02, dt));
    drone.g.position.copy(dronePos);
    drone.g.position.y += Math.sin(now / 420) * 0.06;
    const dir = Math.floor(pc) % 2 === 0 ? 1 : -1;
    drone.g.rotation.y += ((dir > 0 ? Math.PI / 2 : -Math.PI / 2) - drone.g.rotation.y) * 0.05;
    drone.g.rotation.z = Math.sin(now / 900) * 0.03;
    for (const r of drone.rotors) r.rotation.y += dt * 40;
    drone.leds.forEach((m, k) => (m.visible = Math.floor(now / 500 + k) % 2 === 0));
    const apex = drone.g.position.clone();
    apex.y -= 0.2;
    updateFrustum(apex, u, v);
    frustum.material.opacity = 0.1 * ease;
    frustumLines.material.opacity = 0.55 * ease;

    // Cámara: entra desde arriba y luego orbita despacio.
    const ang = -0.55 + t * 0.000035 + mouse.x * 0.08;
    const radius = 92 - 28 * ease;
    const height = 72 - 32 * ease + mouse.y * 2;
    camera.position.set(Math.sin(ang) * radius, height, Math.cos(ang) * radius);
    look.lerp(new THREE.Vector3(dronePos.x * 0.3, RELIEF * 0.35, dronePos.z * 0.3), 0.05);
    camera.lookAt(look);

    const cov = pc >= PASSES ? 100 : Math.round((pc / PASSES) * 100);
    hud.pass.textContent = `${Math.min(PASSES, Math.floor(pc) + 1)} de ${PASSES}`;
    hud.cov.textContent = `${cov} %`;
    hud.alt.textContent = `${Math.round(terrain.minM + (heightAt(u, v) / RELIEF) * (terrain.maxM - terrain.minM))} m`;

    renderer.render(scene, camera);
  }

  return {
    title: "Agrotech",
    className: "agro-slide",

    mount(section) {
      section.innerHTML = html;
      const canvas = document.createElement("canvas");
      canvas.className = "bg";
      section.prepend(canvas);
      hud = Object.fromEntries([...section.querySelectorAll("[data-k]")].map((el) => [el.dataset.k, el]));

      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setClearColor(0x060c18, 1);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 400);

      uniforms = {
        uP: { value: 0 },
        uN: { value: PASSES },
        uDrone: { value: new THREE.Vector2(0, 0.5 / PASSES) },
        uFoot: { value: new THREE.Vector2(FOOT.u, FOOT.v) },
        uReliefM: { value: terrain.maxM - terrain.minM },
        uMinM: { value: terrain.minM },
        uScan: { value: 0 },
        uFogColor: { value: new THREE.Color(0x060c18) },
        uFogNear: { value: 70 },
        uFogFar: { value: 150 },
      };
      scene.add(makeTerrain(uniforms));
      scene.add(makeSkirt());

      drone = makeDrone();
      scene.add(drone.g);
      scene.add(new THREE.AmbientLight(0xffffff, 1.4));
      const sun = new THREE.DirectionalLight(0xffffff, 2.2);
      sun.position.set(-20, 40, -10);
      scene.add(sun);

      const triGeo = new THREE.BufferGeometry();
      triGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
      frustum = new THREE.Mesh(
        triGeo,
        new THREE.MeshBasicMaterial({ color: 0x3fb0ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      frustum.frustumCulled = false;
      scene.add(frustum);
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(8 * 3), 3));
      frustumLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0 }));
      frustumLines.frustumCulled = false;
      scene.add(frustumLines);

      addEventListener("pointermove", onPointer);
      this.resize();
    },

    resize() {
      if (!renderer) return;
      const w = innerWidth;
      const h = innerHeight;
      renderer.setSize(w, h, false);
      // Encuadre desplazado: el terreno queda a la derecha del texto.
      const full = w * 1.3;
      camera.aspect = full / h;
      camera.setViewOffset(full, h, 0, h * 0.02, w, h);
      camera.updateProjectionMatrix();
    },

    enter() {
      t0 = performance.now() - DEBUG_T;
      last = 0;
      dronePos.set(0, 0, 0);
      look.set(0, RELIEF * 0.35, 0);
      running = true;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    },

    leave() {
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}
