import contextlib
import hashlib
import importlib.util
import io
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import fitz
import cv2
import numpy as np
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('pdf_deskew', ROOT / 'scripts/deskew-pdf.py')
DESKEW = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DESKEW)
WORKER_SPEC = importlib.util.spec_from_file_location('skew_queue_worker', ROOT / 'scripts/process-pdf-queue.py')
WORKER = importlib.util.module_from_spec(WORKER_SPEC)
WORKER_SPEC.loader.exec_module(WORKER)
COMPRESS_SPEC = importlib.util.spec_from_file_location('pdf_compress', ROOT / 'scripts/compress-pdf-low-memory.py')
COMPRESS = importlib.util.module_from_spec(COMPRESS_SPEC)
COMPRESS_SPEC.loader.exec_module(COMPRESS)


def score_fixture(path, angles=(1.7, -1.3, 0)):
    with fitz.open() as score, fitz.open() as output:
        page = score.new_page(width=600, height=800)
        for top in (120, 300, 480, 660):
            for line in range(5):
                page.draw_line((50, top + line * 6), (550, top + line * 6), width=.6)
            for x in (50, 180, 310, 440, 550):
                page.draw_line((x, top), (x, top + 24), width=.6)
            for x in range(70, 540, 30):
                y = top + (x % 5) * 6
                page.draw_circle((x, y), 2, color=(0, 0, 0), fill=(0, 0, 0))
                page.draw_line((x + 2, y), (x + 2, y - 20), width=.6)
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY)
        image = Image.frombytes('L', [pix.width, pix.height], pix.samples)
        for angle in angles:
            rotated = image.rotate(-angle, resample=Image.Resampling.BICUBIC, fillcolor=255)
            data = io.BytesIO()
            rotated.save(data, format='PNG')
            target = output.new_page(width=600, height=800)
            target.insert_image(target.rect, stream=data.getvalue())
        output.save(path)


def perspective_fixture(path):
    with fitz.open() as score, fitz.open() as output:
        page = score.new_page(width=600, height=800)
        for top in range(100, 701, 60):
            for line in range(5):
                page.draw_line((65, top + line * 6), (535, top + line * 6), width=.6)
            for x in range(85, 530, 45):
                page.draw_circle((x, top + x % 5 * 6), 2, color=(0, 0, 0), fill=(0, 0, 0))
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY)
        image = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
        for direction in (1, -1):
            correction = np.array([[1, 0, 0], [-.025 * direction, 1, 0], [-.000032 * direction, 0, 1]], dtype=float)
            warped = cv2.warpPerspective(image, np.linalg.inv(correction), (pix.width, pix.height), flags=cv2.INTER_CUBIC, borderValue=255)
            ok, png = cv2.imencode('.png', warped)
            assert ok
            target = output.new_page(width=600, height=800)
            target.insert_image(target.rect, stream=png.tobytes())
        output.save(path)


