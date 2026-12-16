# Presentación Panoimagen

Presentación web autocontenida. Las diapositivas 3 y 7 pueden usar la cámara del portátil o la de un móvil emparejado.

## Abrir la presentación con el móvil emparejado

1. En el portátil, abre la presentación **desde el servidor** añadiendo el código del relé (`RELAY_KEY`):

   ```
   https://conectaau.es/presentacion/?k=CÓDIGO
   ```

   > Sin `?k=`, o abriendo `presentacion.html` con doble clic, solo se usa la webcam del portátil.

2. Pulsa **M**: aparece un QR con la dirección del móvil (`/presentacion/movil/?k=CÓDIGO`).
3. Escanea el QR con el móvil y permite el acceso a la cámara.
4. Cuando el aviso diga *«Móvil conectado: las diapositivas 3 y 7 usan su cámara»*, pulsa **M** otra vez para cerrarlo.

Si el móvil deja de enviar imagen, la presentación vuelve sola a la webcam del portátil.

## Modelo YOLO de 601 objetos (`?yolo`)

Añadiendo `yolo` a la dirección, la diapositiva 3 usa **YOLOv8x entrenado con Open Images V7** (601 tipos de objetos, etiquetas en español) en lugar de COCO-SSD (80):

```
https://conectaau.es/presentacion/?k=CÓDIGO&yolo
```

- Solo desde el servidor: el modelo se descarga de `/presentacion/modelos/` al abrir la presentación (138 MB, o 262 MB si la gráfica no admite float16) y luego queda en la caché del navegador.
- Necesita **WebGPU** (Chrome o Edge recientes con gráfica real) para ir con fluidez. Sin WebGPU se ejecuta en la CPU, tarda varios segundos por fotograma, y la presentación no se congela. Si no carga, vuelve sola a COCO-SSD.
- `&cpu` fuerza la CPU. El pie de la cámara indica el modelo, el tiempo por detección y si va por WebGPU o CPU.
- La diapositiva 7 (seguimiento de personas) sigue con COCO-SSD, que es más rápido.
- El modelo no está en git (supera el límite de GitHub): se genera con `scripts/export-yolo.sh` antes de `npm run build`.

## Teclas

| Tecla | Acción |
|---|---|
| → / Espacio / Enter | Siguiente |
| ← / Retroceso | Anterior |
| Inicio / Fin | Primera / última |
| F | Pantalla completa |
| M | Mostrar/ocultar el QR del móvil |

## Compilar y desplegar

```sh
npm install
npm run build
```

- `presentacion.html`: versión de un solo archivo (sin móvil).
- `dist/www/`: web para nginx en `/presentacion/`.
- `dist/relay/relay.cjs`: relé WebSocket. Se arranca con `RELAY_KEY=CÓDIGO node dist/relay/relay.cjs` (puerto 3010; nginx debe pasar `/presentacion/ws` a ese puerto).

Prueba local sin nginx:

```sh
RELAY_KEY=CÓDIGO STATIC_DIR=dist/www node dist/relay/relay.cjs
# → http://localhost:3010/presentacion/?k=CÓDIGO
```
