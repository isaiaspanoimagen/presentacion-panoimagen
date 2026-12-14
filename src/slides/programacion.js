// Diapositiva 6 · Programación
// Un script de Python (ilustrativo) se escribe solo, se "ejecuta" en una
// terminal y su resultado se pinta en el navegador con un fragmento de JavaScript.
// Las cifras de la terminal salen del mismo mapa que se dibuja, así que cuadran.

const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;
const CPS = 55; // caracteres por segundo al "teclear"

const PY = `import json
import numpy as np
import rasterio

# Imagen multiespectral tomada por el dron
with rasterio.open("parcela_12.tif") as img:
    rojo = img.read(3).astype(float)
    nir = img.read(4).astype(float)  # infrarrojo

# Índice de vegetación NDVI (de -1 a 1)
ndvi = (nir - rojo) / (nir + rojo)

print(f"Vigor medio: {ndvi.mean():.2f}")
print(f"Zonas con estrés: {(ndvi < 0.3).mean():.0%}")

json.dump(ndvi.round(2).tolist(), open("ndvi.json", "w"))`;

const JS = `const ndvi = await fetch("ndvi.json").then((r) => r.json());

ndvi.forEach((fila, y) =>
  fila.forEach((valor, x) => {
    ctx.fillStyle = colorVigor(valor);
    ctx.fillRect(x, y, 1, 1);
  })
);`;

const KW = {
  py: new Set(["import", "from", "as", "with", "def", "return", "for", "in", "if", "else", "not", "and", "or", "None", "True", "False"]),
  js: new Set(["const", "let", "await", "async", "function", "return", "new", "if", "else"]),
};

// Resaltado de sintaxis mínimo: comentarios, cadenas, números, palabras clave y llamadas.
function tokenize(src, lang) {
  const re = lang === "py"
    ? /(#[^\n]*)|(f?"(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?(?:e-?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|(\s+)|(.)/g
    : /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][A-Za-z0-9_$]*)|(\s+)|(.)/g;
  const out = [];
  let m;
  while ((m = re.exec(src))) {
    const [t, com, str, num, id] = m;
    let cls = "";
    if (com) cls = "c";
    else if (str) cls = "s";
    else if (num) cls = "n";
    else if (id) {
      if (KW[lang].has(id)) cls = "k";
      else if (src[re.lastIndex] === "(") cls = "f";
    }
    out.push({ t, cls });
  }
  return out;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function renderCode(tokens, n) {
  let html = "";
  let left = n;
  for (const { t, cls } of tokens) {
    if (left <= 0) break;
    const part = esc(t.slice(0, left));
    left -= t.length;
    html += cls ? `<span class="${cls}">${part}</span>` : part;
  }
  return html;
}

// Mapa de NDVI de ejemplo: una parcela con vigor variable y dos zonas de estrés.
const MAP_W = 64;
const MAP_H = 40;
function makeField() {
  const h = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const rows = [];
  for (let y = 0; y < MAP_H; y++) {
    const row = [];
    for (let x = 0; x < MAP_W; x++) {
      let v = 0.62 + (noise(x / 9, y / 9) - 0.5) * 0.5 + (noise(x / 3, y / 3) - 0.5) * 0.12;
      v += Math.sin(y * 1.6) * 0.03; // filas de cultivo
      const s1 = Math.hypot(x - 18, y - 26) / 8;
      const s2 = Math.hypot(x - 47, y - 11) / 6.5;
      v -= 0.6 * Math.exp(-s1 * s1) + 0.55 * Math.exp(-s2 * s2);
      row.push(Math.max(-0.1, Math.min(0.95, v)));
    }
    rows.push(row);
  }
  const vals = rows.flat();
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const stress = vals.filter((v) => v < 0.3).length / vals.length;
  return { rows, mean, stress };
}

function colorVigor(v) {
  const stops = [[0.0, [205, 46, 36]], [0.3, [242, 140, 31]], [0.5, [247, 219, 71]], [0.7, [128, 199, 61]], [0.9, [26, 143, 61]]];
  v = Math.max(0, Math.min(0.9, v));
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      const k = (v - a) / (b - a);
      return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * k)).join(",")})`;
    }
  }
  return "rgb(26,143,61)";
}

const html = /* html */ `
<div class="stage">
  <h2 class="title reveal" style="--d:.1s">Programación</h2>
  <div class="prog">
    <div class="langs">
      <div class="lang lang-main reveal" style="--d:.3s">
        <h3>Python</h3>
        <p>El lenguaje de la IA y el que más usamos en Panoimagen.</p>
      </div>
      <div class="lang reveal" style="--d:.5s">
        <h3>JavaScript</h3>
        <p>La web y lo interactivo: esta presentación está hecha con JavaScript.</p>
      </div>
      <p class="prog-note reveal" style="--d:.7s">Ejemplo ilustrativo: Python calcula, JavaScript lo enseña en la web.</p>
    </div>
    <div class="ide reveal" style="--d:.4s">
      <div class="editor">
        <div class="tabs"><span data-tab="py" class="on">ndvi.py</span><span data-tab="js">mapa.js</span></div>
        <div class="code"><ol class="gutter"></ol><pre></pre></div>
      </div>
      <div class="term">
        <div class="bar">Terminal</div>
        <pre></pre>
      </div>
      <div class="browser">
        <div class="bar"><i></i><i></i><i></i><span>Navegador · mapa de vigor de la parcela 12</span></div>
        <div class="view"><canvas width="${MAP_W}" height="${MAP_H}"></canvas><p>Esperando datos…</p></div>
      </div>
    </div>
  </div>
