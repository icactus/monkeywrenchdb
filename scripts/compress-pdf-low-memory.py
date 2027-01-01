#!/usr/bin/env python3
"""Prepare score PDFs with one grayscale page in memory and CCITT Group 4.

No Ghostscript, Poppler subprocesses, multiprocessing pool, or img2pdf dependency.
Requires PyMuPDF and Pillow. Intended for the private upload-queue worker.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import resource
import sys
import tempfile
import time
from io import BytesIO


def emit(kind, **values):
    print(json.dumps({'type': kind, **values}), flush=True)


def peak_memory_kb():
    # Linux ru_maxrss can include the launching program's pre-exec high water
    # mark. VmHWM describes this Python process's actual address space.
    try:
        for line in Path('/proc/self/status').read_text().splitlines():
            if line.startswith('VmHWM:'):
                return int(line.split()[1])
    except OSError:
        pass
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss


FATAL_RENDER_ERRORS = (
    'failed to decode',
    'failed to read jpx',
    'openjpeg error',
    'exceeds system limits',
    'out of memory',
    'cannot allocate',
    'malloc',
    'cannot draw image',
)

RENDER_BAND_HEIGHT = 1024

_INDEXED_CS_RE = re.compile(
    r'^\[\s*/Indexed\s*(?:\[\s*)?/(DeviceRGB|DeviceGray)(?:\s*\])?\s+1(?:\s+|(?=[<(]))(.+?)\s*\]$',
    re.S,
)
_XREF_REF_RE = re.compile(r'^(\d+)\s+0\s+R$')


def _parse_pdf_string_bytes(token):
    token = token.strip()
    if token.startswith('<') and token.endswith('>') and not token.startswith('<<'):
        hex_digits = re.sub(r'\s+', '', token[1:-1])
        if not hex_digits or re.search(r'[^0-9A-Fa-f]', hex_digits):
            return None
        if len(hex_digits) % 2:
            hex_digits += '0'
        return bytes.fromhex(hex_digits)
    if token.startswith('(') and token.endswith(')'):
        inner = token[1:-1]
        out = bytearray()
        idx = 0
        length = len(inner)
        escapes = {'n': 10, 'r': 13, 't': 9, 'b': 8, 'f': 12, '(': 40, ')': 41, '\\': 92}
        while idx < length:
            ch = inner[idx]
            if ch == '\\':
                idx += 1
                if idx >= length:
                    return None
                nxt = inner[idx]
                if nxt in escapes:
                    out.append(escapes[nxt])
                    idx += 1
                elif nxt == '\r':
                    idx += 2 if (idx + 1 < length and inner[idx + 1] == '\n') else 1
                elif nxt == '\n':
                    idx += 1
                elif '0' <= nxt <= '7':
                    octal = nxt
                    idx += 1
                    for _ in range(2):
                        if idx < length and '0' <= inner[idx] <= '7':
                            octal += inner[idx]
                            idx += 1
                        else:
                            break
                    out.append(int(octal, 8) & 0xFF)
                else:
                    out.append(ord(nxt) & 0xFF)
                    idx += 1
            else:
                code = ord(ch)
                if code > 255:
                    return None
                out.append(code)
                idx += 1
        return bytes(out)
    return None


def _resolve_indexed_lookup(document, token):
    token = token.strip()
    ref_match = _XREF_REF_RE.fullmatch(token)
    if ref_match:
        ref = int(ref_match.group(1))
        if document.xref_is_stream(ref):
            return document.xref_stream(ref)
        return _parse_pdf_string_bytes(document.xref_object(ref, compressed=False))
    return _parse_pdf_string_bytes(token)


def simplify_1bit_indexed_images(document, page, checked_xrefs=None):
    """Replace 1-bit pure B&W /Indexed colorspaces with /DeviceGray in memory.

    Many scanned PDFs encode 1-bit monochrome scans as [/Indexed /DeviceRGB 1 ...]
    with a 2-entry black/white palette. MuPDF expands those to 3-byte RGB buffers
    (~3x RAM) during rendering; replacing them with /DeviceGray in memory gives
    bit-for-bit identical grayscale output while cutting memory sharply.
    """
    for image in page.get_images(full=True):
        xref, _, _, _, bpc, colorspace = image[:6]
        if bpc != 1 or colorspace != 'Indexed':
            continue
        if checked_xrefs is not None:
            if xref in checked_xrefs:
                continue
            checked_xrefs.add(xref)
        try:
            cs_type, cs_val = document.xref_get_key(xref, 'ColorSpace')
            if cs_type == 'xref':
                cs_ref = int(cs_val.split()[0])
                cs_val = document.xref_object(cs_ref, compressed=False).strip()
            elif cs_type != 'array':
                continue
            match = _INDEXED_CS_RE.fullmatch(cs_val.strip())
            if not match:
                continue
            base, lookup_token = match.group(1), match.group(2)
            table = _resolve_indexed_lookup(document, lookup_token)
            if table is None:
                continue
            if base == 'DeviceRGB':
                if len(table) != 6:
                    continue
                if table[:3] == b'\x00\x00\x00' and table[3:6] == b'\xff\xff\xff':
                    inverted_palette = False
                elif table[:3] == b'\xff\xff\xff' and table[3:6] == b'\x00\x00\x00':
                    inverted_palette = True
                else:
                    continue
            else:
                if len(table) != 2:
                    continue
                if table == b'\x00\xff':
                    inverted_palette = False
                elif table == b'\xff\x00':
                    inverted_palette = True
                else:
                    continue
            dec_type, dec_val = document.xref_get_key(xref, 'Decode')
            if dec_type == 'xref':
                dec_val = document.xref_object(int(dec_val.split()[0]), compressed=False).strip()
                dec_type = 'array' if dec_val.startswith('[') else 'other'
            if dec_type == 'null':
                decode_inverted = False
            elif dec_type == 'array':
                nums = re.findall(r'[-+]?(?:\d+\.?\d*|\.\d+)', dec_val)
                if len(nums) != 2:
                    continue
                d0, d1 = float(nums[0]), float(nums[1])
                if d0 == 0.0 and d1 == 1.0:
                    decode_inverted = False
                elif d0 == 1.0 and d1 == 0.0:
                    decode_inverted = True
                else:
                    continue
            else:
                continue
            document.xref_set_key(xref, 'ColorSpace', '/DeviceGray')
            if inverted_palette ^ decode_inverted:
                document.xref_set_key(xref, 'Decode', '[1 0]')
            elif dec_type != 'null':
                document.xref_set_key(xref, 'Decode', 'null')
        except Exception:
            continue


def render_gray_pixmap(page, matrix, page_number, clip=None):
    import fitz

    fitz.TOOLS.reset_mupdf_warnings()
    try:
        kwargs = {'matrix': matrix, 'colorspace': fitz.csGRAY, 'alpha': False}
        if clip is not None:
            kwargs['clip'] = clip
        pixmap = page.get_pixmap(**kwargs)
    except Exception as error:
        if isinstance(error, MemoryError) or any(
            token in str(error).lower() for token in ('malloc', 'memory', 'allocate')
        ):
            raise ValueError(f'Page {page_number} requires too much memory to render.') from error
        raise
    warnings = fitz.TOOLS.mupdf_warnings(reset=True)
    if warnings and any(token in warnings.lower() for token in FATAL_RENDER_ERRORS):
        raise ValueError(f'Page {page_number} contains an image that could not be decoded within the memory limit.')
    return pixmap


def _threshold_gray_image(gray, threshold):
    from PIL import Image

    if threshold == 128:
        return gray.convert('1', dither=Image.Dither.NONE)
    return gray.point(lambda value, cut=threshold: 255 if value >= cut else 0, mode='1')


def render_banded_gray(page, scale, page_number, band_height=RENDER_BAND_HEIGHT):
    """Render a page to an 8-bit grayscale PIL image in horizontal bands."""
    import fitz
    from PIL import Image

    matrix = fitz.Matrix(scale, scale)
    full_irect = (page.rect * matrix).irect
    render_w, render_h = full_irect.width, full_irect.height
    if render_h <= band_height:
        pixmap = render_gray_pixmap(page, matrix, page_number)
        gray = Image.frombytes('L', [pixmap.width, pixmap.height], pixmap.samples)
        del pixmap
        return gray

    inv_matrix = ~matrix
    gray = Image.new('L', (render_w, render_h), 255)
    try:
        y0 = 0
        while y0 < render_h:
            y1 = min(render_h, y0 + band_height)
            clip = fitz.Rect(full_irect.x0, full_irect.y0 + y0, full_irect.x1, full_irect.y0 + y1) * inv_matrix
            pixmap = render_gray_pixmap(page, matrix, page_number, clip=clip)
            band = Image.frombytes('L', [pixmap.width, pixmap.height], pixmap.samples)
            del pixmap
            expected_size = (render_w, y1 - y0)
            if band.size != expected_size:
                resized = band.resize(expected_size, Image.Resampling.BILINEAR)
                band.close()
                band = resized
            gray.paste(band, (0, y0))
            band.close()
            y0 = y1
    except Exception:
        gray.close()
        raise
    return gray


def render_banded_monochrome(page, scale, page_width, target_height, page_number,
                             threshold=128, band_height=RENDER_BAND_HEIGHT):
    """Render a page directly to a 1-bit monochrome PIL image in horizontal bands.

    Keeps MuPDF's rotated Form XObject intermediate buffers bounded to one band
    at a time and avoids allocating a full-page 8-bit grayscale copy in Pillow.
    """
    import fitz
    from PIL import Image

    matrix = fitz.Matrix(scale, scale)
    full_irect = (page.rect * matrix).irect
    render_w, render_h = full_irect.width, full_irect.height
    if render_w != page_width:
        gray = render_banded_gray(page, scale, page_number, band_height=band_height)
        fitz.TOOLS.store_shrink(100)
        resized = gray.resize((page_width, target_height), Image.Resampling.LANCZOS)
        gray.close()
        try:
            return _threshold_gray_image(resized, threshold)
        finally:
            resized.close()

    if render_h <= band_height:
        pixmap = render_gray_pixmap(page, matrix, page_number)
        gray = Image.frombytes('L', [pixmap.width, pixmap.height], pixmap.samples)
        del pixmap
        try:
            return _threshold_gray_image(gray, threshold)
        finally:
            gray.close()

    inv_matrix = ~matrix
    monochrome = Image.new('1', (render_w, render_h), 1)
    try:
        y0 = 0
        while y0 < render_h:
            y1 = min(render_h, y0 + band_height)
            clip = fitz.Rect(full_irect.x0, full_irect.y0 + y0, full_irect.x1, full_irect.y0 + y1) * inv_matrix
            pixmap = render_gray_pixmap(page, matrix, page_number, clip=clip)
            band_gray = Image.frombytes('L', [pixmap.width, pixmap.height], pixmap.samples)
            del pixmap
            expected_size = (render_w, y1 - y0)
            if band_gray.size != expected_size:
                resized = band_gray.resize(expected_size, Image.Resampling.BILINEAR)
                band_gray.close()
                band_gray = resized
            band_mono = _threshold_gray_image(band_gray, threshold)
            band_gray.close()
            monochrome.paste(band_mono, (0, y0))
            band_mono.close()
            y0 = y1
    except Exception:
        monochrome.close()
        raise
    return monochrome


def page_scan_plan(page, max_width):
    """Decide per-page render width and whether to Lanczos-upscale a low-DPI multi-bit scan.

    Full-page 1-bit scans keep native width (capped at max_width) so they are not upscaled.
    Full-page multi-bit (8-bit grayscale/RGB) scans narrower than max_width upscale to
    max_width before 1-bit binarization so anti-aliased thin strokes stay smooth and legible.
    """
    import fitz

    bounds = page.rect
    native_1bit_widths = []
    native_multibit_widths = []
    # Use displayed placements (including images inside a deskewed form), not
    # the resource list, which can contain unused images shared between pages.
    for image in page.get_image_info():
        placement = fitz.Rect(image['bbox']) * page.rotation_matrix
        visible = placement & bounds
        if visible.width < 0.9 * bounds.width or visible.height < 0.8 * bounds.height:
            continue
        transform = fitz.Matrix(image['transform']) * page.rotation_matrix
        width = image['width'] if abs(transform.a) >= abs(transform.c) else image['height']
        if width >= 500:
            if image.get('bpc', 8) == 1:
                native_1bit_widths.append(width)
            else:
                native_multibit_widths.append(width)
    if native_multibit_widths:
        multibit_width = max(native_multibit_widths)
        return max_width, (multibit_width if multibit_width < max_width else None)
    if native_1bit_widths:
        return min(max_width, max(native_1bit_widths)), None
    return max_width, None


def effective_page_width(page, max_width):
    """Avoid upscaling 1-bit full-page scans. Logos and small illustrations do not set page DPI."""
    return page_scan_plan(page, max_width)[0]


def choose_multibit_threshold(gray):
    """Use 160 on clean white-paper anti-aliased scans to retain thin strokes; 128 on toned paper."""
    hist = gray.histogram()
    total = sum(hist)
    if total <= 0:
        return 128
    half = total * 0.5
    acc = 0
    median = 255
    for value, count in enumerate(hist):
        acc += count
        if acc >= half:
            median = value
            break
    mid_band = sum(hist[160:225]) / total
    return 160 if (median >= 240 and mid_band < 0.15) else 128


def compress(source, destination, width=4000, max_pages=500, max_height=16000):
    import fitz
    from PIL import Image

    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('The output must not replace the HD source.')
    if destination.exists():
        raise FileExistsError('The output already exists; choose a new destination.')
    if not source.is_file() or source.stat().st_size > 300 * 1024 * 1024:
        raise ValueError('Source must be a PDF no larger than 300 MB.')
    with source.open('rb') as stream:
        if b'%PDF-' not in stream.read(1024):
            raise ValueError('Source is not a PDF.')
    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)
    started = time.perf_counter()
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with fitz.open(source) as document, fitz.open() as output:
            if document.needs_pass:
                raise ValueError('Password-protected PDFs must be unlocked before uploading.')
            pages = document.page_count
            if not 1 <= pages <= max_pages:
                raise ValueError(f'PDF must contain between 1 and {max_pages} pages.')
            emit('started', pages=pages, width=width)
            checked_xrefs = set()
            for number in range(pages):
                page = document[number]
                bounds = page.rect
                if not bounds.width > 0 or not bounds.height > 0:
                    raise ValueError(f'Page {number + 1} has invalid dimensions.')
                simplify_1bit_indexed_images(document, page, checked_xrefs)
                page_width, multibit_width = page_scan_plan(page, width)
                target_height = math.ceil(page_width * bounds.height / bounds.width)
                if target_height > max_height:
                    raise ValueError(f'Page {number + 1} is too tall; split or crop it before uploading.')
                # MuPDF streams and subsamples large monochrome/grayscale/JPEG
                # scans while rendering to target width, while horizontal bands
                # and RLIMIT_AS bound peak memory even for rotated Form XObjects.
                # Check render errors so non-streaming codecs such as JPXDecode
                # cannot fail into a blank page.
                if multibit_width is not None:
                    pure_raster = not page.get_drawings() and not page.get_text().strip()
                    if pure_raster:
                        scale = multibit_width / bounds.width
                        gray = render_banded_gray(page, scale, number + 1)
                        fitz.TOOLS.store_shrink(100)
                        threshold = choose_multibit_threshold(gray)
                        resized = gray.resize((page_width, target_height), Image.Resampling.LANCZOS)
                        gray.close()
                        gray = resized
                    else:
                        scale = page_width / bounds.width
                        gray = render_banded_gray(page, scale, number + 1)
                        fitz.TOOLS.store_shrink(100)
                        if gray.width != page_width:
                            resized = gray.resize((page_width, target_height), Image.Resampling.LANCZOS)
                            gray.close()
                            gray = resized
                        threshold = choose_multibit_threshold(gray)
                    monochrome = _threshold_gray_image(gray, threshold)
                    gray.close()
                else:
                    scale = page_width / bounds.width
                    monochrome = render_banded_monochrome(page, scale, page_width, target_height, number + 1)
                    fitz.TOOLS.store_shrink(100)
                height = monochrome.height
                buffer = BytesIO()
                # Explicitly request one strip. Each strip is nevertheless handled
                # independently below because Group 4 reference lines reset there.
                monochrome.save(buffer, format='TIFF', compression='group4', tiffinfo={278: height})
                monochrome.close()
                buffer.seek(0)
                with Image.open(buffer) as image:
                    if image.tag_v2.get(259) != 4 or image.mode != '1':
                        raise ValueError('The encoder did not produce monochrome Group 4 data.')
                    offsets = image.tag_v2[273]
                    lengths = image.tag_v2[279]
                    rows_per_strip = image.tag_v2[278]
                    black_is_one = str(image.tag_v2[262] != 0).lower()
                tiff = buffer.getvalue()
                buffer.close()
                target = output.new_page(width=bounds.width, height=bounds.height)
                for strip, (offset, length) in enumerate(zip(offsets, lengths)):
                    top = strip * rows_per_strip
                    rows = min(rows_per_strip, height - top)
                    if rows <= 0 or offset < 0 or offset + length > len(tiff):
                        raise ValueError('Invalid TIFF strip geometry.')
                    xref = output.get_new_xref()
                    output.update_object(xref, f'''<< /Type /XObject /Subtype /Image
/Width {page_width} /Height {rows} /BitsPerComponent 1 /ColorSpace /DeviceGray
/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns {page_width}
/Rows {rows} /BlackIs1 {black_is_one} >> >>''')
                    output.update_stream(xref, tiff[offset:offset + length], compress=False)
                    # update_stream treats the bytes as uncompressed and clears
                    # old filters. Restore the already-encoded fax stream's tags.
                    output.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
                    output.xref_set_key(xref, 'DecodeParms', f'<< /K -1 /Columns {page_width} /Rows {rows} /BlackIs1 {black_is_one} >>')
                    rect = fitz.Rect(0, top / height * bounds.height, bounds.width, (top + rows) / height * bounds.height)
                    target.insert_image(rect, xref=xref, keep_proportion=False)
                del page, target, tiff
                fitz.TOOLS.store_shrink(100)
                emit('page', done=number + 1, pages=pages)
            output.set_metadata({'producer': 'Monkey Wrench Database — single-page Group 4 compressor'})
            handle, temporary = tempfile.mkstemp(prefix='.mw-pdf-', suffix='.pdf', dir=destination.parent)
            os.close(handle)
            # Pack non-stream objects (including all /Page dicts) into compressed
            # /ObjStm streams next to the XRef table so PDF.js loads any score
            # in 2 byte-range requests (head + tail) instead of scanning the file.
            output.save(temporary, garbage=4, deflate=True, use_objstms=True)
        # Verify the saved document before publishing a complete output filename.
        with fitz.open(temporary) as check:
            if check.page_count != pages:
                raise ValueError('Output page count does not match the source.')
            for page in check:
                images = page.get_images()
                if not images or any(image[4] != 1 or image[8] != 'CCITTFaxDecode' for image in images):
                    raise ValueError('Output is not a complete 1-bit Group 4 PDF.')
        # Exclusive creation prevents a retry or concurrent worker from replacing
        # a previous successful result. Both paths are on the same filesystem.
        os.link(temporary, destination)
        os.unlink(temporary)
        temporary = None
        digest = hashlib.sha256()
        with destination.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(chunk)
        result = {'pages': pages, 'bytes': destination.stat().st_size,
                  'seconds': round(time.perf_counter() - started, 3),
                  'peak_rss_kb': peak_memory_kb(),
                  'sha256': digest.hexdigest()}
        emit('completed', **result)
        return result
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--width', type=int, default=4000, choices=range(500, 4001), metavar='500..4000')
    # The hosting runtime reserves about 312 MiB before rendering. Leave room
    # for ordinary scans and transparency masks within the existing 512 MiB cap.
    parser.add_argument('--memory-mb', type=int, default=512)
    options = parser.parse_args()
    if not 128 <= options.memory_mb <= 512:
        parser.error('--memory-mb must be between 128 and 512')
    # This caps the private child process, not PHP or the hosting account.
    cap = options.memory_mb * 1024 * 1024
    soft, hard = resource.getrlimit(resource.RLIMIT_AS)
    if hard != resource.RLIM_INFINITY:
        cap = min(cap, hard)
    resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    resource.setrlimit(resource.RLIMIT_CPU, (180, 190))
    try:
        compress(options.source, options.destination, width=options.width)
    except Exception as error:
        emit('error', message=str(error) or type(error).__name__)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
