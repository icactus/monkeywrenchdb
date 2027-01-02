#!/usr/bin/env python3
"""Build reproducible case-budget holdouts, keeping pages and duplicate pixels together."""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import numpy as np


def normalize_source(value):
    if isinstance(value, bytes):
        value = value.decode("utf-8")
    text = str(value)
    return text[:-4] if text.lower().endswith(".pdf") else text


def load_metadata(data_dirs):
    columns = defaultdict(list)
    for directory in data_dirs:
        root = Path(directory)
        paths = sorted(set(root.glob("*_patches.npz")) | set(root.glob("*_hardcases.npz")))
        if not paths:
            raise FileNotFoundError(f"No patch shards in {directory}")
        for path in paths:
            with np.load(path, allow_pickle=False) as shard:
                labels = shard["labels"]
                if not len(labels):
                    continue
                patches = shard["patches"]
                if not np.isin(patches, [0, 1]).all():
                    raise ValueError(f"Nonbinary patches in {path}")
                values = {
                    "labels": labels,
                    "sources": np.array([normalize_source(x) for x in shard["source_id"]]),
                    "pages": shard["page_index"],
                    "kinds": shard["source_kind"].astype(str),
                    "hashes": np.array([hashlib.sha256(p.astype(np.uint8).tobytes()).hexdigest()
                                        for p in patches]),
                }
                if any(len(value) != len(labels) for value in values.values()):
                    raise ValueError(f"Mismatched row metadata in {path}")
                for key, value in values.items():
                    columns[key].append(value)
    if not columns:
        raise ValueError("No nonempty shards")
    result = {key: np.concatenate(values) for key, values in columns.items()}
    if np.any(result["pages"] < 0) or not np.isin(result["labels"], [0, 1]).all():
        raise ValueError("Expected nonnegative page indices and binary labels")
    return result


def fingerprint(metadata):
    digest = hashlib.sha256()
    for row in zip(*(metadata[key] for key in ("sources", "pages", "labels", "kinds", "hashes"))):
        digest.update(json.dumps([str(x) for x in row], separators=(",", ":")).encode())
        digest.update(b"\n")
    return digest.hexdigest()


def page_units(metadata):
    """Join pages that share identical patches, including repeated correction events."""
    keys = [(str(source), int(page)) for source, page in zip(metadata["sources"], metadata["pages"])]
    parent = {key: key for key in keys}

    def find(key):
        while parent[key] != key:
            parent[key] = parent[parent[key]]
            key = parent[key]
        return key

    seen = {}
    for key, patch_hash in zip(keys, metadata["hashes"]):
        if patch_hash in seen:
            left, right = find(key), find(seen[patch_hash])
            parent[max(left, right)] = min(left, right)
        else:
            seen[patch_hash] = key
    units = defaultdict(list)
    for index, key in enumerate(keys):
        units[find(key)].append(index)
    return [np.array(indices, dtype=np.int64) for _, indices in sorted(units.items())]


def choose_units(units, metadata, budget, seed):
    """Round-robin over PDFs within base/hardcase strata, approaching a row budget.

    Whole-page granularity can make the actual count differ from the target.
    Stratum budgets preserve the ordinary-candidate / correction mix rather than
    allowing many tiny correction files to dominate the evaluation set.
    """
    rng = np.random.default_rng(seed)
    strata = defaultdict(list)
    for unit in units:
        kind = "hardcase" if np.all(metadata["kinds"][unit] == "hardcase") else "base"
        strata[kind].append(unit)
    total = sum(len(unit) for unit in units)
    chosen = []
    allocated = 0
    names = sorted(strata)
    for stratum_index, name in enumerate(names):
        pool = strata[name]
        size = sum(len(unit) for unit in pool)
        target = budget - allocated if stratum_index == len(names) - 1 else round(budget * size / total)
        allocated += target
        by_source = defaultdict(list)
        for unit in pool:
            by_source[str(metadata["sources"][unit[0]])].append(unit)
        docs = sorted(by_source)
        rng.shuffle(docs)
        for doc in docs:
            rng.shuffle(by_source[doc])
        quota = target / len(docs)
        positive_fraction = sum(int(metadata["labels"][unit].sum()) for unit in pool) / size
        count = positives = 0
        while True:
            progress = False
            for doc in docs:
                candidates = [unit for unit in by_source[doc]
                              if abs(count + len(unit) - target) < abs(count - target)]
                if not candidates:
                    continue
                remaining = target - count
                desired_size = min(quota, remaining)
                unit = min(candidates, key=lambda indices: (
                    abs(len(indices) - desired_size),
                    abs((positives + int(metadata["labels"][indices].sum())) /
                        (count + len(indices)) - positive_fraction),
                ))
                chosen.append(unit)
                count += len(unit)
                positives += int(metadata["labels"][unit].sum())
                by_source[doc] = [other for other in by_source[doc] if other is not unit]
                progress = True
            if not progress:
                break
    return chosen


