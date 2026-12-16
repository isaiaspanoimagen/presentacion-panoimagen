// Empaqueta la presentación en un único HTML autocontenido (JS, CSS, fuentes e
// imágenes incrustados) para abrirlo con doble clic y sin depender de internet.
import { build } from "esbuild";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const root = new URL(".", import.meta.url).pathname;

// ── Modelo de detección (COCO-SSD lite) ─────────────────────────────────────
// Se incrusta en el HTML como base64 dentro de un <script type="text/plain">,
// para que no se interprete como JS al abrir la página. Los pesos float32 se
// guardan en float16 (la mitad de tamaño; tfjs los vuelve a float32 al cargar).
// Formato: [uint32 longitud del JSON][JSON con topología y specs][pesos].
function f32toF16(val) {
  const f = new Float32Array([val]);
  const x = new Uint32Array(f.buffer)[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  const h = sign | (exp << 10) | ((mant + 0x1000) >> 13);
  return h;
}

async function packModel(dir) {
  const mj = JSON.parse(await readFile(dir + "model.json", "utf8"));
  const parts = [];
  const specs = [];
  for (const group of mj.weightsManifest) {
    const buf = Buffer.concat(await Promise.all(group.paths.map((p) => readFile(dir + p + ".bin"))));
    let off = 0;
    for (const w of group.weights) {
      const n = w.shape.reduce((a, b) => a * b, 1);
      const bytes = buf.subarray(off, off + n * 4);
      off += n * 4;
      if (w.dtype === "float32") {
        const src = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
        const max = src.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        if (max < 60000) {
          const out = new Uint16Array(n);
          for (let i = 0; i < n; i++) out[i] = f32toF16(src[i]);
          parts.push(Buffer.from(out.buffer));
          specs.push({ ...w, quantization: { dtype: "float16" } });
          continue;
        }
      }
      parts.push(Buffer.from(bytes));
      specs.push(w);
    }
  }
  const meta = Buffer.from(JSON.stringify({ modelTopology: mj.modelTopology, weightSpecs: specs, format: mj.format, generatedBy: mj.generatedBy, convertedBy: mj.convertedBy }));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(meta.length);
  return Buffer.concat([head, meta, ...parts]).toString("base64");
}

const await_model = await packModel(root + "assets/models/ssdlite_mobilenet_v2/");

const result = await build({
  entryPoints: [root + "src/main.js"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  write: false,
  outdir: root + "dist",
  legalComments: "none",
  loader: {
    ".png": "dataurl",
    ".jpg": "dataurl",
    ".jpeg": "dataurl",
    ".webp": "dataurl",
    ".woff2": "dataurl",
  },
});

const pick = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? "";
const js = pick(".js").replace(/<\/script/gi, "<\\/script");
const css = pick(".css").replace(/<\/style/gi, "<\\/style");

const template = await readFile(root + "src/index.html", "utf8");
const html = template
  .replace("/*CSS*/", () => css)
  .replace("/*MODEL*/", () => await_model)
  .replace("/*JS*/", () => js);

const out = root + "presentacion.html";
await writeFile(out, html);
console.log(`OK → ${out} (${(html.length / 1024 / 1024).toFixed(2)} MB)`);

// ── Versión para el servidor (conectaau.es/presentacion) ────────────────────
// dist/www: la web que sirve nginx (presentación + página del móvil).
// dist/relay: el relé de la cámara del móvil, en un solo archivo para Node.
await mkdir(root + "dist/www/movil", { recursive: true });
await copyFile(out, root + "dist/www/index.html");
await copyFile(root + "src/movil.html", root + "dist/www/movil/index.html");

// Modelo YOLO (601 clases, ?yolo en la dirección) y motor ONNX Runtime Web:
// archivos aparte, que el navegador descarga solo si se pide YOLO.
const yoloDir = root + "assets/models/yolov8x-oiv7/";
const yoloFiles = ["yolov8x-oiv7-f16.onnx", "yolov8x-oiv7-f32.onnx"];
if (yoloFiles.every((f) => existsSync(yoloDir + f))) {
  const ort = root + "node_modules/onnxruntime-web/dist/";
  await mkdir(root + "dist/www/modelos/ort", { recursive: true });
  for (const f of yoloFiles) await copyFile(yoloDir + f, root + "dist/www/modelos/" + f);
  await copyFile(ort + "ort.webgpu.min.js", root + "dist/www/modelos/ort/ort.webgpu.min.js");
  // .js en vez de .mjs: el nginx del servidor no conoce la extensión .mjs.
  await copyFile(ort + "ort-wasm-simd-threaded.asyncify.mjs", root + "dist/www/modelos/ort/ort-wasm-simd-threaded.asyncify.js");
  await copyFile(ort + "ort-wasm-simd-threaded.asyncify.wasm", root + "dist/www/modelos/ort/ort-wasm-simd-threaded.asyncify.wasm");
  console.log("OK → dist/www/modelos (YOLOv8x-oiv7 + ONNX Runtime Web)");
} else {
  console.warn("Aviso: falta el modelo YOLO en " + yoloDir + " (scripts/export-yolo.sh); ?yolo usará COCO-SSD");
}
await build({
  entryPoints: [root + "server/relay.mjs"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: root + "dist/relay/relay.cjs",
  external: ["bufferutil", "utf-8-validate"],
  legalComments: "none",
  logLevel: "warning",
});
console.log("OK → dist/www (web) y dist/relay/relay.cjs (relé)");
