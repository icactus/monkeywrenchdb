import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import fitz
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('low_memory', ROOT / 'scripts/compress-pdf-low-memory.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
WORKER_SPEC = importlib.util.spec_from_file_location('queue_worker', ROOT / 'scripts/process-pdf-queue.py')
WORKER = importlib.util.module_from_spec(WORKER_SPEC)
WORKER_SPEC.loader.exec_module(WORKER)


class CompressionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix='mw-compression-test-')
        self.root = Path(self.folder.name)
        self.source = self.root / 'hd.pdf'
        doc = fitz.open()
        first = doc.new_page(width=600, height=800)
        first.draw_rect(fitz.Rect(100, 100, 500, 700), color=(0, 0, 0), width=2)
        for y in range(150, 650, 15):
            first.draw_line(fitz.Point(120, y), fitz.Point(480, y), width=0.6)
        second = doc.new_page(width=800, height=600)
        second.draw_rect(fitz.Rect(400, 100, 700, 300), color=(0, 0, 0), fill=(0, 0, 0))
        second.set_rotation(90)
        doc.save(self.source)
        doc.close()
        self.output = self.root / 'prepared.pdf'

    def tearDown(self):
        self.folder.cleanup()

    def convert(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return MODULE.compress(self.source, self.output)

    def test_page_order_dimensions_polarity_and_threshold_are_preserved(self):
        before = hashlib.sha256(self.source.read_bytes()).hexdigest()
        result = self.convert()
        self.assertEqual(result['pages'], 2)
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), before)
        with fitz.open(self.source) as source, fitz.open(self.output) as output:
            self.assertEqual(output.page_count, source.page_count)
            for original, prepared in zip(source, output):
                self.assertEqual(original.rect, prepared.rect)
                image_ref = prepared.get_images()[0]
                self.assertEqual(image_ref[2], 4000)
                self.assertEqual(image_ref[4], 1)
                self.assertEqual(image_ref[8], 'CCITTFaxDecode')
                pixmap = original.get_pixmap(matrix=fitz.Matrix(4000 / original.rect.width, 4000 / original.rect.width), colorspace=fitz.csGRAY)
                expected = Image.frombytes('L', [pixmap.width, pixmap.height], pixmap.samples).convert('1', dither=Image.Dither.NONE)
                actual_data = output.extract_image(image_ref[0])['image']
                actual = Image.open(io.BytesIO(actual_data)).convert('1')
                self.assertIsNone(ImageChops.difference(expected, actual).getbbox(), 'Encoding must retain every thresholded pixel without inverted colors.')

    def test_failures_do_not_publish_partial_files_or_replace_sources(self):
        self.output.write_bytes(b'keep this existing file')
        with self.assertRaises(FileExistsError):
            self.convert()
        self.assertEqual(self.output.read_bytes(), b'keep this existing file')
        with self.assertRaises(ValueError):
            MODULE.compress(self.source, self.source)
        self.output.unlink()
        with self.assertRaises(ValueError):
            with contextlib.redirect_stdout(io.StringIO()):
                MODULE.compress(self.source, self.output, max_pages=1)
        self.assertFalse(self.output.exists())
        self.assertEqual(list(self.root.glob('.mw-pdf-*')), [])

    def test_cli_outputs_progress_and_enforces_bounded_memory(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/compress-pdf-low-memory.py'), str(self.source), str(self.output)], capture_output=True, text=True, check=True)
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual([event['done'] for event in events if event['type'] == 'page'], [1, 2])
        self.assertEqual(events[-1]['type'], 'completed')
        self.assertLess(events[-1]['peak_rss_kb'], 200 * 1024)

    def test_worker_global_lock_prevents_simultaneous_conversions(self):
        import fcntl
        queue = self.root / 'queue'
        queue.mkdir()
        job = queue / ('a' * 32)
        job.mkdir()
        (job / 'hd.pdf').write_bytes(self.source.read_bytes())
        item = {'id': job.name, 'status': 'queued', 'created_at': '2026-10-21T00:00:00Z'}
        (job / 'item.json').write_text(json.dumps(item))
        with (queue / '.processor.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=10)
            self.assertEqual(json.loads((job / 'item.json').read_text())['status'], 'queued')
            self.assertFalse((job / 'optimized.pdf').exists())
        subprocess.run([sys.executable, str(ROOT / 'scripts/process-pdf-queue.py'), str(queue)], check=True, timeout=15)
        self.assertEqual(json.loads((job / 'item.json').read_text())['status'], 'ready')

    def test_worker_finishes_interrupted_replacement_activation_without_converting_again(self):
        queue = self.root / 'queue'
        queue.mkdir()
        previous, replacement = queue / ('a' * 32), queue / ('b' * 32)
        for folder in [previous, replacement]:
            folder.mkdir()
            (folder / 'hd.pdf').write_bytes(self.source.read_bytes())
            (folder / 'optimized.pdf').write_bytes(b'prepared PDF retained')
        draft = b'{"metrics":[1000],"saved_at":"previous edits"}'
        (previous / 'draft.json').write_bytes(draft)
        (previous / 'item.json').write_text(json.dumps({'id': previous.name, 'name': '71-3.pdf', 'status': 'ready'}))
        (replacement / 'item.json').write_text(json.dumps({'id': replacement.name, 'name': '71-3.PDF', 'status': 'ready', 'replaces': [previous.name]}))
        WORKER.run(queue)
        self.assertEqual(json.loads((previous / 'item.json').read_text())['status'], 'superseded')
        self.assertTrue(json.loads((replacement / 'item.json').read_text())['replaces_applied'])
        self.assertEqual((previous / 'draft.json').read_bytes(), draft)
        self.assertEqual((previous / 'hd.pdf').read_bytes(), self.source.read_bytes())
        self.assertEqual((replacement / 'optimized.pdf').read_bytes(), b'prepared PDF retained')
        WORKER.run(queue)
        self.assertEqual((previous / 'draft.json').read_bytes(), draft)

    def test_replacement_never_retires_a_part_published_while_its_replacement_uploaded(self):
        queue = self.root / 'queue'
        queue.mkdir()
        previous, replacement = queue / ('a' * 32), queue / ('b' * 32)
        for folder in [previous, replacement]:
            folder.mkdir()
        original = {'id': previous.name, 'name': '71-3.pdf', 'status': 'completed', 'metric_arr_id': 42}
        (previous / 'item.json').write_text(json.dumps(original))
        (replacement / 'item.json').write_text(json.dumps({'id': replacement.name, 'name': '71-3.pdf', 'status': 'ready', 'replaces': [previous.name]}))
        WORKER.apply_replacements(queue, replacement)
        self.assertEqual(json.loads((previous / 'item.json').read_text()), original)

    def test_high_dpi_1bit_scan_over_50_megapixels_compresses_within_memory_cap(self):
        # 108 MP (9000x12000) 1-bit CCITT Group 4 scan, matching ~1050 DPI sheet music.
        width, height = 9000, 12000
        old_limit = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = None
        try:
            image = Image.new('1', (width, height), 1)
            image.paste(0, (1200, 1800, 7800, 2000))
            tiff_buffer = io.BytesIO()
            image.save(tiff_buffer, format='TIFF', compression='group4', tiffinfo={278: height})
            image.close()
            tiff_buffer.seek(0)
            with Image.open(tiff_buffer) as tiff:
                offset = tiff.tag_v2[273][0]
                length = tiff.tag_v2[279][0]
                black_is_one = str(tiff.tag_v2[262] != 0).lower()
            ccitt = tiff_buffer.getvalue()[offset:offset + length]
        finally:
            Image.MAX_IMAGE_PIXELS = old_limit
        scan_pdf = self.root / 'high-dpi-1bit.pdf'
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
            [sys.executable, str(ROOT / 'scripts/compress-pdf-low-memory.py'), str(scan_pdf), str(self.output)],
            capture_output=True, text=True, check=True, timeout=30,
        )
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(events[-1]['type'], 'completed')
        self.assertLess(events[-1]['peak_rss_kb'], 200 * 1024)
        with fitz.open(self.output) as prepared:
            self.assertEqual(prepared.page_count, 1)
            image_ref = prepared[0].get_images()[0]
            self.assertEqual(image_ref[2], 4000)
            self.assertEqual(image_ref[8], 'CCITTFaxDecode')
            extracted = Image.open(io.BytesIO(prepared.extract_image(image_ref[0])['image'])).convert('1')
            # Verify the black bar survived subsampling rather than rendering blank.
            self.assertEqual(extracted.getpixel((2000, 840)), 0)
            self.assertEqual(extracted.getpixel((50, 50)), 255)

    def test_small_logo_does_not_downsample_vector_staff_lines(self):
        source = self.root / 'logo.pdf'
        with fitz.open() as doc:
            page = doc.new_page(width=600, height=800)
            for y in range(100, 130, 6):
                page.draw_line((10, y), (590, y), width=0.4)
            logo = fitz.Pixmap(fitz.csGRAY, fitz.IRect(0, 0, 520, 80))
            logo.clear_with(70)
            page.insert_image(fitz.Rect(100, 20, 152, 28), pixmap=logo)
            doc.save(source)
        with contextlib.redirect_stdout(io.StringIO()):
            MODULE.compress(source, self.output)
        with fitz.open(self.output) as doc:
            ref = doc[0].get_images()[0]
            self.assertEqual(ref[2], 4000)
            pixels = Image.open(io.BytesIO(doc.extract_image(ref[0])['image'])).convert('L')
            for y in range(100, 130, 6):
                self.assertEqual(pixels.getpixel((2000, round(y * 4000 / 600))), 0)

    def test_smaller_raster_scan_is_not_upscaled(self):
        scan_pdf = self.root / 'small-scan.pdf'
        img = Image.new('1', (1600, 2000), 1)
        img.paste(0, (200, 400, 1400, 420))
        buf = io.BytesIO()
        img.save(buf, format='PNG')
        with fitz.open() as doc:
            page = doc.new_page(width=600, height=750)
            page.insert_image(page.rect, stream=buf.getvalue())
            doc.save(scan_pdf)
        with contextlib.redirect_stdout(io.StringIO()):
            MODULE.compress(scan_pdf, self.output)
        with fitz.open(self.output) as prepared:
            image_ref = prepared[0].get_images()[0]
            self.assertEqual(image_ref[2], 1600)

    def test_mixed_pdf_upscales_low_dpi_8bit_pages_per_page_with_paper_guard(self):
        mixed_pdf = self.root / 'mixed-pages.pdf'
        # Page 1: 1200x1600 8-bit clean white-paper scan with a faint anti-aliased stroke (gray=145).
        img_clean = Image.new('RGB', (1200, 1600), (255, 255, 255))
        img_clean.paste((145, 145, 145), (200, 400, 1000, 404))
        buf_clean = io.BytesIO()
        img_clean.save(buf_clean, format='PNG')
        # Page 2: 1600x2000 1-bit scan (must stay at native 1600 px width).
        img_1bit = Image.new('1', (1600, 2000), 1)
        img_1bit.paste(0, (200, 400, 1400, 420))
        buf_1bit = io.BytesIO()
        img_1bit.save(buf_1bit, format='PNG')
        # Page 3: 1200x1600 8-bit toned/gray-paper scan (paper=150, ink=40 -> must use 128 so paper stays white).
        img_toned = Image.new('RGB', (1200, 1600), (150, 150, 150))
        img_toned.paste((40, 40, 40), (200, 400, 1000, 420))
        buf_toned = io.BytesIO()
        img_toned.save(buf_toned, format='PNG')
        with fitz.open() as doc:
            p1 = doc.new_page(width=600, height=800)
            p1.insert_image(p1.rect, stream=buf_clean.getvalue())
            p2 = doc.new_page(width=600, height=750)
            p2.insert_image(p2.rect, stream=buf_1bit.getvalue())
            p3 = doc.new_page(width=600, height=800)
            p3.insert_image(p3.rect, stream=buf_toned.getvalue())
            doc.save(mixed_pdf)
        result = subprocess.run(
            [sys.executable, str(ROOT / 'scripts/compress-pdf-low-memory.py'), str(mixed_pdf), str(self.output)],
            capture_output=True, text=True, check=True, timeout=30,
        )
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(events[-1]['type'], 'completed')
        self.assertLess(events[-1]['peak_rss_kb'], 200 * 1024)
        with fitz.open(self.output) as prepared:
            self.assertEqual(prepared.page_count, 3)
            ref1 = prepared[0].get_images()[0]
            ref2 = prepared[1].get_images()[0]
            ref3 = prepared[2].get_images()[0]
            self.assertEqual(ref1[2], 4000)
            self.assertEqual(ref2[2], 1600)
            self.assertEqual(ref3[2], 4000)
            # Page 1 faint anti-aliased stroke (145) survives under the 160 clean-paper threshold.
            px1 = Image.open(io.BytesIO(prepared.extract_image(ref1[0])['image'])).convert('L')
            self.assertEqual(px1.getpixel((2000, round(402 * px1.height / 1600))), 0)
            self.assertEqual(px1.getpixel((50, 50)), 255)
            # Page 3 toned paper (150) falls back to 128 so background stays white and dark ink stays black.
            px3 = Image.open(io.BytesIO(prepared.extract_image(ref3[0])['image'])).convert('L')
            self.assertEqual(px3.getpixel((50, 50)), 255)
            self.assertEqual(px3.getpixel((2000, round(410 * px3.height / 1600))), 0)

    def test_failed_image_decode_fails_explicitly_instead_of_emitting_blank_page(self):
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
            with contextlib.redirect_stdout(io.StringIO()):
                MODULE.compress(broken_pdf, self.output)
        self.assertFalse(self.output.exists())

    def test_replacement_targets_cannot_escape_the_private_queue(self):
        queue = self.root / 'queue'
        queue.mkdir()
        replacement = queue / ('b' * 32)
        replacement.mkdir()
        (replacement / 'item.json').write_text(json.dumps({'id': replacement.name, 'name': '71-3.pdf', 'status': 'ready', 'replaces': ['../outside']}))
        with self.assertRaises(ValueError):
            WORKER.apply_replacements(queue, replacement)

    def test_compressed_output_uses_object_streams_for_fast_range_loading(self):
        self.convert()
        raw = self.output.read_bytes()
        self.assertIn(b'/ObjStm', raw[-262144:], 'compressed PDFs must pack page dicts into /ObjStm for fast PDF.js range loading')

    def test_fast_load_optimizer_packs_object_streams_and_preserves_geometry(self):
        opt_spec = importlib.util.spec_from_file_location('fast_opt', ROOT / 'scripts/optimize-pdfs-fast-load.py')
        opt = importlib.util.module_from_spec(opt_spec)
        opt_spec.loader.exec_module(opt)
        target = self.root / 'legacy.pdf'
        target.write_bytes(self.source.read_bytes())
        self.assertFalse(opt.has_tail_objstm(target))
        result = opt.optimize_pdf(target)
        self.assertEqual(result['status'], 'optimized')
        self.assertTrue(opt.has_tail_objstm(target))
        with fitz.open(self.source) as orig, fitz.open(target) as after:
            opt.verify_equivalent(orig, after)

    def test_rotated_1bit_indexed_rgb_scan_compresses_within_tight_memory_cap(self):
        # 5100x6600 1-bit CCITT4 scan encoded as [/Indexed /DeviceRGB 1 <000000 ffffff>]
        # inside a rotated Form XObject (matches deskew Tier 1 rotation on IMSLP scans).
        width, height = 5100, 6600
        image = Image.new('1', (width, height), 1)
        image.paste(0, (800, 1200, 4300, 1360))
        tiff_buffer = io.BytesIO()
        image.save(tiff_buffer, format='TIFF', compression='group4', tiffinfo={278: height})
        image.close()
        tiff_buffer.seek(0)
        with Image.open(tiff_buffer) as tiff:
            offset = tiff.tag_v2[273][0]
            length = tiff.tag_v2[279][0]
            black_is_one = str(tiff.tag_v2[262] != 0).lower()
        ccitt = tiff_buffer.getvalue()[offset:offset + length]

        rotated_pdf = self.root / 'rotated-indexed-rgb.pdf'
        with fitz.open() as src_doc, fitz.open() as wrapped:
            src_page = src_doc.new_page(width=1224, height=1584)
            palette_xref = src_doc.get_new_xref()
            src_doc.update_object(palette_xref, '<< >>')
            src_doc.update_stream(palette_xref, b'\x00\x00\x00\xff\xff\xff')
            img_xref = src_doc.get_new_xref()
            src_doc.update_object(
                img_xref,
                f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
                f'/BitsPerComponent 1 /ColorSpace [ /Indexed /DeviceRGB 1 {palette_xref} 0 R ] >>',
            )
            src_doc.update_stream(img_xref, ccitt, compress=False)
            src_doc.xref_set_key(img_xref, 'Filter', '/CCITTFaxDecode')
            src_doc.xref_set_key(
                img_xref,
                'DecodeParms',
                f'<< /K -1 /Columns {width} /Rows {height} /BlackIs1 {black_is_one} >>',
            )
            src_page.insert_image(src_page.rect, xref=img_xref, keep_proportion=False)
            rot_page = wrapped.new_page(width=1224, height=1584)
            rot_page.show_pdf_page(rot_page.rect, src_doc, 0, rotate=0.35, keep_proportion=True)
            wrapped.save(rotated_pdf)

        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / 'scripts/compress-pdf-low-memory.py'),
                '--memory-mb', '256',
                str(rotated_pdf),
                str(self.output),
            ],
            capture_output=True, text=True, check=True, timeout=30,
        )
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(events[-1]['type'], 'completed')
        self.assertLess(events[-1]['peak_rss_kb'], 160 * 1024)
        with fitz.open(self.output) as prepared:
            self.assertEqual(prepared.page_count, 1)
            image_ref = prepared[0].get_images()[0]
            self.assertEqual(image_ref[2], 4000)
            self.assertEqual(image_ref[4], 1)
            self.assertEqual(image_ref[8], 'CCITTFaxDecode')
            extracted = Image.open(io.BytesIO(prepared.extract_image(image_ref[0])['image'])).convert('1')
            # Center of the black bar stays black and page margin stays white.
            self.assertEqual(extracted.getpixel((2000, round(1280 * extracted.height / height))), 0)
            self.assertEqual(extracted.getpixel((100, 100)), 255)

    def test_simplify_1bit_indexed_preserves_polarity_decode_and_non_bw_palettes(self):
        indexed_pdf = self.root / 'indexed-variants.pdf'
        # 16x16 1-bit pattern: top half bit=0, bottom half bit=1 (2 bytes per row).
        raw_1bit = (b'\x00\x00' * 8) + (b'\xff\xff' * 8)
        cases = [
            (b'\x00\x00\x00\xff\xff\xff', None, True),      # normal B&W -> DeviceGray
            (b'\xff\xff\xff\x00\x00\x00', None, True),      # inverted B&W -> DeviceGray + Decode [1 0]
            (b'\xff\xff\xff\x00\x00\x00', '[1 0]', True),   # double inverted -> DeviceGray (no Decode)
            (b'\x90\x90\x90\xff\xff\xff', None, False),     # mid-gray palette -> left as Indexed
        ]
        with fitz.open() as doc:
            for palette, decode, _ in cases:
                page = doc.new_page(width=200, height=200)
                pal_hex = palette.hex().upper()
                xref = doc.get_new_xref()
                decode_entry = f' /Decode {decode}' if decode else ''
                doc.update_object(
                    xref,
                    f'<< /Type /XObject /Subtype /Image /Width 16 /Height 16 '
                    f'/BitsPerComponent 1 /ColorSpace [ /Indexed /DeviceRGB 1 <{pal_hex}> ]{decode_entry} >>',
                )
                doc.update_stream(xref, raw_1bit, compress=False)
                page.insert_image(page.rect, xref=xref, keep_proportion=False)
            doc.save(indexed_pdf)

        with fitz.open(indexed_pdf) as ref_doc, fitz.open(indexed_pdf) as mod_doc:
            checked = set()
            for idx, (_, _, should_simplify) in enumerate(cases):
                ref_pix = ref_doc[idx].get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY, alpha=False)
                MODULE.simplify_1bit_indexed_images(mod_doc, mod_doc[idx], checked)
                img_xref = mod_doc[idx].get_images(full=True)[0][0]
                cs_key = mod_doc.xref_get_key(img_xref, 'ColorSpace')
                if should_simplify:
                    self.assertEqual(cs_key, ('name', '/DeviceGray'))
                else:
                    self.assertEqual(cs_key[0], 'array')
                mod_pix = mod_doc[idx].get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY, alpha=False)
                self.assertEqual(mod_pix.samples, ref_pix.samples)

    def test_rotated_8bit_rgb_scan_uses_banded_render_cleanly(self):
        rotated_rgb = self.root / 'rotated-rgb.pdf'
        img = Image.new('RGB', (2000, 2600), (255, 255, 255))
        img.paste((145, 145, 145), (300, 1300, 1700, 1320))
        buf = io.BytesIO()
        img.save(buf, format='PNG')
        with fitz.open() as src_doc, fitz.open() as wrapped:
            sp = src_doc.new_page(width=600, height=780)
            sp.insert_image(sp.rect, stream=buf.getvalue())
            rp = wrapped.new_page(width=600, height=780)
            rp.show_pdf_page(rp.rect, src_doc, 0, rotate=0.3, keep_proportion=True)
            wrapped.save(rotated_rgb)
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / 'scripts/compress-pdf-low-memory.py'),
                '--memory-mb', '256',
                str(rotated_rgb),
                str(self.output),
            ],
            capture_output=True, text=True, check=True, timeout=30,
        )
        events = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertEqual(events[-1]['type'], 'completed')
        self.assertLess(events[-1]['peak_rss_kb'], 160 * 1024)
        with fitz.open(self.output) as prepared:
            ref = prepared[0].get_images()[0]
            self.assertEqual(ref[2], 4000)
            px = Image.open(io.BytesIO(prepared.extract_image(ref[0])['image'])).convert('L')
            # Faint anti-aliased stroke (145) survives clean-paper 160 threshold through banded render.
            self.assertEqual(px.getpixel((2000, round(1310 * px.height / 2600))), 0)
            self.assertEqual(px.getpixel((80, 80)), 255)


if __name__ == '__main__':
    unittest.main()
