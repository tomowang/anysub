import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    resolve: {
      // Load ONNX Runtime WASM externally from /ort/ instead of bundling
      // duplicate .wasm binaries into assets/.
      conditions: [
        'onnxruntime-web-use-extern-wasm',
        'module',
        'browser',
        'development|production',
      ],
    },
  }),
  webExt: {
    chromiumArgs: ["--user-data-dir=./.wxt/chrome-data"],
  },
  manifest: {
    name: 'AnySub - Live Video Translator',
    description:
      'Live bilingual subtitles and searchable transcripts for any tab — private on-device AI that works offline after model download.',
    permissions: ['tabCapture', 'offscreen', 'activeTab', 'storage', 'sidePanel'],
    commands: {
      'toggle-capture': {
        suggested_key: {
          default: 'Alt+S',
        },
        description: 'Start or stop live subtitles',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
