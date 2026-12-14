// Diapositiva 1 · Portada
// Una nebulosa de partículas azules flota por la pantalla. Al pulsar «avanzar»
// las partículas vuelan y dibujan el logo de Panoimagen; después el globo gira
// despacio y las partículas se apartan al pasar el ratón.
import * as THREE from "three";
import logoUrl from "../../assets/logos/panoimagen-blanco.png";

const LOGO_W = 12; // ancho del logo en unidades del mundo 3D
const FORM_MS = 3400; // duración del vuelo hasta formar el logo
const rgb = (hex) => new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

const vertex = /* glsl */ `
uniform float uTime;
uniform float uProgress;
uniform float uScale;
uniform float uSize;
uniform vec3 uMouse;
uniform float uMouseOn;
uniform float uPulse;
uniform float uHalo;
attribute vec3 aStart;
attribute float aDelay;
attribute float aSeed;
attribute float aAlpha;
attribute float aTone;
varying float vAlpha;
varying float vTone;
varying float vHot;

void main() {
  float t = clamp((uProgress - aDelay) / 0.56, 0.0, 1.0);
  float e = 1.0 - pow(1.0 - t, 3.0);
  float s = aSeed * 6.2831;

  vec3 drift = vec3(sin(uTime * 0.23 + s), cos(uTime * 0.19 + s * 1.7), sin(uTime * 0.17 + s * 2.3)) * 0.55;
  float fly = 4.0 * e * (1.0 - e);
  vec3 swirl = vec3(cos(s * 3.0 + uTime * 1.3), sin(s * 5.0 + uTime * 1.1), sin(s * 7.0)) * fly * 1.4;
  vec3 p = mix(aStart + drift, position, e) + swirl;
  p.z += sin(uTime * 1.7 + s * 4.0) * 0.025 * e;

  vec4 world = modelMatrix * vec4(p, 1.0);
  vec2 d = world.xy - uMouse.xy;
  float dist = length(d);
  float push = smoothstep(1.4, 0.0, dist) * uMouseOn;
  world.xy += (d / max(dist, 0.001)) * push * 0.7;
  world.z += push * 1.5;

  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uScale * (1.0 + fly * 1.2 + push) * (20.0 / -mv.z) * mix(1.0, 6.0, uHalo) * mix(1.7, 1.0, e);

  vAlpha = aAlpha * (0.8 + 0.2 * sin(uTime * 2.0 + s * 9.0)) * mix(1.0, 0.09, uHalo);
  vTone = mix(mix(0.2, aTone, e), 0.0, uHalo);
  vHot = fly + push + uPulse * e;
}
`;

const fragment = /* glsl */ `
uniform vec3 uColorA;
uniform vec3 uColorB;
varying float vAlpha;
varying float vTone;
varying float vHot;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float core = pow(smoothstep(0.5, 0.0, d), 1.8);
  vec3 col = mix(uColorA, uColorB, clamp(vTone + vHot * 0.3, 0.0, 1.0));
  gl_FragColor = vec4(col * core * vAlpha, 1.0);
}
`;

const rand = (a, b) => a + Math.random() * (b - a);

// Punto de partida de cada partícula: una nebulosa ancha y poco profunda.
function nebula() {
  const ang = Math.random() * Math.PI * 2;
  const r = 2.5 + Math.pow(Math.random(), 0.6) * 13;
  return [Math.cos(ang) * r * 1.35, Math.sin(ang) * r * 0.7 + rand(-1.5, 1.5), rand(-12, 4)];
}

// Lee el PNG del logo y devuelve dónde está cada trazo.
async function sampleLogo() {
  const img = new Image();
  img.src = logoUrl;
  await img.decode();
  const W = 1500;
  const H = Math.round((W * img.naturalHeight) / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  const data = g.getImageData(0, 0, W, H).data;
  const on = (x, y) => data[(y * W + x) * 4 + 3] > 140;

  const box = () => ({ x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
  const grow = (b, x, y) => {
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
  };
  const split = Math.round(W * 0.19); // a la izquierda, el globo; a la derecha, el texto
  const all = box();
  const globe = box();
  const text = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!on(x, y)) continue;
      grow(all, x, y);
      if (x < split) grow(globe, x, y);
      else if (x % 2 === 0 && y % 2 === 0) text.push(x + rand(-0.7, 0.7), y + rand(-0.7, 0.7));
    }
  }
  const scale = LOGO_W / (all.x1 - all.x0);
  const cx = (all.x0 + all.x1) / 2;
  const cy = (all.y0 + all.y1) / 2;
  const toWorld = (x, y) => [(x - cx) * scale, -(y - cy) * scale];
  const [gx, gy] = toWorld((globe.x0 + globe.x1) / 2, (globe.y0 + globe.y1) / 2);
  return { text, toWorld, globe: { x: gx, y: gy, r: ((globe.x1 - globe.x0) / 2) * scale } };
}

