# Label reader models

The models the label reader runs on the phone (see `src/lib/pp.js`). `scripts/copy-ocr.mjs` copies them
into `public/ocr/pp/` before every dev run and build.

| File | What it is | Source |
|---|---|---|
| `det.onnx` | Finds lines of print (PP-OCRv3 English text detection, 2.4 MB) | `en_PP-OCRv3_det_infer.onnx` from https://huggingface.co/SWHL/RapidOCR |
| `rec.onnx` | Reads one line (PP-OCRv5 English mobile recognition, 7.8 MB) | `languages/english/rec.onnx` from https://huggingface.co/monkt/paddleocr-onnx |
| `dict.txt` | The characters `rec.onnx` can read, in its order | `languages/english/dict.txt`, same place |

All are conversions to ONNX of models from PaddleOCR (https://github.com/PaddlePaddle/PaddleOCR),
released under the Apache License 2.0.
