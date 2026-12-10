import type { ExtensionMessage } from '@/lib/messages';

interface SubtitleEntry {
  original: string;
  translated: string;
}

const MAX_HISTORY = 200;
const AUTO_SCROLL_THRESHOLD_PX = 40;

const OVERLAY_STYLES = `
  *, *::before, *::after {
    box-sizing: border-box;
  }

  .anysub-overlay {
    position: fixed;
    bottom: 10%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 2147483647;
    width: min(680px, 84vw);
    max-width: 90vw;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.56);
    border: 1px solid rgba(255, 255, 255, 0.14);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    color: #ffffff;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
    pointer-events: auto;
    display: none;
    flex-direction: column;
    overflow: hidden;
  }

  .anysub-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: rgba(15, 23, 42, 0.28);
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }

  .anysub-header.is-dragging {
    cursor: grabbing;
  }

  .anysub-drag-handle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 500;
    color: rgba(226, 232, 240, 0.85);
    letter-spacing: 0.02em;
  }

  .anysub-grip {
    font-size: 13px;
    line-height: 1;
    opacity: 0.7;
  }

  .anysub-copy-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    background: rgba(255, 255, 255, 0.12);
    color: #f8fafc;
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .anysub-copy-btn:hover {
    background: rgba(255, 255, 255, 0.22);
    border-color: rgba(255, 255, 255, 0.3);
  }

  .anysub-copy-btn.is-copied {
    background: rgba(16, 185, 129, 0.35);
    border-color: rgba(16, 185, 129, 0.6);
  }

  .anysub-list {
    max-height: 136px;
    overflow-y: auto;
    padding: 8px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    text-align: center;
    user-select: text;
    -webkit-user-select: text;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.28) transparent;
  }

  .anysub-list::-webkit-scrollbar {
    width: 6px;
  }

  .anysub-list::-webkit-scrollbar-track {
    background: transparent;
  }

  .anysub-list::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.28);
    border-radius: 3px;
  }

  .anysub-list::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 255, 255, 0.45);
  }

  .anysub-item {
    opacity: 0.72;
    transition: opacity 0.15s ease;
  }

  .anysub-item:last-child,
  .anysub-item:hover {
    opacity: 1;
  }

  .anysub-item + .anysub-item {
    padding-top: 8px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }

  .anysub-translated {
    font-size: 20px;
    font-weight: 600;
    line-height: 1.4;
    color: #f8fafc;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
    word-break: break-word;
  }

  .anysub-original {
    margin-top: 3px;
    font-size: 14px;
    line-height: 1.35;
    color: #e2e8f0;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
    word-break: break-word;
  }
`;

function formatEntriesForCopy(entries: SubtitleEntry[]): string {
  return entries
    .map((entry) =>
      entry.original && entry.original !== entry.translated
        ? `${entry.translated}\n${entry.original}`
        : entry.translated,
    )
    .join('\n\n');
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for pages where Clipboard API is restricted
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  }
}

