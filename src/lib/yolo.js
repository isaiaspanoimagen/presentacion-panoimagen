// Detector YOLOv8x entrenado con Open Images V7 (601 clases), ejecutado en el
// navegador con ONNX Runtime Web: WebGPU si la gráfica lo permite, si no CPU.
// Solo en la versión del servidor: el modelo y el motor se descargan de
// /presentacion/modelos/ la primera vez que se usan. El modelo va en float16
// (138 MB) si la gráfica lo admite o se usa la CPU; si no, en float32 (262 MB).
import { OIV7 } from "./oiv7-es.js";

const BASE = new URL("modelos/", location.href).href;
const SIZE = 640;
const NC = OIV7.length;
const IOU = 0.5;

let loading = null;
let progress = 0;
const listeners = new Set();

// ¿Se ha pedido YOLO? (?yolo en la dirección; no funciona con doble clic).
export const wantYolo = () =>
  location.protocol.startsWith("http") && new URLSearchParams(location.search).has("yolo");

// Avisa del porcentaje de descarga del modelo (0–100).
export function onYoloProgress(fn) {
  listeners.add(fn);
  fn(progress);
  return () => listeners.delete(fn);
}
function setProgress(p) {
  progress = p;
  for (const fn of listeners) fn(p);
}

function loadScript(src) {
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error("No se ha podido cargar " + src));
    document.head.appendChild(s);
  });
}

async function fetchModel(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Modelo YOLO no disponible (" + res.status + ")");
  const total = Number(res.headers.get("content-length")) || 0;
  if (!total || !res.body) return new Uint8Array(await res.arrayBuffer());
  const out = new Uint8Array(total);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, got);
    got += value.length;
    setProgress(Math.min(99, Math.floor((got / total) * 100)));
  }
  return out;
}

// ¿WebGPU? ¿Con float16 en los shaders? (?cpu en la dirección fuerza la CPU)
async function gpuInfo() {
  if (!navigator.gpu || new URLSearchParams(location.search).has("cpu")) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    // Gráfica emulada por software (SwiftShader): más lenta que la CPU.
    const info = adapter.info || {};
    if (adapter.isFallbackAdapter || info.isFallbackAdapter || /swiftshader/i.test(`${info.vendor} ${info.architecture}`)) return null;
    return { f16: adapter.features.has("shader-f16") };
  } catch {
    return null;
  }
}

async function build(ort, bytes, ep) {
  const session = await ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: "all" });
  const det = makeDetector(ort, session, ep === "webgpu" ? "WebGPU" : "CPU");
  // Primera inferencia en vacío: compila los shaders antes de la demo (y
  // descubre si la gráfica falla con este modelo).
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 240;
  await det.detect(c);
  return det;
}

function makeDetector(ort, session, backend) {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const best = new Float32Array(8400);
  const bestCls = new Uint16Array(8400);
  const inName = session.inputNames[0];
  const outName = session.outputNames[0];

  // Imagen → tensor 1×3×640×640 (RGB 0–1), escalada sin deformar y con
  // relleno gris arriba a la izquierda, como en el entrenamiento.
  function prepare(src) {
    const w = src.videoWidth || src.width;
    const h = src.videoHeight || src.height;
    const r = SIZE / Math.max(w, h);
    ctx.fillStyle = "rgb(114,114,114)";
    ctx.fillRect(0, 0, SIZE, SIZE);
    if (w && h) ctx.drawImage(src, 0, 0, Math.round(w * r), Math.round(h * r));
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const n = SIZE * SIZE;
    // Búfer nuevo cada vez: en CPU se transfiere al worker y queda inservible.
    const input = new Float32Array(3 * n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      input[i] = px[j] / 255;
      input[i + n] = px[j + 1] / 255;
      input[i + 2 * n] = px[j + 2] / 255;
    }
    return { r, input };
  }

  async function detect(src, maxN = 20, minScore = 0.35) {
    const { r, input } = prepare(src);
    const feeds = { [inName]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) };
    const out = (await session.run(feeds))[outName];
    const data = out.data; // [1, 4 + 601, A]: cx, cy, w, h y una puntuación por clase
    const A = out.dims[2];
    best.fill(0);
    for (let c = 0; c < NC; c++) {
      const off = (4 + c) * A;
      for (let a = 0; a < A; a++) {
        const v = data[off + a];
        if (v > best[a]) {
          best[a] = v;
          bestCls[a] = c;
        }
      }
    }
    const cand = [];
    for (let a = 0; a < A; a++) if (best[a] >= minScore) cand.push(a);
    cand.sort((x, y) => best[y] - best[x]);

    // Supresión de no máximos por clase.
    const kept = [];
    for (const a of cand) {
      const cw = data[2 * A + a];
      const ch = data[3 * A + a];
      const box = [data[a] - cw / 2, data[A + a] - ch / 2, cw, ch];
      const cls = bestCls[a];
      let dup = false;
      for (const k of kept) if (k.cls === cls && iou(k.box, box) > IOU) { dup = true; break; }
      if (dup) continue;
      kept.push({ cls, box, score: best[a] });
      if (kept.length >= maxN) break;
    }
    out.dispose?.();
    return kept.map((k) => ({
      bbox: k.box.map((v) => v / r),
      class: OIV7[k.cls][0],
      label: OIV7[k.cls][1],
      score: k.score,
    }));
  }

  return { detect, backend, name: "YOLOv8x · Open Images V7", classes: NC };
}

function iou(a, b) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
}

export function loadYolo() {
  if (!loading) {
    loading = (async () => {
      const gpu = await gpuInfo();
      const file = gpu && !gpu.f16 ? "yolov8x-oiv7-f32.onnx" : "yolov8x-oiv7-f16.onnx";
      const [, bytes] = await Promise.all([
        window.ort ? null : loadScript(BASE + "ort/ort.webgpu.min.js"),
        fetchModel(BASE + file),
      ]);
      const ort = window.ort;
      ort.env.wasm.wasmPaths = {
        mjs: BASE + "ort/ort-wasm-simd-threaded.asyncify.js",
        wasm: BASE + "ort/ort-wasm-simd-threaded.asyncify.wasm",
      };
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      // En CPU, la inferencia va en un worker para no congelar la presentación.
      ort.env.wasm.proxy = !gpu;
      let det = null;
      if (gpu) {
        try {
          det = await build(ort, bytes, "webgpu");
        } catch (e) {
          console.warn("YOLO: falla con WebGPU, se usa la CPU", e);
        }
      }
      if (!det) det = await build(ort, bytes, "wasm");
      setProgress(100);
      return det;
    })();
    loading.catch((e) => {
      console.warn("YOLO:", e);
      loading = null;
      setProgress(0);
    });
  }
  return loading;
}
