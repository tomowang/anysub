# AnySub

[![License](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![GitHub Release](https://img.shields.io/github/v/release/tomowang/anysub)](https://github.com/tomowang/anysub/releases)

<img src="public/icon/icon.svg" alt="AnySub" width="100" />

**100% local, real-time video speech recognition and translation Chrome Extension.**

AnySub captures audio from any browser tab, segments speech with **Silero VAD v5**, transcribes locally with **Whisper ONNX** (WebGPU with automatic WebAssembly fallback), and translates offline using **Chrome's Built-in Translator API** — no API keys, no cloud servers, and no audio ever leaves your device.

---

## Features

### Local Real-Time Pipeline
- **Tab Audio Capture** — Captures any playing video, livestream, lecture, podcast, or meeting without muting tab playback (`AudioWorklet` 16 kHz mono PCM).
- **Silero VAD v5 Chunking** — Streaming voice activity detection segments audio at natural sentence boundaries with soft/hard duration caps and an RMS silence gate.
- **Local Whisper ASR** — Runs `@huggingface/transformers` Whisper ONNX models directly in the browser on **WebGPU** (GPU accelerated) with automatic **WebAssembly (WASM)** fallback, plus a live backend indicator badge.
- **Offline Translation** — Uses Chrome's Built-in `Translator` API (Chrome 138+) for offline translation, plus local **OpenCC** Simplified ↔ Traditional Chinese conversion (`zh` ↔ `zh-Hant`) and transcription-only mode when source and target languages match.

### Floating Subtitle Overlay
- **Top Layer & Fullscreen Support** — Isolated Shadow DOM overlay promoted via the Popover Top Layer API so subtitles stay visible above modals, z-index stacking contexts, and fullscreen videos.
- **Interactive Controls** — Drag to reposition, drag bottom-right handle to resize, collapse/minimize, cycle display modes (`Bilingual` / `Translated` / `Original`), copy history, clear, jump to the Side Panel, or stop capture directly from the title bar.
- **Live Audio Waveform** — Appears automatically on audio detection with a centered real-time waveform in the overlay header.
- **Customizable Appearance** — Configure display mode, font size (`14px`–`32px`), and background opacity (`20%`–`95%`) in the popup Settings tab.

### Chrome Side Panel Transcript
- **Optional Full-Height View** — Open alongside lectures, podcasts, and long meetings from the popup **Transcript** button, the overlay title-bar icon, or Chrome's Side Panel menu. Automatically hides the floating overlay while open and restores it when closed.
- **Live Search & Filtering** — Search across visible transcript text (`/` or `Ctrl/Cmd+F`), step through matches (`Enter` / `Shift+Enter`) with inline highlighting, and toggle **Filter** mode to view matching lines only.
- **Long-Session Ready** — Retains up to 5,000 timestamped entries in `chrome.storage.session` (surviving capture stop and service worker suspension), with smart auto-scroll + floating **Jump to latest** unread indicator, elapsed/clock timestamp toggle, per-line copy, full/filtered copy, and `.txt` export.

### Shortcuts & Cache Management
- **Keyboard Shortcut** — Toggle live capture anytime with `Alt+S` (customizable at `chrome://extensions/shortcuts`) using your persisted language and model config.
- **Local Model Cache Inspector** — View exact cached sizes for downloaded Whisper models in Settings and reload or delete individual models.

---

## Requirements

- **Google Chrome 138+** (required for Chrome's Built-in `Translator` API; same-language transcription and `zh` ↔ `zh-Hant` conversion work without the Translator API).
- **WebGPU** (recommended for fast Whisper inference; automatically falls back to multi-threaded ONNX WASM on CPU).

---

## Usage

1. Open a tab playing video or audio (YouTube, courses, podcasts, Google Meet, etc.).
2. Click the **AnySub** extension icon:
   - Choose the **Video Audio Language**, **Subtitle Translation Language**, **Whisper Model**, and **Model Precision**.
   - Click **Start Live Subtitles** (or press `Alt+S` directly on any tab).
   - On first use of a language pair or Whisper model, Chrome downloads the offline Translator language pack and/or Whisper ONNX weights locally and caches them for future offline use.
3. Click **Transcript** in the popup (or the side-panel icon in the overlay title bar) to switch to the full-height searchable **Chrome Side Panel** transcript.

---

## Supported Languages & Models

### Languages (39)
Arabic (`ar`), Bengali (`bn`), Bulgarian (`bg`), Chinese Simplified (`zh`), Chinese Traditional (`zh-Hant`), Croatian (`hr`), Czech (`cs`), Danish (`da`), Dutch (`nl`), English (`en`), Finnish (`fi`), French (`fr`), German (`de`), Greek (`el`), Hebrew (`he`), Hindi (`hi`), Hungarian (`hu`), Indonesian (`id`), Italian (`it`), Japanese (`ja`), Kannada (`kn`), Korean (`ko`), Lithuanian (`lt`), Marathi (`mr`), Norwegian (`no`), Polish (`pl`), Portuguese (`pt`), Romanian (`ro`), Russian (`ru`), Slovak (`sk`), Slovenian (`sl`), Spanish (`es`), Swedish (`sv`), Tamil (`ta`), Telugu (`te`), Thai (`th`), Turkish (`tr`), Ukrainian (`uk`), Vietnamese (`vi`).

### Whisper Models (ONNX)
- **English-only** (available when audio language is English): `whisper-tiny.en`, `whisper-base.en`, `whisper-small.en`
- **Multilingual**: `whisper-tiny`, `whisper-base`, `whisper-small`

### Precision Presets
- **Auto** *(recommended)*: FP32 encoder + Q4 decoder on WebGPU; Q8 on WASM
- **Compact**: 4-bit quantized (`q4`) for smallest download and memory footprint
- **Full (FP32)**: Full 32-bit precision for highest accuracy

---

## Architecture

```text
Popup (entrypoints/popup/)
  │  Checks Translator.availability(), pre-warms language pack inside user gesture,
  │  persists capture & overlay settings, and opens the optional Side Panel.
  ▼
Background Service Worker (entrypoints/background.ts)
  │  • Manages Offscreen Document lifecycle, tabCapture streamId, & Alt+S shortcut
  │  • Persists transcript session (browser.storage.session) & relays subtitles/audio
  │  • Suppresses floating overlay while the Side Panel is open
  ▼
Offscreen Document (entrypoints/offscreen/)
  │  • Captures tab MediaStream & preserves audio playback (source → destination)
  │  • AudioWorklet (public/pcm-processor.js) → 16 kHz mono 512-sample PCM frames
  │  • Silero VAD v5 (lib/vad.ts) → RMS gate → Whisper ONNX → Chrome Translator / OpenCC
  ▼
Content Script (entrypoints/content.ts) & Side Panel (entrypoints/sidepanel/)
  • Shadow DOM floating subtitle overlay (Top Layer popover)
  • Full-height searchable, filterable, exportable transcript panel
```

### Project Structure

```text
entrypoints/
  background.ts          # Service worker coordinator, tabCapture, transcript session store
  content.ts             # Shadow DOM floating subtitle overlay & Top Layer fullscreen support
  offscreen/             # Offscreen document running AudioWorklet, Silero VAD, Whisper, Translator
  popup/                 # React popup UI (Translate & Settings tabs)
  sidepanel/             # React full-height searchable transcript Side Panel
lib/
  messages.ts            # Typed extension message protocol, languages, and config types
  transcript.ts          # Transcript session types, search/highlighting, and export helpers
  vad.ts                 # Streaming Silero VAD v5 sentence-boundary chunker
  models.ts              # Transformers.js Cache Storage inspector & cleanup helpers
  chinese.ts             # Local OpenCC Simplified/Traditional Chinese conversion
public/
  pcm-processor.js       # Unbundled AudioWorkletProcessor (16 kHz mono resampler)
  ort/                   # Local ONNX Runtime WASM/MJS binaries (copied by copy-ort.mjs)
  vad/                   # Local Silero VAD v5 ONNX model (copied by copy-ort.mjs)
scripts/
  copy-ort.mjs           # Postinstall asset copier for ONNX Runtime & Silero VAD
wxt.config.ts            # WXT & Manifest V3 configuration
```

---

## Tech Stack

- **Extension Framework**: [WXT](https://wxt.dev/) (Manifest V3)
- **UI**: React 19 + TypeScript
- **Speech Recognition**: [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + `onnxruntime-web`
- **Voice Activity Detection**: Silero VAD v5 (`@ricky0123/vad-web`)
- **Translation**: Chrome Built-in `Translator` API + [`opencc-js`](https://github.com/nk2028/opencc-js)

---

## Development

Requires **Node.js** and **pnpm**. Run `pnpm install` first (which automatically runs `postinstall` to copy the ONNX Runtime `.wasm`/`.mjs` binaries into `public/ort/` and the Silero VAD v5 model into `public/vad/`).

| Command | Description |
| --- | --- |
| `pnpm dev` | Start WXT dev server for Chrome MV3 |
| `pnpm compile` | Run TypeScript typecheck (`tsc --noEmit`) |
| `pnpm build` | Build production extension into `.output/chrome-mv3/` |
| `pnpm zip` | Package extension into a distributable `.zip` |
| `pnpm changelog` | Generate `CHANGELOG.md` via `git-cliff` |
| `node scripts/copy-ort.mjs` | Re-copy ONNX Runtime WASM & Silero VAD assets into `public/` |

---

## License

[MIT](./LICENSE) © 2026 Tomo Wang
