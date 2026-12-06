#!/usr/bin/env bash
# Converts a Malaysian Whisper fine-tune (PyTorch) to ONNX with q8 weights for transformers.js.
# Usage: ./convert.sh mesolitica/malaysian-whisper-small models/malaysian-whisper-small
set -euo pipefail
SRC="$1"; OUT="$2"
python3 -m pip install -q "optimum[onnxruntime]>=1.23" "transformers<4.50" torch --extra-index-url https://download.pytorch.org/whl/cpu
optimum-cli export onnx --model "$SRC" --task automatic-speech-recognition-with-past "$OUT/onnx-raw"
python3 - "$OUT" <<'PY'
import sys, os, shutil, glob
from onnxruntime.quantization import quantize_dynamic, QuantType
out = sys.argv[1]; raw = f"{out}/onnx-raw"; os.makedirs(f"{out}/onnx", exist_ok=True)
for f in glob.glob(f"{raw}/*.json") + glob.glob(f"{raw}/*.txt"): shutil.copy(f, out)
for name in ["encoder_model", "decoder_model_merged"]:
    src = f"{raw}/{name}.onnx"
    shutil.copy(src, f"{out}/onnx/{name}.onnx")
    quantize_dynamic(src, f"{out}/onnx/{name}_quantized.onnx", weight_type=QuantType.QUInt8)
    print("quantized", name)
PY
echo "done: $OUT"
