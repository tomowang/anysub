import type { ExtensionMessage } from '@/lib/messages';

const OVERLAY_STYLES = `
  .anysub-overlay {
    position: fixed;
    bottom: 10%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 2147483647;
    max-width: 80vw;
    padding: 12px 24px;
    border-radius: 10px;
    background: rgba(15, 23, 42, 0.86);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    color: #ffffff;
    text-align: center;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    pointer-events: none;
    display: none;
  }

  .anysub-translated {
    font-size: 22px;
    font-weight: 600;
    line-height: 1.4;
    color: #f8fafc;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
  }

  .anysub-original {
    margin-top: 4px;
    font-size: 15px;
    line-height: 1.35;
    color: #cbd5e1;
  }

  .anysub-status {
    font-size: 14px;
    font-weight: 500;
    color: #fbbf24;
  }
`;

export default defineContentScript({
  matches: ['<all_urls>'],
  main() {
    let boxEl: HTMLDivElement | null = null;
    let translatedEl: HTMLDivElement | null = null;
    let originalEl: HTMLDivElement | null = null;
    let statusEl: HTMLDivElement | null = null;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    function ensureOverlay() {
      if (boxEl) return;

      const host = document.createElement('div');
      host.id = 'anysub-shadow-host';
      const shadow = host.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = OVERLAY_STYLES;

      boxEl = document.createElement('div');
      boxEl.className = 'anysub-overlay';

      statusEl = document.createElement('div');
      statusEl.className = 'anysub-status';

      translatedEl = document.createElement('div');
      translatedEl.className = 'anysub-translated';

      originalEl = document.createElement('div');
      originalEl.className = 'anysub-original';

      boxEl.append(statusEl, translatedEl, originalEl);
      shadow.append(style, boxEl);
      (document.body ?? document.documentElement).appendChild(host);
    }

    browser.runtime.onMessage.addListener((rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (!msg || msg.target !== 'content') return;

      if (msg.type === 'STATUS_BANNER') {
        ensureOverlay();
        if (!boxEl || !statusEl || !translatedEl || !originalEl) return;

        if (hideTimer) {
          clearTimeout(hideTimer);
          hideTimer = null;
        }

        if (msg.visible) {
          statusEl.textContent = msg.message;
          statusEl.style.display = 'block';
          translatedEl.style.display = 'none';
          originalEl.style.display = 'none';
          boxEl.style.display = 'block';
        } else {
          statusEl.style.display = 'none';
          if (!translatedEl.textContent) {
            boxEl.style.display = 'none';
          }
        }
      } else if (msg.type === 'RENDER_SUBTITLE') {
        ensureOverlay();
        if (!boxEl || !statusEl || !translatedEl || !originalEl) return;

        statusEl.style.display = 'none';
        translatedEl.style.display = 'block';
        translatedEl.textContent = msg.translated;

        if (msg.original && msg.original !== msg.translated) {
          originalEl.style.display = 'block';
          originalEl.textContent = msg.original;
        } else {
          originalEl.style.display = 'none';
          originalEl.textContent = '';
        }

        boxEl.style.display = 'block';

        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (boxEl) boxEl.style.display = 'none';
        }, 6000);
      }
    });
  },
});