def describe(indices, metadata):
    return {
        "cases": len(indices),
        "positive": int(np.sum(metadata["labels"][indices] == 1)),
        "negative": int(np.sum(metadata["labels"][indices] == 0)),
        "documents": len(set(metadata["sources"][indices])),
        "pages": len(set(zip(metadata["sources"][indices], metadata["pages"][indices]))),
        "source_kinds": {str(kind): int(np.sum(metadata["kinds"][indices] == kind))
                         for kind in np.unique(metadata["kinds"][indices])},
    }


def manifest_indices(metadata, manifest):
    if manifest["data_sha256"] != fingerprint(metadata):
        raise ValueError("Page manifest dataset changed; prepare a versioned split for the new inputs")
    assignments = {}
    for split in ("train", "val", "test"):
        for source, page in manifest[f"{split}_pages"]:
            key = (source, page)
            if key in assignments:
                raise ValueError(f"Page assigned more than once: {key}")
            assignments[key] = split
    keys = list(zip(metadata["sources"], metadata["pages"]))
    if set(keys) != set(assignments):
        raise ValueError("Page manifest does not exactly cover the dataset")
    row_splits = np.array([assignments[key] for key in keys])
    by_hash = {}
    for patch_hash, split in zip(metadata["hashes"], row_splits):
        if patch_hash in by_hash and by_hash[patch_hash] != split:
            raise ValueError("Identical patch pixels appear in multiple splits")
        by_hash[patch_hash] = split
    result = tuple(np.flatnonzero(row_splits == split) for split in ("train", "val", "test"))
    for indices in result:
        if set(metadata["labels"][indices].tolist()) != {0, 1}:
            raise ValueError("Every split needs positive and negative examples; increase the budgets or corpus")
    return result


def build_manifest(metadata, val_cases=5000, test_cases=5000, seed=42):
    if min(val_cases, test_cases) <= 0 or val_cases + test_cases >= len(metadata["labels"]):
        raise ValueError("Holdout budgets must be positive and leave training data")
    units = page_units(metadata)
    test = choose_units(units, metadata, test_cases, seed)
    test_ids = {id(unit) for unit in test}
    remaining = [unit for unit in units if id(unit) not in test_ids]
    val = choose_units(remaining, metadata, val_cases, seed + 1)
    val_ids = {id(unit) for unit in val}
    train = [unit for unit in remaining if id(unit) not in val_ids]
    manifest = {
        "version": 1, "split_mode": "page_case_budget", "seed": seed,
        "target_val_cases": val_cases, "target_test_cases": test_cases,
        "data_sha256": fingerprint(metadata),
        "policy": "Whole pages; identical patches joined across pages; base/hardcase-stratified PDF round-robin. Counts approximate budgets. Train fresh; never fit held-out rows.",
    }
    for split, selected in (("train", train), ("val", val), ("test", test)):
        indices = np.concatenate(selected) if selected else np.array([], dtype=np.int64)
        manifest[f"{split}_pages"] = [list(key) for key in sorted(set(
            (str(metadata["sources"][i]), int(metadata["pages"][i])) for i in indices))]
        manifest[f"{split}_docs"] = sorted(set(metadata["sources"][indices].tolist()))
        manifest[f"{split}_summary"] = describe(indices, metadata)
    manifest_indices(metadata, manifest)
    labels_by_hash = defaultdict(set)
    for patch_hash, label in zip(metadata["hashes"], metadata["labels"]):
        labels_by_hash[patch_hash].add(int(label))
    manifest["conflicting_pixel_label_groups"] = sum(len(labels) > 1 for labels in labels_by_hash.values())
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", action="append", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--val-cases", type=int, default=5000)
    parser.add_argument("--test-cases", type=int, default=5000)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    metadata = load_metadata(args.data_dir)
    manifest = build_manifest(metadata, args.val_cases, args.test_cases, args.seed)
    manifest["data_dirs"] = args.data_dir
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x") as handle:
        handle.write(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({key: manifest[key] for key in ("train_summary", "val_summary", "test_summary")}, indent=2))
