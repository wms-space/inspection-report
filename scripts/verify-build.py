#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Validate the built Linux viewer shell artifacts (structure, not GUI launch).

The shell contains NO inspection data; validation confirms that no data was
bundled and that the native binary / asar are present.

Usage: python3 scripts/verify-build.py
"""
import json
import stat
import sys
from pathlib import Path

SHELL = Path(__file__).resolve().parent.parent
RELEASE = SHELL/'release'

checks = []


def chk(name, cond, detail=''):
    checks.append((name, bool(cond), detail))
    print(('  PASS  ' if cond else '  FAIL  ') + name + ('  ' + detail if detail else ''))


def main():
    chk('release/ exists', RELEASE.is_dir())
    files = [p for p in RELEASE.iterdir() if p.is_file()] if RELEASE.is_dir() else []
    # Only current-product artifacts (older local builds may still be present).
    files = [p for p in files if p.name.startswith(('Inspection Viewer', 'inspection-report-shell'))
             or p.name == 'builder-debug.yml']
    names = [p.name for p in files]
    print('  artifacts:', names)
    chk('release/ has artifacts', len(files) > 0)

    for want, label in (('.AppImage', 'AppImage'), ('.deb', 'deb'), ('.tar.gz', 'tar.gz')):
        hit = [p for p in files if p.name.endswith(want)]
        chk('  ' + label + ' produced', bool(hit),
            f'{hit[0].stat().st_size/1048576:.1f} MB' if hit else '')

    appimage = [p for p in files if p.name.endswith('.AppImage')]
    if appimage:
        st = appimage[0].stat()
        chk('  AppImage is executable', bool(st.st_mode & stat.S_IXUSR))
        with open(appimage[0], 'rb') as f:
            head = f.read(4)
        chk('  AppImage ELF magic', head == b'\x7fELF', str(head))

    unpacked = RELEASE/'linux-unpacked'
    if unpacked.is_dir():
        exes = [p for p in unpacked.iterdir() if p.is_file() and p.stat().st_mode & stat.S_IXUSR]
        chk('  unpacked native executable', any(p.stat().st_size > 50*1024*1024 for p in exes),
            f'{len(exes)} executables')
        chk('  app.asar present', (unpacked/'resources'/'app.asar').exists())
        bundled_www = unpacked/'resources'/'www'
        chk('  NO data bundled (data stays external)', not bundled_www.exists(),
            'www absent' if not bundled_www.exists() else 'www present!')
        # The shell must be small: no 300+ MB data inside the package.
        total = sum(p.stat().st_size for p in unpacked.rglob('*') if p.is_file())
        chk('  unpacked app < 400 MB', total < 400*1024*1024,
            f'{total/1048576:.1f} MB')

    print('\nRESULT:', 'ALL PASS' if all(c[1] for c in checks) else 'SOME FAILED')
    return 0 if all(c[1] for c in checks) else 1


if __name__ == '__main__':
    sys.exit(main())
