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
  - Large raw photo sets (the `udisk/` directory) are NEVER included: rejected
    before copying, ignored during directory traversal, and the finished
    directory AND archive are validated (the build fails loudly on violation).
  - source_images/ is downsampled from the workspace symlinks (never dereferenced
    at full size).
  - BUILD_INFO.json contains NO local absolute paths (the bundle is shareable).
"""
import argparse
import json
import shutil
import sys
import zipfile
from pathlib import Path

SHELL = Path(__file__).resolve().parent.parent
W = SHELL.parent                       # local main workspace (analysis outputs)
MANIFEST = json.loads((SHELL/'data-manifest.json').read_text(encoding='utf-8'))
DEFAULT_OUT = W/'runtime_data'
MARKER = 'BUILD_INFO.json'
DEFAULT_PAGE = MANIFEST.get('default_page', 'photo_verdicts.html')

# Directory names that must never appear in the published directory or archive.
# `udisk` holds the full-size raw photo set and is handled separately by the
# operator; bundling it would make the deliverable far too large.
FORBIDDEN_NAMES = tuple(sorted(set(
    ['udisk'] + [p.strip('/').lower() for p in MANIFEST.get('excluded_paths', []) if p.strip('/')]
)))
REQUIRED_MARKERS = ('index.html', 'defects_3d.json', DEFAULT_PAGE,
                    'photo_verdicts_data.json')


def is_forbidden(value):
    """True if any forbidden name occurs anywhere in the given path string."""
    s = str(value).lower()
    return any(f in s for f in FORBIDDEN_NAMES)


def copy_item(src_rel, out, dry):
    if is_forbidden(src_rel):
        print(f'  SKIP (excluded)  {src_rel}')
        return 0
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
        # symlinks=False dereferences links; the ignore patterns below prevent
        # any huge external raw-photo tree from being pulled in by name.
        shutil.copytree(src, dst, symlinks=False,
                        ignore=shutil.ignore_patterns('*.bak_*', '__pycache__',
                                                     '.thumb_cache', '*udisk*'))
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
        n = sum(1 for _ in src_dir.glob('*.JPG'))
        print(f'  WOULD DOWNSAMPLE {n} photos to <= {max_width}px -> {dst_dir}')
        return n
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


def validate(out):
    """Fail the build if the export contains anything that must not ship."""
    problems = []
    for p in out.rglob('*'):
        rel = str(p.relative_to(out))
        if is_forbidden(rel):
            problems.append(f'forbidden path present: {rel}')
        if p.is_symlink():
            problems.append(f'symlink present: {rel}')
    for name in REQUIRED_MARKERS:
        if not (out/name).is_file():
            problems.append(f'missing required file: {name}')
    info = (out/MARKER).read_text(encoding='utf-8')
    if str(W) in info or str(Path.home()) in info:
        problems.append(f'{MARKER} contains a local absolute path')
    if problems:
        print('\nVALIDATION FAILED — nothing published:')
        for x in problems[:20]:
            print('  -', x)
        if len(problems) > 20:
            print(f'  ... and {len(problems)-20} more')
        return False
    print('VALIDATION PASS  (no excluded raw-photo tree, no symlinks, all markers present)')
    return True


def validate_zip(archive):
    with zipfile.ZipFile(archive) as z:
        names = z.namelist()
        bad = [n for n in names if is_forbidden(n)]
        symlinks = [i.filename for i in z.infolist()
                    if ((i.external_attr >> 16) & 0o170000) == 0o120000]
        missing = [n for n in REQUIRED_MARKERS
                   if not any(Path(x).name == n for x in names)]
    if bad or symlinks or missing:
        print('\nZIP VALIDATION FAILED — removing bad archive:')
        for x in (bad[:5] + symlinks[:5] + ['missing: ' + m for m in missing]):
            print('  -', x)
        Path(archive).unlink(missing_ok=True)
        return False
    print('ZIP VALIDATION PASS  (no excluded raw-photo tree, no symlinks, all markers present)')
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(DEFAULT_OUT))
    ap.add_argument('--zip', action='store_true')
    ap.add_argument('--max-photo-width', type=int, default=1600)
    ap.add_argument('--force', action='store_true', help='allow overwriting an existing non-export directory')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()

    out = Path(a.out).resolve()
    print('workspace   :', W)
    print('output      :', out)
    print('default page:', DEFAULT_PAGE)
    print('excluded    :', ', '.join(FORBIDDEN_NAMES), '(never bundled)')

    # Pre-flight: the manifest must never request an excluded path.
    bad_manifest = [r for r in (MANIFEST['required'] + MANIFEST['optional'])
                    if is_forbidden(r)]
    if bad_manifest:
        print('ERROR: manifest lists excluded paths:', bad_manifest)
        return 1
    if (W/'udisk').is_symlink() or (W/'udisk').is_dir():
        print('note: workspace udisk/ detected -> intentionally NOT exported')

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
            'default_page': DEFAULT_PAGE,
            'excluded': list(FORBIDDEN_NAMES),
            'note': 'Runtime data for the desktop viewer shell.',
        }, ensure_ascii=False, indent=2), encoding='utf-8')
        size = sum(p.stat().st_size for p in out.rglob('*') if p.is_file())
        print(f'\nTOTAL: {total} files, {size/1048576:.1f} MiB')

        # Hard gate: never publish a directory containing the raw-photo tree.
        if not validate(out):
            return 1
        print('markers:', ', '.join(f'{n}={(out/n).exists()}' for n in REQUIRED_MARKERS))

        if a.zip:
            zp = out.parent/'runtime-data'
            archive = shutil.make_archive(str(zp), 'zip', root_dir=str(out.parent),
                                         base_dir=out.name)
            if not validate_zip(archive):
                return 1
            print('ZIP:', archive, f'({Path(archive).stat().st_size/1048576:.1f} MiB)')
    print('done')
    return 0


if __name__ == '__main__':
    sys.exit(main())
