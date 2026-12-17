#!/usr/bin/env python3
"""Robust YouTube -> wav fetcher for DTW tools.

Uses yt-dlp Python API (current best; pytube is unmaintained and breaks on
every YouTube player change). Single-file audio format first to dodge DASH
merge + SABR throttling, with player-client fallback across attempts.

Cache layout matches benchmark_db_pairs: audio_cache/<md5(url)>[:10].wav
Usage:
  python3 scripts/fetch_audio.py dQw4w9WgXcQ
  python3 scripts/fetch_audio.py --id shMmbJBcW5A --cache audio_cache
"""
import argparse
import hashlib
import os
import shutil
import sys
import time
from pathlib import Path

import yt_dlp

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CACHE = ROOT / 'audio_cache'

FORMAT_CHAIN = [
    '251/bestaudio[ext=webm]/140/bestaudio[ext=m4a]/bestaudio/best',
    '140/bestaudio[ext=m4a]/bestaudio/best',
    '234/233/bestaudio[protocol=m3u8_native]/bestaudio/best',
    'bestaudio/best',
]

CLIENT_CHAIN = [
    None,  # Default yt-dlp client selection with JS runtime (most reliable)
    ['android', 'ios', 'mweb', 'web'],
    ['tv', 'web'],
    ['web'],
]

_COOKIES = os.getenv('YT_COOKIES_FILE', '')
_CANDIDATES = [
    Path(_COOKIES) if _COOKIES else None,
    ROOT / 'scripts' / 'cookies.txt',
    Path.home() / '.config' / 'yt-dlp' / 'cookies.txt',
]
COOKIE_FILE = next((str(p) for p in _CANDIDATES if p and p.is_file()), None)
FROM_BROWSER = os.getenv('YT_COOKIES_FROM_BROWSER', '')


def cache_wav(youtube_id, cache_dir=DEFAULT_CACHE):
    url = f'https://www.youtube.com/watch?v={youtube_id}'
    aid = hashlib.md5(url.encode()).hexdigest()[:10]
    return Path(cache_dir) / f'{aid}.wav', url, aid


def _base_opts(cache_dir, verbose=False):
    opts = {
        'format': FORMAT_CHAIN[0],
        'outtmpl': str(Path(cache_dir) / '%(id)s.%(ext)s'),
        'retries': 10,
        'fragment_retries': 10,
        'retry_sleep': {'http': 2, 'fragment': 2, 'file_access': 2, 'extractor': 5},
        'socket_timeout': 30,
        'force_ipv4': True,
        'concurrent_fragments': 1,
        'sleep_interval_requests': 2,
        'quiet': not verbose,
        'no_warnings': not verbose,
        'nocheckcertificate': False,
        'postprocessors': [{
            'key': 'FFmpegExtractAudio',
            'preferredcodec': 'wav',
            'preferredquality': '0',
        }],
        'postprocessor_args': {'ExtractAudio+ffmpeg': ['-ar', '22050', '-ac', '1']},
    }
    if COOKIE_FILE:
        opts['cookiefile'] = COOKIE_FILE
    elif FROM_BROWSER:
        opts['cookiesfrombrowser'] = (FROM_BROWSER,)
    js_runtimes = {}
    for rt in ('node', 'deno', 'bun'):
        if shutil.which(rt):
            js_runtimes[rt] = {}
    if js_runtimes:
        opts['js_runtimes'] = js_runtimes
    return opts


def ensure_wav(youtube_id, cache_dir=DEFAULT_CACHE, verbose=False, keep_m4a=True):
    wav, url, aid = cache_wav(youtube_id, cache_dir)
    Path(cache_dir).mkdir(parents=True, exist_ok=True)
    if wav.exists() and wav.stat().st_size > 0:
        return str(wav)
    for ext in ('m4a', 'webm', 'opus'):
        legacy = Path(cache_dir) / f'{aid}.{ext}'
        if legacy.exists() and legacy.stat().st_size > 0:
            converted = _convert(Path(legacy), wav)
            if converted:
                return str(converted)
    err = None
    for clients in CLIENT_CHAIN:
        for fmt in FORMAT_CHAIN:
            opts = _base_opts(cache_dir, verbose)
            opts['format'] = fmt
            if clients:
                opts['extractor_args'] = {'youtube': {'player_client': clients}}
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    ydl.download([url])
                got = _collect(cache_dir, youtube_id, aid, keep_m4a)
                if got:
                    return str(got)
            except Exception as e:  # noqa: BLE001 - try next fallback
                err = e
                time.sleep(3)
                continue
    raise RuntimeError(f'yt-dlp failed for {youtube_id} (clients tried, last: {err})')


def _collect(cache_dir, youtube_id, aid, keep_m4a):
    d = Path(cache_dir)
    cands = [d / f'{youtube_id}.wav', d / f'{aid}.wav']
    for c in cands:
        if c.exists() and c.stat().st_size > 0:
            if c.name.startswith(youtube_id):
                c.rename(d / f'{aid}.wav')
                return d / f'{aid}.wav'
            return c
    for ext in ('m4a', 'webm', 'opus'):
        raw = d / f'{youtube_id}.{ext}'
        if raw.exists():
            return _convert(raw, d / f'{aid}.wav', keep_m4a)
    return None


def _convert(src, dst, keep_src=True):
    import subprocess
    tmp = str(dst) + '.tmp.wav'
    r = subprocess.run(
        ['ffmpeg', '-y', '-v', 'error', '-i', str(src),
         '-ar', '22050', '-ac', '1', tmp],
        capture_output=True, text=True)
    if r.returncode != 0 or not Path(tmp).exists():
        return None
    Path(tmp).rename(dst)
    if not keep_src:
        try:
            Path(src).unlink()
        except OSError:
            pass
    return dst


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('ids', nargs='+', help='youtube ids or full urls')
    ap.add_argument('--cache', default=str(DEFAULT_CACHE))
    ap.add_argument('--verbose', action='store_true')
    args = ap.parse_args()
    for raw in args.ids:
        yid = raw.split('v=')[-1].split('&')[0].strip() if 'http' in raw else raw.strip()
        print(ensure_wav(yid, args.cache, args.verbose))


if __name__ == '__main__':
    sys.exit(main())