</div>
`;

export function createProgramacion() {
  const tokens = { py: tokenize(PY, "py"), js: tokenize(JS, "js") };
  const field = makeField();
  let codeEl, gutter, termEl, tabs, canvas, ctx, waiting, browser;
  let raf = 0;
  let running = false;
  let t0 = 0;
  let lastKey = "";

  // Momentos de la secuencia (ms desde que aparece la diapositiva).
  const T_PY = 900;
  const T_PY_END = T_PY + (PY.length / CPS) * 1000;
  const T_RUN = T_PY_END + 500;
  const T_JS = T_RUN + 2600;
  const T_JS_END = T_JS + (JS.length / CPS) * 1000;
  const T_MAP = T_JS_END + 300;
  const MAP_MS = 1600;

  const cmd = "$ python ndvi.py";
  const out = [`Vigor medio: ${field.mean.toFixed(2)}`, `Zonas con estrés: ${Math.round(field.stress * 100)}%`];

  function setLines(n) {
    if (gutter.childElementCount === n) return;
    gutter.innerHTML = Array.from({ length: n }, () => "<li></li>").join("");
  }

  function drawMap(rowsDone) {
    ctx.clearRect(0, 0, MAP_W, MAP_H);
    for (let y = 0; y < Math.min(MAP_H, rowsDone); y++) {
      field.rows[y].forEach((v, x) => {
        ctx.fillStyle = colorVigor(v);
        ctx.fillRect(x, y, 1, 1);
      });
    }
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const t = now - t0;
    const caret = Math.floor(now / 500) % 2 === 0;

    // Editor: primero Python, luego JavaScript.
    const lang = t < T_JS ? "py" : "js";
    const src = lang === "py" ? PY : JS;
    const start = lang === "py" ? T_PY : T_JS;
    const n = Math.max(0, Math.min(src.length, Math.floor(((t - start) / 1000) * CPS)));
    const typing = n < src.length;
    const key = `${lang}:${n}:${typing && caret}`;
    if (key !== lastKey) {
      lastKey = key;
      codeEl.innerHTML = renderCode(tokens[lang], n) + (typing && t > start ? `<b class="caret"></b>` : "");
      setLines(src.slice(0, n).split("\n").length);
      tabs.forEach((el) => el.classList.toggle("on", el.dataset.tab === lang));
    }

    // Terminal.
    let term = "";
    if (t > T_RUN) {
      const k = Math.min(cmd.length, Math.floor(((t - T_RUN) / 1000) * 30));
      term = esc(cmd.slice(0, k));
      out.forEach((line, i) => {
        if (t > T_RUN + 1300 + i * 350) term += `\n<span class="ok">${esc(line)}</span>`;
      });
      if (t > T_RUN + 2100) term += `\n<span class="dim">ndvi.json guardado</span>`;
    }
    if (termEl.innerHTML !== term) termEl.innerHTML = term;

    // Navegador: el mapa se pinta fila a fila, como dice el código.
    const rows = t > T_MAP ? Math.ceil(((t - T_MAP) / MAP_MS) * MAP_H) : 0;
    waiting.hidden = rows > 0;
    browser.classList.toggle("show", t > T_JS_END - 400);
    if (rows !== canvas._rows) {
      canvas._rows = rows;
      drawMap(rows);
    }
  }

  return {
    title: "Programación",
    className: "prog-slide",

    mount(section) {
      section.innerHTML = html;
      codeEl = section.querySelector(".code pre");
      gutter = section.querySelector(".gutter");
      termEl = section.querySelector(".term pre");
      tabs = [...section.querySelectorAll("[data-tab]")];
      canvas = section.querySelector(".browser canvas");
      ctx = canvas.getContext("2d");
      waiting = section.querySelector(".browser .view p");
      browser = section.querySelector(".browser");
    },

    enter() {
      t0 = performance.now() - DEBUG_T;
      lastKey = "";
      canvas._rows = -1;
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
