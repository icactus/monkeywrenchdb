"""Shared Keras-to-ONNX export helper."""

from pathlib import Path


def export_keras_to_onnx(model, input_shape, onnx_path, opset=17, input_name="input"):
    import tensorflow as tf
    import tf2onnx

    spec = (tf.TensorSpec((None,) + tuple(input_shape), tf.float32, name=input_name),)
    om, _ = tf2onnx.convert.from_keras(model, input_signature=spec, opset=opset)
    onnx_path = Path(onnx_path)
    onnx_path.parent.mkdir(parents=True, exist_ok=True)
    onnx_path.write_bytes(om.SerializeToString())
    return onnx_path
