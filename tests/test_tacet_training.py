import json
from pathlib import Path
import tempfile
import unittest

import fitz
import numpy as np

from scripts import multimeasure_rest_cnn as rests
from scripts import train_mmr_presence_cnn as presence
from scripts import train_rest_digit_cnn as digits


class TacetTrainingTests(unittest.TestCase):
    def test_manual_tacet_excludes_only_its_own_count_and_keeps_a_positive_crop(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            metrics_path = root / 'data/metrics/9.json'
            metrics_path.parent.mkdir(parents=True)
            manifest = [{'piece_id': 7, 'metric_id': 9, 'pdf_path': 'part.pdf'}]
            (root / 'manifest.json').write_text(json.dumps({'manifest': manifest}))
            # Both spans contain two digit-shaped marks. Without filtering these
            # get labeled as the playback count even if the print is ambiguous.
            with fitz.open() as doc:
                page = doc.new_page(width=2000, height=600)
                for x in (515, 540, 1415, 1440):
                    page.draw_rect((x, 250, x + 14, 285), fill=(0, 0, 0))
                doc.save(root / 'part.pdf')
            staff = {'cs': [300, 380], 'xs': {'x1': 100, 'x2': 1900}}
            splits = [round(100 + i * 900 / 54, 1) for i in range(1, 54)]
            staff['restSplitXs'] = splits + [1000 + 75 * i for i in range(1, 12)]
            bars = sorted([100, 1000, 1900] + staff['restSplitXs'])
            metrics = [2000, {'cxs': [staff], 'bxs': [bars]}]
            cache = root / 'presence_crops.npz'

            def mine():
                metrics_path.write_text(json.dumps(metrics))
                presence.build_or_load_dataset(root, cache)
                return digits.mine_real_catalog_digits(None, set(), dataset_dir=root)[1]

            self.assertEqual(mine(), [5, 4, 1, 2])
            staff['tacetXs'] = [550]
            self.assertEqual(mine(), [1, 2])
            self.assertEqual([span.count for _, span in rests.read_examples(root / 'part.pdf', metrics_path)], [12])
            with np.load(cache) as data:
                self.assertEqual(data['manual_tacet'].tolist(), [True, False])
                self.assertEqual(data['counts'].tolist(), [54, 12])
                self.assertEqual(data['y'].tolist(), [1, 1])

            # A mark saved before the S split is already a positive TACET.
            bars[:] = [100, 1000, 1900]
            del staff['restSplitXs']
            self.assertEqual(mine(), [])
            with np.load(cache) as data:
                self.assertEqual(data['y'].tolist(), [1, 0])
                self.assertEqual(data['manual_tacet'].tolist(), [True, False])


if __name__ == '__main__':
    unittest.main()
