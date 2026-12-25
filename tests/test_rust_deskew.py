import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import fitz
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('pdf_deskew', ROOT / 'scripts/deskew-pdf.py')
DESKEW = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DESKEW)

sys.path.insert(0, str(ROOT / 'scripts'))
import rust_deskew  # noqa: E402

FIXTURE_SPEC = importlib.util.spec_from_file_location('test_pdf_deskew_fixtures', ROOT / 'tests/test_pdf_deskew.py')
FIXTURES = importlib.util.module_from_spec(FIXTURE_SPEC)
FIXTURE_SPEC.loader.exec_module(FIXTURES)


def decode_ccitt4_mupdf(data, width, height):
    with fitz.open() as doc:
        page = doc.new_page(width=width, height=height)
        xref = doc.get_new_xref()
        doc.update_object(
            xref,
            f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
            f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
            f'/DecodeParms << /K -1 /Columns {width} /Rows {height} /BlackIs1 false >> >>',
        )
        doc.update_stream(xref, data, compress=False)
        doc.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
        doc.xref_set_key(xref, 'DecodeParms', f'<< /K -1 /Columns {width} /Rows {height} /BlackIs1 false >>')
        page.insert_image(page.rect, xref=xref, keep_proportion=False)
        pix = page.get_pixmap(matrix=fitz.Matrix(1, 1), colorspace=fitz.csGRAY, alpha=False)
        arr = np.frombuffer(pix.samples, np.uint8).reshape(height, width)
        return (arr >= 128).astype(np.uint8)


class RustDeskewTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(rust_deskew.is_available(), 'Static Rust deskew worker binary must be built')
        self.folder = tempfile.TemporaryDirectory(prefix='mw-rust-deskew-test-')
        self.root = Path(self.folder.name)

    def tearDown(self):
        self.folder.cleanup()

    def test_ccitt4_encoder_is_bit_exact_across_edge_cases(self):
        worker = rust_deskew.get_worker()
        rng = np.random.default_rng(1234)
        cases = [
            ('all_white', np.full((64, 128), 255, dtype=np.uint8)),
            ('all_black', np.zeros((64, 128), dtype=np.uint8)),
            ('x0_black_border', np.pad(np.full((48, 99), 255, np.uint8), ((0, 0), (1, 0)), constant_values=0)),
            ('alternating_1px', (((np.arange(73)[:, None] + np.arange(117)[None, :]) % 2) * 255).astype(np.uint8)),
            ('long_runs_5120', np.hstack([
                np.full((12, 3000), 255, np.uint8),
                np.zeros((12, 2700), np.uint8),
                np.full((12, 65), 255, np.uint8),
                np.zeros((12, 1), np.uint8),
            ])),
            ('random_noise', (rng.random((120, 313)) > 0.4).astype(np.uint8) * 255),
        ]
        for name, img in cases:
            with self.subTest(case=name):
                h, w = img.shape
                encoded = worker.encode_ccitt4(img, threshold=128)
                decoded = decode_ccitt4_mupdf(encoded, w, h)
                expected = (img >= 128).astype(np.uint8)
                self.assertEqual(int((decoded != expected).sum()), 0)

    def test_rust_backend_cli_never_imports_cv2(self):
        source = self.root / 'wavy.pdf'
        output = self.root / 'wavy-out.pdf'
        FIXTURES.wavy_book_fixture(source, is_1bit=True, color=False, add_page_split=True)
        probe = (
            'import runpy, sys; '
            'sys.argv = sys.argv[1:]; '
            'rc = 0\n'
            'try:\n'
            '    runpy.run_path(sys.argv[0], run_name="__main__")\n'
            'except SystemExit as e:\n'
            '    rc = e.code or 0\n'
            'assert "cv2" not in sys.modules, "cv2 must not be imported when Rust backend is active"\n'
            'sys.exit(rc)\n'
        )
        proc = subprocess.run(
            [
                sys.executable,
                '-c',
                probe,
                str(ROOT / 'scripts/deskew-pdf.py'),
                '--backend',
                'rust',
                '--clean-page-splits',
                str(source),
                str(output),
            ],
            capture_output=True,
            text=True,
            check=True,
            timeout=30,
        )
        completed = json.loads(proc.stdout.splitlines()[-1])
        self.assertEqual(completed['backend'], 'rust')
        self.assertEqual(completed['dewarp_pages'], 1)
        self.assertEqual(completed['page_split_cleaned_pages'], 1)

    def test_direct_ccitt4_handles_black_is_one_and_corrupt_fallback(self):
        worker = rust_deskew.get_worker()
        # Generate a tilted 1-bit CCITT4 page with BlackIs1=true to confirm polarity detection
        src_tilt = self.root / 'tilt-base.pdf'
        FIXTURES.score_fixture(src_tilt, angles=(1.7,))
        with fitz.open(src_tilt) as doc:
            pix = doc[0].get_pixmap(matrix=fitz.Matrix(3, 3), colorspace=fitz.csGRAY, alpha=False)
            arr = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
            # Invert bits before encoding so BlackIs1=true renders normal black-on-white score
            inv_g4 = worker.encode_ccitt4(255 - arr, threshold=128)
            w_px, h_px = pix.width, pix.height
        b1_pdf = self.root / 'black-is-1.pdf'
        with fitz.open() as doc:
            p = doc.new_page(width=600, height=800)
            xref = doc.get_new_xref()
            doc.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {w_px} /Height {h_px} '
                f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
                f'/DecodeParms << /K -1 /Columns {w_px} /Rows {h_px} /BlackIs1 true >> >>',
            )
            doc.update_stream(xref, inv_g4, compress=False)
            doc.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
            doc.xref_set_key(xref, 'DecodeParms', f'<< /K -1 /Columns {w_px} /Rows {h_px} /BlackIs1 true >>')
            p.insert_image(p.rect, xref=xref, keep_proportion=False)
            doc.save(b1_pdf)
        with fitz.open(b1_pdf) as doc:
            c4 = DESKEW.extract_direct_ccitt4(doc, doc[0])
            self.assertIsNotNone(c4)
            self.assertTrue(c4[3])  # invert_polarity must be True
            dw, dh = DESKEW.analysis_dimensions(doc[0])
            res = worker.detect_staff_geometry_ccitt4(c4[0], c4[1], c4[2], dw, dh, invert=c4[3])
            self.assertIsNotNone(res)
            self.assertGreaterEqual(len(res[0]), 4)
            # Corrupt bytes must cleanly return None so deskew falls back to MuPDF
            self.assertIsNone(worker.detect_staff_geometry_ccitt4(b'\xff\x00\xff\x00', w_px, h_px, dw, dh))

    def test_rust_and_python_backends_match_on_mixed_fixtures(self):
        cases = [
            ('tilt', lambda p: FIXTURES.score_fixture(p), False),
            ('perspective', lambda p: FIXTURES.perspective_fixture(p), False),
            ('wavy_1bit_split', lambda p: FIXTURES.wavy_book_fixture(p, is_1bit=True, color=False, add_page_split=True), True),
            ('wavy_color', lambda p: FIXTURES.wavy_book_fixture(p, is_1bit=False, color=True, add_page_split=False), False),
        ]
        for name, make_pdf, splits in cases:
            with self.subTest(case=name):
                src = self.root / f'{name}.pdf'
                out_py = self.root / f'{name}-py.pdf'
                out_rs = self.root / f'{name}-rs.pdf'
                make_pdf(src)
                with contextlib.redirect_stdout(io.StringIO()):
                    res_py = DESKEW.deskew(src, out_py, clean_page_splits=splits, backend='python')
                    res_rs = DESKEW.deskew(src, out_rs, clean_page_splits=splits, backend='rust')
                self.assertEqual(res_py['backend'], 'python')
                self.assertEqual(res_rs['backend'], 'rust')
                self.assertEqual(res_rs['corrected_pages'], res_py['corrected_pages'])
                self.assertEqual(res_rs['rotation_pages'], res_py['rotation_pages'])
                self.assertEqual(res_rs['perspective_pages'], res_py['perspective_pages'])
                self.assertEqual(res_rs['dewarp_pages'], res_py['dewarp_pages'])
                self.assertEqual(res_rs['page_split_cleaned_pages'], res_py['page_split_cleaned_pages'])
                self.assertEqual(res_rs['review_pages'], res_py['review_pages'])
                for row_py, row_rs in zip(res_py['corrections'], res_rs['corrections']):
                    self.assertEqual(row_rs['page'], row_py['page'])
                    self.assertEqual(row_rs['method'], row_py['method'])
                    if 'angle' in row_py:
                        self.assertAlmostEqual(row_rs['angle'], row_py['angle'], delta=0.05)
                    if 'after_error' in row_py:
                        self.assertLess(row_rs['after_error'], 0.15)


if __name__ == '__main__':
    unittest.main()
