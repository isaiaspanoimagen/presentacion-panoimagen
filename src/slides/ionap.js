// Diapositiva 7 · Nace iONAP robotix (sorpresa)
// Primero se dibuja el logo en el centro; luego se aparta a la izquierda y
// arranca el robot 3D de la web de iONAP. El robot no sigue al ratón: sigue a
// la persona que ve la webcam, con la misma IA de la diapositiva 3.
import { createRobotArmScene } from "../lib/robot-arm-scene.ts";
import { loadDetector, openCamera, onCameraChange } from "../lib/detector.js";

const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;

// Momentos de la secuencia (ms desde que aparece la diapositiva).
const T_DOCK = 2700; // el logo se aparta a la izquierda
const T_ROBOT = 3100; // arranca el robot
const T_HUD = 3600; // visor, texto y cámara

const RETICLE_BASE = { search: 116, locked: 80 }; // px a 1920 de ancho
// Sin ver a nadie durante este tiempo, el robot vuelve a escanear (se alarga
// solo si el portátil tarda más en cada detección).
const LOST_MS = 1000;
const INSET = { w: 440, h: 248 };

const angleFormat = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "always",
});
const percentFormat = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

// Logo principal de iONAP robotix (ionap/logo/svg, versión para fondo oscuro),
// separado en grupos para animarlo por partes.
const LOGO = /* html */ `
<svg class="ion-svg" viewBox="-14 -46 467.07 274" role="img" aria-label="iONAP robotix">
  <defs><mask id="ionapMask" maskUnits="userSpaceOnUse" x="-100" y="-100" width="1300" height="500"><rect x="-100" y="-100" width="1300" height="500" fill="#fff"/><circle cx="380.92" cy="187.61" r="2.8" fill="#000"/><circle cx="437.07" cy="110" r="2.8" fill="#000"/><circle cx="437.07" cy="-30" r="2.8" fill="#000"/><circle cx="9" cy="-30" r="2.8" fill="#000"/></mask></defs>
  <g mask="url(#ionapMask)">
    <g class="l-letters">
      <g fill="#F4FAFB"><path d="M147,0 H165 V100 H147 Z M211,0 H229 V100 H211 Z M147,0 H168 L229,100 H208 Z"/><path d="M272.5,0 H291.5 L255,100 H236 Z M272.5,0 H291.5 L328,100 H309 Z M251,64 H313 V80 H251 Z"/><rect x="335" y="0" width="18" height="100"/></g>
      <g fill="none" stroke="#F4FAFB" stroke-width="18"><circle cx="83.5" cy="50" r="41.75"/><path d="M344,9 H385 A21,21 0 0 1 385,51 H344"/></g>
      <rect x="0" y="36" width="18" height="64" fill="#F4FAFB"/><rect x="0" y="10" width="18" height="18" fill="#F4FAFB"/>
    </g>
    <g class="l-robotix">
      <path transform="translate(-9,220) scale(0.12851,-0.12851)" d="M70 498H159V411L245 498H378V417H266L163 313V0H70Z" fill="#F4FAFB"/>
      <path transform="translate(41.51,220) scale(0.12851,-0.12851)" d="M60 96V402L156 498H422L517 402V96L422 0H156ZM379 81 424 125V373L379 417H198L153 373V125L198 81Z" fill="#F4FAFB"/>
      <path transform="translate(115.66,220) scale(0.12851,-0.12851)" d="M70 97V714H163V410L252 498H430L525 402V96L430 0H167ZM386 81 432 127V371L386 417H272L163 308V127L209 81Z" fill="#F4FAFB"/>
      <path transform="translate(190.84,220) scale(0.12851,-0.12851)" d="M60 96V402L156 498H422L517 402V96L422 0H156ZM379 81 424 125V373L379 417H198L153 373V125L198 81Z" fill="#F4FAFB"/>
      <path transform="translate(265,220) scale(0.12851,-0.12851)" d="M115 95V418H25V498H117V660H208V498H363V417H208V125L253 81H363V0H211Z" fill="#F4FAFB"/>
      <path transform="translate(316.14,220) scale(0.12851,-0.12851)" d="M65 609V659L100 695H153L188 659V609L153 573H100ZM80 498H173V0H80Z" fill="#F4FAFB"/>
      <path transform="translate(348.66,220) scale(0.12851,-0.12851)" d="M381 0 251 181 120 0H15L199 253L20 498H125L251 323L376 498H481L303 251L486 0Z" fill="#00B4E6"/>
    </g>
    <path class="l-slash" d="M395.89,157.5 L409.39,157.5 L443.82,110 L430.33,110 Z" fill="#00B4E6"/>
    <path class="l-line" pathLength="1" d="M437.07,110 V-30 H9 V5.25" stroke="#00B4E6" fill="none" stroke-width="10.93" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="l-cap" d="M-3.25,24 V5.25 H21.25 V24" stroke="#00B4E6" fill="none" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
    <g class="l-dots" fill="#00B4E6"><circle cx="380.92" cy="187.61" r="8"/><circle cx="437.07" cy="110" r="8"/><circle cx="437.07" cy="-30" r="8"/><circle cx="9" cy="-30" r="8"/></g>
  </g>
</svg>`;

