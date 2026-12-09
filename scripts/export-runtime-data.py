#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Export the runtime data directory for the desktop viewer shell.

The shell ships NO data; the user selects this exported directory in the app.
This script runs in the LOCAL main workspace (which is never pushed to GitHub).

Usage:
  python3 scripts/export-runtime-data.py                    # -> ../runtime_data/
  python3 scripts/export-runtime-data.py --zip             # also runtime-data.zip
  python3 scripts/export-runtime-data.py --out /path/to/data --zip
  python3 scripts/export-runtime-data.py --dry-run

Notes:
  - Only data-manifest.json's required/optional items are exported; input photo
    sets and intermediate artifacts are excluded.
  - source_images/ is downsampled from the workspace symlinks (never dereferenced
    at full size).
  - BUILD_INFO.json contains NO local absolute paths (the bundle is shareable).
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

SHELL = Path(__file__).resolve().parent.parent
W = SHELL.parent                       # local main workspace (analysis outputs)
MANIFEST = json.loads((SHELL/'data-manifest.json').read_text(encoding='utf-8'))
DEFAULT_OUT = W/'runtime_data'
MARKER = 'BUILD_INFO.json'


def copy_item(src_rel, out, dry):
    src = W/src_rel
    dst = out/src_rel.rstrip('/')
    if not src.exists():
        print(f'  MISSING  {src_rel}')
        return 0
    if dry:
        n = sum(1 for p in src.rglob('*') if p.is_file()) if src.is_dir() else 1
        print(f'  WOULD COPY  {src_rel}  ({n} files)')
        return 0
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_dir():
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst, symlinks=False,
                        ignore=shutil.ignore_patterns('*.bak_*', '__pycache__', '.thumb_cache'))
    else:
        shutil.copy2(src, dst)
    n = sum(1 for p in dst.rglob('*') if p.is_file()) if dst.is_dir() else 1
    print(f'  COPIED  {src_rel}  ({n} files)')
    return n


def downsample_photos(out, max_width, dry):
    src_dir = W/'source_images'
    dst_dir = out/'source_images'
    if not src_dir.exists():
        print('  MISSING source_images/'); return 0
    if dry:
        print(f'  WOULD DOWNSAMPLE 220 photos to <= {max_width}px -> {dst_dir}')
        return 220
    from PIL import Image
    dst_dir.mkdir(parents=True, exist_ok=True)
    n = 0
    for p in sorted(src_dir.glob('*.JPG')):
        if not p.exists():
            continue
        try:
            with Image.open(p) as im:
                im = im.convert('RGB')
                if im.width > max_width:
                    h = round(im.height * max_width / im.width)
                    im = im.resize((max_width, h), Image.Resampling.LANCZOS)
                im.save(dst_dir/p.name, 'JPEG', quality=82, optimize=True)
                n += 1
        except Exception as e:
            print(f'  SKIP {p.name}: {e}')
    print(f'  DOWNSAMPLED {n} photos -> {dst_dir}')
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(DEFAULT_OUT))
    ap.add_argument('--zip', action='store_true')
    ap.add_argument('--max-photo-width', type=int, default=1600)
    ap.add_argument('--force', action='store_true', help='allow overwriting an existing non-export directory')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()

    out = Path(a.out).resolve()
    print('workspace:', W)
    print('output    :', out)

    if out.exists() and not a.dry_run:
        if not a.force and not (out/MARKER).exists():
            print(f'ERROR: {out} exists and is not a previous export; use --out or --force.')
            return 1
        shutil.rmtree(out)
    if not a.dry_run:
        out.mkdir(parents=True, exist_ok=True)

    total = 0
    for rel in MANIFEST['required']:
        if rel == 'source_images/':
            continue
        total += copy_item(rel, out, a.dry_run)
    for rel in MANIFEST['optional']:
        total += copy_item(rel, out, a.dry_run)
    total += downsample_photos(out, a.max_photo_width, a.dry_run)

    if not a.dry_run:
        # Generic marker: NO local absolute paths in a shareable bundle.
        (out/MARKER).write_text(json.dumps({
            'generated_by': 'export-runtime-data.py',
            'manifest': 'data-manifest.json',
            'note': 'Runtime data for the desktop viewer shell.',
        }, ensure_ascii=False, indent=2), encoding='utf-8')
        size = sum(p.stat().st_size for p in out.rglob('*') if p.is_file())
        print(f'\nTOTAL: {total} files, {size/1048576:.1f} MiB')
        print('validation markers:',
              (out/'index.html').exists(), (out/'defects_3d.json').exists())

        if a.zip:
            zp = out.parent/'runtime-data'
            archive = shutil.make_archive(str(zp), 'zip', root_dir=str(out.parent),
                                         base_dir=out.name)
            print('ZIP:', archive, f'({Path(archive).stat().st_size/1048576:.1f} MiB)')
    print('done')
    return 0


if __name__ == '__main__':
    sys.exit(main())
