# Store listing

## Title

AnySub - Live Video Translator

## Summary

Live bilingual subtitles and searchable transcripts for any tab — private on-device AI that works offline after model download.

## Description

Watch videos, online courses, livestreams, podcasts, and meetings in any language with real-time bilingual subtitles and searchable transcripts — all running privately on your own device.

FEATURES
• Works on any browser tab — Generate live subtitles for videos, lectures, podcasts, livestreams, and meetings without muting playback.
• Private on-device AI — Speech recognition and translation run directly on your device with no accounts, no API keys, and no cloud servers; after first-run model and language-pack downloads, everything works offline.
• Natural, real-time captions — Automatically detects speech pauses to display clean, readable sentences as people speak.
• Floating subtitle overlay — Stays visible even in fullscreen video. Drag to move, resize from the corner, minimize, copy subtitles, or switch between Bilingual, Translated, and Original views in one click.
• Customizable appearance — Adjust display mode, font size, and background transparency to match what you're watching.
• Full-height Side Panel transcript — Open a dedicated transcript panel beside long videos, lectures, or meetings (the floating overlay automatically hides while the panel is open).
• Search, copy, and export — Search across up to 5,000 timestamped lines with highlighted matches and Filter mode, toggle elapsed or clock timestamps, copy individual lines, or export the full transcript as a .txt file.
• 39 languages supported — All languages supported by Whisper ASR and Chrome's built-in Translator API (including English, Spanish, Chinese Simplified & Traditional, Japanese, Korean, French, German, Portuguese, Italian, Russian, Vietnamese, Arabic, Hindi, Thai, Turkish, Dutch, Polish, Ukrainian, and more), plus transcription-only mode and Simplified ↔ Traditional Chinese conversion.
• Flexible speed vs. accuracy — Pick faster or more accurate speech models and view or clear downloaded models anytime in Settings.
• Keyboard shortcut — Start or stop live subtitles anytime with Alt+S (customizable in Chrome shortcut settings).

HOW TO USE
1. Open any tab playing video or audio.
2. Click the AnySub icon in your toolbar (or press Alt+S).
3. Choose the video's spoken language and your preferred subtitle language.
4. Click "Start Live Subtitles" — the first run downloads the speech and language packs to your device so everything works offline afterward.

REQUIREMENTS
• Chrome 138 or newer is required for built-in offline translation (transcription-only mode works without translation packs).

PRIVACY
AnySub does not collect or transmit any personal data, browsing history, or audio to external servers. All speech recognition and translation run locally on your device. Preferences and downloaded models stay in local browser storage, and the active session's transcript (including the tab's title and URL) is kept only in local browser session storage until cleared or the browser closes.

SUPPORT & SOURCE CODE
Free and open source. Report issues or request features at https://github.com/tomowang/anysub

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

Generate real-time local subtitles and transcripts for video and audio playing in the active browser tab.

## Permission justification

- **tabCapture**: Captures audio from the active browser tab only after the user explicitly starts live subtitles, so speech can be transcribed and translated locally without muting tab playback.
- **offscreen**: Keeps local audio processing, speech recognition, and offline translation running while the extension popup is closed.
- **activeTab**: Grants temporary access to the current tab only when the user clicks the extension icon or presses the keyboard shortcut (`Alt+S`), enabling audio capture on that tab without requesting broader browsing permissions.
- **storage**: Saves user preferences (languages, model choice, and subtitle appearance) in local storage and keeps the current session's transcript and active page metadata (title and URL) in local session storage on the user's device.
- **sidePanel**: Displays the optional full-height searchable and exportable live transcript beside the active webpage.
- **Host Permission (`<all_urls>`)**: Allows the extension to display the floating subtitle overlay on any website where the user plays video or audio, and to read the active page's title and URL for transcript headers, session tracking, and exported filenames while a session is running. No page content or browsing data is collected or transmitted off the device.

## Data usage

None
