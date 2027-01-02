import copy
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from barline_case_split import build_manifest, manifest_indices
from prepare_barline_correction_patches import correction_locations, deduplicate_candidates


def corpus():
    rows = []
    for doc in range(12):
        for page in range(8):
            for case in range(20 + doc * 2):
                rows.append((f"doc-{doc}", page, int(case % 5 == 0), "candidate"))
    for doc in range(8):
        for page in range(6):
            for label in (0, 1):
                rows.append((f"correction-{doc}", page, label, "hardcase"))
    return {
        "sources": np.array([row[0] for row in rows]),
        "pages": np.array([row[1] for row in rows]),
        "labels": np.array([row[2] for row in rows]),
        "kinds": np.array([row[3] for row in rows]),
        "hashes": np.array([f"{i:064x}" for i in range(len(rows))]),
    }


def test_case_budgets_preserve_whole_pages_and_duplicate_pixels_across_pdfs():
    data = corpus()
    # Identical pixels on two otherwise unrelated pages must share a split.
    data["hashes"][180] = data["hashes"][0]
    manifest = build_manifest(data, val_cases=350, test_cases=350, seed=42)
    splits = manifest_indices(data, manifest)
    all_indices = np.concatenate(splits)
    assert sorted(all_indices.tolist()) == list(range(len(data["labels"])))
    pages = [set(zip(data["sources"][idx], data["pages"][idx])) for idx in splits]
    hashes = [set(data["hashes"][idx]) for idx in splits]
    for left in range(3):
        for right in range(left + 1, 3):
            assert pages[left].isdisjoint(pages[right])
            assert hashes[left].isdisjoint(hashes[right])
    for name in ("val", "test"):
        summary = manifest[name + "_summary"]
        assert abs(summary["cases"] - 350) < 45
        assert summary["documents"] >= 10
        assert summary["source_kinds"]["hardcase"] < 30
    assert build_manifest(data, 350, 350, seed=42) == manifest


def test_frozen_manifest_rejects_changed_data_and_duplicate_page_assignments():
    data = corpus()
    manifest = build_manifest(data, 350, 350)
    changed = {key: values.copy() for key, values in data.items()}
    changed["labels"][0] = 1 - changed["labels"][0]
    with pytest.raises(ValueError, match="dataset changed"):
        manifest_indices(changed, manifest)
    broken = copy.deepcopy(manifest)
    broken["val_pages"].append(broken["test_pages"][0])
    with pytest.raises(ValueError, match="assigned more than once"):
        manifest_indices(data, broken)


def test_manifest_rejects_identical_pixels_split_across_pages():
    data = corpus()
    data["hashes"][180] = data["hashes"][0]
    manifest = build_manifest(data, 350, 350)
    source_page = [str(data["sources"][0]), int(data["pages"][0])]
    source_split = next(name for name in ("train", "val", "test")
                        if source_page in manifest[name + "_pages"])
    destination = "test" if source_split != "test" else "val"
    manifest[source_split + "_pages"].remove(source_page)
    manifest[destination + "_pages"].append(source_page)
    with pytest.raises(ValueError, match="Identical patch pixels"):
        manifest_indices(data, manifest)


def test_invalid_budgets_fail():
    for val, test in ((0, 10), (10, -1), (3000, 3000)):
        with pytest.raises(ValueError, match="budgets"):
            build_manifest(corpus(), val, test)


def correction():
    return {
        "id": "human-1", "sourcePdf": "263-2", "fixwd": 2000,
        "pageIndex": 2, "systemIndex": 1, "candidateX": 500,
        "label": 0, "source": "delete_accepted_candidate",
        "nearestCandidate": {"x": 480, "crop": {
            "staffTop": 200, "staffBot": 260, "spatium": 15}},
    }


def test_recapture_uses_human_target_and_recorded_width_and_reports_missing_crop():
    entry = correction()
    missing = dict(entry, id="fallback-1", nearestCandidate={"x": 510})
    arrays, width, excluded = correction_locations({
        "sourcePdf": "263-2", "fixwd": 1000,
        "cnn_training_examples": [entry, copy.deepcopy(entry), missing],
    })
    assert arrays["x"].tolist() == [500]
    assert arrays["correction_id"].tolist() == ["human-1"]
    assert width == 2000
    assert excluded == [{"id": "fallback-1", "reason": "no_recorded_candidate_crop"}]
    assert "patches" not in arrays


def test_recapture_rejects_conflicting_events_and_mixed_render_widths():
    entry = correction()
    for duplicate, message in ((dict(entry, label=1), "Conflicting correction ID"),
                               (dict(entry, id="human-2", fixwd=1000), "one recorded render width")):
        with pytest.raises(ValueError, match=message):
            correction_locations({"sourcePdf": "263-2", "fixwd": 2000,
                                  "cnn_training_examples": [entry, duplicate]})


def test_repeated_clicks_on_one_candidate_are_one_training_case():
    data = {
        "page_index": np.array([0, 0, 1]),
        "live_system_index": np.array([2, 2, 2]),
        "x": np.array([200, 200, 200]),
        "labels": np.array([1, 1, 0]),
        "patches": np.ones((3, 64, 32), dtype=np.uint8),
        "correction_id": np.array(["event-1", "event-2", "event-3"]),
    }
    unique, duplicates = deduplicate_candidates(data)
    assert unique["correction_id"].tolist() == ["event-1", "event-3"]
    assert duplicates == [{"kept_id": "event-1", "duplicate_id": "event-2"}]
    data["labels"][1] = 0
    with pytest.raises(ValueError, match="Conflicting human labels"):
        deduplicate_candidates(data)
