// Motor de la presentación: navegación con teclado / mando presentador,
// pasos dentro de una diapositiva, pantalla completa y escalado del escenario.
import "./styles.css";
import { createPortada } from "./slides/portada.js";
import { createQuienes } from "./slides/quienes.js";
import { createIA } from "./slides/ia.js";
import { createAgro } from "./slides/agro.js";
import { createGemelos } from "./slides/gemelos.js";
import { createProgramacion } from "./slides/programacion.js";
import { createIonap } from "./slides/ionap.js";
import { createFrankfurt } from "./slides/frankfurt.js";
import { createCierre } from "./slides/cierre.js";
import { loadDetector, warmUpCamera } from "./lib/detector.js";
import { wantYolo, loadYolo } from "./lib/yolo.js";
import { startPhone, togglePairing } from "./lib/phone.js";

const slides = [
  createPortada(),
  createQuienes(),
  createIA(),
  createAgro(),
  createGemelos(),
  createProgramacion(),
  createIonap(),
  createFrankfurt(),
  createCierre(),
];

const deck = document.getElementById("deck");
const bar = document.querySelector("#progress span");
const hint = document.getElementById("hint");

for (const s of slides) {
  s.section = document.createElement("section");
  s.section.className = "slide " + (s.className || "");
  s.section.setAttribute("aria-label", s.title);
  deck.appendChild(s.section);
}

let cur = -1;
let step = 0;

function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  document.documentElement.style.setProperty("--s", s);
  for (const sl of slides) sl.resize?.();
}

function go(i, atStep = 0) {
  i = Math.max(0, Math.min(slides.length - 1, i));
  if (i === cur) return;
  const prev = slides[cur];
  if (prev) {
    prev.section.classList.remove("is-active");
    prev.section.classList.add("is-leaving");
    setTimeout(() => {
      prev.section.classList.remove("is-leaving");
      if (slides[cur] !== prev) prev.leave?.();
    }, 950);
  }
  cur = i;
  step = Math.min(atStep, slides[i].steps || 0);
  const sl = slides[i];
  sl.section.classList.add("is-active");
  sl.enter?.(step);
  document.body.classList.toggle("on-cover", i === 0);
  bar.style.width = (i / (slides.length - 1)) * 100 + "%";
  history.replaceState(null, "", `#/${i + 1}` + (step ? `/${step}` : ""));
}

function next() {
  const sl = slides[cur];
  if (step < (sl.steps || 0)) {
    step++;
    sl.step?.(step);
    history.replaceState(null, "", `#/${cur + 1}/${step}`);
  } else {
    go(cur + 1, 0);
  }
}

function prev() {
  if (cur > 0) go(cur - 1, slides[cur - 1].steps || 0);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}

addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  hint.classList.add("gone");
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case " ":
    case "Enter":
      e.preventDefault();
      next();
      break;
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
    case "Backspace":
      e.preventDefault();
      prev();
      break;
    case "Home":
      go(0);
      break;
    case "End":
      go(slides.length - 1);
      break;
    case "f":
    case "F":
      toggleFullscreen();
      break;
    case "m":
    case "M":
      togglePairing();
      break;
  }
});

// Ocultar el cursor cuando nadie lo mueve.
let idleTimer;
addEventListener("pointermove", () => {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add("idle"), 2500);
});
setTimeout(() => hint.classList.add("gone"), 6000);

addEventListener("resize", fit);

async function start() {
  // ?t=… adelanta las animaciones (solo para revisar el resultado final).
  if (new URLSearchParams(location.search).has("t")) document.body.classList.add("no-anim");
  await Promise.all(slides.map((s) => s.mount?.(s.section)));
  fit();
  const [, n, st] = location.hash.match(/^#\/(\d+)(?:\/(\d+))?/) || [];
  go(n ? Number(n) - 1 : 0, st ? Number(st) : 0);

  // Prepara la demo de IA mientras se ve la portada: permiso de cámara y
  // modelo cargado, para que en la diapositiva 3 arranque al instante.
  startPhone();
  setTimeout(() => {
    warmUpCamera();
    loadDetector().catch(() => {});
    if (wantYolo()) loadYolo().catch(() => {});
  }, 800);
}

start();
