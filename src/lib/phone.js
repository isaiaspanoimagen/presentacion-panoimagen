// Cámara del móvil (opcional). Si la presentación se abre desde el servidor con
// ?k=CÓDIGO, recibe por WebSocket las imágenes que envía la página /movil/ y las
// ofrece a las diapositivas 3 y 7 como si fueran una webcam más. Sin código, o
// abierta como archivo, todo sigue usando la webcam del portátil.
import QRCode from "qrcode";

const KEY = new URLSearchParams(location.search).get("k");
export const phoneEnabled = !!KEY && location.protocol !== "file:";
const FRAME_TIMEOUT = 10000; // sin imágenes durante este tiempo, se vuelve a la webcam
// (si el móvil se desconecta de verdad, el servidor lo avisa al momento)

// Lienzo donde se pintan las imágenes recibidas; de él sale el vídeo.
const canvas = document.createElement("canvas");
canvas.width = 640;
canvas.height = 360;
canvas.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none";
const ctx = canvas.getContext("2d");

let ws = null;
let active = false; // llegan imágenes del móvil
let phoneOnline = false; // el móvil está conectado al servidor
let mirror = false; // cámara frontal del móvil: se ve en espejo, como la del portátil
let lastFrame = 0;
let decoding = false;
let overlay = null;
const listeners = new Set();

function setActive(v) {
  if (v === active) return;
  active = v;
  for (const f of listeners) f(active);
  updatePairing();
}

async function onFrame(blob) {
  if (decoding) return; // si el portátil va justo, se salta imágenes en vez de acumularlas
  decoding = true;
  try {
    const bmp = await createImageBitmap(blob);
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
      canvas.width = bmp.width;
      canvas.height = bmp.height;
    }
    ctx.save();
    // Las diapositivas pintan la cámara en espejo (como un selfie). La cámara
    // trasera del móvil no debe verse invertida: se le da la vuelta aquí antes.
    if (!mirror) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(bmp, 0, 0);
    ctx.restore();
    bmp.close();
    lastFrame = performance.now();
    setActive(true);
  } catch {
    /* imagen dañada: se ignora */
  } finally {
    decoding = false;
  }
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/presentacion/ws?role=viewer&k=${encodeURIComponent(KEY)}`);
  ws.binaryType = "blob";
  ws.onopen = updatePairing;
  ws.onmessage = (e) => {
    if (typeof e.data !== "string") {
      onFrame(e.data);
      return;
    }
    try {
      const m = JSON.parse(e.data);
      if (m.type === "status") {
        phoneOnline = !!m.phone;
        mirror = !!m.mirror;
        if (!m.phone) setActive(false);
        updatePairing();
      }
    } catch {
      /* mensaje desconocido */
    }
  };
  ws.onclose = () => {
    ws = null;
    phoneOnline = false;
    setActive(false);
    updatePairing();
    setTimeout(connect, 2000);
  };
}

export function startPhone() {
  if (!phoneEnabled) return;
  document.body.append(canvas);
  connect();
  setInterval(() => {
    if (active && performance.now() - lastFrame > FRAME_TIMEOUT) setActive(false);
  }, 1000);
}

export const phoneActive = () => active;
// Un flujo nuevo cada vez: las diapositivas lo paran al salir sin afectar a las demás.
export const phoneStream = () => canvas.captureStream(30);
export const onPhoneChange = (f) => listeners.add(f);

// ── Emparejar el móvil (tecla M): QR con la dirección de la página del móvil ──
const phoneUrl = () => `${location.origin}/presentacion/movil/?k=${encodeURIComponent(KEY)}`;

function updatePairing() {
  if (!overlay) return;
  overlay.querySelector(".pairing-status").textContent = active
    ? "Móvil conectado: las diapositivas 3 y 7 usan su cámara"
    : phoneOnline
      ? "Móvil conectado, esperando imagen…"
      : ws && ws.readyState === WebSocket.OPEN
        ? "Esperando al móvil…"
        : "Conectando con el servidor…";
  overlay.classList.toggle("ok", active);
}

export async function togglePairing() {
  if (!phoneEnabled) return;
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "pairing";
    overlay.innerHTML = `<div class="pairing-card">
      <h2>Cámara del móvil</h2>
      <div class="pairing-qr"></div>
      <p class="pairing-url"></p>
      <p class="pairing-status"></p>
      <p class="pairing-hint">Pulsa M para cerrar</p>
    </div>`;
    overlay.querySelector(".pairing-qr").innerHTML = await QRCode.toString(phoneUrl(), {
      type: "svg",
      margin: 0,
      errorCorrectionLevel: "M",
    });
    overlay.querySelector(".pairing-url").textContent = phoneUrl();
    document.body.append(overlay);
  }
  overlay.classList.toggle("open");
  updatePairing();
}
