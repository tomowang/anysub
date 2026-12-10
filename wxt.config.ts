import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  webExt: {
    chromiumArgs: ["--user-data-dir=./.wxt/chrome-data"],
  },
  manifest: {
    name: 'AnySub - Live Video Translator',
    description:
      'Real-time local video speech recognition (Whisper) and translation (Chrome Built-in Translator API)',
    permissions: ['tabCapture', 'offscreen', 'activeTab', 'scripting', 'storage'],
    commands: {
      'toggle-overlay': {
        suggested_key: {
          default: 'Alt+S',
        },
        description: 'Show or hide the subtitle overlay',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
