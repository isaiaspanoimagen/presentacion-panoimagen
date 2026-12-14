// Diapositiva 9 · Cierre
// Vuelven las partículas de la portada y forman el logo de Panoimagen (la charla
// empieza y acaba igual). Debajo, «Gracias» y las dos webs, cada una con su QR.
import QRCode from "qrcode";
import { createPortada } from "./portada.js";

const WEBS = [
  { url: "https://www.panoimagen.com", label: "panoimagen.com" },
  { url: "https://ionap.es", label: "ionap.es" },
];
const DEBUG_T = Number(new URLSearchParams(location.search).get("t")) || 0;

const html = /* html */ `
<div class="stage">
  <div class="bye">
    <h2 class="bye-title reveal" style="--d:2.4s">Gracias</h2>
    <ul class="bye-contact">
      ${WEBS.map(
        (w, i) => `<li class="reveal" style="--d:${3.1 + i * 0.25}s">
        <div class="bye-qr" role="img" aria-label="Código QR a ${w.label}"></div>
        <b>${w.label}</b>
      </li>`
      ).join("")}
    </ul>
  </div>
</div>
`;

export function createCierre() {
  // El logo sube y se hace algo más pequeño para dejar sitio al texto.
  const bg = createPortada({ offsetY: 2.75, scale: 0.78, title: "Gracias", steps: 0 });
  let timer = 0;

  return {
    title: "Gracias",
    className: "bye-slide",

    async mount(section) {
      await bg.mount(section);
      section.insertAdjacentHTML("beforeend", html);
      const boxes = section.querySelectorAll(".bye-qr");
      await Promise.all(
        WEBS.map(async (w, i) => {
          boxes[i].innerHTML = await QRCode.toString(w.url, {
            type: "svg",
            margin: 0,
            errorCorrectionLevel: "M",
            color: { dark: "#04070eff", light: "#ffffffff" },
          });
        })
      );
    },

    resize() {
      bg.resize();
    },

    enter() {
      clearTimeout(timer);
      if (DEBUG_T) {
        bg.enter(1); // logo ya formado (solo para revisar)
        return;
      }
      bg.enter(0);
      timer = setTimeout(() => bg.step(1), 250);
    },

    leave() {
      clearTimeout(timer);
      bg.leave();
    },
  };
}
