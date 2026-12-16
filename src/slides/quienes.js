// Diapositiva 2 · Quiénes somos
// Texto y cifras a la izquierda; a la derecha, un globo 3D (costas y fronteras de
// Natural Earth, el mismo que usa la web) que gira y se acerca hasta Logroño.
import * as THREE from "three";
import { D2R, buildGlobe, createPin, toScreen } from "../lib/globe.js";
import selloJEI from "../../assets/sellos/joven-empresa-innovadora.png";
import selloPyme from "../../assets/sellos/pyme-innovadora.png";
import selloKit from "../../assets/sellos/kit-digital.png";

const HQ = { lon: -2.47566, lat: 42.46046 }; // Avenida de Burgos, 96 · Logroño
const SPIN_MS = 3000;
const PIN_AT = 3100;
const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0; // solo para pruebas

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

const html = /* html */ `
<div class="scrim"></div>
<div class="stage">
  <div class="about">
    <h2 class="title reveal" style="--d:.15s">Quiénes somos</h2>
    <p class="statement reveal" style="--d:.3s">Programación de soluciones tecnológicas potenciadas con IA</p>
    <div class="stats">
      <div class="stat reveal" style="--d:.55s"><b data-from="2000" data-to="2014">2014</b><span>Año de fundación</span></div>
      <div class="stat reveal" style="--d:.7s"><b data-from="0" data-to="11">11</b><span>Compañeros</span></div>
      <div class="stat reveal" style="--d:.85s"><b data-from="0" data-to="25">25</b><span>Proyectos</span></div>
      <div class="stat reveal" style="--d:1s"><b>Logroño</b><span>Sede</span></div>
    </div>
    <div class="seals reveal" style="--d:1.3s">
      <div class="seal"><img src="${selloJEI}" alt="Sello Joven Empresa Innovadora, AENOR conform EA 0043" style="height:112px"></div>
      <div class="seal"><img src="${selloPyme}" alt="Sello PYME Innovadora, Ministerio de Ciencia e Innovación" style="height:112px"></div>
      <div class="seal"><img src="${selloKit}" alt="Kit Digital: Gobierno de España, red.es, Plan de Recuperación y NextGenerationEU" style="height:56px"></div>
    </div>
  </div>
</div>
<div class="pin-label">
  <div class="txt"><b>Logroño</b><span>Avda. de Burgos, 96</span></div>
</div>
`;

export function createQuienes() {
  let renderer, scene, camera, globe, hq, label, counters;
  let raf = 0;
  let running = false;
  let t0 = 0;
  const mouse = new THREE.Vector2();
  const tmp = new THREE.Vector3();

  const start = { x: HQ.lat * D2R * 0.2, y: -HQ.lon * D2R - 2.6 };
  const end = { x: HQ.lat * D2R, y: -HQ.lon * D2R };

  function onPointer(e) {
    mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  }

  function countUp(now) {
    const k = clamp01((now - t0 - 700) / 1700);
    const e = 1 - Math.pow(1 - k, 4);
    for (const el of counters) {
      const from = Number(el.dataset.from);
      const to = Number(el.dataset.to);
      el.textContent = String(Math.round(from + (to - from) * e));
    }
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const t = now - t0;

    // Giro hasta Logroño y acercamiento de la cámara.
    const k = ease(clamp01(t / SPIN_MS));
    const idle = clamp01((t - SPIN_MS) / 2000);
    globe.rotation.x = start.x + (end.x - start.x) * k + Math.sin(now / 2600) * 0.015 * idle;
    globe.rotation.y = start.y + (end.y - start.y) * k + Math.sin(now / 3100) * 0.025 * idle;
    const dist = 6.8 + (2.6 - 6.8) * ease(clamp01((t - 300) / (SPIN_MS - 300)));

    camera.position.x += (mouse.x * 0.12 - camera.position.x) * 0.04;
    camera.position.y += (mouse.y * 0.08 - camera.position.y) * 0.04;
    camera.position.z = dist;
    camera.lookAt(0, 0, 0);

    // Baliza en la sede.
    hq.update(clamp01((t - PIN_AT) / 600), now);

    // Etiqueta HTML pegada a la baliza.
    const { x, y } = toScreen(hq.pin, camera, tmp);
    label.style.transform = `translate(${x}px, ${y}px)`;
    label.style.opacity = String(clamp01((t - PIN_AT - 300) / 500));

    countUp(now);
    renderer.render(scene, camera);
  }

  return {
    title: "Quiénes somos",
    className: "about-slide",

    mount(section) {
      section.innerHTML = html;
      const canvas = document.createElement("canvas");
      canvas.className = "bg";
      section.prepend(canvas);
      label = section.querySelector(".pin-label");
      counters = [...section.querySelectorAll("[data-to]")];

      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setClearColor(0x060c18, 1);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 100);

      globe = buildGlobe(scene);
      hq = createPin(globe, HQ.lon, HQ.lat);

      addEventListener("pointermove", onPointer);
      this.resize();
    },

    resize() {
      if (!renderer) return;
      const w = innerWidth;
      const h = innerHeight;
      renderer.setSize(w, h, false);
      // Encuadre desplazado: el centro del globo queda al 70 % del ancho.
      const full = w * 1.4;
      camera.aspect = full / h;
      camera.setViewOffset(full, h, 0, 0, w, h);
      camera.updateProjectionMatrix();
    },

    enter() {
      t0 = performance.now() - DEBUG_T;
      for (const el of counters) el.textContent = el.dataset.from;
      label.style.opacity = "0";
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