const html = /* html */ `
<div class="ion-reticle" aria-hidden="true">
  <div class="ion-reticle-box"><span class="ion-reticle-label">Persona<span></span></span></div>
</div>
<div class="stage">
  <div class="ion-logo">${LOGO}</div>
  <div class="ion-left">
    <p class="ion-dobot"><span>Integrador certificado oficial</span><b>DOBOT</b></p>
    <figure class="ion-cam">
      <div class="ion-cam-view">
        <video muted playsinline></video>
        <canvas width="${INSET.w * 2}" height="${INSET.h * 2}"></canvas>
        <p class="ion-cam-msg"></p>
      </div>
      <figcaption><span class="ion-pulse"></span>Cámara · lo que ve el robot</figcaption>
    </figure>
  </div>
  <div class="ion-hud" aria-hidden="true">
    <span class="ion-tag ion-tag--tl"><span class="ion-pulse"></span>Visión en tiempo real</span>
    <span class="ion-tag ion-tag--tr">Inferencia en el borde · <b class="ion-ms">—</b></span>
    <span class="ion-tag ion-tag--bl"><span class="ion-led"></span><span class="ion-state">Buscando objetivo</span></span>
    <span class="ion-tag ion-tag--br ion-telemetry"></span>
  </div>
</div>
`;

