# Print Performer

Print Performer draws music as ASCII text and lets you play it with your hands through the webcam. Paste a song link or pick an audio file. The app splits the song into drums, bass, vocals and other parts. It also finds the beats, sections and lyrics. Each finger of your left hand fades one part in and out. Your right hand adds effects.

> Runs on macOS with Apple Silicon (M1 or later) only. Intel Macs, Windows and Linux are not supported.

## Install

1. Download `Print Performer-<version>-arm64.dmg` from the Releases page.
2. Open the `.dmg` and drag Print Performer to Applications.
3. Open Print Performer. macOS blocks it the first time, because the app is not signed by an Apple developer account.
4. Open System Settings > Privacy & Security. Scroll down and click Open Anyway next to the Print Performer message.
5. Open the app again and click Open.

On first launch, the app downloads its analysis engine. This takes about 1.6 GB of disk space and needs an internet connection. It takes under a minute on a fast connection. You can play the demo while it runs.

## Use

- Click Demo to play a built-in synth loop.
- Paste a song link and click Analyse, or click Track to pick an audio file. A 3 minute song takes about 1 to 3 minutes.
- Click Hands to turn on the camera. Curl a left-hand finger to fade its part out. Straighten it to bring the part back.
- With no camera, keys `1` to `5` switch the parts on and off, and `q w e r t` jump to a section.
- Analysed songs stay in the library under the song field.

## Disk use and removal

The engine and the analysed songs are in `~/Library/Application Support/Print Performer`. Logs are in that folder under `logs/`. To free the engine space, click Remove engine data in the footer. To remove everything, delete the app and that folder.

## Report a problem

Click Copy diagnostics in the footer and paste the text into a new GitHub issue.

## Develop

You need Node 22 or later and `uv`.

```bash
npm install
```

```bash
npm start
```

`npm start` builds the engine on first run, the same way the packaged app does. To skip that and use an existing Python environment, set `PP_PYTHON` to its interpreter.

Run the tests:

```bash
npx playwright test
```

The full first-launch test downloads the engine and analyses a YouTube link. To run it, set `PP_E2E_FULL`:

```bash
PP_E2E_FULL=1 npx playwright test test/e2e/setup.spec.js
```

Build the `.dmg`:

```bash
scripts/fetch-bin.sh
```

```bash
npm run dist
```

The design of the app is in `CONTRACT.md`. The page is in `ui/`, the Electron shell is in `electron/`, and the Python analysis engine is in `engine/`.

## Licenses

| Component | License |
|---|---|
| Demucs | MIT |
| faster-whisper and the Whisper weights | MIT |
| MediaPipe | Apache 2.0 |
| yt-dlp | Unlicense |
| ffmpeg from imageio-ffmpeg | GPL build |
| Instrument Serif, IBM Plex Mono | SIL Open Font License (files in `ui/vendor/fonts/`) |

Security status and known open items are in [SECURITY.md](SECURITY.md).