export default defineContentScript({
  matches: ['<all_urls>'],
  main() {
    let boxEl: HTMLDivElement | null = null;
    let headerEl: HTMLDivElement | null = null;
    let listEl: HTMLDivElement | null = null;
    let copyBtnEl: HTMLButtonElement | null = null;
    let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
    let hasCustomPosition = false;
    const history: SubtitleEntry[] = [];

    function clampPosition(left: number, top: number) {
      if (!boxEl) return;
      const rect = boxEl.getBoundingClientRect();
      const maxLeft = Math.max(0, window.innerWidth - rect.width);
      const maxTop = Math.max(0, window.innerHeight - rect.height);
      boxEl.style.left = `${Math.min(Math.max(0, left), maxLeft)}px`;
      boxEl.style.top = `${Math.min(Math.max(0, top), maxTop)}px`;
    }

    function setupDragging(box: HTMLDivElement, header: HTMLDivElement) {
      let dragging = false;
      let activePointerId: number | null = null;
      let offsetX = 0;
      let offsetY = 0;

      header.addEventListener('pointerdown', (e: PointerEvent) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button')) return;

        e.preventDefault();
        const rect = box.getBoundingClientRect();
        box.style.left = `${rect.left}px`;
        box.style.top = `${rect.top}px`;
        box.style.bottom = 'auto';
        box.style.right = 'auto';
        box.style.transform = 'none';
        hasCustomPosition = true;

        dragging = true;
        activePointerId = e.pointerId;
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
        header.classList.add('is-dragging');
        header.setPointerCapture(e.pointerId);
      });

      header.addEventListener('pointermove', (e: PointerEvent) => {
        if (!dragging || e.pointerId !== activePointerId) return;
        clampPosition(e.clientX - offsetX, e.clientY - offsetY);
      });

      const endDrag = (e: PointerEvent) => {
        if (!dragging || e.pointerId !== activePointerId) return;
        dragging = false;
        activePointerId = null;
        header.classList.remove('is-dragging');
        if (header.hasPointerCapture(e.pointerId)) {
          header.releasePointerCapture(e.pointerId);
        }
      };

      header.addEventListener('pointerup', endDrag);
      header.addEventListener('pointercancel', endDrag);

      window.addEventListener('resize', () => {
        if (!hasCustomPosition || box.style.display === 'none') return;
        const rect = box.getBoundingClientRect();
        clampPosition(rect.left, rect.top);
      });
    }

    function setCopyButtonState(copied: boolean) {
      if (!copyBtnEl) return;
      copyBtnEl.textContent = copied ? '✓ Copied' : 'Copy';
      copyBtnEl.classList.toggle('is-copied', copied);
    }

    function ensureOverlay() {
      if (boxEl) return;

      const host = document.createElement('div');
      host.id = 'anysub-shadow-host';
      const shadow = host.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = OVERLAY_STYLES;

      boxEl = document.createElement('div');
      boxEl.className = 'anysub-overlay';

      headerEl = document.createElement('div');
      headerEl.className = 'anysub-header';
      headerEl.title = 'Drag to move';

      const dragHandle = document.createElement('div');
      dragHandle.className = 'anysub-drag-handle';

      const grip = document.createElement('span');
      grip.className = 'anysub-grip';
      grip.setAttribute('aria-hidden', 'true');
      grip.textContent = '⋮⋮';

      const title = document.createElement('span');
      title.textContent = 'AnySub';

      dragHandle.append(grip, title);

      copyBtnEl = document.createElement('button');
      copyBtnEl.type = 'button';
      copyBtnEl.className = 'anysub-copy-btn';
      copyBtnEl.setAttribute('aria-label', 'Copy subtitles');
      copyBtnEl.title = 'Copy all subtitles';
      copyBtnEl.textContent = 'Copy';
      copyBtnEl.addEventListener('click', () => {
        const text = formatEntriesForCopy(history);
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopyButtonState(true);
          if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
          copyFeedbackTimer = setTimeout(() => {
            setCopyButtonState(false);
            copyFeedbackTimer = null;
          }, 1500);
        });
      });

      headerEl.append(dragHandle, copyBtnEl);

      listEl = document.createElement('div');
      listEl.className = 'anysub-list';
      listEl.setAttribute('role', 'log');
      listEl.setAttribute('aria-live', 'polite');

      boxEl.append(headerEl, listEl);
      shadow.append(style, boxEl);
      (document.body ?? document.documentElement).appendChild(host);

      setupDragging(boxEl, headerEl);
    }

    function appendSubtitle(entry: SubtitleEntry) {
      if (!listEl) return;

      const isNearBottom =
        listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight <=
        AUTO_SCROLL_THRESHOLD_PX;

      history.push(entry);

      const itemEl = document.createElement('div');
      itemEl.className = 'anysub-item';

      const translatedEl = document.createElement('div');
      translatedEl.className = 'anysub-translated';
      translatedEl.textContent = entry.translated;
      itemEl.appendChild(translatedEl);

      if (entry.original && entry.original !== entry.translated) {
        const originalEl = document.createElement('div');
        originalEl.className = 'anysub-original';
        originalEl.textContent = entry.original;
        itemEl.appendChild(originalEl);
      }

      listEl.appendChild(itemEl);

      while (history.length > MAX_HISTORY) {
        history.shift();
        listEl.firstElementChild?.remove();
      }

      if (isNearBottom) {
        listEl.scrollTop = listEl.scrollHeight;
      }

      if (hasCustomPosition && boxEl) {
        const rect = boxEl.getBoundingClientRect();
        clampPosition(rect.left, rect.top);
      }
    }

    browser.runtime.onMessage.addListener((rawMsg: unknown) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (!msg || msg.target !== 'content') return;

      if (msg.type === 'CLEAR_SUBTITLE') {
        history.length = 0;
        if (listEl) listEl.replaceChildren();
        if (boxEl) boxEl.style.display = 'none';
        if (copyFeedbackTimer) {
          clearTimeout(copyFeedbackTimer);
          copyFeedbackTimer = null;
        }
        setCopyButtonState(false);
      } else if (msg.type === 'RENDER_SUBTITLE') {
        ensureOverlay();
        if (!boxEl || !listEl) return;

        boxEl.style.display = 'flex';
        appendSubtitle({
          original: msg.original,
          translated: msg.translated,
        });
      }
    });
  },
});
