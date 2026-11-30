# Interface contract (shell, renderer, engine)

Source of truth for the three parts. Change it only with all three sides.

## Layout

```
electron/   main.js, preload.js, jobs.js, setup.js, protocol.js   (Node, Electron 39, CommonJS)
ui/         the page (index.html + ES modules), vendor/ for MediaPipe and fonts
engine/     analyse.py, pyproject.toml, uv.lock
test/       e2e tests (Playwright _electron) and fixtures
```

## Paths

- `APP_DATA` = `app.getPath('userData')` (macOS: `~/Library/Application Support/Print Performer`). Tests override it with env `PP_APP_DATA`.
- Tracks: `APP_DATA/tracks/<id>/` (`id` = 10 lowercase hex chars).
- Env: `APP_DATA/env`, Python: `APP_DATA/python`, uv cache: `APP_DATA/uv-cache`, models: `APP_DATA/models` (`TORCH_HOME` and `HF_HOME` = `APP_DATA/models/torch` and `APP_DATA/models/hf`), yt-dlp: `APP_DATA/bin/yt-dlp`.
- Bundled: `resources/bin/uv`, `resources/bin/ffmpeg` (dev: `vendor/bin/`).
- Dev override: env `PP_PYTHON=/path/to/python` skips uv setup and uses that interpreter (for development and tests with an existing venv).

## app:// scheme

- `app://ui/<path>` serves `ui/`. The window loads `app://ui/index.html`.
- `app://tracks/<id>/<path>` serves `APP_DATA/tracks/<id>/`. Supports `Range` (206).
- `app://demo/<path>` serves the bundled demo track folder `ui/demo/` (same layout as a track folder).
- Anything outside these roots: 403.

## Engine CLI (analyse.py)

```
python analyse.py <job_dir> --url <link> | --file <path>
```

- Writes `<job_dir>/status.json` on every stage change: `{"stage","pct","msg","error","at","pid"}`. Stages in order: `download`, `separate`, `beats`, `lyrics`, `done`; or `error`.
- Writes `<job_dir>/log.txt` (tool output). yt-dlp and Demucs percent lines go here.
- Writes `<job_dir>/track.json` at the end with `"schema": 1` plus today's fields.
- Exits 0 on success, 1 on error (status `error` has the message).
- Calls `yt-dlp` and `ffmpeg` from `PATH`. Demucs device from env `PP_DEVICE` (default `mps`); on a Demucs error with `mps` it retries once with `cpu` and logs the reason. Whisper model from `WHISPER_MODEL` (default `base`).
- Exits on SIGTERM without leaving child processes (children are in its process group; the shell kills the group).

## Preload bridge: `window.bridge`

| Call | Returns | Notes |
|---|---|---|
| `analyse({url})` or `analyse({path})` | `Promise<{id} \| {error}>` | `error: "busy"` if a job runs, `"bad link"` if not http(s), `"not ready"` if engine setup is not done. If `track.json` exists already, returns `{id, cached: true}`. |
| `pathForFile(file)` | string | `webUtils.getPathForFile` for a `File` from `<input type=file>`. |
| `cancel()` | `Promise<void>` | Cancels the running job. |
| `onJob(cb)` | unsubscribe fn | `cb({id, stage, pct, msg, error})`. `pct` already folds the yt-dlp and Demucs percent (same spans as `server.py`: download 5+10, separate 15+55). Last event is `stage: "done"` or `"error"`. |
| `trackBase(id)` | string | `app://tracks/<id>/` |
| `library()` | `Promise<[{id,title,duration,bytes}]>` | Finished tracks, newest first. |
| `deleteTrack(id)` | `Promise<void>` | |
| `setupStatus()` | `Promise<{ready, running, error}>` | |
| `onSetup(cb)` | unsubscribe fn | `cb({line, pct, ready, error})` during uv setup. |
| `retrySetup()` | `Promise<void>` | |
| `removeEngineData()` | `Promise<void>` | Deletes env, python, uv cache, models, bin. Tracks stay. |
| `copyDiagnostics()` | `Promise<string>` | Copies versions + last 200 log lines to the clipboard, returns the text. |
| `onUpdate(cb)` | unsubscribe fn | `cb({version, url})` when GitHub has a newer release. |
| `openExternal(url)` | void | Only `https:` URLs. |

The renderer must not assume `window.bridge` exists in a plain browser; guard with `if (window.bridge)`.

## IPC channels (internal to electron/)

`pp:analyse`, `pp:cancel`, `pp:job` (main to renderer), `pp:library`, `pp:delete`, `pp:setup-status`, `pp:setup` (main to renderer), `pp:setup-retry`, `pp:remove-engine`, `pp:diagnostics`, `pp:update` (main to renderer), `pp:open-external`.
