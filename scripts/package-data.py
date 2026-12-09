#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Collect the live workspace data into desktop_shell/resources/www/.

Production builds only. In dev mode the Electron shell serves the workspace
root directly (see src/config.js), so no copy is needed.

Usage:
  python3 scripts/package-data.py --dry-run
  python3 scripts/package-data.py --max-photo-width 1600
"""
import argparse
import json
import shutil
from pathlib import Path

SHELL = Path(__file__).resolve().parent.parent
W = SHELL.parent
OUT = SHELL/'resources'/'www'
MANIFEST = json.loads((SHELL/'data-manifest.json').read_text(encoding='utf-8'))


def copy(src_rel, dry):
    src = W/src_rel
    dst = OUT/src_rel.rstrip('/')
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


def downsample_photos(max_width, dry):
    """Replace 220 source_images symlinks with downsampled real JPEGs."""
    src_dir = W/'source_images'
    dst_dir = OUT/'source_images'
    if not src_dir.exists():
        print('  MISSING source_images/'); return 0
    if dry:
        print(f'  WOULD DOWNSAMPLE 220 photos to <= {max_width}px -> {dst_dir}')
        return 220
    from PIL import Image
    dst_dir.mkdir(parents=True, exist_ok=True)
    n = 0
    for p in sorted(src_dir.glob('*.JPG')):
        if not p.exists():   # broken symlink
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
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--max-photo-width', type=int, default=1600)
    a = ap.parse_args()

    print('workspace:', W)
    print('output    :', OUT)
    if not a.dry_run:
        OUT.mkdir(parents=True, exist_ok=True)

    total = 0
    for rel in MANIFEST['required']:
        if rel == 'source_images/':
            continue
        total += copy(rel, a.dry_run)
    for rel in MANIFEST['optional']:
        total += copy(rel, a.dry_run)
    total += downsample_photos(a.max_photo_width, a.dry_run)

    if not a.dry_run:
        (OUT/'BUILD_INFO.json').write_text(json.dumps({
            'generated_by': 'package-data.py',
            'manifest': 'data-manifest.json',
            'note': 'Bundled data snapshot (legacy in-bundle layout).',
        }, ensure_ascii=False, indent=2), encoding='utf-8')
        size = sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file())
        print(f'\nTOTAL: {total} files, {size/1048576:.1f} MiB')
    print('done')


if __name__ == '__main__':
    main()
