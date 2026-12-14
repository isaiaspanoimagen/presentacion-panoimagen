// Diapositiva 5 · Gemelos digitales (BBTWINS)
// Una nave agroindustrial en estilo holograma se "digitaliza" con un plano de
// escaneo que sube desde el suelo. Después se encienden sensores con valores en
// vivo (simulados) que envían paquetes de datos a la plataforma.
import * as THREE from "three";

const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;
const SCAN_MS = 3000;
const TOP = 13; // altura hasta donde sube el escaneo (por encima de los silos)

const lineVS = /* glsl */ `
varying float vY;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vY = w.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const lineFS = /* glsl */ `
uniform float uCut;
uniform vec3 uColor;
uniform float uAlpha;
varying float vY;
void main() {
  if (vY > uCut) discard;
  float hot = smoothstep(1.2, 0.0, uCut - vY);
  gl_FragColor = vec4(mix(uColor, vec3(1.0), hot), uAlpha);
}`;
const faceVS = /* glsl */ `
varying float vY;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vY = w.y;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const faceFS = /* glsl */ `
uniform float uCut;
uniform float uFace;
varying float vY;
varying vec3 vN;
varying vec3 vV;
void main() {
  if (vY > uCut) discard;
  float f = pow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
  gl_FragColor = vec4(vec3(0.03, 0.45, 0.85), uFace * (0.35 + f));
}`;

// Perfil a dos aguas extruido a lo largo de X.
function naveGeometry(len, width, wall, ridge) {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, 0);
  s.lineTo(width / 2, 0);
  s.lineTo(width / 2, wall);
  s.lineTo(0, ridge);
  s.lineTo(-width / 2, wall);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

// Punto redondo y difuminado para los paquetes de datos.
function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.35, "rgba(160,220,255,0.8)");
  r.addColorStop(1, "rgba(160,220,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function linesFrom(points) {
  return new THREE.BufferGeometry().setFromPoints(points);
}

const html = /* html */ `
<div class="vignette"></div>
<div class="scrim"></div>
<div class="stage">
  <div class="twin">
    <h2 class="title reveal" style="--d:.1s">Gemelos digitales</h2>
    <p class="twin-def reveal" style="--d:.3s">Una réplica digital en tiempo real de un proceso físico.</p>
    <p class="twin-sub reveal" style="--d:.45s">Permite examinar, modificar y probar sin interrumpir la producción.</p>
    <div class="twin-project reveal" style="--d:.7s">
      <h3>Proyecto europeo BBTWINS</h3>
      <p>Plataforma de gemelos digitales para la industria agroalimentaria: IA, IoT, blockchain y análisis de datos.</p>
    </div>
  </div>
  <p class="twin-note reveal" style="--d:1.4s">Nave y datos de sensores simulados</p>
</div>
<div class="tags"></div>
`;

const SENSORS = [
  { name: "Temperatura", unit: "°C", base: 21.6, amp: 0.6, dec: 1, pos: [-5.5, 5.3, -3.6] },
  { name: "Humedad", unit: "%", base: 58, amp: 3, dec: 0, pos: [-11.5, 1.4, 6] },
  { name: "Producción", unit: "kg/h", base: 412, amp: 18, dec: 0, pos: [1.8, 2.4, 1.6] },
  { name: "Consumo", unit: "kW", base: 128, amp: 9, dec: 0, pos: [13.1, 2.6, 4.5] },
  { name: "Nivel del silo", unit: "%", base: 72, amp: 2, dec: 0, pos: [18, 12.2, -2.6] },
];
const HUB = new THREE.Vector3(2, 17, -4);

