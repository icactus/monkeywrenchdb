import argparse
import json
from pathlib import Path

import numpy as np
import tensorflow as tf


LEGACY_LAYER_NAMES = [
    "conv2d",
    "conv2d_1",
    "conv2d_2",
    "conv2d_3",
    "conv2d_4",
    "dense",
    "dense_1",
]

V2_LAYER_NAMES = [
    "b1_conv",
    "b2_conv",
    "b3_conv",
    "b4_conv",
    "b5_conv",
    "sp_conv",
    "dense_1",
    "prob",
]


def to_payload(model):
    input_shape = model.input_shape
    if not isinstance(input_shape, (list, tuple)) or len(input_shape) != 4:
        raise ValueError(f"Unexpected model input shape: {input_shape}")
    layer_names_present = {layer.name for layer in model.layers}
    if all(name in layer_names_present for name in V2_LAYER_NAMES):
        arch = "v2_stride21"
        names = V2_LAYER_NAMES
    else:
        arch = "gap"
        names = LEGACY_LAYER_NAMES
    payload = {
        "architecture": arch,
        "input_shape": [int(input_shape[1]), int(input_shape[2]), int(input_shape[3])],
        "layers": {},
    }
    for layer_name in names:
        layer = model.get_layer(layer_name)
        weights = layer.get_weights()
        if len(weights) != 2:
            raise ValueError(f"Expected kernel+bias for {layer_name}, got {len(weights)} tensors")
        kernel, bias = weights
        payload["layers"][layer_name] = {
            "kernel_shape": list(kernel.shape),
            "kernel": np.asarray(kernel, dtype=np.float32).reshape(-1).tolist(),
            "bias_shape": list(bias.shape),
            "bias": np.asarray(bias, dtype=np.float32).reshape(-1).tolist(),
        }
    return payload


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True, help="Path to .keras model")
    parser.add_argument("--out", required=True, help="Output JS file path")
    parser.add_argument("--var-name", default="BarlinePatchCnnModelData", help="Global JS variable name")
    parser.add_argument("--x-spatiums", type=float, default=3.0, help="Horizontal crop margin in spatiums each side")
    parser.add_argument("--y-spatiums", type=float, default=1.0, help="Vertical crop margin in spatiums above/below")
    args = parser.parse_args()

    model = tf.keras.models.load_model(args.model)
    payload = to_payload(model)
    payload["crop_config"] = {
        "x_spatiums": float(args.x_spatiums),
        "y_spatiums": float(args.y_spatiums),
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    json_blob = json.dumps(payload, separators=(",", ":"))
    out_path.write_text(f"window.{args.var_name}={json_blob};\n", encoding="utf-8")
    print(f"Wrote {out_path}")


if __name__ == "__main__":
    main()
