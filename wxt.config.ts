import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module'],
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
    default_locale: 'en',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    permissions: ['tabCapture', 'offscreen', 'activeTab', 'storage', 'sidePanel'],
    commands: {
      'toggle-capture': {
        suggested_key: {
          default: 'Alt+S',
        },
        description: '__MSG_toggleCaptureDescription__',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
