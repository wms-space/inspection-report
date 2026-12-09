# build resources

Place platform icons here before packaging (they are intentionally not
committed as binary placeholders):

| File | Platform | Suggested source |
|---|---|---|
| `icon.png` (512×512) | Linux | a generic 512x512 PNG |
| `icon.ico` (multi-size) | Windows | generate from `icon.png` with ImageMagick / `electron-icon-builder` |
| `icon.icns` | macOS | generate from `icon.png` with `iconutil` |

`package.json` currently has no `icon=` keys so `npm run dist:*` works even
without these files; add `win.icon` / `mac.icon` / `linux.icon` once the icons
are in place.

`entitlements.mac.plist` is referenced by `package.json` `build.mac` for
hardened-runtime signing. Without Apple credentials the build is ad-hoc signed.
