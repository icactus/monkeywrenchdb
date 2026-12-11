#!/usr/bin/env python3
"""Optimize existing score/part PDFs for instant PDF.js byte-range loading.

Packs non-stream objects (Catalog, Pages tree, and all /Page dictionaries) into
compressed PDF 1.5 Object Streams (/ObjStm) right next to the XRef stream at
the end of the file while keeping Page 1's image stream at the beginning.

Why NOT linearization (`--linearize`)?
PDF.js's Catalog.getPageDict eagerly fetches every kid of the top-level /Pages
array. In linearized PDFs (and most non-ObjStm scans), /Page dictionaries are
interleaved with page image streams across the entire file, forcing PDF.js to
download ~100% of the file before resolving getDocument(). Packing all /Page
dictionaries into /ObjStm at EOF reduces initial download from 5-50 MB down to
~250-450 KB (2 byte-range requests) with zero image re-encoding.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import time

import fitz

TAIL_CHECK_BYTES = 262144


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def has_tail_objstm(path: Path) -> bool:
    size = path.stat().st_size
    with path.open('rb') as stream:
        if size > TAIL_CHECK_BYTES:
            stream.seek(size - TAIL_CHECK_BYTES)
        tail = stream.read()
    return b'/ObjStm' in tail


def load_protected_hashes(library_index: Path | None, webroot: Path | None) -> set[str]:
    if not library_index or not library_index.is_file():
        return set()
    index = json.loads(library_index.read_text(encoding='utf-8'))
    catalog_rel = index.get('catalog')
    if not catalog_rel:
        return set()
    root = webroot or library_index.parents[3] / 'public_html'
    catalog_path = root / catalog_rel
    if not catalog_path.is_file():
        return set()
    catalog = json.loads(catalog_path.read_text(encoding='utf-8'))
    hashes: set[str] = set()
    for piece in catalog.get('pieces', []):
        for part in piece.get('parts', []):
            for key in ('cnn_training', 'cnn_corrections'):
                info = part.get(key)
                if isinstance(info, dict) and info.get('pdf_sha256'):
                    hashes.add(info['pdf_sha256'])
    return hashes


def verify_equivalent(original: fitz.Document, optimized: fitz.Document) -> None:
    if original.page_count != optimized.page_count:
        raise ValueError(
            f'Page count mismatch: {original.page_count} != {optimized.page_count}'
        )
    for idx in range(original.page_count):
        orig_page = original[idx]
        opt_page = optimized[idx]
        if orig_page.rotation != opt_page.rotation:
            raise ValueError(
                f'Page {idx + 1} rotation mismatch: {orig_page.rotation} != {opt_page.rotation}'
            )
        r1, r2 = orig_page.rect, opt_page.rect
        if abs(r1.width - r2.width) > 0.5 or abs(r1.height - r2.height) > 0.5:
            raise ValueError(
                f'Page {idx + 1} rect mismatch: {r1} != {r2}'
            )


def optimize_pdf(path: Path, dry_run: bool = False) -> dict:
    before_bytes = path.stat().st_size
    if dry_run:
        return {'status': 'would_optimize', 'before': before_bytes, 'after': before_bytes}

    temporary = None
    try:
        with fitz.open(path) as original:
            if original.needs_pass or original.page_count < 1:
                return {'status': 'skipped_invalid', 'before': before_bytes, 'after': before_bytes}
            fd, temp_name = tempfile.mkstemp(prefix='.mw-fast-', suffix='.pdf', dir=path.parent)
            os.close(fd)
            temporary = Path(temp_name)
            original.save(str(temporary), garbage=3, deflate=True, use_objstms=True)
            with fitz.open(temporary) as check:
                verify_equivalent(original, check)
        if not has_tail_objstm(temporary):
            raise ValueError('Optimized output does not contain /ObjStm in tail chunk.')
        after_bytes = temporary.stat().st_size
        mode = path.stat().st_mode & 0o777
        os.chmod(temporary, mode or 0o644)
        os.replace(temporary, path)
        temporary = None
        return {'status': 'optimized', 'before': before_bytes, 'after': after_bytes}
    finally:
        if temporary is not None and temporary.exists():
            try:
                temporary.unlink()
            except OSError:
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directories', nargs='+', type=Path, help='PDF directories to optimize')
    parser.add_argument('--min-bytes', type=int, default=262144, help='Skip PDFs smaller than this (default: 256 KiB)')
    parser.add_argument('--library-index', type=Path, default=None, help='Path to library current.json to protect cnn_training/cnn_corrections SHA-256 hashes')
    parser.add_argument('--webroot', type=Path, default=None, help='Web root containing data/library/ for --library-index')
    parser.add_argument('--include-hashed', action='store_true', help='Also optimize PDFs referenced by cnn_training/cnn_corrections hashes')
    parser.add_argument('--force', action='store_true', help='Re-save even if /ObjStm already exists in the tail chunk')
    parser.add_argument('--dry-run', action='store_true', help='Report what would be optimized without writing')
    parser.add_argument('--limit', type=int, default=0, help='Stop after optimizing this many files (0 = unlimited)')
    parser.add_argument('--verbose', action='store_true')
    args = parser.parse_args()

    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)

    protected = set() if args.include_hashed else load_protected_hashes(args.library_index, args.webroot)
    if protected and args.verbose:
        print(f'Protecting {len(protected)} CNN-hashed PDFs from hash changes.', file=sys.stderr)

    started = time.perf_counter()
    counts = {
        'scanned': 0,
        'optimized': 0,
        'would_optimize': 0,
        'skipped_small': 0,
        'skipped_already_fast': 0,
        'skipped_protected_hash': 0,
        'skipped_invalid': 0,
        'failed': 0,
    }
    bytes_before = 0
    bytes_after = 0
    failures = []

    files: list[Path] = []
    for directory in args.directories:
        if directory.is_file() and directory.suffix.lower() == '.pdf':
            files.append(directory)
        elif directory.is_dir():
            files.extend(sorted(directory.glob('*.pdf')))

    for pdf_path in files:
        if args.limit and (counts['optimized'] + counts['would_optimize']) >= args.limit:
            break
        counts['scanned'] += 1
        try:
            size = pdf_path.stat().st_size
        except OSError as error:
            counts['failed'] += 1
            failures.append({'file': str(pdf_path), 'error': str(error)})
            continue

        if size < args.min_bytes:
            counts['skipped_small'] += 1
            continue

        if not args.force and has_tail_objstm(pdf_path):
            counts['skipped_already_fast'] += 1
            continue

        if protected and sha256_file(pdf_path) in protected:
            counts['skipped_protected_hash'] += 1
            if args.verbose:
                print(f'SKIP (protected hash): {pdf_path.name}', file=sys.stderr)
            continue

        try:
            res = optimize_pdf(pdf_path, dry_run=args.dry_run)
            counts[res['status']] = counts.get(res['status'], 0) + 1
            bytes_before += res['before']
            bytes_after += res['after']
            if args.verbose:
                print(
                    f"{res['status'].upper()}: {pdf_path.name} "
                    f"({res['before'] / 1048576:.2f} -> {res['after'] / 1048576:.2f} MB)",
                    file=sys.stderr,
                )
        except Exception as error:
            counts['failed'] += 1
            failures.append({'file': str(pdf_path), 'error': str(error)})
            if args.verbose:
                print(f'FAIL: {pdf_path.name}: {error}', file=sys.stderr)

    summary = {
        **counts,
        'bytes_before': bytes_before,
        'bytes_after': bytes_after,
        'saved_mb': round((bytes_before - bytes_after) / 1048576, 2),
        'seconds': round(time.perf_counter() - started, 2),
        'failures': failures[:20],
    }
    print(json.dumps(summary, indent=2))
    return 1 if counts['failed'] else 0


if __name__ == '__main__':
    sys.exit(main())
