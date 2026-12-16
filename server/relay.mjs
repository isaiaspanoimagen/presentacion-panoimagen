// Relé de la cámara del móvil para la presentación.
// El móvil (/presentacion/movil/) envía imágenes JPEG por WebSocket y el relé se
// las reenvía a la presentación abierta en el portátil. No guarda nada.
// Ambos se identifican con el mismo código (RELAY_KEY). Solo se admite un móvil.
//
// Variables: RELAY_KEY (obligatoria), PORT (3010), STATIC_DIR (solo para pruebas
// locales: sirve también la web, como haría nginx en el servidor).
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 3010);
const KEY = process.env.RELAY_KEY || "";
const STATIC_DIR = process.env.STATIC_DIR;
const MAX_VIEWERS = 4;

if (KEY.length < 6) {
  console.error("Falta RELAY_KEY (mínimo 6 caracteres)");
  process.exit(1);
}

function keyOk(k) {
  const a = Buffer.from(String(k || ""));
  const b = Buffer.from(KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Solo pruebas locales: servir los archivos de la web ─────────────────────
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
async function serveStatic(req, res) {
  const path = new URL(req.url, "http://localhost").pathname;
  if (!path.startsWith("/presentacion/")) return false;
  let rel = normalize(path.slice("/presentacion/".length)).replace(/^(\.\.[/\\])+/, "");
  if (rel === "." || rel.endsWith("/")) rel = join(rel, "index.html");
  try {
    const body = await readFile(join(STATIC_DIR, rel));
    const ext = rel.slice(rel.lastIndexOf("."));
    res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  if (STATIC_DIR && (await serveStatic(req, res))) return;
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("No encontrado");
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
let phone = null;
let mirror = false;
const viewers = new Set();

function notify() {
  const msg = JSON.stringify({ type: "status", phone: !!phone, mirror, viewers: viewers.size });
  for (const v of viewers) v.send(msg);
  if (phone) phone.send(msg);
}

function addPhone(ws) {
  // Un móvil que lleva un rato sin enviar nada (red caída) deja sitio al nuevo.
  if (phone && Date.now() - phone.lastMsg < 5000) {
    ws.close(4001, "busy");
    return;
  }
  if (phone) phone.terminate();
  phone = ws;
  mirror = false;
  ws.lastMsg = Date.now();
  ws.on("message", (data, isBinary) => {
    ws.lastMsg = Date.now();
    if (!isBinary) {
      try {
        const m = JSON.parse(data.toString());
        if (m.type === "meta") {
          mirror = !!m.mirror;
          notify();
        }
      } catch {
        /* mensaje desconocido */
      }
      return;
    }
    // Si un portátil va lento, se le saltan imágenes en vez de acumularlas.
    for (const v of viewers) if (v.readyState === 1 && v.bufferedAmount < 1_000_000) v.send(data, { binary: true });
  });
  ws.on("close", () => {
    if (phone === ws) {
      phone = null;
      notify();
    }
  });
  notify();
}

function addViewer(ws) {
  if (viewers.size >= MAX_VIEWERS) {
    ws.close(4002, "full");
    return;
  }
  viewers.add(ws);
  ws.on("close", () => {
    viewers.delete(ws);
    notify();
  });
  notify();
}

server.on("upgrade", (req, socket, head) => {
  const u = new URL(req.url, "http://localhost");
  const role = u.searchParams.get("role");
  if (u.pathname !== "/presentacion/ws" || !keyOk(u.searchParams.get("k")) || (role !== "phone" && role !== "viewer")) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));
    ws.on("error", () => {});
    if (role === "phone") addPhone(ws);
    else addViewer(ws);
  });
});

// Latido: cierra las conexiones muertas y mantiene vivas las del proxy.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000);

server.listen(PORT, () => console.log(`Relé de la presentación escuchando en el puerto ${PORT}`));
