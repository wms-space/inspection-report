#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""End-to-end launch test for the built Linux viewer shell (under Xvfb).

Verifies the "select a runtime data directory at launch" contract:
  1. start the app with NO data configured -> guide page
  2. POST /api/set_data_root -> point at the exported data directory
  3. verify pages / APIs / 3D model / photos are all served

Usage:
  python3 scripts/verify-runtime.py [unpacked-dir] [runtime-data-dir]
"""
import json
import os
import re
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

SHELL = Path(__file__).resolve().parent.parent
REL = Path(sys.argv[1]) if len(sys.argv) > 1 else (SHELL/'release'/'linux-unpacked')
DATA = Path(sys.argv[2]) if len(sys.argv) > 2 else (SHELL.parent/'runtime_data')
APP = REL/'inspection-report-shell'
if not APP.exists():
    cands = [p for p in REL.iterdir() if p.is_file() and p.stat().st_size > 50*1024*1024]

    APP = cands[0] if cands else APP


def get(base, path, timeout=20):
    with urllib.request.urlopen(base + path, timeout=timeout) as r:
        return r.status, r.read()


def post(base, path, obj, timeout=20):
    req = urllib.request.Request(base + path, data=json.dumps(obj).encode('utf-8'),
                                 headers={'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read()


def loopback_ports():
    out = subprocess.run(['ss', '-ltnp'], capture_output=True, text=True).stdout
    return set(re.findall(r'127\.0\.0\.1:(\d+)', out))


def find_server(base_ports, timeout=25):
    for _ in range(timeout):
        time.sleep(1)
        for p in loopback_ports() - base_ports:
            try:
                st, body = get(f'http://127.0.0.1:{p}', '/api/status', timeout=2)
                if st == 200 and b'"status"' in body:
                    return p
            except Exception:
                continue
    return None


def main():
    if not APP.exists():
        print('FAIL  app binary not found:', APP)
        return 1
    if not DATA.is_dir():
        print('FAIL  runtime data directory not found:', DATA)
        return 1

    before = loopback_ports()
    proc = subprocess.Popen(['xvfb-run', '-a', str(APP), '--no-sandbox'],
                           cwd=str(REL), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           text=True, start_new_session=True)
    checks = []
    try:
        port = find_server(before)
        if not port:
            print('FAIL  loopback server did not start')
            return 1
        base = f'http://127.0.0.1:{port}'
        print(f'  PASS  loopback server on 127.0.0.1:{port}')
        checks.append(True)

        # 1) no data configured -> guide page
        st, body = get(base, '/')
        ok = st == 200 and (b'Select runtime data directory' in body or b'Inspection Viewer' in body)
        print(f'  {"PASS" if ok else "FAIL"}  guide page before data selection')
        checks.append(ok)

        # 2) select runtime data directory
        st, body = post(base, '/api/set_data_root', {'root': str(DATA)})
        ok = st == 200 and b'"success"' in body
        print(f'  {"PASS" if ok else "FAIL"}  data root accepted')
        checks.append(ok)

        # 3) APIs and pages
        for path, label, want in (
            ('/api/status', 'status API', b'"dataRoot"'),
            ('/api/get_audit', 'audit API', b'schema_version'),
            ('/photo_verdicts.html', 'full report (default)', b'<html'),
            ('/index.html', '2D dashboard', b'<html'),
            ('/defects_3d.json', '3D entity data', b'entity_id'),
        ):
            try:
                st, body = get(base, path)
                ok = st == 200 and want in body
                print(f'  {"PASS" if ok else "FAIL"}  {label} -> {st}, {len(body)} bytes')
                checks.append(ok)
            except Exception as e:
                print(f'  FAIL  {label}: {e}')
                checks.append(False)

        # The site root resolves to the default landing page (full report).
        st, root_body = get(base, '/')
        st2, report_body = get(base, '/photo_verdicts.html')
        ok = st == 200 and root_body == report_body
        print(f'  {"PASS" if ok else "FAIL"}  site root = default full report')
        checks.append(ok)

        st, body = get(base, '/3d_reconstruction_results/textured_model.glb', timeout=30)
        ok = st == 200 and len(body) > 60*1024*1024
        print(f'  {"PASS" if ok else "FAIL"}  3D model served ({len(body)/1048576:.1f} MB)')
        checks.append(ok)

        # 4) /api/photo resolves the downsampled photo set; mode=thumb serves a
        #    cached 320px thumbnail while mode=full serves the original.
        relname = next((p.name for p in (DATA/'source_images').glob('*.JPG')), 'x.jpg')
        q = urllib.request.quote(relname)
        st, body = get(base, '/api/photo?rel=' + q)
        ok = st == 200 and body[:2] == b'\xff\xd8'   # real JPEG, not SVG placeholder
        print(f'  {"PASS" if ok else "FAIL"}  /api/photo returns a real image')
        checks.append(ok)

        st_t, thumb = get(base, '/api/photo?rel=' + q + '&mode=thumb')
        st_f, full = get(base, '/api/photo?rel=' + q + '&mode=full')
        ok = (st_t == 200 and st_f == 200
              and thumb[:2] == b'\xff\xd8' and full[:2] == b'\xff\xd8'
              and 0 < len(thumb) < len(full))
        print(f'  {"PASS" if ok else "FAIL"}  /api/photo mode=thumb thumbnail '
              f'({len(thumb)} B) < mode=full ({len(full)} B)')
        checks.append(ok)

        return 0 if all(checks) else 1
    finally:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        try:
            out, _ = proc.communicate(timeout=8)
            tail = (out or '').strip().splitlines()[-5:]
            print('  app log tail:', ' | '.join(tail)[:400])
        except Exception:
            proc.kill()


if __name__ == '__main__':
    sys.exit(main())
