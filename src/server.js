/* server.js — in-process loopback HTTP server.
 *
 * The HTML pages use root-relative /api/* URLs and fetch('*.json'), so they
 * cannot run from file://. This server keeps that contract intact while
 * serving the user-selected runtime data directory (never bundled):
 *   - static files         -> dataRoot (user-selected)
 *   - /api/get_audit, /api/save_audit -> userData (writable, v2 schema only)
 *   - /api/audit_version   -> lightweight polling for audit_sync.js
 *   - /api/photo           -> dataRoot/source_images or dataRoot/photos,
 *                             then external photo root(s), or a placeholder;
 *                             mode=thumb serves a cached 320px JPEG,
 *                             mode=full serves the original
 *   - /api/status, /api/recompute_reports -> status / safe no-op
 *   - no dataRoot configured -> built-in guide page
 */
'use strict';

const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const fsp = fs.promises;
const path = require('path');
const url = require('url');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary', '.pdf': 'application/pdf', '.tif': 'image/tiff',
  '.zip': 'application/zip', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

/* The full report (photo ledger) is the default landing page. Requesting the
 * site root with a data directory configured resolves to this page. */
const DEFAULT_PAGE = 'photo_verdicts.html';

const GUIDE_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Inspection Viewer</title>
<style>
  body{margin:0;font-family:-apple-system,"Segoe UI",sans-serif;background:#f4f7fb;color:#12233b;
       display:flex;align-items:center;justify-content:center;height:100vh}
  .card{background:#fff;border:1px solid #e2e9f2;border-radius:16px;padding:38px 44px;
        max-width:520px;box-shadow:0 8px 30px rgba(18,35,59,.07)}
  h1{font-size:20px;margin:0 0 12px;color:#0b4fa2}
  p{font-size:13px;line-height:1.8;color:#66788f}
  button{margin-top:18px;padding:10px 20px;border:0;border-radius:9px;background:#1f6feb;
         color:#fff;font-size:14px;font-weight:600;cursor:pointer}
  button:hover{background:#0b4fa2}
  .msg{margin-top:14px;font-size:12px;color:#b45309}
</style></head><body>
<div class="card">
  <h1>Inspection Viewer</h1>
  <p>This application is a viewer shell. It contains no inspection data.</p>
  <p>Please select the <b>runtime data directory</b> exported by the analysis
     workspace. The directory should contain <code>index.html</code>,
     <code>photo_verdicts.html</code>, <code>defects_3d.json</code>, the 3D
     model and the report assets.</p>
  <p>The full report (<code>photo_verdicts.html</code>) opens by default.</p>
  <button id="pick">Select runtime data directory…</button>
  <div class="msg" id="msg"></div>
</div>
<script>
  document.getElementById('pick').addEventListener('click', async function () {
    var m = document.getElementById('msg');
    if (!window.InspectionShell || !window.InspectionShell.chooseDataDir) {
      m.textContent = 'Desktop bridge unavailable.'; return;
    }
    m.textContent = 'Opening folder picker…';
    try {
      var ok = await window.InspectionShell.chooseDataDir();
      if (ok) { location.reload(); }
      else { m.textContent = 'No directory selected.'; }
    } catch (e) { m.textContent = String(e); }
  });
</script></body></html>`;

/* Electron nativeImage is only available in the main process. When absent
 * (plain-node tests) thumbnail generation falls back to serving the original. */
let _nativeImage;
function getNativeImage() {
  if (_nativeImage !== undefined) return _nativeImage;
  try { _nativeImage = require('electron').nativeImage || null; }
  catch (_) { _nativeImage = null; }
  return _nativeImage;
}

function safeJoin(root, rel) {
  if (!root) return null;
  const target = path.resolve(root, '.' + path.sep + String(rel || '').replace(/^[/\\]+/, ''));
  const base = path.resolve(root) + path.sep;
  return target.startsWith(base) || target === path.resolve(root) ? target : null;
}

function json(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
                        'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(b);
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

async function serveStatic(res, req, target) {
  let st;
  try { st = await fsp.stat(target); } catch (_) { return false; }
  if (st.isDirectory()) target = path.join(target, 'index.html');
  const ext = path.extname(target).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  try { st = await fsp.stat(target); } catch (_) { return false; }
  const size = st.size;
  const range = req.headers.range;
  let start = 0, end = size - 1, code = 200;
  if (range && /^bytes=(\d*)-(\d*)$/.test(range)) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m[1]) start = parseInt(m[1], 10);
    if (m[2]) end = Math.min(size - 1, parseInt(m[2], 10));
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return true;
    }
    code = 206;
  }
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes',
                    'Content-Length': end - start + 1 };
  if (code === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  if (ext === '.glb' || ext === '.wasm') headers['Cache-Control'] = 'public, max-age=3600';
  else headers['Cache-Control'] = 'no-cache';
  cors(res);
  res.writeHead(code, headers);
  if (req.method === 'HEAD') { res.end(); return true; }
  const stream = fs.createReadStream(target, { start, end });
  stream.on('error', () => { try { res.destroy(); } catch (_) {} });
  stream.pipe(res);
  return true;
}

/* ---- audit storage (v2, defect_uid-keyed) ---- */
const EMPTY_AUDIT = () => ({
  schema_version: 2,
  updated_at: new Date().toISOString(),
  reviews: {},
  key_convention: 'defect_uid (image_000NN_dNN)',
});

function isV2(d) { return d && d.schema_version === 2 && d.reviews && typeof d.reviews === 'object'; }
function isValidUid(k) { return /^image_\d{5}_d\d{2,}$/.test(String(k)); }

function sanitizeAudit(d) {
  if (!d || d.schema_version !== 2) return EMPTY_AUDIT();
  const reviews = {};
  for (const [k, v] of Object.entries(d.reviews || {})) {
    if (!isValidUid(k) || !v || typeof v !== 'object') continue;
    reviews[k] = {
      defect_uid: k,
      img_key: String(v.img_key || k.slice(0, 11)),
      status: ['valid', 'invalid', 'corrected'].includes(v.status) ? v.status : 'valid',
      severity: ['minor', 'moderate', 'severe'].includes(v.severity) ? v.severity : undefined,
      label: typeof v.label === 'string' ? v.label : undefined,
      notes: String(v.notes || ''),
      timestamp: String(v.timestamp || new Date().toISOString()),
    };
  }
  return { schema_version: 2, updated_at: new Date().toISOString(),
           reviews, key_convention: 'defect_uid (image_000NN_dNN)' };
}

class LocalServer {
  constructor(paths) {
    this.paths = paths;
    this.server = null;
    this.port = 0;
    this.dataRoot = null;       // user-selected runtime data directory
    this.externalRoot = null;   // optional extra raw-photo root
    this.externalBases = [];    // roots searched for external photos
  }

  async init() {
    await fsp.mkdir(this.paths.userData, { recursive: true });
    await fsp.mkdir(this.paths.thumbDir, { recursive: true });
    try {
      const s = JSON.parse(await fsp.readFile(this.paths.settingsFile, 'utf-8'));
      if (s.externalPhotoRoot && fs.existsSync(s.externalPhotoRoot)) this.setExternalRoot(s.externalPhotoRoot);
      if (s.dataRoot && fs.existsSync(s.dataRoot)) this.setDataRoot(s.dataRoot);
    } catch (_) { /* first run */ }
    try { await fsp.access(this.paths.auditFile); }
    catch (_) { await fsp.writeFile(this.paths.auditFile, JSON.stringify(EMPTY_AUDIT(), null, 2)); }
  }

  setDataRoot(dir) {
    this.dataRoot = dir ? path.resolve(dir) : null;
    // Convenience default: when no photo root was chosen explicitly, look for
    // a sibling or child `udisk` folder and use it for full-resolution photos.
    if (this.dataRoot && !this.externalRoot) this.autoDetectExternalRoot();
    return this.dataRoot;
  }

  autoDetectExternalRoot() {
    if (!this.dataRoot) return null;
    try {
      const s = JSON.parse(fs.readFileSync(this.paths.settingsFile, 'utf-8'));
      if (s.autoPhotoRoot === false) return null;   // user opted out
      if (s.externalPhotoRoot) return null;         // explicit choice wins
    } catch (_) { /* no settings yet */ }
    const candidates = [
      path.join(this.dataRoot, 'udisk'),
      path.join(path.dirname(this.dataRoot), 'udisk'),
    ];
    for (const cand of candidates) {
      try {
        if (fs.statSync(cand).isDirectory()) {
          this.setExternalRoot(fs.realpathSync(cand));
          return this.externalRoot;
        }
      } catch (_) { /* not a directory */ }
    }
    return null;
  }

  /** External raw-photo root. Accepts either the exact base used by the
   *  report's `rel` paths, or its parent (one sub-directory level is added
   *  as a candidate so users can pick the top folder). */
  setExternalRoot(dir) {
    this.externalRoot = dir ? path.resolve(dir) : null;
    this.externalBases = [];
    if (!this.externalRoot) return null;
    this.externalBases.push(this.externalRoot);
    try {
      for (const ent of fs.readdirSync(this.externalRoot, { withFileTypes: true })) {
        if (ent.isDirectory() && this.externalBases.length < 24) {
          this.externalBases.push(path.join(this.externalRoot, ent.name));
        }
      }
    } catch (_) { /* unreadable -> only the root itself */ }
    return this.externalRoot;
  }

  /** Cached 320px JPEG thumbnail for a photo file (null -> serve original). */
  async thumbnailPath(target) {
    const ni = getNativeImage();
    if (!ni) return null;
    const key = crypto.createHash('sha1').update(target).digest('hex');
    const out = path.join(this.paths.thumbDir, key + '.jpg');
    try { await fsp.access(out); return out; } catch (_) { /* not cached */ }
    try {
      const img = ni.createFromPath(target);
      if (!img || img.isEmpty()) return null;
      const size = img.getSize();
      const width = Math.min(320, size.width || 320);
      const buf = img.resize({ width, quality: 'good' }).toJPEG(78);
      await fsp.writeFile(out, buf);
      return out;
    } catch (_) { return null; }
  }

  async readAudit() {
    try { const d = JSON.parse(await fsp.readFile(this.paths.auditFile, 'utf-8')); return isV2(d) ? d : EMPTY_AUDIT(); }
    catch (_) { return EMPTY_AUDIT(); }
  }

  async writeAudit(d) {
    const clean = sanitizeAudit(d);
    await fsp.writeFile(this.paths.auditFile, JSON.stringify(clean, null, 2));
    return clean;
  }

  async photoTarget(rel) {
    // 1) runtime data directory: downsampled photos live in source_images/
    //    (older exports used photos/) — check both, fixing the previous
    //    mismatch that made every ledger thumbnail fall back to a placeholder.
    if (this.dataRoot) {
      for (const sub of ['source_images', 'photos']) {
        const p = safeJoin(path.join(this.dataRoot, sub), rel);
        if (p) { try { const st = await fsp.stat(p); if (st.isFile()) return p; } catch (_) {} }
      }
    }
    // 2) optional external raw-photo root(s) (user-selected, never bundled)
    for (const base of this.externalBases) {
      const ext = safeJoin(base, rel);
      if (ext) { try { const st = await fsp.stat(ext); if (st.isFile()) return ext; } catch (_) {} }
    }
    return null;
  }

  async handle(req, res) {
    cors(res);
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const u = url.parse(req.url, true);
    const p = u.pathname;

    if (p === '/api/status') return json(res, 200, { status: 'ok', port: this.port,
      packaged: this.paths.packaged, dataRoot: this.dataRoot, time: Date.now() });

    if (p === '/api/get_audit') return json(res, 200, await this.readAudit());

    if (p === '/api/audit_version') {
      const d = await this.readAudit();
      return json(res, 200, { updated_at: d.updated_at, count: Object.keys(d.reviews).length });
    }

    if (p === '/api/save_audit' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch (_) { return json(res, 400, { error: 'bad json' }); }
      const incoming = payload.reviews || {};
      const cur = await this.readAudit();
      const merged = Object.assign({}, cur.reviews, incoming);
      const clean = await this.writeAudit({ schema_version: 2, reviews: merged });
      return json(res, 200, { success: true, reviews: Object.keys(clean.reviews).length,
                              updated_at: clean.updated_at });
    }

    if ((p === '/api/set_data_root' || p === '/api/set_photo_root') && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      try {
        const d = JSON.parse(body || '{}');
        if (d.root && fs.existsSync(d.root)) {
          if (p === '/api/set_photo_root') this.externalRoot = d.root;
          else this.setDataRoot(d.root);
          return json(res, 200, { success: true, root: d.root });
        }
      } catch (_) { /* fall through */ }
      return json(res, 400, { error: 'invalid data root' });
    }

    if (p === '/api/recompute_reports' && req.method === 'POST') {
      // Safe no-op: the shell never regenerates datasets.
      return json(res, 200, { success: true, noop: true,
        message: 'Recompute is disabled in the viewer shell.' });
    }

    if (p === '/api/photo') {
      const rel = decodeURIComponent(u.query.rel || '');
      const mode = String(u.query.mode || 'thumb').toLowerCase();
      const target = await this.photoTarget(rel);
      if (!target) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180">'
          + '<rect width="100%" height="100%" fill="#eef3f9"/>'
          + '<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" '
          + 'font-family="sans-serif" font-size="12" fill="#66788f">Photo not in data directory</text></svg>');
        return;
      }
      if (mode !== 'full') {
        const thumb = await this.thumbnailPath(target);
        if (thumb) return serveStatic(res, req, thumb);
      }
      return serveStatic(res, req, target);
    }

    // No data directory selected yet -> built-in guide page
    if (!this.dataRoot) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(GUIDE_HTML);
      return;
    }

    // static files from the user-selected data directory
    const rel = decodeURIComponent(p === '/' ? DEFAULT_PAGE : p.replace(/^\/+/, ''));
    const target = safeJoin(this.dataRoot, rel);
    if (!target) { res.writeHead(403); res.end('Forbidden'); return; }
    const ok = await serveStatic(res, req, target);
    if (!ok) { res.writeHead(404); res.end('Not found'); }
  }

  start(port = 0) {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch(e => {
        try { json(res, 500, { error: String(e && e.message || e) }); } catch (_) {}
      });
    });
    return new Promise((resolve, reject) => {
      this.server.on('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  stop() { return new Promise(r => this.server ? this.server.close(r) : r()); }
}

module.exports = { LocalServer, safeJoin, sanitizeAudit, GUIDE_HTML, DEFAULT_PAGE };
