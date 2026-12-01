# Security

## Report a vulnerability

Open a GitHub issue with the title prefix `[security]`. Do not include exploit code in a public issue. If the details are sensitive, ask for a private contact in the issue.

## Audit status

A full source audit ran on 2026-12-01 at commit `749aa75` with the `security-audit` skill. It found no confirmed vulnerabilities. The audit read the source only. It did not run the app.

## Known open items

The audit did not confirm or rule out two leads from source. Both need another program that already runs on the same Mac as the same user. Neither is reachable from the internet.

### 1. Electron fuses at defaults, no hardened runtime

The app is ad-hoc signed without the hardened runtime, and the Electron fuses are at their default values. With these defaults, a local program can start the app binary as plain Node (`ELECTRON_RUN_AS_NODE`). It can also start it with a debugger flag. In both cases it runs its own code. macOS can then give that code the camera permission that the user gave Print Performer.

To fix:

1. In `package.json`, add an electron-builder `electronFuses` block. Set `runAsNode`, `enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments` to `false`, and `onlyLoadAppFromAsar` to `true`.
2. In the `afterPack` hook (`scripts/adhoc-sign.js`), sign with `--options runtime` and an entitlements file that has only `com.apple.security.device.camera`.
3. Add a test that starts the packaged binary with `ELECTRON_RUN_AS_NODE=1` and makes sure that it does not run as Node.

### 2. Helper programs run without a check

The app runs `yt-dlp`, `ffmpeg` and Python from `~/Library/Application Support/Print Performer` (`electron/setup.js`, `electron/jobs.js`). It does not make sure that these files are the ones it installed. A local program that replaces one of them runs with the app's permissions.

To fix:

1. Pin the `yt-dlp_macos` release and compare its SHA-256 after the download, before `chmod`.
2. Record the SHA-256 of `bin/yt-dlp` and `bin/ffmpeg` in `engine.json` after setup. Compare both before each job, and run setup again on a mismatch.
3. After `yt-dlp -U`, record the new hash.

## Other hardening (not vulnerabilities)

- Remove `app:` from `script-src` in the CSP in `ui/index.html`, and keep `'self'` only.
- Call `app.requestSingleInstanceLock()` in `electron/main.js`, so that two copies cannot run jobs in the same data folder.

After these changes, run the `security-audit` skill again on the new commit.
