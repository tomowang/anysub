# AGENTS.md

Guidance for AI coding agents working in this repository (**AnySub**).

## Project Overview

AnySub is a Chrome Extension (Manifest V3) built with **WXT**, **React 19**, and **TypeScript** that performs 100% local, real-time video speech recognition and translation:
- **Tab Audio Capture**: `browser.tabCapture.getMediaStreamId` + `Offscreen Document` + `AudioWorklet` (`16 kHz` mono Float32 PCM, 512-sample / 32ms frames)
- **Voice Activity Detection (VAD)**: Silero VAD v5 (`lib/vad.ts` via `onnxruntime-web`) for sentence-boundary chunking with soft/hard duration caps
- **Speech Recognition (ASR)**: `@huggingface/transformers` (Whisper ONNX via WebGPU with automatic Wasm fallback)
- **Translation**: Chrome Built-in `Translator` API (Chrome 138+, offline)
- **Subtitles UI**: Shadow DOM overlay injected by the content script and Chrome Side Panel transcript view

## Commands

Use `pnpm` (do not use `npm` or `yarn`):

- `pnpm install` — install dependencies and run `postinstall` (`node scripts/copy-ort.mjs && wxt prepare`)
- `pnpm dev` — start WXT dev server for Chrome MV3
- `pnpm compile` — run TypeScript typecheck (`tsc --noEmit`)
- `pnpm build` — build production extension into `.output/chrome-mv3/`
- `pnpm zip` — package extension zip
- `node scripts/copy-ort.mjs` — copy ONNX Runtime `.wasm`/`.mjs` binaries into `public/ort/`

Always run `pnpm compile && pnpm build` after making code changes to verify types and bundling.

## Architecture & Data Flow

```text
Popup (entrypoints/popup/App.tsx)
  │  1. Checks Translator.availability(); pre-warms/downloads Translator
  │     inside user click gesture if status is 'downloadable'.
  │  2. Sends START_CAPTURE_REQUEST / STOP_CAPTURE_REQUEST -> Background
  ▼
Background Service Worker (entrypoints/background.ts)
  │  • Manages Offscreen Document lifecycle & badge state
  │  • Acquires tabCapture streamId
  │  • Relays SUBTITLE_RESULT and STATUS_BANNER to active tab
  ▼
Offscreen Document (entrypoints/offscreen/main.ts)
  │  • Captures tab MediaStream via getUserMedia
  │  • Connects source -> audioCtx.destination (preserves tab audio)
  │  • Connects source -> AudioWorklet (public/pcm-processor.js) -> 16kHz 512-sample frames
  │  • Silero VAD v5 (lib/vad.ts) sentence-boundary chunking -> RMS gate -> Whisper ASR -> Chrome Translator API
  │  • Sends SUBTITLE_RESULT / OFFSCREEN_STATUS -> Background
  ▼
Content Script (entrypoints/content.ts)
  • Renders isolated Shadow DOM bilingual subtitle overlay & loading banner
```

## Directory Layout

- `wxt.config.ts` — WXT config, MV3 permissions (`tabCapture`, `offscreen`, `activeTab`, `storage`, `sidePanel`), and CSP (`'wasm-unsafe-eval'`)
- `lib/messages.ts` — Shared message protocol (`ExtensionMessage`), language list, and config types
- `lib/vad.ts` — Streaming Silero VAD v5 (`onnxruntime-web/webgpu`) sentence-boundary chunker
- `lib/models.ts` — Whisper Cache Storage inspection and deletion helpers
- `lib/transcript.ts` — Transcript session types, sanitization, search/highlight, and export formatting
- `lib/chinese.ts` — Simplified/Traditional Chinese script normalization (`opencc-js`)
- `types/chrome-ai.d.ts` — Global TypeScript declarations for Chrome's Built-in `Translator` API
- `entrypoints/background.ts` — Service worker coordinator and message relay
- `entrypoints/offscreen/` — Offscreen HTML + audio/VAD/Whisper/Translator pipeline
- `entrypoints/popup/` — React popup UI for language/model selection, pre-warm, and controls
- `entrypoints/sidepanel/` — React Chrome Side Panel searchable live transcript view
- `entrypoints/content.ts` — `<all_urls>` Shadow DOM subtitle overlay
- `public/pcm-processor.js` — Unbundled `AudioWorkletProcessor` (16kHz mono linear resampler, 512-sample frames)
- `public/ort/` — Gitignored ONNX Runtime Wasm assets copied by `scripts/copy-ort.mjs`
- `public/vad/` — Gitignored Silero VAD v5 ONNX model (`silero_vad_v5.onnx`) copied by `scripts/copy-ort.mjs`
- `scripts/copy-ort.mjs` — Copies `onnxruntime-web` Wasm/MJS files into `public/ort/` and `silero_vad_v5.onnx` into `public/vad/`

## Key Conventions & Gotchas

1. **Use WXT's `browser` global, not `chrome`**: WXT provides typed `browser.*` APIs across all entrypoints. Using untyped `chrome.*` will fail `pnpm compile`.
2. **Offscreen cannot access `browser.tabs`**: In MV3, offscreen documents only have `browser.runtime`. Always send messages to `background` and let `entrypoints/background.ts` forward them to tabs.
3. **Tag every runtime message with `target`**: `browser.runtime.sendMessage` broadcasts to all extension pages. All messages in `lib/messages.ts` include `target: 'background' | 'offscreen' | 'popup' | 'content'` and listeners must filter on `msg.target`.
4. **User activation for Chrome `Translator` API**: Calling `Translator.create()` when a language pack is `'downloadable'` requires a user gesture. Keep the initial download/pre-warm inside a click handler in `entrypoints/popup/App.tsx`; offscreen documents have no user activation.
5. **Do not mute captured tabs**: Always keep `source.connect(audioCtx.destination)` in `entrypoints/offscreen/main.ts` alongside the `AudioWorkletNode`.
6. **MV3 CSP & local Wasm paths**: Never rely on remote CDN Wasm loading. `env.backends.onnx.wasm.wasmPaths` must point to local `/ort/` assets copied by `scripts/copy-ort.mjs`. Keep `public/pcm-processor.js` in `public/` so Vite does not bundle it as an ES module incompatible with `AudioWorklet`.
7. **Strict TypeScript settings**: `.wxt/tsconfig.json` enables `strict`, `verbatimModuleSyntax` (always use `import type` for type-only imports), and `noUncheckedIndexedAccess`.
8. **Popup disables `action.onClicked`**: Because `entrypoints/popup/` exists, do not register `browser.action.onClicked` listeners in `background.ts`.

## Commit Message Convention

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<optional scope>): <short imperative summary>
```

- Common types: `feat`, `fix`, `docs`, `refactor`, `style`, `perf`, `test`, `build`, `chore`.
- Keep the subject concise, lowercase, and without a trailing period (e.g., `feat(offscreen): add RMS silence gate before Whisper ASR`).
