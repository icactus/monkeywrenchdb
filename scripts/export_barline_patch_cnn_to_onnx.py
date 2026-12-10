import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
import tensorflow as tf
import tf2onnx


def build_metadata(model, x_spatiums, y_spatiums, quantized=False):
    input_shape = model.input_shape
    if not isinstance(input_shape, (list, tuple)) or len(input_shape) != 4:
        raise ValueError(f"Unexpected model input shape: {input_shape}")
    meta = {
        "input_shape": [int(input_shape[1]), int(input_shape[2]), int(input_shape[3])],
        "crop_config": {
            "x_spatiums": float(x_spatiums),
            "y_spatiums": float(y_spatiums),
        },
    }
    if quantized:
        meta["quantized"] = "qdq_int8"
    return meta


def load_calibration_patches(calib_dirs, max_samples=512, seed=42):
    pos_chunks = []
    neg_chunks = []
    for calib_dir in calib_dirs:
        p = Path(calib_dir)
        shards = sorted(set(p.glob("*_patches.npz")) | set(p.glob("*_hardcases.npz")))
        for shard_path in shards:
            with np.load(shard_path, allow_pickle=False) as shard:
                if shard["patches"].shape[0] == 0:
                    continue
                patches = shard["patches"].astype(np.float32)
                labels = shard["labels"].astype(np.uint8)
                if np.any(labels == 1):
                    pos_chunks.append(patches[labels == 1])
                if np.any(labels == 0):
                    neg_chunks.append(patches[labels == 0])
    if not pos_chunks and not neg_chunks:
        raise FileNotFoundError(f"No calibration patches found in {calib_dirs}")
    rng = np.random.default_rng(seed)
    chosen = []
    half = max_samples // 2
    for chunks, target in ((pos_chunks, half), (neg_chunks, max_samples - half)):
        if not chunks:
            continue
        arr = np.concatenate(chunks, axis=0)
        if len(arr) > target:
            idx = rng.choice(len(arr), size=target, replace=False)
            arr = arr[idx]
        chosen.append(arr)
    calib = np.concatenate(chosen, axis=0)
    rng.shuffle(calib)
    return np.expand_dims(calib, axis=-1).astype(np.float32)


def quantize_onnx_static_int8(fp32_onnx_path, int8_onnx_path, calib_x, input_name="input"):
    import onnx
    from onnxruntime.quantization import (
        CalibrationDataReader,
        CalibrationMethod,
        QuantFormat,
        QuantType,
        quantize_static,
    )
    from onnxruntime.quantization.shape_inference import quant_pre_process

    class PatchCalibReader(CalibrationDataReader):
        def __init__(self, x_data, batch_size=32):
            self._batches = [
                {input_name: x_data[i:i + batch_size]}
                for i in range(0, len(x_data), batch_size)
            ]
            self._idx = 0

        def get_next(self):
            if self._idx >= len(self._batches):
                return None
            batch = self._batches[self._idx]
            self._idx += 1
            return batch

    # Exclude final prob MatMul/Gemm so sigmoid output precision stays smooth
    loaded = onnx.load(str(fp32_onnx_path))
    exclude_nodes = [
        node.name for node in loaded.graph.node
        if node.name and ("prob" in node.name.lower() or node.op_type == "Sigmoid")
    ]

    with tempfile.TemporaryDirectory() as tmpdir:
        prep_path = Path(tmpdir) / "prep.onnx"
        quant_pre_process(str(fp32_onnx_path), str(prep_path), skip_symbolic_shape=True)
        quantize_static(
            model_input=str(prep_path),
            model_output=str(int8_onnx_path),
            calibration_data_reader=PatchCalibReader(calib_x),
            quant_format=QuantFormat.QDQ,
            activation_type=QuantType.QUInt8,
            weight_type=QuantType.QInt8,
            calibrate_method=CalibrationMethod.MinMax,
            nodes_to_exclude=exclude_nodes,
            per_channel=True,
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True, help="Path to .keras model")
    parser.add_argument("--out", required=True, help="Output ONNX file path")
    parser.add_argument("--metadata-out", help="Optional metadata JSON path (defaults to <out>.json)")
    parser.add_argument("--x-spatiums", type=float, default=1.5, help="Horizontal crop margin in spatiums each side")
    parser.add_argument("--y-spatiums", type=float, default=1.0, help="Vertical crop margin in spatiums above/below")
    parser.add_argument("--opset", type=int, default=17, help="ONNX opset version")
    parser.add_argument("--quantize-int8", action="store_true", help="Apply static QDQ INT8 quantization")
    parser.add_argument("--calib-dir", action="append", default=[], help="Shard directory for INT8 calibration patches")
    parser.add_argument("--calib-samples", type=int, default=512, help="Number of calibration patches for INT8")
    args = parser.parse_args()

    if args.quantize_int8 and not args.calib_dir:
        parser.error("--quantize-int8 requires at least one --calib-dir")

    model = tf.keras.models.load_model(args.model, compile=False)
    input_signature = (
        tf.TensorSpec((None,) + tuple(model.input_shape[1:]), tf.float32, name="input"),
    )
    onnx_model, _ = tf2onnx.convert.from_keras(
        model,
        input_signature=input_signature,
        opset=args.opset,
        output_path=None,
    )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if args.quantize_int8:
        with tempfile.TemporaryDirectory() as tmpdir:
            fp32_tmp = Path(tmpdir) / "fp32.onnx"
            fp32_tmp.write_bytes(onnx_model.SerializeToString())
            calib_x = load_calibration_patches(args.calib_dir, max_samples=args.calib_samples)
            quantize_onnx_static_int8(fp32_tmp, out_path, calib_x, input_name="input")
    else:
        out_path.write_bytes(onnx_model.SerializeToString())

    metadata_out = Path(args.metadata_out) if args.metadata_out else Path(str(out_path) + ".json")
    metadata = build_metadata(model, args.x_spatiums, args.y_spatiums, quantized=args.quantize_int8)
    metadata_out.write_text(json.dumps(metadata, separators=(",", ":")) + "\n", encoding="utf-8")

    print(f"Wrote {out_path} ({out_path.stat().st_size} bytes)")
    print(f"Wrote {metadata_out}")


if __name__ == "__main__":
    main()
