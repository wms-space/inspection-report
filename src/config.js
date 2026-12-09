/* config.js — path resolution for the packaged / dev app.
 *
 * The shell ships NO inspection data. The user selects a runtime data
 * directory (produced by the main workspace) on first launch; the choice is
 * persisted in the writable per-user settings file.
 *
 *   userData  writable per-user state (settings, audit reviews, thumb cache)
 *   dataRoot  user-selected runtime data directory (read-only, external)
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { app } = require('electron');

function resolvePaths() {
  const packaged = !!(app && app.isPackaged);
  const userData = app ? app.getPath('userData') : path.join(__dirname, '..', '.userdata');
  return {
    packaged,
    userData,
    auditFile: path.join(userData, 'audit_reviews.json'),
    thumbDir: path.join(userData, '.thumb_cache'),
    settingsFile: path.join(userData, 'shell_settings.json'),
    windowStateFile: path.join(userData, 'window_state.json'),
  };
}

function readSettings(paths) {
  try { return JSON.parse(fs.readFileSync(paths.settingsFile, 'utf-8')) || {}; }
  catch (_) { return {}; }
}

function readDataRoot(paths) {
  const s = readSettings(paths);
  if (s.dataRoot && fs.existsSync(s.dataRoot)) return path.resolve(s.dataRoot);
  return null;
}

function writeDataRoot(paths, dir) {
  const s = readSettings(paths);
  s.dataRoot = path.resolve(dir);
  fs.mkdirSync(paths.userData, { recursive: true });
  fs.writeFileSync(paths.settingsFile, JSON.stringify(s, null, 2));
  return s.dataRoot;
}

function clearDataRoot(paths) {
  const s = readSettings(paths);
  delete s.dataRoot;
  fs.mkdirSync(paths.userData, { recursive: true });
  fs.writeFileSync(paths.settingsFile, JSON.stringify(s, null, 2));
}

module.exports = { resolvePaths, readSettings, readDataRoot, writeDataRoot, clearDataRoot };