export function createGemelos() {
  let renderer, scene, camera, lineMats, faceMats, scanPlane, boxes, hub, packets, sensorMeshes, tags;
  let raf = 0;
  let running = false;
  let t0 = 0;
  const uCut = { value: 0 };
  const uFace = { value: 0 };
  const mouse = new THREE.Vector2();
  const tmp = new THREE.Vector3();
  const curves = SENSORS.map((s) => {
    const a = new THREE.Vector3(...s.pos);
    const mid = a.clone().lerp(HUB, 0.5);
    mid.y += 4;
    return new THREE.QuadraticBezierCurve3(a, mid, HUB);
  });
  const shown = SENSORS.map((s) => s.base);
  const target = SENSORS.map((s) => s.base);
  let lastTick = 0;

  function onPointer(e) {
    mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  }

  function makeLineMat(color, alpha) {
    const m = new THREE.ShaderMaterial({
      uniforms: { uCut, uColor: { value: new THREE.Color(color) }, uAlpha: { value: alpha } },
      vertexShader: lineVS,
      fragmentShader: lineFS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    lineMats.push(m);
    return m;
  }
  function makeFaceMat() {
    const m = new THREE.ShaderMaterial({
      uniforms: { uCut, uFace },
      vertexShader: faceVS,
      fragmentShader: faceFS,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    faceMats.push(m);
    return m;
  }

  // Añade un sólido holográfico: caras translúcidas + aristas brillantes.
  function solid(geo, pos = [0, 0, 0], edgeAlpha = 0.95, faces = true) {
    const g = new THREE.Group();
    g.position.set(...pos);
    if (faces) g.add(new THREE.Mesh(geo, makeFaceMat()));
    g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), makeLineMat(0x3fb0ff, edgeAlpha)));
    scene.add(g);
    return g;
  }

  function build() {
    lineMats = [];
    faceMats = [];

    // Suelo con rejilla.
    const grid = [];
    for (let x = -30; x <= 30; x += 2) grid.push(new THREE.Vector3(x, 0, -20), new THREE.Vector3(x, 0, 20));
    for (let z = -20; z <= 20; z += 2) grid.push(new THREE.Vector3(-30, 0, z), new THREE.Vector3(30, 0, z));
    scene.add(new THREE.LineSegments(linesFrom(grid), makeLineMat(0x0796fe, 0.12)));

    // Nave: 26 × 14 m, 6 m de muro y 8,2 m de cumbrera.
    solid(naveGeometry(26, 14, 6, 8.2));
    // Pórticos de estructura cada 3,25 m.
    const frames = [];
    for (let x = -13; x <= 13.01; x += 3.25) {
      const p = [[x, 0, -7], [x, 6, -7], [x, 8.2, 0], [x, 6, 7], [x, 0, 7]].map((v) => new THREE.Vector3(...v));
      for (let k = 0; k < p.length - 1; k++) frames.push(p[k], p[k + 1]);
    }
    scene.add(new THREE.LineSegments(linesFrom(frames), makeLineMat(0x3fb0ff, 0.35)));
    // Puerta seccional y ventanas en la fachada larga.
    const door = [];
    const dz = 7.02;
    for (let y = 0; y <= 4.5; y += 0.75) door.push(new THREE.Vector3(4, y, dz), new THREE.Vector3(9, y, dz));
    door.push(new THREE.Vector3(4, 0, dz), new THREE.Vector3(4, 4.5, dz), new THREE.Vector3(9, 0, dz), new THREE.Vector3(9, 4.5, dz));
    for (let x = -12; x < 2; x += 2.4) {
      const r = [[x, 4.3], [x + 1.8, 4.3], [x + 1.8, 5.3], [x, 5.3]].map(([a, b]) => new THREE.Vector3(a, b, dz));
      door.push(r[0], r[1], r[1], r[2], r[2], r[3], r[3], r[0]);
    }
    scene.add(new THREE.LineSegments(linesFrom(door), makeLineMat(0x8fd3ff, 0.8)));

    // Interior: línea de producción y tanques.
    solid(new THREE.BoxGeometry(18, 0.25, 1.4), [1, 1.1, 1.6], 0.9);
    for (let x = -7; x <= 9; x += 4) solid(new THREE.BoxGeometry(0.15, 1.0, 1.2), [x, 0.5, 1.6], 0.5, false);
    for (const x of [-9, -5.5, -2]) solid(new THREE.CylinderGeometry(1.3, 1.3, 4.6, 24, 1), [x, 2.3, -3.6], 0.8);
    boxes = [];
    for (let k = 0; k < 6; k++) {
      const b = solid(new THREE.BoxGeometry(0.9, 0.7, 0.9), [0, 1.58, 1.6], 1);
      boxes.push(b);
    }

    // Exterior: silos con fondo cónico.
    for (const z of [-2.6, 2.2]) {
      solid(new THREE.CylinderGeometry(1.8, 1.8, 7, 28, 1), [18, 8.5, z], 0.85);
      solid(new THREE.ConeGeometry(1.8, 2.2, 28, 1, true), [18, 3.9, z], 0.7);
      const legs = [];
      for (const [lx, lz] of [[-1.3, -1.3], [1.3, -1.3], [1.3, 1.3], [-1.3, 1.3]]) legs.push(new THREE.Vector3(18 + lx, 0, z + lz), new THREE.Vector3(18 + lx, 5, z + lz));
      scene.add(new THREE.LineSegments(linesFrom(legs), makeLineMat(0x3fb0ff, 0.6)));
    }

    // Plano de escaneo.
    scanPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(48, 32),
      new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uA; varying vec2 vUv;
          void main(){ vec2 c = vUv - 0.5; float r = length(c * vec2(1.0, 0.7));
            float g = max(step(0.97, fract(vUv.x * 24.0)), step(0.96, fract(vUv.y * 16.0)));
            float a = (0.10 + g * 0.35) * smoothstep(0.5, 0.1, r) * uA;
            gl_FragColor = vec4(vec3(0.25, 0.7, 1.0) * a, 1.0); }`,
      })
    );
    scanPlane.rotation.x = -Math.PI / 2;
    scene.add(scanPlane);

    // Plataforma de datos: icosaedro que gira.
    hub = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.3, 1)), new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0 }));
    hub.position.copy(HUB);
    scene.add(hub);

    // Sensores, sus rutas de datos y los paquetes que viajan por ellas.
    sensorMeshes = SENSORS.map((s) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), new THREE.MeshBasicMaterial({ color: 0x8fe0ff, transparent: true, opacity: 0 }));
      m.position.set(...s.pos);
      scene.add(m);
      return m;
    });
    for (const c of curves) {
      const l = new THREE.Line(linesFrom(c.getPoints(40)), new THREE.LineBasicMaterial({ color: 0x3fb0ff, transparent: true, opacity: 0 }));
      l.userData.route = true;
      scene.add(l);
    }
    const PER = 3;
    packets = new THREE.Points(
      new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(curves.length * PER * 3), 3)),
      new THREE.PointsMaterial({ color: 0xbfeaff, size: 0.9, map: dotTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    packets.frustumCulled = false;
    scene.add(packets);
  }

  const fmt = (v, dec) => v.toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec });

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const t = now - t0;

    // Escaneo de abajo arriba y aparición de las caras.
    const k = Math.min(1, t / SCAN_MS);
    uCut.value = -0.5 + (TOP + 1) * (1 - Math.pow(1 - k, 2));
    scanPlane.position.y = uCut.value;
    scanPlane.material.uniforms.uA.value = k < 1 ? 1 : Math.max(0, 1 - (t - SCAN_MS) / 500);
    scanPlane.visible = scanPlane.material.uniforms.uA.value > 0;
    uFace.value = 0.16 * Math.min(1, Math.max(0, (t - SCAN_MS * 0.6) / 1200));

    // Cajas que avanzan por la línea de producción.
    boxes.forEach((b, i) => {
      const p = ((now / 1000) * 0.12 + i / boxes.length) % 1;
      b.position.x = -8 + p * 18;
    });

    // Sensores, rutas y paquetes.
    const on = (i) => Math.min(1, Math.max(0, (t - SCAN_MS - 200 - i * 260) / 400));
    sensorMeshes.forEach((m, i) => {
      const a = on(i);
      m.material.opacity = a;
      m.scale.setScalar(0.6 + a * 0.4 + Math.sin(now / 300 + i) * 0.08 * a);
    });
    const flow = Math.min(1, Math.max(0, (t - SCAN_MS - 1400) / 800));
    scene.children.forEach((c) => c.userData.route && (c.material.opacity = 0.25 * flow));
    packets.material.opacity = flow;
    hub.material.opacity = flow * 0.9;
    hub.rotation.y += 0.01;
    hub.rotation.x += 0.004;
    const pos = packets.geometry.attributes.position;
    let n = 0;
    curves.forEach((c, i) => {
      for (let j = 0; j < 3; j++) {
        c.getPoint(((now / 1000) * 0.45 + j / 3 + i * 0.17) % 1, tmp);
        pos.setXYZ(n++, tmp.x, tmp.y, tmp.z);
      }
    });
    pos.needsUpdate = true;

    // Valores de los sensores: nuevo dato cada 0,8 s y transición suave.
    if (now - lastTick > 800) {
      lastTick = now;
      SENSORS.forEach((s, i) => (target[i] = s.base + s.amp * (Math.sin(now / 2700 + i * 1.7) + (Math.random() - 0.5) * 0.6)));
    }
    SENSORS.forEach((s, i) => {
      shown[i] += (target[i] - shown[i]) * 0.08;
      tags[i].value.textContent = `${fmt(shown[i], s.dec)} ${s.unit}`;
      sensorMeshes[i].getWorldPosition(tmp);
      tmp.project(camera);
      const x = (tmp.x * 0.5 + 0.5) * innerWidth;
      const y = (-tmp.y * 0.5 + 0.5) * innerHeight;
      tags[i].el.style.transform = `translate(${x}px, ${y}px)`;
      tags[i].el.style.opacity = String(on(i));
    });

    // Cámara: entra acercándose y luego se balancea despacio.
    const intro = 1 - Math.pow(1 - Math.min(1, t / 2600), 3);
    const ang = 0.62 + Math.sin(now / 9000) * 0.18 + mouse.x * 0.06;
    const radius = 80 - 18 * intro;
    camera.position.set(Math.sin(ang) * radius, 34 - 8 * intro + mouse.y * 2, Math.cos(ang) * radius);
    camera.lookAt(4, 5, 0);
    renderer.render(scene, camera);
  }

  return {
    title: "Gemelos digitales",
    className: "twin-slide",

    mount(section) {
      section.innerHTML = html;
      const canvas = document.createElement("canvas");
      canvas.className = "bg";
      section.prepend(canvas);
      const tagBox = section.querySelector(".tags");
      tags = SENSORS.map((s) => {
        const el = document.createElement("div");
        el.className = "tag";
        const card = document.createElement("div");
        card.className = "tag-card";
        const name = document.createElement("span");
        name.textContent = s.name;
        const value = document.createElement("b");
        card.append(name, value);
        el.append(card);
        tagBox.append(el);
        return { el, value };
      });

      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setClearColor(0x060c18, 1);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 300);
      build();
      addEventListener("pointermove", onPointer);
      this.resize();
    },

    resize() {
      if (!renderer) return;
      const w = innerWidth;
      const h = innerHeight;
      renderer.setSize(w, h, false);
      const full = w * 1.32;
      camera.aspect = full / h;
      camera.setViewOffset(full, h, 0, 0, w, h);
      camera.updateProjectionMatrix();
    },

    enter() {
      t0 = performance.now() - DEBUG_T;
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
