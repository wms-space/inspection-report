# Zero-dependency fallback (no npm / no Electron)

If the target machine has no node/npm and cannot install Electron, the same
viewer can be served with Python standard library plus a system browser.
It is not a native window application, but it is dependency-free on all
three platforms.

```python
# fallback_shell.py  (Python 3.9+, standard library only)
import argparse, socket, subprocess, sys, threading, webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path

def free_port(start=8181):
    for p in range(start, start + 50):
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1', p)) != 0:
                return p
    raise RuntimeError('no free port')

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True, help='runtime data directory')
    ap.add_argument('--port', type=int, default=0)
    a = ap.parse_args()
    root = Path(a.data).resolve()
    if not (root / 'index.html').exists() or not (root / 'photo_verdicts.html').exists():
        raise SystemExit('invalid data directory')
    port = a.port or free_port()
    # Minimal static server: plug in the project's HTTP handler here and set
    # ROOT_DIR / AUDIT_FILE to the chosen directory and a writable state dir.
    handler = __import__('serve_report').InspectionReportHandler
    srv = ThreadingHTTPServer(('127.0.0.1', port), handler)
    url = f'http://127.0.0.1:{port}/photo_verdicts.html'
    print('Serving', url)
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()

if __name__ == '__main__':
    main()
```

| | Electron shell | Python fallback |
|---|---|---|
| Native window | yes | no (browser tab) |
| Target needs Python | no | yes |
| Target needs node/npm | build machine only | no |
| Writable state | `userData` | must use a writable working dir |
| Signing / notarization | supported | n/a
