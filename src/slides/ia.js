// Diapositiva 3 · Inteligencia artificial
// Los cuatro servicios de IA a la izquierda; a la derecha, la webcam del
// portátil con detección de objetos en tiempo real (COCO-SSD en el navegador).
import { loadDetector, openCamera, labelsES, cameraIsPhone, onCameraChange } from "../lib/detector.js";
import { wantYolo, loadYolo, onYoloProgress } from "../lib/yolo.js";

const NOTE_LAPTOP = "La IA se ejecuta en este portátil: ninguna imagen sale a internet.";
const NOTE_PHONE = "La IA se ejecuta en este portátil; la imagen llega desde un móvil a través de nuestro servidor.";

const PANEL_W = 940;
const PANEL_H = 620;

const icon = {
  chat: '<path d="M6 8h32v22H20l-9 8v-8H6z"/><path d="M14 17h16M14 23h10"/>',
  data: '<path d="M6 38h32"/><path d="M11 32V22M19 32V12M27 32V18M35 32V8"/>',
  eye: '<path d="M3 22s7-12 19-12 19 12 19 12-7 12-19 12S3 22 3 22z"/><circle cx="22" cy="22" r="6"/>',
  idea: '<path d="M16 31c0-4-6-7-6-14a12 12 0 0 1 24 0c0 7-6 10-6 14z"/><path d="M17 36h10M19 41h6"/>',
};
const svg = (d) => `<svg viewBox="0 0 44 44" aria-hidden="true">${d}</svg>`;

const html = /* html */ `
<div class="stage">
  <h2 class="title reveal" style="--d:.1s">Inteligencia artificial</h2>
  <div class="ai">
    <div class="ai-left">
      <ul class="ai-list">
        <li class="reveal" style="--d:.25s">${svg(icon.chat)}<span>Chatbots con IA</span></li>
        <li class="reveal" style="--d:.4s">${svg(icon.data)}<span>Gestión y visualización de datos con&nbsp;IA</span></li>
        <li class="reveal live" style="--d:.55s">${svg(icon.eye)}<span>Visión artificial con IA<em><i></i>En directo</em></span></li>
        <li class="reveal" style="--d:.7s">${svg(icon.idea)}<span>Consultoría y asesoramiento en&nbsp;IA</span></li>
      </ul>
      <p class="cam-note reveal" style="--d:.9s">${NOTE_LAPTOP}</p>
    </div>
    <figure class="cam reveal" style="--d:.5s">
      <video muted playsinline></video>
      <canvas width="${PANEL_W}" height="${PANEL_H}"></canvas>
      <div class="cam-badge"><i></i>En directo</div>
      <p class="cam-msg">Iniciando cámara…</p>
      <figcaption>
        <span class="cam-model">Modelo COCO-SSD · reconoce 80 tipos de objetos</span>
        <span class="cam-stats"></span>
      </figcaption>
    </figure>
  </div>
</div>
`;

const iou = (a, b) => {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
};

