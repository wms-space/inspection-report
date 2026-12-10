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

/* Optional external raw-photo directory (full-resolution originals). The shell
 * ships no photos; when configured this directory is searched after the data
 * directory's downsampled source_images/, so "full photo" links can resolve. */
function readExternalPhotoRoot(paths) {
  const s = readSettings(paths);
  if (s.externalPhotoRoot && fs.existsSync(s.externalPhotoRoot)) return path.resolve(s.externalPhotoRoot);
  return null;
}

function writeExternalPhotoRoot(paths, dir) {
  const s = readSettings(paths);
  s.externalPhotoRoot = path.resolve(dir);
  fs.mkdirSync(paths.userData, { recursive: true });
  fs.writeFileSync(paths.settingsFile, JSON.stringify(s, null, 2));
  return s.externalPhotoRoot;
}

function clearExternalPhotoRoot(paths) {
  const s = readSettings(paths);
  delete s.externalPhotoRoot;
  fs.mkdirSync(paths.userData, { recursive: true });
  fs.writeFileSync(paths.settingsFile, JSON.stringify(s, null, 2));
}

/* Whether the shell may auto-detect a sibling/child `udisk` as the photo root.
 * Clearing the photo directory opts out until a directory is chosen again. */
function writeAutoPhotoRoot(paths, enabled) {
  const s = readSettings(paths);
  if (enabled) delete s.autoPhotoRoot; else s.autoPhotoRoot = false;
  fs.mkdirSync(paths.userData, { recursive: true });
  fs.writeFileSync(paths.settingsFile, JSON.stringify(s, null, 2));
}

module.exports = {
  resolvePaths, readSettings, readDataRoot, writeDataRoot, clearDataRoot,
  readExternalPhotoRoot, writeExternalPhotoRoot, clearExternalPhotoRoot,
  writeAutoPhotoRoot,
};