def wavy_book_fixture(path, is_1bit=True, color=False, add_page_split=False):
    """Generate a curved/wavy book-arch score (fanning + nonlinear spine arch)."""
    with fitz.open() as score, fitz.open() as output:
        page = score.new_page(width=600, height=800)
        for top in range(90, 710, 56):
            for line in range(5):
                page.draw_line((65, top + line * 5.5), (535, top + line * 5.5), width=.6)
            for x in (65, 220, 380, 535):
                page.draw_line((x, top), (x, top + 22), width=.6)
            for x in range(90, 520, 42):
                page.draw_circle((x, top + (x % 5) * 5.5), 1.8, color=(0, 0, 0), fill=(0, 0, 0))
        if add_page_split:
            # Draw a top-left page number (must be preserved) and a right-edge book-spine split + facing-page bleed
            page.insert_text((36, 54), '6', fontsize=14)
            page.draw_line((580, 15), (584, 785), width=1.6)
            for top in range(90, 710, 56):
                for line in range(5):
                    page.draw_line((588, top + line * 5.5), (599, top + line * 5.5), width=.8)
        cs = fitz.csRGB if color else fitz.csGRAY
        pix = page.get_pixmap(matrix=fitz.Matrix(2.5, 2.5), colorspace=cs, alpha=False)
        if color:
            image = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3).copy()
            # Give paper a warm cream tint to verify color preservation
            image[:, :, 0] = np.minimum(image[:, :, 0], 248)
            image[:, :, 1] = np.minimum(image[:, :, 1], 242)
            image[:, :, 2] = np.minimum(image[:, :, 2], 224)
        else:
            image = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width).copy()
        height, width = image.shape[:2]
        xx, yy = np.meshgrid(np.arange(width, dtype=np.float32), np.arange(height, dtype=np.float32))
        xn = xx / max(1.0, width - 1)
        yn = (yy / max(1.0, height - 1)) - 0.5
        # Smooth book-arch wave + fanning toward right spine
        dy = (26.0 * yn * np.sin(np.pi * xn) + 14.0 * np.sin(np.pi * xn)).astype(np.float32)
        border = (248, 242, 224) if color else 255
        warped = cv2.remap(image, xx, (yy - dy).astype(np.float32), cv2.INTER_CUBIC,
                           borderMode=cv2.BORDER_CONSTANT, borderValue=border)
        target = output.new_page(width=600, height=800)
        if color:
            buf = io.BytesIO()
            Image.fromarray(warped, mode='RGB').save(buf, format='JPEG', quality=92)
            target.insert_image(target.rect, stream=buf.getvalue())
        elif is_1bit:
            mono = Image.fromarray(warped >= 128)
            buf = io.BytesIO()
            mono.save(buf, format='TIFF', compression='group4', tiffinfo={278: height})
            buf.seek(0)
            with Image.open(buf) as tiff:
                off, length, black1 = tiff.tag_v2[273][0], tiff.tag_v2[279][0], str(tiff.tag_v2[262] != 0).lower()
            ccitt = buf.getvalue()[off:off + length]
            xref = output.get_new_xref()
            output.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
                f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
                f'/DecodeParms << /K -1 /Columns {width} /Rows {height} /BlackIs1 {black1} >> >>',
            )
            output.update_stream(xref, ccitt, compress=False)
            output.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
            output.xref_set_key(xref, 'DecodeParms', f'<< /K -1 /Columns {width} /Rows {height} /BlackIs1 {black1} >>')
            target.insert_image(target.rect, xref=xref, keep_proportion=False)
        else:
            ok, png = cv2.imencode('.png', warped)
            assert ok
            target.insert_image(target.rect, stream=png.tobytes())
        output.save(path)


class DeskewTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix='mw-deskew-test-')
        self.root = Path(self.folder.name)
        self.source = self.root / 'source.pdf'
        self.output = self.root / 'prepared.pdf'
        score_fixture(self.source)

    def tearDown(self):
        self.folder.cleanup()

    def convert(self, source=None, output=None, **kwargs):
        with contextlib.redirect_stdout(io.StringIO()):
            return DESKEW.deskew(source or self.source, output or self.output, **kwargs)

    def assert_compressed_scan_matches(self, hd, compressed):
        # The queue renders rotated Form XObjects in horizontal bands and
        # upscales these low-DPI grayscale fixtures before applying the
        # clean-paper threshold. Derive every expected pixel from the master.
        self.assertEqual(hd.rect, compressed.rect)
        fitz.TOOLS.store_shrink(100)
        scale = hd.get_images()[0][2] / hd.rect.width
        gray = COMPRESS.render_banded_gray(hd, scale, hd.number + 1)
        size = (4000, math.ceil(4000 * hd.rect.height / hd.rect.width))
        threshold = COMPRESS.choose_multibit_threshold(gray)
        expected = COMPRESS._threshold_gray_image(gray.resize(size, Image.Resampling.LANCZOS), threshold)
        image = compressed.parent.extract_image(compressed.get_images()[0][0])
        actual = Image.open(io.BytesIO(image['image'])).convert('1')
        self.assertEqual(actual.size, size)
        self.assertIsNone(ImageChops.difference(expected, actual).getbbox(),
                          'Compressed pixels must come from the corrected HD master.')

    def test_both_tilt_directions_correct_without_rasterizing_or_clipping_scans(self):
        original = self.source.read_bytes()
        result = self.convert()
        self.assertEqual(result['corrected_pages'], 2)
        self.assertEqual(result['rotation_pages'], 2)
        self.assertEqual(result['perspective_pages'], 0)
        self.assertEqual([row['page'] for row in result['corrections']], [1, 2])
        self.assertEqual(original, self.source.read_bytes())
        with fitz.open(self.source) as source, fitz.open(self.output) as output:
            self.assertEqual(len(source), len(output))
            for i, page in enumerate(output):
                self.assertEqual(page.rect, source[i].rect)
                self.assertAlmostEqual(DESKEW.staff_angle(page), 0, delta=.15)
                before = source[i].get_images()[0]
                after = page.get_images()[0]
                self.assertEqual(before[2:6], after[2:6])
                self.assertEqual(source.xref_stream(before[0]), output.xref_stream(after[0]))
                # The rotated source page's bounding box fits inside the target.
                if i < 2:
                    wrapper = next(x for x in page.get_xobjects() if x[1].startswith('fzFrm'))
                    bounds = fitz.Rect(wrapper[3])
                    self.assertGreaterEqual(bounds.x0, -.02)
                    self.assertGreaterEqual(bounds.y0, -.02)
                    self.assertLessEqual(bounds.x1, page.rect.width + .02)
                    self.assertLessEqual(bounds.y1, page.rect.height + .02)

    def test_blank_cover_border_and_annotated_pages_are_preserved(self):
        with fitz.open() as doc:
            doc.new_page(width=600, height=800)
            cover = doc.new_page(width=600, height=800)
            cover.insert_text((120, 180), 'Score cover with text only', fontsize=20)
            cover.draw_rect(fitz.Rect(30, 30, 570, 770), width=2)
            doc.save(self.root / 'covers.pdf')
        with fitz.open(self.source) as doc:
            doc[0].add_text_annot((40, 40), 'Keep this annotation')
            doc.select([0])
            doc.save(self.root / 'annotated.pdf')
        for name in ('covers.pdf', 'annotated.pdf'):
            source = self.root / name
            output = self.root / ('out-' + name)
            result = self.convert(source, output)
            self.assertEqual(result['corrected_pages'], 0)
            self.assertEqual(source.read_bytes(), output.read_bytes())

    def test_straight_pdf_is_copied_byte_for_byte(self):
        score_fixture(self.root / 'straight.pdf', angles=(0,))
        result = self.convert(self.root / 'straight.pdf')
        self.assertEqual(result['corrected_pages'], 0)
        self.assertEqual((self.root / 'straight.pdf').read_bytes(), self.output.read_bytes())

    def test_rejected_rotation_preserves_the_page_and_processes_remaining_pages(self):
        verify = DESKEW.improved_profile
        calls = 0
        def reject_first(before, after):
            nonlocal calls
            calls += 1
            return False if calls == 1 else verify(before, after)
        with mock.patch.object(DESKEW, 'improved_profile', side_effect=reject_first):
            result = self.convert()
        self.assertEqual([row['page'] for row in result['corrections']], [2])
        self.assertEqual(result['review_pages'], [
            {'page': 1, 'reason': 'Rotation correction could not be verified.'}])
        with fitz.open(self.source) as before, fitz.open(self.output) as after:
            self.assertEqual(len(after), len(before))
            for number in (0, 2):
                self.assertEqual(before[number].rect, after[number].rect)
                self.assertEqual(before[number].get_pixmap().samples, after[number].get_pixmap().samples)
            self.assertAlmostEqual(DESKEW.staff_angle(after[1]), 0, delta=.15)

    def test_rejected_native_perspective_preserves_the_page_and_continues(self):
        source = self.root / 'perspective.pdf'
        perspective_fixture(source)
        verify = DESKEW.improved_profile
        calls = 0
        def reject_first_native(before, after):
            nonlocal calls
            calls += 1
            return False if calls == 2 else verify(before, after)
        with mock.patch.object(DESKEW, 'improved_profile', side_effect=reject_first_native):
            result = self.convert(source)
        self.assertEqual([row['page'] for row in result['corrections']], [2])
        self.assertEqual(result['review_pages'], [
            {'page': 1, 'reason': 'Perspective correction could not be verified at scan resolution.'}])
        with fitz.open(source) as before, fitz.open(self.output) as after:
            self.assertEqual(len(after), len(before))
            self.assertEqual(before[0].rect, after[0].rect)
            self.assertEqual(before[0].get_pixmap().samples, after[0].get_pixmap().samples)
            self.assertLess(DESKEW.profile_error(DESKEW.staff_profile(DESKEW.analysis_image(after[1]))), .15)

    def test_auto_selection_handles_mixed_rotation_perspective_straight_and_blank_pages(self):
        perspective_fixture(self.root / 'perspective.pdf')
        with fitz.open(self.source) as rotation, fitz.open(self.root / 'perspective.pdf') as perspective, fitz.open() as mixed:
            mixed.insert_pdf(rotation, from_page=0, to_page=0)
            mixed.insert_pdf(perspective)
            mixed.insert_pdf(rotation, from_page=2, to_page=2)
            mixed.new_page(width=600, height=800)
            mixed.save(self.root / 'mixed.pdf')
        result = self.convert(self.root / 'mixed.pdf')
        self.assertEqual(result['rotation_pages'], 1)
        self.assertEqual(result['perspective_pages'], 2)
        self.assertEqual(result['review_pages'], [])
        self.assertEqual([row['method'] for row in result['corrections']], ['rotation', 'perspective', 'perspective'])
        with fitz.open(self.root / 'mixed.pdf') as before, fitz.open(self.output) as after:
            self.assertEqual(len(after), 5)
            for i in range(5):
                self.assertEqual(before[i].rect, after[i].rect)
            for i in (1, 2):
                profile = DESKEW.staff_profile(DESKEW.analysis_image(after[i]))
                self.assertLess(DESKEW.profile_error(profile), .15)
                original_image = before[i].get_images()[0]
                prepared_image = after[i].get_images()[0]
                self.assertGreaterEqual(prepared_image[2], original_image[2] * .95)
                self.assertGreaterEqual(prepared_image[3], original_image[3] * .95)
                rect = after[i].get_image_rects(prepared_image[0])[0]
                self.assertGreaterEqual(rect.x0, -.01)
                self.assertGreaterEqual(rect.y0, -.01)
                self.assertLessEqual(rect.x1, after[i].rect.width + .01)
                self.assertLessEqual(rect.y1, after[i].rect.height + .01)
            for i in (3, 4):
                self.assertEqual(before[i].get_pixmap().samples, after[i].get_pixmap().samples)

    def test_inconsistent_staff_angles_are_preserved_and_flagged_for_review(self):
        straight = self.root / 'straight.pdf'
        score_fixture(straight, angles=(0,))
        with fitz.open(straight) as doc:
            pix = doc[0].get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY)
            image = Image.frombytes('L', [pix.width, pix.height], pix.samples)
        for top, angle in zip((120, 300, 480, 660), (1.4, -1.4, 1.4, -1.4)):
            box = (0, (top - 40) * 2, 1200, (top + 70) * 2)
            band = image.crop(box).rotate(-angle, resample=Image.Resampling.BICUBIC, fillcolor=255)
            image.paste(band, box)
        data = io.BytesIO()
        image.save(data, format='PNG')
        with fitz.open() as doc:
            page = doc.new_page(width=600, height=800)
            page.insert_image(page.rect, stream=data.getvalue())
            doc.save(self.root / 'inconsistent.pdf')
        result = self.convert(self.root / 'inconsistent.pdf')
        self.assertEqual(result['corrected_pages'], 0)
        self.assertEqual([row['page'] for row in result['review_pages']], [1])
        self.assertEqual((self.root / 'inconsistent.pdf').read_bytes(), self.output.read_bytes())
        queue = self.root / 'queue'
        job = queue / ('a' * 32)
        job.mkdir(parents=True)
        (job / 'hd.pdf').write_bytes((self.root / 'inconsistent.pdf').read_bytes())
        (job / 'item.json').write_text(json.dumps({'status': 'queued', 'created_at': '', 'fix_skew': True}))
        subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=30)
        item = json.loads((job / 'item.json').read_text())
        self.assertEqual(item['status'], 'ready', item.get('error'))
        self.assertEqual(item['skew_corrected_pages'], 0)
        self.assertEqual(item['straightening_review_pages'], result['review_pages'])
        self.assertEqual((job / 'deskewed.pdf').read_bytes(), (job / 'hd.pdf').read_bytes())

    def test_perspective_canvas_keeps_all_transformed_source_corners(self):
        for direction in (1, -1):
            matrix = np.array([[1, 0, 0], [-.03 * direction, 1, 0], [-.00003 * direction, 0, 1]], dtype=float)
            warp, (width, height) = DESKEW.perspective_canvas(matrix, 1200, 1600)
            points = cv2.perspectiveTransform(np.array([[[0., 0.], [1199., 0.], [1199., 1599.], [0., 1599.]]]), warp)[0]
            self.assertTrue(np.all(points >= 0))
            self.assertTrue(np.all(points[:, 0] < width))
            self.assertTrue(np.all(points[:, 1] < height))

    def test_failures_never_overwrite_or_publish_partial_files(self):
        self.output.write_bytes(b'keep existing output')
        with self.assertRaises(FileExistsError):
            self.convert()
        self.assertEqual(self.output.read_bytes(), b'keep existing output')
        self.output.unlink()
        with self.assertRaises(ValueError):
            self.convert(max_pages=1)
        with self.assertRaises(ValueError):
            self.convert(output=self.source)
        late_failure = self.root / 'invalid-second-page.pdf'
        with fitz.open() as document:
            document.new_page(width=600, height=800)
            document.new_page(width=100, height=1000)
            document.save(late_failure)
        with self.assertRaisesRegex(ValueError, 'Page 2 has unsupported dimensions'):
            self.convert(source=late_failure)
        self.assertFalse(self.output.exists())
        self.assertEqual(list(self.root.glob('.mw-deskew-*')), [])

    def test_cli_runs_under_the_server_memory_limit_and_emits_progress(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/deskew-pdf.py'), str(self.source), str(self.output)],
                                capture_output=True, text=True, check=True, timeout=30)
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual([row['done'] for row in events if row['type'] == 'page'], [1, 2, 3])
        self.assertEqual(events[-1]['corrected_pages'], 2)

    def test_cli_allows_shared_host_library_mappings_without_high_resident_memory(self):
        # Shared hosting's interpreter/library mappings reserve much more
        # address space than the workstation, without consuming equivalent RAM.
        wrapper = ('import mmap,runpy,sys; reservation=mmap.mmap(-1,220*1024*1024); '
                   'sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name="__main__")')
        result = subprocess.run([sys.executable, '-c', wrapper, str(ROOT / 'scripts/deskew-pdf.py'), str(self.source), str(self.output)],
                                capture_output=True, text=True, check=True, timeout=30)
        completed = json.loads(result.stdout.splitlines()[-1])
        self.assertEqual(completed['corrected_pages'], 2)
        self.assertLess(completed['peak_rss_kb'], 200 * 1024)

    def test_perspective_cli_runs_with_shared_host_address_space_reservations(self):
        perspective_fixture(self.root / 'perspective.pdf')
        wrapper = ('import mmap,runpy,sys; reservation=mmap.mmap(-1,220*1024*1024); '
                   'sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name="__main__")')
        result = subprocess.run([sys.executable, '-c', wrapper, str(ROOT / 'scripts/deskew-pdf.py'),
                                 str(self.root / 'perspective.pdf'), str(self.output)],
                                capture_output=True, text=True, check=True, timeout=45)
        completed = json.loads(result.stdout.splitlines()[-1])
        self.assertEqual(completed['perspective_pages'], 2)
        self.assertLess(completed['peak_rss_kb'], 250 * 1024)

    def test_queue_generates_matching_qualities_after_automatic_perspective_correction(self):
        perspective_fixture(self.root / 'perspective.pdf')
        raw = (self.root / 'perspective.pdf').read_bytes()
        queue = self.root / 'queue'
        job = queue / ('a' * 32)
        job.mkdir(parents=True)
        (job / 'hd.pdf').write_bytes(raw)
        (job / 'item.json').write_text(json.dumps({'status': 'queued', 'created_at': '',
                                                  'fix_skew': True, 'combined_cello_bass': True}))
        subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=45)
        item = json.loads((job / 'item.json').read_text())
        self.assertEqual(item['status'], 'ready', item.get('error'))
        self.assertEqual(item['perspective_corrected_pages'], 2)
        self.assertEqual(item['rotation_corrected_pages'], 0)
        self.assertEqual(item['straightening_review_pages'], [])
        self.assertTrue(item['combined_cello_bass'])
        self.assertEqual((job / 'hd.pdf').read_bytes(), raw)
        self.assertEqual(item['original_sha256'], hashlib.sha256((job / 'deskewed.pdf').read_bytes()).hexdigest())
        with fitz.open(job / 'deskewed.pdf') as master, fitz.open(job / 'optimized.pdf') as optimized:
            self.assertEqual(len(master), len(optimized))
            for hd, compressed in zip(master, optimized):
                self.assert_compressed_scan_matches(hd, compressed)

    def test_queue_compresses_corrected_master_and_retries_from_the_upload(self):
        queue = self.root / 'queue'
        job = queue / ('a' * 32)
        job.mkdir(parents=True)
        raw = self.source.read_bytes()
        (job / 'hd.pdf').write_bytes(raw)
        item = {'id': job.name, 'status': 'queued', 'created_at': '2026-11-04T00:00:00Z',
                'fix_skew': True, 'original_sha256': hashlib.sha256(raw).hexdigest()}
        (job / 'item.json').write_text(json.dumps(item))
        (job / '.mw-deskew-interrupted.pdf').write_bytes(b'interrupted skew output')
        (job / '.mw-pdf-interrupted.pdf').write_bytes(b'interrupted compression output')
        for attempt in range(2):
            subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)],
                           check=True, timeout=30)
            item = json.loads((job / 'item.json').read_text())
            self.assertEqual(item['status'], 'ready', item.get('error'))
            self.assertEqual(item['skew_corrected_pages'], 2)
            self.assertEqual((job / 'hd.pdf').read_bytes(), raw)
            self.assertFalse(list(job.glob('.mw-*.pdf')))
            self.assertEqual(item['original_sha256'], hashlib.sha256((job / 'deskewed.pdf').read_bytes()).hexdigest())
            with fitz.open(job / 'deskewed.pdf') as master, fitz.open(job / 'optimized.pdf') as optimized:
                self.assertEqual(len(master), len(optimized))
                for hd, compressed in zip(master, optimized):
                    self.assert_compressed_scan_matches(hd, compressed)
                    self.assertAlmostEqual(DESKEW.staff_angle(hd), 0, delta=.15)
            if not attempt:
                item['status'] = 'processing'  # Simulate interrupted work with outputs left behind.
                (job / 'item.json').write_text(json.dumps(item))

    def test_high_dpi_1bit_scan_over_50_megapixels_straightens_within_memory_cap(self):
        # 108 MP (9000x12000) 1-bit CCITT Group 4 scan with tilted staves.
        width, height = 9000, 12000
        old_limit = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = None
        try:
            with fitz.open(self.source) as base:
                pix = base[0].get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY, alpha=False)
                small = Image.frombytes('L', [pix.width, pix.height], pix.samples).convert('1', dither=Image.Dither.NONE)
            large = small.resize((width, height), Image.Resampling.NEAREST)
            small.close()
            tiff_buffer = io.BytesIO()
            large.save(tiff_buffer, format='TIFF', compression='group4', tiffinfo={278: height})
            large.close()
            tiff_buffer.seek(0)
            with Image.open(tiff_buffer) as tiff:
                offset = tiff.tag_v2[273][0]
                length = tiff.tag_v2[279][0]
                black_is_one = str(tiff.tag_v2[262] != 0).lower()
            ccitt = tiff_buffer.getvalue()[offset:offset + length]
        finally:
            Image.MAX_IMAGE_PIXELS = old_limit
        scan_pdf = self.root / 'high-dpi-tilted.pdf'
        with fitz.open() as doc:
            page = doc.new_page(width=600, height=800)
            xref = doc.get_new_xref()
            doc.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
                f'/BitsPerComponent 1 /ColorSpace /DeviceGray >>',
            )
            doc.update_stream(xref, ccitt, compress=False)
            doc.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
            doc.xref_set_key(xref, 'DecodeParms', f'<< /K -1 /Columns {width} /Rows {height} /BlackIs1 {black_is_one} >>')
            page.insert_image(page.rect, xref=xref, keep_proportion=False)
            doc.save(scan_pdf)
        result = subprocess.run(
            [sys.executable, str(ROOT / 'scripts/deskew-pdf.py'), str(scan_pdf), str(self.output)],
            capture_output=True, text=True, check=True, timeout=45,
        )
        completed = json.loads(result.stdout.splitlines()[-1])
        self.assertEqual(completed['rotation_pages'], 1)
        self.assertLess(completed['peak_rss_kb'], 250 * 1024)
        with fitz.open(scan_pdf) as before, fitz.open(self.output) as after:
            self.assertAlmostEqual(DESKEW.staff_angle(after[0]), 0, delta=.15)
            # Rotation keeps the original 108 MP 1-bit stream intact.
            self.assertEqual(before[0].get_images()[0][2:6], after[0].get_images()[0][2:6])

    def test_failed_image_decode_fails_explicitly_in_deskew(self):
        broken_pdf = self.root / 'broken-jpx.pdf'
        with fitz.open() as doc:
            page = doc.new_page(width=600, height=800)
            xref = doc.get_new_xref()
            doc.update_object(
                xref,
                '<< /Type /XObject /Subtype /Image /Width 1000 /Height 1000 '
                '/BitsPerComponent 8 /ColorSpace /DeviceRGB >>',
            )
            doc.update_stream(xref, b'not a valid jpx stream', compress=False)
            doc.xref_set_key(xref, 'Filter', '/JPXDecode')
            page.insert_image(page.rect, xref=xref)
            doc.save(broken_pdf)
        with self.assertRaisesRegex(ValueError, 'could not be decoded'):
            self.convert(source=broken_pdf)
        self.assertFalse(self.output.exists())

    def test_failed_skew_stage_never_starts_compression_or_marks_the_job_ready(self):
        queue = self.root / 'queue'
        job = queue / ('a' * 32)
        job.mkdir(parents=True)
        (job / 'hd.pdf').write_bytes(self.source.read_bytes())
        (job / 'item.json').write_text(json.dumps({'status': 'queued', 'created_at': '', 'fix_skew': True}))
        with mock.patch.object(WORKER, 'process_stage', side_effect=RuntimeError('Skew stage failed')) as stage:
            WORKER.run(queue)
        self.assertEqual(stage.call_count, 1)
        self.assertEqual(stage.call_args.args[1], 'deskew')
        item = json.loads((job / 'item.json').read_text())
        self.assertEqual(item['status'], 'error')
        self.assertEqual(item['error'], 'Skew stage failed')
        self.assertFalse((job / 'optimized.pdf').exists())
        self.assertEqual((job / 'hd.pdf').read_bytes(), self.source.read_bytes())

    def test_wavy_1bit_book_arch_dewarps_as_ccitt4_within_memory_cap(self):
        source = self.root / 'wavy-1bit.pdf'
        wavy_book_fixture(source, is_1bit=True, color=False)
        wrapper = ('import mmap,runpy,sys; reservation=mmap.mmap(-1,220*1024*1024); '
                   'sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name="__main__")')
        result = subprocess.run(
            [sys.executable, '-c', wrapper, str(ROOT / 'scripts/deskew-pdf.py'), str(source), str(self.output)],
            capture_output=True, text=True, check=True, timeout=45,
        )
        completed = json.loads(result.stdout.splitlines()[-1])
        self.assertEqual(completed['corrected_pages'], 1)
        self.assertEqual(completed['dewarp_pages'], 1)
        self.assertEqual(completed['rotation_pages'], 0)
        self.assertEqual(completed['review_pages'], [])
        self.assertLess(completed['peak_rss_kb'], 250 * 1024)
        with fitz.open(source) as before, fitz.open(self.output) as after:
            prof_before = DESKEW.staff_profile(DESKEW.analysis_image(before[0]))
            prof_after = DESKEW.staff_profile(DESKEW.analysis_image(after[0]))
            self.assertLess(DESKEW.profile_rms(prof_after), DESKEW.profile_rms(prof_before) * 0.35)
            self.assertLess(DESKEW.profile_error(prof_after), 0.15)
            images = after[0].get_images()
            self.assertEqual(len(images), 1)
            self.assertEqual(images[0][4], 1)
            self.assertEqual(images[0][8], 'CCITTFaxDecode')

    def test_wavy_color_scan_preserves_rgb_and_records_dewarp_in_queue(self):
        source = self.root / 'wavy-color.pdf'
        wavy_book_fixture(source, is_1bit=False, color=True)
        queue = self.root / 'queue'
        job = queue / ('b' * 32)
        job.mkdir(parents=True)
        (job / 'hd.pdf').write_bytes(source.read_bytes())
        (job / 'item.json').write_text(json.dumps({'status': 'queued', 'created_at': '', 'fix_skew': True}))
        subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=45)
        item = json.loads((job / 'item.json').read_text())
        self.assertEqual(item['status'], 'ready', item.get('error'))
        self.assertEqual(item['skew_corrected_pages'], 1)
        self.assertEqual(item['dewarp_corrected_pages'], 1)
        with fitz.open(job / 'deskewed.pdf') as master:
            images = master[0].get_images()
            self.assertEqual(len(images), 1)
            self.assertEqual(images[0][5], 'DeviceRGB')
            prof_after = DESKEW.staff_profile(DESKEW.analysis_image(master[0]))
            self.assertLess(DESKEW.profile_error(prof_after), 0.15)

    def test_page_split_cleanup_is_opt_in_and_works_standalone_or_with_straightening(self):
        source = self.root / 'wavy-split.pdf'
        wavy_book_fixture(source, is_1bit=True, color=False, add_page_split=True)

        def outer_right_ink(pdf_path):
            with fitz.open(pdf_path) as doc:
                gray = DESKEW.analysis_image(doc[0])
                return float((gray[:, int(gray.shape[1] * 0.96):] < 170).mean())

        def top_left_page_num_ink(pdf_path):
            with fitz.open(pdf_path) as doc:
                gray = DESKEW.analysis_image(doc[0])
                return float((gray[:int(gray.shape[0] * 0.10), int(gray.shape[1] * 0.04):int(gray.shape[1] * 0.10)] < 170).mean())

        self.assertGreater(outer_right_ink(source), 0.03)
        # 1. Straightening alone leaves the page-split margin untouched.
        out_straight = self.root / 'straight-only.pdf'
        res_straight = self.convert(source, out_straight)
        self.assertEqual(res_straight['dewarp_pages'], 1)
        self.assertEqual(res_straight['page_split_cleaned_pages'], 0)
        self.assertGreater(outer_right_ink(out_straight), 0.02)

        # 2. Straightening + page-split cleanup removes the spine bleed and preserves the page number.
        out_both = self.root / 'both.pdf'
        res_both = self.convert(source, out_both, straighten=True, clean_page_splits=True)
        self.assertEqual(res_both['dewarp_pages'], 1)
        self.assertEqual(res_both['page_split_cleaned_pages'], 1)
        self.assertLess(outer_right_ink(out_both), 0.001)
        self.assertGreater(top_left_page_num_ink(out_both), 0.003)

        # 3. Queue with clean_page_splits ONLY (fix_skew=False) cleans the split without straightening!
        queue = self.root / 'queue-split'
        job = queue / ('c' * 32)
        job.mkdir(parents=True)
        (job / 'hd.pdf').write_bytes(source.read_bytes())
        (job / 'item.json').write_text(json.dumps({
            'status': 'queued', 'created_at': '', 'fix_skew': False, 'clean_page_splits': True,
        }))
        subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=45)
        item = json.loads((job / 'item.json').read_text())
        self.assertEqual(item['status'], 'ready', item.get('error'))
        self.assertEqual(item['skew_corrected_pages'], 0)
        self.assertEqual(item['page_split_cleaned_pages'], 1)
        self.assertLess(outer_right_ink(job / 'deskewed.pdf'), 0.001)
        self.assertGreater(top_left_page_num_ink(job / 'deskewed.pdf'), 0.003)


if __name__ == '__main__':
    unittest.main()
