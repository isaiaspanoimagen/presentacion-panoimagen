#!/usr/bin/env bash
# Genera assets/models/yolov8x-oiv7/yolov8x-oiv7-f16.onnx (138 MB) y -f32.onnx
# (262 MB): YOLOv8x entrenado con Open Images V7 (601 clases), en ONNX.
# Necesita Python 3 e internet (descarga Ultralytics, PyTorch CPU y los pesos).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=assets/models/yolov8x-oiv7
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
python3 -m venv --without-pip "$WORK/venv"
curl -sSL https://bootstrap.pypa.io/get-pip.py | "$WORK/venv/bin/python" - -q
"$WORK/venv/bin/pip" install -q torch torchvision --index-url https://download.pytorch.org/whl/cpu
"$WORK/venv/bin/pip" install -q ultralytics opencv-python-headless onnx onnxslim onnxconverter-common
"$WORK/venv/bin/pip" uninstall -q -y opencv-python || true
mkdir -p "$OUT"
cd "$WORK"
"$WORK/venv/bin/python" - <<'PY'
import onnx
from ultralytics import YOLO
from onnxconverter_common import float16
YOLO("yolov8x-oiv7.pt").export(format="onnx", imgsz=640, opset=17, simplify=True)
m = onnx.load("yolov8x-oiv7.onnx")
m.graph.ClearField("value_info")  # evita un fallo de tipos en los Resize
onnx.save(float16.convert_float_to_float16(m, keep_io_types=True), "fp16.onnx")
PY
cd - >/dev/null
mv "$WORK/fp16.onnx" "$OUT/yolov8x-oiv7-f16.onnx"
mv "$WORK/yolov8x-oiv7.onnx" "$OUT/yolov8x-oiv7-f32.onnx"
echo "OK → $OUT/yolov8x-oiv7-f16.onnx y -f32.onnx"
