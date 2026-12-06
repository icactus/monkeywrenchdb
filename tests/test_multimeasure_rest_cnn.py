import argparse
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from scripts import multimeasure_rest_cnn as rests


class MultimeasureRestTests(unittest.TestCase):
    def test_saved_divisions_restore_each_printed_span(self):
        bars = [10, 20.5, 30, 40, 54, 68, 82, 95, 110]
        virtual = [54, 30, 20.5, 68.0000001]
        self.assertEqual(list(rests.printed_spans(bars, virtual)),
                         [(10, 40, 3), (40, 82, 3), (82, 95, 1), (95, 110, 1)])

    def test_signed_continuations_do_not_make_rest_examples(self):
        self.assertEqual(list(rests.printed_spans([-10, 20, 40, 60, -80], [40])), [(20, 60, 2)])

    def test_splits_keep_all_parts_of_one_work_together(self):
        records = [{'metric_id': metric, 'piece_id': piece} for metric, piece in [(1, 10), (2, 10), (3, 20), (4, 30)]]
        with tempfile.TemporaryDirectory() as directory:
            catalog = Path(directory) / 'catalog.json'
            catalog.write_text(json.dumps(records))
            args = argparse.Namespace(catalog=catalog, validation={20}, test={10})
            splits = {source: split for source, split, _ in rests.load_catalog(args)}
            self.assertEqual(splits, {'metric-1': 'test', 'metric-2': 'test', 'metric-3': 'validation', 'metric-4': 'train'})
            args.test = {20}
            with self.assertRaises(ValueError):
                list(rests.load_catalog(args))

    def test_detection_and_exact_count_errors_are_distinct(self):
        spans = [rests.Span('part', 1, 1, 0, 100, count) for count in [1, 2, 4, 8]]
        stats = rests.evaluate(spans, np.array([5, 3, 4, 8]), np.array([.9, .9, .9, .2]), .5)
        self.assertEqual({name: stats[name] for name in ('exact', 'false_rests', 'wrong_counts')},
                         {'exact': 1, 'false_rests': 1, 'wrong_counts': 1})

    def test_number_comparison_keeps_ink_above_and_below_the_staff(self):
        image = np.zeros((1, rests.HEIGHT, rests.WIDTH), dtype=np.uint8)
        inputs = rests.make_inputs(image, 'number')
        self.assertTrue(np.all(inputs[:, :rests.FIRST_STAFF_ROW] == 1))
        self.assertTrue(np.all(inputs[:, rests.FIRST_STAFF_ROW:rests.LAST_STAFF_ROW + 1] == 0))
        self.assertTrue(np.all(inputs[:, rests.LAST_STAFF_ROW + 1:] == 1))


if __name__ == '__main__':
    unittest.main()