// Crea una nube de partículas cuyo destino son `targets` (x,y,z en coords locales).
function makeCloud(targets, [material, halo], { alpha, tone, delayOf, offset = [0, 0, 0] }) {
  const n = targets.length / 3;
  const start = new Float32Array(n * 3);
  const delay = new Float32Array(n);
  const seed = new Float32Array(n);
  const a = new Float32Array(n);
  const tn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [sx, sy, sz] = nebula();
    start[i * 3] = sx - offset[0];
    start[i * 3 + 1] = sy - offset[1];
    start[i * 3 + 2] = sz - offset[2];
    delay[i] = delayOf(targets[i * 3] + offset[0]);
    seed[i] = Math.random();
    a[i] = alpha * rand(0.75, 1.15);
    tn[i] = tone;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(targets, 3));
  geo.setAttribute("aStart", new THREE.BufferAttribute(start, 3));
  geo.setAttribute("aDelay", new THREE.BufferAttribute(delay, 1));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(a, 1));
  geo.setAttribute("aTone", new THREE.BufferAttribute(tn, 1));
  const group = new THREE.Group();
  for (const m of [halo, material]) {
    const pts = new THREE.Points(geo, m);
    pts.frustumCulled = false;
    group.add(pts);
  }
  group.geometry = geo;
  return group;
}

// Anillo de partículas con un trazo de cierto grosor, en el plano XY.
function ring(n, r, thick, ellipseX = 1, ellipseY = 1) {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = (i / n) * Math.PI * 2 + rand(-0.004, 0.004);
    const rr = r + rand(-thick / 2, thick / 2);
    out[i * 3] = Math.cos(u) * rr * ellipseX;
    out[i * 3 + 1] = Math.sin(u) * rr * ellipseY;
    out[i * 3 + 2] = rand(-thick / 2, thick / 2);
  }
  return out;
}

