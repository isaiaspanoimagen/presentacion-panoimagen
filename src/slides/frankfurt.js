// Diapositiva 8 · Formación en Frankfurt
// Vuelve el globo de la diapositiva 2: un arco de luz vuela de Logroño a
// Frankfurt, el globo gira para seguirlo y, al llegar, aparece la foto.
import * as THREE from "three";
import { D2R, xyz, buildGlobe, createPin, toScreen } from "../lib/globe.js";
import fotoHumanoide from "../../assets/fotos/dobot-humanoide.jpeg";

const LOG = { lon: -2.47566, lat: 42.46046 }; // Avda. de Burgos, 96 · Logroño
const FRA = { lon: 8.6821, lat: 50.1109 }; // Frankfurt am Main
// Al final el globo mira un poco al este de Frankfurt, para que la ciudad quede
// a la izquierda y la foto quepa a su derecha.
const END_VIEW = { lon: FRA.lon + 11, lat: FRA.lat - 2.5 };

const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;
const FLY_AT = 700;
const FLY_MS = 3000;
const LAND = FLY_AT + FLY_MS;
const PHOTO_AT = LAND + 350;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const lerp = (a, b, k) => a + (b - a) * k;

function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.25, "rgba(170,220,255,0.9)");
  grd.addColorStop(1, "rgba(40,140,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const html = /* html */ `
<div class="scrim"></div>
<div class="stage">
  <div class="fra">
    <h2 class="title reveal" style="--d:.15s">Formación en Frankfurt</h2>
    <p class="statement reveal" style="--d:.35s">Empezamos con una formación en las oficinas europeas de Dobot&nbsp;Robotics, en&nbsp;Frankfurt.</p>
    <h3 class="fra-sub reveal" style="--d:4.1s">Lo que aprendimos</h3>
    <ul class="fra-chips">
      <li class="reveal" style="--d:4.3s">Brazos robóticos</li>
      <li class="reveal" style="--d:4.45s">Visión artificial</li>
      <li class="reveal" style="--d:4.6s">Comunicaciones Modbus, TCP/IP y&nbsp;E/S</li>
      <li class="reveal" style="--d:4.75s">Paletizado</li>
      <li class="reveal" style="--d:4.9s">Soldadura</li>
    </ul>
  </div>
  <figure class="fra-photo">
    <div class="fra-photo-img"><img src="${fotoHumanoide}" alt="Robot humanoide de Dobot en sus oficinas europeas de Frankfurt"></div>
    <figcaption>Robot humanoide de Dobot</figcaption>
  </figure>
</div>
<div class="pin-label fra-log"><div class="txt"><b>Logroño</b></div></div>
<div class="pin-label fra-pin"><div class="txt"><b>Frankfurt</b><span>Oficinas europeas de Dobot Robotics</span></div></div>
`;

export function createFrankfurt() {
  let section, renderer, scene, camera, globe, logPin, fraPin, arc, head, labelLog, labelFra;
  let raf = 0;
  let running = false;
  let t0 = null;
  const mouse = new THREE.Vector2();
  const tmp = new THREE.Vector3();

  function onPointer(e) {
    mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  }

  function buildArc() {
    // Ruta por el círculo máximo, levantada sobre la superficie.
    const A = new THREE.Vector3(...xyz(LOG.lon, LOG.lat));
    const B = new THREE.Vector3(...xyz(FRA.lon, FRA.lat));
    const ang = A.angleTo(B);
    const pts = [];
    for (let i = 0; i <= 96; i++) {
      const s = i / 96;
      const p = A.clone()
        .multiplyScalar(Math.sin((1 - s) * ang))
        .add(B.clone().multiplyScalar(Math.sin(s * ang)))
        .divideScalar(Math.sin(ang));
      pts.push(p.multiplyScalar(1.004 + 0.045 * Math.sin(Math.PI * s)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uProg: { value: 0 }, uTime: { value: 0 }, uLanded: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform float uProg; uniform float uTime; uniform float uLanded; varying vec2 vUv;
        void main(){
          float u = vUv.x;
          if (u > uProg) discard;
          float headGlow = smoothstep(uProg - 0.18, uProg, u) * (1.0 - uLanded);
          float pulse = smoothstep(0.85, 1.0, fract(u * 2.0 - uTime * 0.45)) * uLanded;
          vec3 c = mix(vec3(0.05, 0.5, 1.0), vec3(0.85, 0.95, 1.0), max(headGlow, pulse));
          float a = 0.55 + 0.45 * max(headGlow, pulse);
          gl_FragColor = vec4(c * a, 1.0);
        }`,
    });
    arc = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.0032, 8, false), mat);
    arc.userData.curve = curve;
    globe.add(arc);

    const hg = new THREE.BufferGeometry();
    hg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    head = new THREE.Points(
      hg,
      new THREE.PointsMaterial({ map: dotTexture(), size: 0.11, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    globe.add(head);
  }

  function placeLabel(el, pin, opacity) {
    const { x, y } = toScreen(pin, camera, tmp);
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.opacity = String(opacity);
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (t0 === null) t0 = now - DEBUG_T;
    const t = now - t0;

    // Vuelo: progreso del arco y giro del globo para seguirlo.
    const f = ease(clamp01((t - FLY_AT) / FLY_MS));
    const view = { lon: lerp(LOG.lon, END_VIEW.lon, f), lat: lerp(LOG.lat, END_VIEW.lat, f) };
    const idle = clamp01((t - LAND) / 2000);
    globe.rotation.x = view.lat * D2R + Math.sin(now / 2600) * 0.01 * idle;
    globe.rotation.y = -view.lon * D2R + Math.sin(now / 3100) * 0.015 * idle;
    // Se aleja un poco a mitad del vuelo y se acerca al llegar.
    const dist = lerp(2.6, 2.35, f) + Math.sin(Math.PI * f) * 0.45;

    camera.position.x += (mouse.x * 0.1 - camera.position.x) * 0.04;
    camera.position.y += (mouse.y * 0.07 - camera.position.y) * 0.04;
    camera.position.z = dist;
    camera.lookAt(0, 0, 0);

    arc.material.uniforms.uProg.value = f;
    arc.material.uniforms.uTime.value = now / 1000;
    arc.material.uniforms.uLanded.value = clamp01((t - LAND) / 600);
    const hp = arc.userData.curve.getPoint(Math.min(f, 0.999));
    head.geometry.attributes.position.setXYZ(0, hp.x, hp.y, hp.z);
    head.geometry.attributes.position.needsUpdate = true;
    head.material.opacity = f > 0 ? 1 - clamp01((t - LAND) / 500) : 0;

    logPin.update(1, now);
    fraPin.update(clamp01((t - LAND + 100) / 600), now);

    placeLabel(labelLog, logPin.pin, 1 - clamp01((t - FLY_AT - 600) / 700));
    placeLabel(labelFra, fraPin.pin, clamp01((t - LAND - 200) / 500));
    section.classList.toggle("landed", t >= PHOTO_AT);

    renderer.render(scene, camera);
  }

  return {
    title: "Formación en Frankfurt",
    className: "fra-slide",

    mount(sec) {
      section = sec;
      section.innerHTML = html;
      const canvas = document.createElement("canvas");
      canvas.className = "bg";
      section.prepend(canvas);
      labelLog = section.querySelector(".fra-log");
      labelFra = section.querySelector(".fra-pin");

      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setClearColor(0x060c18, 1);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 100);

      globe = buildGlobe(scene);
      // Sin haz de luz: aquí las balizas se ven de lado.
      logPin = createPin(globe, LOG.lon, LOG.lat, { beam: false, rings: false });
      fraPin = createPin(globe, FRA.lon, FRA.lat, { beam: false });
      buildArc();

      addEventListener("pointermove", onPointer);
      this.resize();
    },

    resize() {
      if (!renderer) return;
      const w = innerWidth;
      const h = innerHeight;
      renderer.setSize(w, h, false);
      // Mismo encuadre que en la diapositiva 2: el globo al 70 % del ancho.
      const full = w * 1.4;
      camera.aspect = full / h;
      camera.setViewOffset(full, h, 0, 0, w, h);
      camera.updateProjectionMatrix();
    },

    enter() {
      t0 = null;
      section.classList.remove("landed");
      labelLog.style.opacity = "0";
      labelFra.style.opacity = "0";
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