export function createIonap() {
  let section, canvas, scene, reticleEl, confEl, stateEl, msEl, telemetryEl, hud, logo;
  let video, camCanvas, camCtx, camMsg;
  const reticle = { ...RETICLE_BASE };
  const viewOpts = { viewShift: 0.15, viewScale: 1.12, viewLift: 0.05 };
  let raf = 0;
  let running = false;
  let t0 = null;
  let phase = -1;
  let robotOn = false;

  // Cámara + detector
  let stream = null;
  let model = null;
  let session = 0;
  let target = null; // { u, v, score, box } en coordenadas normalizadas (ya en espejo)
  let lastSeen = -Infinity;
  let detectGap = 0; // ms entre detecciones (media móvil)
  let lastDetect = 0;
  const lostMs = () => Math.max(LOST_MS, detectGap * 2.5);
  const smooth = { u: 0.5, v: 0.35, ok: false };
  let frameRect = null;

  function setMsg(text) {
    camMsg.textContent = text;
    camMsg.hidden = !text;
  }

  function writeTelemetry(joints) {
    telemetryEl.textContent = joints
      .map((angle, i) => `J${i + 1} ${angleFormat.format(angle)}°`)
      .join("  ");
  }

  function ensureScene() {
    if (scene) return;
    try {
      scene = createRobotArmScene({
        canvas,
        reducedMotion: false,
        reticle,
        view: viewOpts,
        idleSpanMax: 2.7,
        onDetectChange: (on) => {
          section.toggleAttribute("data-detected", on);
          stateEl.textContent = on ? "Objetivo detectado" : "Buscando objetivo";
        },
        onTelemetry: writeTelemetry,
      });
      sizeScene();
    } catch {
      scene = null; // sin WebGL: queda el logo y el visor
    }
  }

  function sizeScene() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    reticle.search = RETICLE_BASE.search * s;
    reticle.locked = RETICLE_BASE.locked * s;
    section.style.setProperty("--ret-search", `${reticle.search}px`);
    section.style.setProperty("--ret-locked", `${reticle.locked}px`);
    // Centro del visor (x = 1250 en el escenario de 1920) en píxeles de pantalla.
    viewOpts.viewShift = (innerWidth - 1920 * s) / 2 / innerWidth + (1250 * s) / innerWidth - 0.5;
    scene?.resize(innerWidth, innerHeight);
    frameRect = null;
  }

  // ── Cámara ────────────────────────────────────────────────────────────────
  async function startCamera() {
    const my = ++session;
    setMsg("Iniciando cámara…");
    try {
      stream = await openCamera();
    } catch {
      if (my === session) setMsg("Sin cámara: el robot escanea solo");
      return;
    }
    if (my !== session) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    video.srcObject = stream;
    video.play().catch(() => {});
    setMsg(model ? "" : "Cargando la IA…");
    try {
      model = await loadDetector();
    } catch {
      if (my === session) setMsg("No se ha podido cargar el modelo de IA");
      return;
    }
    if (my !== session) return;
    setMsg("");
    detectLoop(my);
  }

  function stopCamera() {
    session++;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    target = null;
    lastSeen = -Infinity;
    detectGap = 0;
    lastDetect = 0;
    smooth.ok = false;
  }

  async function detectLoop(my) {
    while (my === session) {
      if (video.readyState >= 2 && video.videoWidth) {
        const t = performance.now();
        let dets = [];
        try {
          dets = await model.detect(video, 6, 0.45);
        } catch {
          /* fotograma perdido */
        }
        if (my !== session) return;
        const end = performance.now();
        msEl.textContent = `${Math.round(end - t)} ms`;
        if (lastDetect) detectGap = detectGap ? detectGap * 0.8 + (end - lastDetect) * 0.2 : end - lastDetect;
        lastDetect = end;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        // La persona más grande (la más cercana a la cámara).
        let best = null;
        for (const d of dets) {
          if (d.class !== "person") continue;
          if (!best || d.bbox[2] * d.bbox[3] > best.bbox[2] * best.bbox[3]) best = d;
        }
        if (best) {
          const [x, y, w, h] = best.bbox;
          target = {
            // Espejo, como en la diapositiva 3; apunta a la cabeza.
            u: 1 - (x + w / 2) / vw,
            v: (y + Math.min(h, w * 1.6) * 0.18) / vh,
            score: best.score,
            box: { x: 1 - (x + w) / vw, y: y / vh, w: w / vw, h: h / vh },
          };
          lastSeen = performance.now();
        }
      }
      await new Promise((r) => requestAnimationFrame(r));
    }
  }

  function drawInset(now) {
    const W = camCanvas.width;
    const H = camCanvas.height;
    camCtx.fillStyle = "#05070d";
    camCtx.fillRect(0, 0, W, H);
    if (!stream || video.readyState < 2 || !video.videoWidth) return;
    // Cubrir el recuadro, en espejo.
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const k = Math.max(W / vw, H / vh);
    const dw = vw * k;
    const dh = vh * k;
    const ox = (W - dw) / 2;
    const oy = (H - dh) / 2;
    camCtx.save();
    camCtx.translate(W, 0);
    camCtx.scale(-1, 1);
    camCtx.drawImage(video, ox, oy, dw, dh);
    camCtx.restore();
    camCtx.fillStyle = "rgba(4, 20, 40, 0.28)";
    camCtx.fillRect(0, 0, W, H);

    if (target && now - lastSeen < lostMs()) {
      const b = target.box;
      const x = ox + b.x * dw;
      const y = oy + b.y * dh;
      const w = b.w * dw;
      const h = b.h * dh;
      const c = section.hasAttribute("data-detected") ? "#4aff92" : "#1fcee3";
      const L = Math.min(40, w / 3, h / 3);
      camCtx.strokeStyle = c;
      camCtx.lineWidth = 6;
      camCtx.beginPath();
      for (const [px, py, dx, dy] of [
        [x, y, 1, 1],
        [x + w, y, -1, 1],
        [x, y + h, 1, -1],
        [x + w, y + h, -1, -1],
      ]) {
        camCtx.moveTo(px + dx * L, py);
        camCtx.lineTo(px, py);
        camCtx.lineTo(px, py + dy * L);
      }
      camCtx.stroke();
      // Punto al que apunta el robot.
      camCtx.fillStyle = c;
      camCtx.beginPath();
      camCtx.arc(ox + smooth.u * dw, oy + smooth.v * dh, 7, 0, Math.PI * 2);
      camCtx.fill();
    }
  }

  // ── Bucle ─────────────────────────────────────────────────────────────────
  function setPhase(t) {
    const next = t >= T_HUD ? 3 : t >= T_ROBOT ? 2 : t >= T_DOCK ? 1 : 0;
    if (next === phase) return;
    phase = next;
    section.classList.toggle("p-dock", phase >= 1);
    section.classList.toggle("p-robot", phase >= 2);
    section.classList.toggle("p-hud", phase >= 3);
    if (phase >= 2 && !robotOn && scene) {
      robotOn = true;
      scene.reboot();
      scene.setActive(true);
    }
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    // Cuenta desde el primer fotograma: si la página aún está cargando, las
    // fases no se atropellan.
    if (t0 === null) t0 = now - DEBUG_T;
    setPhase(now - t0);

    const tracking = robotOn && target && now - lastSeen < lostMs();
    if (tracking) {
      const a = smooth.ok ? 0.22 : 1;
      smooth.u += (target.u - smooth.u) * a;
      smooth.v += (target.v - smooth.v) * a;
      smooth.ok = true;
      frameRect ||= hud.getBoundingClientRect();
      const r = frameRect;
      const x = r.left + r.width * (0.1 + 0.8 * smooth.u);
      const y = r.top + r.height * (0.08 + 0.72 * Math.min(1, smooth.v));
      scene?.setPointer(x, y);
      reticleEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      confEl.textContent = `${percentFormat.format(target.score * 100)} %`;
    } else {
      smooth.ok = false;
      scene?.clearPointer();
    }
    section.toggleAttribute("data-tracking", !!tracking);
    drawInset(now);
  }

  return {
    title: "Nace iONAP robotix",
    className: "ion-slide",

    mount(sec) {
      section = sec;
      section.innerHTML = html;
      canvas = document.createElement("canvas");
      canvas.className = "bg ion-canvas";
      section.prepend(canvas);
      reticleEl = section.querySelector(".ion-reticle");
      confEl = section.querySelector(".ion-reticle-label span");
      stateEl = section.querySelector(".ion-state");
      msEl = section.querySelector(".ion-ms");
      telemetryEl = section.querySelector(".ion-telemetry");
      hud = section.querySelector(".ion-hud");
      logo = section.querySelector(".ion-logo");
      // El vídeo está en la página (tapado por el lienzo): fuera de ella,
      // Chrome podría pausarlo.
      video = section.querySelector(".ion-cam video");
      camCanvas = section.querySelector(".ion-cam canvas");
      camCtx = camCanvas.getContext("2d");
      camMsg = section.querySelector(".ion-cam-msg");
      setMsg("");
      // Si el móvil se conecta o se desconecta en plena diapositiva, se cambia de cámara.
      onCameraChange(() => {
        if (!running) return;
        stopCamera();
        startCamera();
      });
      ensureScene();
    },

    resize() {
      if (section) sizeScene();
    },

    enter() {
      t0 = null;
      phase = -1;
      robotOn = false;
      section.classList.remove("p-dock", "p-robot", "p-hud");
      // Reinicia las animaciones del logo.
      logo.classList.remove("play");
      void logo.offsetWidth;
      logo.classList.add("play");
      frameRect = null;
      running = true;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
      startCamera();
    },

    leave() {
      running = false;
      cancelAnimationFrame(raf);
      scene?.setActive(false);
      robotOn = false;
      stopCamera();
      section.removeAttribute("data-detected");
      section.removeAttribute("data-tracking");
    },
  };
}