// Opciones (para reutilizarla en el cierre): `offsetY` y `scale` colocan el logo;
// `title`/`steps` se pasan tal cual al motor de la presentación.
export function createPortada({ offsetY = 0, scale = 1, title = "Panoimagen", steps = 1 } = {}) {
  let renderer, scene, root, camera, material, halo, spin, shock;
  let raf = 0;
  let running = false;
  let formStart = null;
  let formedAt = null;
  let last = 0;
  const mouseNdc = new THREE.Vector2(0, 0);
  const mouseWorld = new THREE.Vector3(99, 99, 0);
  const mouseGoal = new THREE.Vector3(99, 99, 0);
  let mouseMovedAt = -1e9;
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  const uniforms = {
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uScale: { value: 1 },
    uSize: { value: 3.4 },
    uMouse: { value: mouseWorld },
    uMouseOn: { value: 0 },
    uPulse: { value: 0 },
    uColorA: { value: rgb(0x0796fe) },
    uColorB: { value: rgb(0xe8f4ff) },
  };

  function onPointer(e) {
    if (!running) return;
    mouseNdc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(mouseNdc, camera);
    if (ray.ray.intersectPlane(plane, mouseGoal)) mouseMovedAt = performance.now();
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    uniforms.uTime.value = now / 1000;

    if (formStart !== null) {
      const p = Math.min(1, (now - formStart) / FORM_MS);
      uniforms.uProgress.value = p;
      if (p >= 1 && formedAt === null) formedAt = now;
    }
    if (formedAt !== null) {
      const since = now - formedAt;
      uniforms.uPulse.value = Math.exp(-since / 500) * 1.2;
      spin.rotation.y += dt * 0.5 * Math.min(1, since / 2500);
      const k = Math.min(1, since / 1400);
      shock.scale.setScalar(0.6 + k * 14);
      shock.material.opacity = (1 - k) * 0.35;
      shock.visible = k < 1;
    }

    // El ratón solo empuja mientras se mueve; quieto, el logo se recompone.
    const active = now - mouseMovedAt < 1200 ? 1 : 0;
    uniforms.uMouseOn.value += (active - uniforms.uMouseOn.value) * 0.06;
    mouseWorld.lerp(mouseGoal, 0.2);

    camera.position.x += (mouseNdc.x * 0.7 - camera.position.x) * 0.03;
    camera.position.y += (mouseNdc.y * 0.4 - camera.position.y) * 0.03;
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  return {
    title,
    steps,

    async mount(section) {
      const canvas = document.createElement("canvas");
      canvas.className = "bg";
      const vignette = document.createElement("div");
      vignette.className = "vignette";
      section.append(canvas, vignette);

      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
      renderer.setClearColor(0x060c18, 1);
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      scene = new THREE.Scene();
      root = new THREE.Group();
      root.position.y = offsetY;
      root.scale.setScalar(scale);
      scene.add(root);
      camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
      camera.position.set(0, 0, 20);

      material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      halo = material.clone();
      halo.uniforms = { ...uniforms, uHalo: { value: 1 } };
      material.uniforms.uHalo = { value: 0 };
      const mats = [material, halo];

      const { text, toWorld, globe } = await sampleLogo();
      const delayOf = (x) => ((x + LOGO_W / 2) / LOGO_W) * 0.32 + rand(0, 0.12);

      // Texto «PANOimagen»
      const textTargets = new Float32Array((text.length / 2) * 3);
      for (let i = 0; i < text.length / 2; i++) {
        const [x, y] = toWorld(text[i * 2], text[i * 2 + 1]);
        textTargets[i * 3] = x;
        textTargets[i * 3 + 1] = y;
        textTargets[i * 3 + 2] = rand(-0.02, 0.02);
      }
      root.add(makeCloud(textTargets, mats, { alpha: 1.6, tone: 0.95, delayOf }));

      // Globo: contorno fijo, ecuador inclinado y meridiano que gira.
      const R = globe.r * 0.95;
      const thick = globe.r * 0.1;
      const g = new THREE.Group();
      g.position.set(globe.x, globe.y, 0);
      root.add(g);
      const off = [globe.x, globe.y, 0];
      g.add(makeCloud(ring(700, R, thick), mats, { alpha: 1.5, tone: 0.9, delayOf, offset: off }));

      const eq = makeCloud(ring(520, R, thick), mats, { alpha: 1.4, tone: 0.9, delayOf, offset: off });
      eq.rotation.x = Math.PI / 2 - Math.asin(0.43); // se ve como una elipse aplastada
      g.add(eq);

      spin = new THREE.Group();
      g.add(spin);
      const mer = makeCloud(ring(520, R, thick), mats, { alpha: 1.4, tone: 0.9, delayOf, offset: off });
      mer.rotation.y = Math.PI / 2 - Math.asin(0.5); // elipse vertical del logo
      spin.add(mer);

      // Puntos tenues sobre la superficie de la esfera para darle volumen al girar.
      const nS = 600;
      const surf = new Float32Array(nS * 3);
      for (let i = 0; i < nS; i++) {
        const y = 1 - (2 * (i + 0.5)) / nS;
        const rr = Math.sqrt(1 - y * y);
        const th = i * 2.39996;
        surf[i * 3] = Math.cos(th) * rr * R;
        surf[i * 3 + 1] = y * R;
        surf[i * 3 + 2] = Math.sin(th) * rr * R;
      }
      spin.add(makeCloud(surf, mats, { alpha: 0.45, tone: 0.4, delayOf, offset: off }));

      // Polvo de fondo que no forma parte del logo.
      const nD = 900;
      const dust = new Float32Array(nD * 3);
      for (let i = 0; i < nD; i++) {
        dust[i * 3] = rand(-22, 22);
        dust[i * 3 + 1] = rand(-12, 12);
        dust[i * 3 + 2] = rand(-25, 2);
      }
      const dustPts = makeCloud(dust, mats, { alpha: 0.6, tone: 0.15, delayOf: () => 0 });
      dustPts.geometry.attributes.aStart.array.set(dust);
      root.add(dustPts);

      // Onda de luz que sale cuando el logo termina de formarse.
      shock = new THREE.Mesh(
        new THREE.RingGeometry(0.96, 1, 128),
        new THREE.MeshBasicMaterial({ color: 0x0796fe, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      shock.visible = false;
      root.add(shock);

      addEventListener("pointermove", onPointer);
      this.resize();
    },

    resize() {
      if (!renderer) return;
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      // Si la pantalla es estrecha, alejamos la cámara para que el logo quepa.
      const visW = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      camera.position.z = Math.max(20, (LOGO_W * 1.35) / visW);
      camera.updateProjectionMatrix();
      uniforms.uScale.value = innerHeight / 1080;
    },

    enter(step) {
      if (step >= 1) {
        // Volvemos a la portada: el logo ya está formado.
        formStart = performance.now() - FORM_MS;
        formedAt = performance.now() - 10000;
        uniforms.uProgress.value = 1;
      } else {
        formStart = null;
        formedAt = null;
        uniforms.uProgress.value = 0;
        uniforms.uPulse.value = 0;
        spin.rotation.y = 0;
        shock.visible = false;
      }
      running = true;
      last = 0;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    },

    step(n) {
      if (n >= 1 && formStart === null) formStart = performance.now();
    },

    leave() {
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}