export function createIA() {
  let canvas, ctx, msg, stats, note, video, modelEl;
  let stream = null;
  let model = null;
  let yolo = false; // ¿el modelo cargado es YOLO (601 clases)?
  let running = false;
  let raf = 0;
  let busy = false;
  let tracks = [];
  let inferTimes = [];
  let session = 0;

  // Cuánto se mantiene un recuadro sin nueva detección: depende de lo rápido
  // que vaya el portátil, para que no parpadeen en equipos lentos.
  const hold = () => Math.max(450, inferTimes.length ? 2600 / inferTimes.length : 1200);

  function setMsg(text) {
    msg.textContent = text;
    msg.hidden = !text;
  }

  // Ajuste "cover" del vídeo dentro del panel, en espejo (como un selfie).
  function fit() {
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const cw = canvas.width;
    const ch = canvas.height;
    const s = Math.max(cw / vw, ch / vh);
    return { s, dx: (cw - vw * s) / 2, dy: (ch - vh * s) / 2, cw, ch };
  }

  async function detect() {
    if (!running || busy || !model || video.readyState < 2) return;
    busy = true;
    const t = performance.now();
    try {
      const dets = await model.detect(video, 20, yolo ? 0.35 : 0.5);
      const now = performance.now();
      inferTimes.push(now);
      inferTimes = inferTimes.filter((x) => now - x < 1000);
      const { s, dx, dy, cw } = fit();
      for (const tr of tracks) tr.matched = false;
      for (const d of dets) {
        const [x, y, w, h] = d.bbox;
        const box = [cw - (dx + (x + w) * s), dy + y * s, w * s, h * s];
        let best = null;
        let bestIou = 0.25;
        for (const tr of tracks) {
          if (tr.matched || tr.cls !== d.class) continue;
          const v = iou(tr.target, box);
          if (v > bestIou) { best = tr; bestIou = v; }
        }
        if (!best) {
          best = { cls: d.class, label: d.label || labelsES[d.class] || d.class, box: box.slice(), target: box, alpha: 0 };
          tracks.push(best);
        }
        best.target = box;
        best.score = d.score;
        best.matched = true;
        best.seen = now;
      }
      stats.textContent = `${dets.length} ${dets.length === 1 ? "objeto" : "objetos"} · ${inferTimes.length} detecciones/s · ${Math.round(now - t)} ms${yolo ? " · " + model.backend : ""}`;
    } catch {
      /* un fotograma fallido no detiene la demo */
    }
    busy = false;
  }

  function drawBox(tr, k) {
    const [x, y, w, h] = tr.box;
    ctx.globalAlpha = tr.alpha;
    ctx.lineWidth = 2 * k;
    ctx.strokeStyle = "rgba(57, 168, 255, 0.45)";
    ctx.strokeRect(x, y, w, h);

    const c = Math.min(42 * k, w * 0.25, h * 0.25);
    ctx.lineWidth = 5 * k;
    ctx.strokeStyle = "#39a8ff";
    ctx.beginPath();
    ctx.moveTo(x, y + c); ctx.lineTo(x, y); ctx.lineTo(x + c, y);
    ctx.moveTo(x + w - c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + c);
    ctx.moveTo(x + w, y + h - c); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - c, y + h);
    ctx.moveTo(x + c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - c);
    ctx.stroke();

    const text = `${tr.label}  ${Math.round(tr.score * 100)} %`;
    ctx.font = `700 ${26 * k}px Lato, sans-serif`;
    const tw = ctx.measureText(text).width;
    const ph = 40 * k;
    const lx = Math.min(Math.max(0, x), canvas.width - tw - 24 * k);
    const ly = y - ph - 6 * k < 0 ? y + 6 * k : y - ph - 6 * k;
    ctx.fillStyle = "#0796fe";
    ctx.beginPath();
    ctx.roundRect(lx, ly, tw + 24 * k, ph, 8 * k);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, lx + 12 * k, ly + ph / 2 + 1 * k);
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    detect();
    const { s, dx, dy, cw, ch } = fit();
    const k = cw / PANEL_W;
    ctx.clearRect(0, 0, cw, ch);
    if (video.readyState >= 2) {
      ctx.save();
      ctx.translate(cw, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, dx, dy, video.videoWidth * s, video.videoHeight * s);
      ctx.restore();
      ctx.fillStyle = "rgba(3, 18, 40, 0.18)";
      ctx.fillRect(0, 0, cw, ch);

      // Línea de escaneo.
      const sy = ((now / 2800) % 1) * ch;
      const g = ctx.createLinearGradient(0, sy - 60 * k, 0, sy);
      g.addColorStop(0, "rgba(7, 150, 254, 0)");
      g.addColorStop(1, "rgba(7, 150, 254, 0.28)");
      ctx.fillStyle = g;
      ctx.fillRect(0, sy - 60 * k, cw, 60 * k);
    }

    for (const tr of tracks) {
      for (let i = 0; i < 4; i++) tr.box[i] += (tr.target[i] - tr.box[i]) * 0.35;
      const want = now - tr.seen < hold() ? 1 : 0;
      tr.alpha += (want - tr.alpha) * (want ? 0.25 : 0.12);
    }
    tracks = tracks.filter((tr) => tr.alpha > 0.02 || now - tr.seen < hold());
    for (const tr of tracks) drawBox(tr, k);
  }

  async function start() {
    const my = ++session;
    note.textContent = cameraIsPhone() ? NOTE_PHONE : NOTE_LAPTOP;
    setMsg("Iniciando cámara…");
    try {
      stream = await openCamera();
    } catch {
      setMsg("No se ha podido abrir la cámara");
      return;
    }
    if (my !== session) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    video.srcObject = stream;
    video.play().catch(() => {});
    setMsg(model ? "" : "Cargando la IA…");
    if (!model && wantYolo()) {
      // YOLO (601 clases): se descarga la primera vez; si falla, COCO-SSD.
      const off = onYoloProgress((p) => {
        if (my === session && p > 0 && p < 100) setMsg(`Cargando la IA… ${p} %`);
      });
      try {
        model = await loadYolo();
        yolo = true;
      } catch {
        /* sigue con COCO-SSD */
      }
      off();
      if (my !== session) return;
    }
    try {
      if (!model) model = await loadDetector();
      if (my === session) setMsg("");
    } catch {
      if (my === session) setMsg("No se ha podido cargar el modelo de IA");
    }
    modelEl.textContent = yolo
      ? `Modelo YOLOv8x · ${model.classes} tipos de objetos`
      : "Modelo COCO-SSD · reconoce 80 tipos de objetos";
  }

  function stop() {
    session++;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
  }

  return {
    title: "Inteligencia artificial",
    className: "ai-slide",

    mount(section) {
      section.innerHTML = html;
      canvas = section.querySelector(".cam canvas");
      ctx = canvas.getContext("2d");
      msg = section.querySelector(".cam-msg");
      stats = section.querySelector(".cam-stats");
      note = section.querySelector(".cam-note");
      modelEl = section.querySelector(".cam-model");
      // Si el móvil se conecta o se desconecta en plena diapositiva, se cambia de cámara.
      onCameraChange(() => {
        if (!running) return;
        stop();
        tracks = [];
        start();
      });
      // El vídeo está en la página (tapado por el lienzo): si estuviera fuera,
      // Chrome podría pausarlo para ahorrar energía.
      video = section.querySelector(".cam video");
      video.muted = true;
      this.resize();
    },

    resize() {
      const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--s")) || 1;
      const r = Math.min(2, Math.max(0.5, s * (devicePixelRatio || 1)));
      canvas.width = Math.round(PANEL_W * r);
      canvas.height = Math.round(PANEL_H * r);
    },

    enter() {
      running = true;
      tracks = [];
      stats.textContent = "";
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
      start();
    },

    leave() {
      running = false;
      cancelAnimationFrame(raf);
      stop();
    },
  };
}
