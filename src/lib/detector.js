// Detector de objetos COCO-SSD (TensorFlow.js) cargado desde el modelo
// incrustado en el HTML: no necesita internet.
import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import "@tensorflow/tfjs-backend-cpu";
import * as cocoSsd from "@tensorflow-models/coco-ssd";

import { phoneActive, phoneStream, onPhoneChange } from "./phone.js";

let loading = null;

async function readEmbeddedModel() {
  const b64 = document.getElementById("coco-model").textContent.trim();
  let buf;
  try {
    buf = await (await fetch("data:application/octet-stream;base64," + b64)).arrayBuffer();
  } catch {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    buf = bytes.buffer;
  }
  const len = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  return { ...meta, weightData: buf.slice(4 + len) };
}

// ¿Tiene Chrome aceleración gráfica real? Con renderizado por software, el
// motor WebGL de TensorFlow tarda muchísimo y es mejor usar la CPU.
function hasRealGPU() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return !/swiftshader|llvmpipe|software/i.test(String(name));
  } catch {
    return false;
  }
}

async function build(backend, artifacts) {
  await tf.setBackend(backend);
  await tf.ready();
  const model = await cocoSsd.load({ base: "lite_mobilenet_v2", modelUrl: tf.io.fromMemory(artifacts) });
  // Primera inferencia en vacío: compila los shaders antes de la demo.
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 240;
  await model.detect(c);
  return model;
}

export function loadDetector() {
  if (!loading) {
    loading = (async () => {
      const artifacts = await readEmbeddedModel();
      const wantCpu = new URLSearchParams(location.search).has("cpu") || !hasRealGPU();
      if (!wantCpu) {
        const timeout = new Promise((r) => setTimeout(() => r(null), 20000));
        const model = await Promise.race([build("webgl", artifacts).catch(() => null), timeout]);
        if (model) return model;
      }
      return build("cpu", artifacts);
    })();
    loading.catch(() => (loading = null));
  }
  return loading;
}

function laptopCamera() {
  return navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
    audio: false,
  });
}

// La cámara del móvil, si está conectada; si no, la webcam del portátil.
export function openCamera() {
  return phoneActive() ? Promise.resolve(phoneStream()) : laptopCamera();
}
export const cameraIsPhone = phoneActive;
export const onCameraChange = onPhoneChange;

// Pide permiso de cámara al abrir la presentación y la apaga enseguida, para
// que durante la charla no aparezca el aviso del navegador.
export async function warmUpCamera() {
  try {
    const s = await laptopCamera();
    s.getTracks().forEach((t) => t.stop());
  } catch {
    /* sin cámara: la diapositiva lo indicará */
  }
}

export const labelsES = {
  person: "persona", bicycle: "bicicleta", car: "coche", motorcycle: "moto", airplane: "avión",
  bus: "autobús", train: "tren", truck: "camión", boat: "barco", "traffic light": "semáforo",
  "fire hydrant": "boca de incendios", "stop sign": "señal de stop", "parking meter": "parquímetro",
  bench: "banco", bird: "pájaro", cat: "gato", dog: "perro", horse: "caballo", sheep: "oveja",
  cow: "vaca", elephant: "elefante", bear: "oso", zebra: "cebra", giraffe: "jirafa",
  backpack: "mochila", umbrella: "paraguas", handbag: "bolso", tie: "corbata", suitcase: "maleta",
  frisbee: "frisbi", skis: "esquís", snowboard: "snowboard", "sports ball": "pelota",
  kite: "cometa", "baseball bat": "bate", "baseball glove": "guante", skateboard: "monopatín",
  surfboard: "tabla de surf", "tennis racket": "raqueta", bottle: "botella", "wine glass": "copa",
  cup: "taza", fork: "tenedor", knife: "cuchillo", spoon: "cuchara", bowl: "cuenco",
  banana: "plátano", apple: "manzana", sandwich: "sándwich", orange: "naranja",
  broccoli: "brócoli", carrot: "zanahoria", "hot dog": "perrito caliente", pizza: "pizza",
  donut: "dónut", cake: "tarta", chair: "silla", couch: "sofá", "potted plant": "planta",
  bed: "cama", "dining table": "mesa", toilet: "inodoro", tv: "pantalla", laptop: "portátil",
  mouse: "ratón", remote: "mando", keyboard: "teclado", "cell phone": "móvil",
  microwave: "microondas", oven: "horno", toaster: "tostadora", sink: "fregadero",
  refrigerator: "frigorífico", book: "libro", clock: "reloj", vase: "jarrón", scissors: "tijeras",
  "teddy bear": "peluche", "hair drier": "secador", toothbrush: "cepillo de dientes",
};
