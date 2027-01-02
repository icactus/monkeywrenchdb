#!/usr/bin/env python3
"""Recapture explicitly logged CNN corrections through the live browser detector.

The JSON supplies human labels and locations, never pixels inferred from saved
library geometry. Original logs are retained; unmatched proposals are reported.
"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np

from recapture_barline_patch_hardcases import recapture


def correction_locations(payload):
    source = payload["sourcePdf"]
    examples = payload["cnn_training_examples"]
    rows = []
    excluded = []
    widths = set()
    seen = {}
    for example in examples:
        if example.get("sourcePdf", source) != source:
            raise ValueError("A correction export contains another PDF's examples")
        if example["label"] not in (0, 1):
            raise ValueError("Correction labels must be 0 or 1")
        identity = example["id"]
        if identity in seen:
            if example != seen[identity]:
                raise ValueError(f"Conflicting correction ID: {identity}")
            continue
        seen[identity] = example
        crop = (example.get("nearestCandidate") or {}).get("crop")
        if not crop:
            excluded.append({"id": identity, "reason": "no_recorded_candidate_crop"})
            continue
        widths.add(int(example.get("fixwd") or payload["fixwd"]))
        rows.append({
            "source_id": source,
            "page_index": int(example["pageIndex"]),
            "system_index": int(example["systemIndex"]),
            # AcceptedMatchX can differ from nearestCandidate.x. The exported
            # training target is the candidate the human actually corrected.
            "x": float(example["candidateX"]),
            "staff_top": float(crop["staffTop"]),
            "staff_bot": float(crop["staffBot"]),
            "spatium": float(crop["spatium"]),
            "labels": int(example["label"]),
            "source_kind": "hardcase",
            "correction_id": str(identity),
            "correction_source": str(example["source"]),
        })
    if len(widths) != 1 or not rows:
        raise ValueError("Expected nonempty corrections at one recorded render width")
    dtypes = {
        "source_id": "<U128", "page_index": np.int32,
        "system_index": np.int32, "x": np.float32,
        "staff_top": np.float32, "staff_bot": np.float32,
        "spatium": np.float32, "labels": np.uint8,
        "source_kind": "<U16", "correction_id": "<U128",
        "correction_source": "<U64",
    }
    arrays = {key: np.array([row[key] for row in rows], dtype=dtype)
              for key, dtype in dtypes.items()}
    return arrays, widths.pop(), excluded


def deduplicate_candidates(data):
    """Repeated clicks on one live proposal are one example, not extra weight."""
    seen = {}
    keep = []
    duplicates = []
    for index, key in enumerate(zip(data["page_index"], data["live_system_index"], data["x"])):
        if key in seen:
            previous = seen[key]
            if data["labels"][previous] != data["labels"][index]:
                raise ValueError(f"Conflicting human labels for live candidate {key}")
            if not np.array_equal(data["patches"][previous], data["patches"][index]):
                raise ValueError(f"Different pixels for the same live candidate {key}")
            duplicates.append({"kept_id": str(data["correction_id"][previous]),
                               "duplicate_id": str(data["correction_id"][index])})
        else:
            seen[key] = index
            keep.append(index)
    return {key: values[keep] for key, values in data.items()}, duplicates


def prepare(corrections, output_dir, report_dir, timeout=300):
    corrections = Path(corrections)
    payload = json.loads(corrections.read_text())
    source = payload["sourcePdf"]
    if source != corrections.name.removesuffix("-corrections.json"):
        raise ValueError("Correction filename and sourcePdf disagree")
    arrays, width, excluded = correction_locations(payload)
    output = Path(output_dir) / f"{source}_hardcases.npz"
    if output.exists():
        raise FileExistsError(f"Refusing to overwrite existing patches: {output}")
    report_dir = Path(report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)
    location_path = report_dir / f"{source}-locations.npz"
    np.savez_compressed(location_path, **arrays)
    report_path = report_dir / f"{source}-recapture.json"
    capture_path = report_dir / f"{source}-captured-events.npz"
    recapture(location_path, capture_path, report_path, width=width, timeout=timeout)
    report = json.loads(report_path.read_text())
    with np.load(capture_path, allow_pickle=False) as shard:
        data = {key: shard[key] for key in shard.files}
    data, duplicates = deduplicate_candidates(data)
    patches = data["patches"]
    labels = data["labels"]
    if patches.shape != (len(labels), 64, 32) or not np.isin(patches, [0, 1]).all():
        raise ValueError("Expected binary 64x32 live patches")
    if not np.isin(data["correction_id"], arrays["correction_id"]).all():
        raise ValueError("Captured an unrecorded correction")
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("xb") as handle:
        np.savez_compressed(handle, **data)
    summary = {
        "source": source, "input": str(corrections),
        "input_sha256": hashlib.sha256(corrections.read_bytes()).hexdigest(),
        "recorded_events": len(payload["corrections"]),
        "exported_classifier_examples": len(payload["cnn_training_examples"]),
        "eligible_examples": len(arrays["labels"]), "excluded": excluded,
        "captured_events": report["captured_rows"], "deduplicated_events": duplicates,
        "captured": len(labels), "positive": int(np.sum(labels == 1)),
        "negative": int(np.sum(labels == 0)),
        "unique_locations": report["unique_live_locations"],
        "skipped": len(report["skipped"]), "render_width": width,
        "output": str(output),
    }
    (report_dir / f"{source}-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corrections", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--report-dir", type=Path, required=True)
    parser.add_argument("--timeout", type=float, default=300)
    args = parser.parse_args()
    print(json.dumps(prepare(args.corrections, args.out_dir, args.report_dir, args.timeout)))
