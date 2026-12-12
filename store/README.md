# Store listing

## Title

AnySub - Live Video Translator

## Summary from package

Real-time local video speech recognition (Whisper) and translation (Chrome Built-in Translator API)

## Description

Features:

- 100% Local Real-Time Pipeline
  - Capture audio from any browser tab (YouTube, courses, livestreams, podcasts, or meetings) without muting playback
  - Streaming Silero VAD v5 voice activity detection segments speech at natural sentence boundaries
  - Local Whisper ONNX speech recognition runs directly in your browser on WebGPU (GPU accelerated) with automatic WebAssembly fallback
  - Offline translation powered by Chrome's Built-in Translator API (Chrome 138+), plus local OpenCC Simplified ↔ Traditional Chinese conversion and transcription-only mode
- Floating Subtitle Overlay
  - Isolated Shadow DOM overlay promoted via the Popover Top Layer API so subtitles stay visible above modals and fullscreen videos
  - Drag to reposition, resize from the corner handle, collapse/minimize, copy history, clear, or stop capture from the title bar
  - Live audio waveform indicator and quick switching between Bilingual, Translated, and Original display modes
  - Customizable display mode, font size (14px–32px), and background opacity (20%–95%)
- Chrome Side Panel Transcript
  - Optional full-height transcript panel alongside lectures, podcasts, and long meetings (automatically hides the floating overlay while open)
  - Live search across visible transcript text with inline match highlighting and Filter mode
  - Retains up to 5,000 timestamped entries per session with smart auto-scroll, unread "Jump to latest" indicator, elapsed/clock timestamp toggle, per-line copy, full copy, and .txt export
- Supported Languages & Models
  - 11 languages: English, Spanish, Chinese (Simplified & Traditional), Japanese, Korean, French, German, Portuguese, Italian, and Russian
  - English-only and multilingual Whisper models (Tiny, Base, Small) with Auto, Compact (Q4), and Full (FP32) precision presets
- Shortcuts & Cache Management
  - Toggle live subtitles anytime with Alt+S (customizable in chrome://extensions/shortcuts)
  - Inspect exact local cache sizes for downloaded Whisper models and reload or delete individual models in Settings
- Privacy First
  - No API keys, no accounts, no cloud servers — all audio capture, speech recognition, and translation run locally on your device
- Free and open source - <https://github.com/tomowang/anysub>

## Category

Productivity

## Language

English (United States)

## Store icon

![icon 128](../public/icon/128.png)

## Screenshots

![screenshot 1](./screenshot-1.png)

![screenshot 2](./screenshot-2.png)

![screenshot 3](./screenshot-3.png)

![screenshot 4](./screenshot-4.png)

![screenshot 5](./screenshot-5.png)

## Small promo tile

![small promo tile](./promo-tile-small.png)

## Marquee promo tile

![marquee promo tile](./promo-tile-marquee.png)

# Privacy

## Single purpose

Real-time local video speech recognition and subtitle translation in the browser

## Permission justification

- **tabCapture**: Required to capture the audio stream of the currently active browser tab when the user starts live subtitles, so speech can be transcribed and translated locally without muting tab playback.
- **offscreen**: Required to host the AudioWorklet PCM resampler, Silero VAD v5 voice activity detector, Whisper ONNX speech recognition engine, and Chrome Translator pipeline in a persistent offscreen document while the popup is closed.
- **activeTab**: Required to grant temporary active-tab access when the user invokes live subtitles via the popup or keyboard shortcut (`Alt+S`), allowing `tabCapture` to capture the active tab's audio and reading the active tab's title and URL for transcript session tracking and export filenames without requesting the broader `tabs` permission.
- **storage**: Required to persist user preferences (selected languages, Whisper model, precision preset, overlay appearance settings) locally in `chrome.storage.local` and to retain the active transcript session locally in `chrome.storage.session` across service worker restarts.
- **sidePanel**: Required to provide the optional full-height searchable and exportable live transcript view in Chrome's Side Panel alongside videos, lectures, and meetings.
- **Host Permission (`<all_urls>`)**: Required by the content script to render the isolated Shadow DOM floating subtitle overlay on any website where the user plays video or audio. No page content or user browsing data is collected or transmitted.

## Data usage

None
