import { i18n, initI18n, subscribeI18n } from '@/lib/i18n';
import {
  DEFAULT_OVERLAY_SETTINGS,
  type ExtensionMessage,
  type OverlaySettings,
  type SubtitleDisplayMode,
} from '@/lib/messages';

interface SubtitleEntry {
  original: string;
  translated: string;
}

const MAX_HISTORY = 200;
const AUTO_SCROLL_THRESHOLD_PX = 40;
const WAVE_BAR_COUNT = 16;
const WAVE_MIN_HEIGHT_PX = 2;
const WAVE_MAX_HEIGHT_PX = 16;
const WAVE_DECAY_INTERVAL_MS = 80;
const MIN_OVERLAY_WIDTH_PX = 380;
const MIN_LIST_HEIGHT_PX = 64;

const DISPLAY_MODE_CYCLE: SubtitleDisplayMode[] = [
  'bilingual',
  'translated',
  'original',
];

function getDisplayModeBadge(mode: SubtitleDisplayMode): {
  label: string;
  title: string;
} {
  if (mode === 'translated') {
    return {
      label: i18n.t('overlay.modeBadge.translatedLabel'),
      title: i18n.t('overlay.modeBadge.translatedTitle'),
    };
  }
  if (mode === 'original') {
    return {
      label: i18n.t('overlay.modeBadge.originalLabel'),
      title: i18n.t('overlay.modeBadge.originalTitle'),
    };
  }
  return {
    label: i18n.t('overlay.modeBadge.bilingualLabel'),
    title: i18n.t('overlay.modeBadge.bilingualTitle'),
  };
}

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
    min-width: ${MIN_OVERLAY_WIDTH_PX}px;
    border-radius: 12px;
    background: rgba(15, 23, 42, var(--anysub-bg-opacity, 0.56));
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

  .anysub-overlay.is-minimized .anysub-list,
  .anysub-overlay.is-minimized .anysub-resize-handle {
    display: none;
  }

  .anysub-overlay.is-minimized .anysub-header {
    border-bottom: none;
  }

  .anysub-header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 8px;
    padding: 6px 10px 6px 12px;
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
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    color: rgba(226, 232, 240, 0.85);
    letter-spacing: 0.02em;
    white-space: nowrap;
  }

  .anysub-grip {
    display: inline-flex;
    align-items: center;
    width: 10px;
    height: 14px;
    flex-shrink: 0;
    opacity: 0.55;
    transition: opacity 0.15s ease;
  }

  .anysub-header:hover .anysub-grip {
    opacity: 0.9;
  }

  .anysub-collapse-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: rgba(226, 232, 240, 0.8);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .anysub-collapse-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
  }

  .anysub-chevron {
    width: 12px;
    height: 12px;
    transition: transform 0.15s ease;
  }

  .anysub-overlay.is-minimized .anysub-chevron {
    transform: rotate(-90deg);
  }

  .anysub-wave {
    justify-self: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 2.5px;
    height: 18px;
    pointer-events: none;
    overflow: hidden;
  }

  .anysub-wave-bar {
    width: 2.5px;
    height: 2px;
    border-radius: 999px;
    background: rgba(226, 232, 240, 0.32);
    transition: height 80ms ease-out, background-color 140ms ease;
  }

  .anysub-wave-bar.is-active {
    background: rgba(56, 189, 248, 0.92);
  }

  .anysub-placeholder {
    font-size: 14px;
    line-height: 1.4;
    color: rgba(226, 232, 240, 0.7);
    font-style: italic;
  }

  .anysub-actions {
    justify-self: end;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .anysub-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 22px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.1);
    color: #f8fafc;
    font-family: inherit;
    font-size: 11px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }

  .anysub-btn:hover {
    background: rgba(255, 255, 255, 0.22);
    border-color: rgba(255, 255, 255, 0.3);
  }

  .anysub-btn.is-copied {
    background: rgba(16, 185, 129, 0.35);
    border-color: rgba(16, 185, 129, 0.6);
  }

  .anysub-btn-mode {
    min-width: 34px;
    color: #7dd3fc;
    border-color: rgba(56, 189, 248, 0.35);
    background: rgba(56, 189, 248, 0.14);
  }

  .anysub-btn-mode:hover {
    background: rgba(56, 189, 248, 0.26);
    border-color: rgba(56, 189, 248, 0.55);
  }

  .anysub-btn-icon {
    width: 24px;
    padding: 0;
  }

  .anysub-btn-icon svg {
    width: 13px;
    height: 13px;
  }

  .anysub-divider {
    width: 1px;
    height: 14px;
    margin: 0 2px;
    background: rgba(255, 255, 255, 0.16);
    flex-shrink: 0;
  }

  .anysub-btn-danger {
    color: #fecaca;
    border-color: rgba(239, 68, 68, 0.4);
    background: rgba(239, 68, 68, 0.2);
  }

  .anysub-btn-danger:hover {
    background: rgba(239, 68, 68, 0.42);
    border-color: rgba(239, 68, 68, 0.68);
    color: #ffffff;
  }

  .anysub-list {
    max-height: 136px;
    min-height: ${MIN_LIST_HEIGHT_PX}px;
    overflow-y: auto;
    scrollbar-gutter: stable both-edges;
    padding: 8px 14px 12px;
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
    font-size: var(--anysub-font-size, 20px);
    font-weight: 600;
    line-height: 1.4;
    color: #f8fafc;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
    word-break: break-word;
  }

  .anysub-original {
    margin-top: 3px;
    font-size: calc(var(--anysub-font-size, 20px) * 0.72);
    line-height: 1.35;
    color: #e2e8f0;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
    word-break: break-word;
  }

  .anysub-overlay[data-mode="translated"] .anysub-original {
    display: none;
  }

  .anysub-overlay[data-mode="original"] .anysub-translated:not(.is-same-lang) {
    display: none;
  }

  .anysub-overlay[data-mode="original"] .anysub-original {
    margin-top: 0;
    font-size: var(--anysub-font-size, 20px);
    font-weight: 600;
    line-height: 1.4;
    color: #f8fafc;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
  }

  .anysub-resize-handle {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
    touch-action: none;
    opacity: 0.55;
    transition: opacity 0.15s ease;
  }

  .anysub-resize-handle:hover,
  .anysub-resize-handle.is-resizing {
    opacity: 1;
  }

  .anysub-resize-handle::after {
    content: '';
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 8px;
    height: 8px;
    background: linear-gradient(
      135deg,
      transparent 0 42%,
      rgba(226, 232, 240, 0.75) 42% 54%,
      transparent 54% 72%,
      rgba(226, 232, 240, 0.75) 72% 84%,
      transparent 84%
    );
  }
`;

function formatEntriesForCopy(
  entries: SubtitleEntry[],
  mode: SubtitleDisplayMode,
): string {
  return entries
    .map((entry) => {
      if (mode === 'translated') return entry.translated;
      if (mode === 'original') return entry.original || entry.translated;
      return entry.original && entry.original !== entry.translated
        ? `${entry.translated}\n${entry.original}`
        : entry.translated;
    })
    .join('\n\n');
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for pages where Clipboard API is restricted
    if (!document.body) return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      textarea.remove();
    }
  }
}

const HOST_RESET_CSS =
  'position: fixed !important; inset: 0 !important; width: 0 !important; height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important; pointer-events: none !important; z-index: 2147483647 !important;';

const NON_CONTAINER_FULLSCREEN_TAGS = new Set([
  'VIDEO',
  'AUDIO',
  'IFRAME',
  'CANVAS',
  'EMBED',
  'OBJECT',
  'IMG',
]);

function getFullscreenElement(): Element | null {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
  };
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function canReparentInto(el: Element): boolean {
  if (NON_CONTAINER_FULLSCREEN_TAGS.has(el.tagName)) return false;
  if (el.shadowRoot) return false;
  return true;
}

export default defineContentScript({
  matches: ['<all_urls>'],
  main(ctx) {
    let hostEl: HTMLDivElement | null = null;
    let boxEl: HTMLDivElement | null = null;
    let headerEl: HTMLDivElement | null = null;
    let listEl: HTMLDivElement | null = null;
    let placeholderEl: HTMLDivElement | null = null;
    let modeBtnEl: HTMLButtonElement | null = null;
    let copyBtnEl: HTMLButtonElement | null = null;
    let clearBtnEl: HTMLButtonElement | null = null;
    let panelBtnEl: HTMLButtonElement | null = null;
    let stopBtnEl: HTMLButtonElement | null = null;
    let minimizeBtnEl: HTMLButtonElement | null = null;
    let resizeHandleEl: HTMLDivElement | null = null;
    let isCopySuccess = false;
    let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
    let waveBars: HTMLSpanElement[] = [];
    const waveSamples: number[] = new Array<number>(WAVE_BAR_COUNT).fill(0);
    let waveIdleTimeout: ReturnType<typeof setTimeout> | null = null;
    let waveDecayInterval: ReturnType<typeof setInterval> | null = null;
    let hasCustomPosition = false;
    let hasCustomSize = false;
    let isMinimized = false;
    let isSuppressed = false;
    let hasActiveSession = false;
    let titleObserver: MutationObserver | null = null;
    let lastReportedTitle = '';
    let currentSettings: OverlaySettings = { ...DEFAULT_OVERLAY_SETTINGS };
    const history: SubtitleEntry[] = [];

    function stopTitleObserver() {
      if (titleObserver) {
        titleObserver.disconnect();
        titleObserver = null;
      }
    }

    function startTitleObserver() {
      if (titleObserver) return;
      lastReportedTitle = document.title;

      const reportIfChanged = () => {
        if (!hasActiveSession) return;
        const nextTitle = document.title;
        if (!nextTitle || nextTitle === lastReportedTitle) return;
        lastReportedTitle = nextTitle;
        const msg: ExtensionMessage = {
          target: 'background',
          type: 'PAGE_META_UPDATE',
          title: nextTitle,
          url: location.href,
        };
        browser.runtime.sendMessage(msg).catch(() => {});
      };

      const target = document.querySelector('title') ?? document.head;
      if (!target) return;
      titleObserver = new MutationObserver(reportIfChanged);
      titleObserver.observe(target, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }

    function isOverlayVisible(): boolean {
      return Boolean(boxEl && boxEl.style.display === 'flex');
    }

    function setOverlaySuppressed(suppressed: boolean) {
      isSuppressed = suppressed;
      if (suppressed) {
        resetWave();
        if (boxEl && isOverlayVisible()) {
          boxEl.style.display = 'none';
          syncOverlayLayer();
        }
        return;
      }
      if (hasActiveSession) {
        ensureOverlay();
        showOverlay();
        showPlaceholderIfEmpty();
      }
    }

    function renderWave() {
      for (let i = 0; i < waveBars.length; i++) {
        const bar = waveBars[i];
        const sample = waveSamples[i] ?? 0;
        if (!bar) continue;
        const height =
          WAVE_MIN_HEIGHT_PX +
          Math.round(sample * (WAVE_MAX_HEIGHT_PX - WAVE_MIN_HEIGHT_PX));
        bar.style.height = `${height}px`;
        bar.classList.toggle('is-active', sample > 0.02);
      }
    }

    function stopWaveTimers() {
      if (waveIdleTimeout) {
        clearTimeout(waveIdleTimeout);
        waveIdleTimeout = null;
      }
      if (waveDecayInterval) {
        clearInterval(waveDecayInterval);
        waveDecayInterval = null;
      }
    }

    function pushWaveSample(level: number) {
      const clamped = Math.min(1, Math.max(0, level));
      waveSamples.shift();
      waveSamples.push(clamped);
      renderWave();
    }

    function startWaveDecay() {
      if (waveDecayInterval) return;
      waveDecayInterval = setInterval(() => {
        pushWaveSample(0);
        if (waveSamples.every((s) => s === 0)) {
          stopWaveTimers();
        }
      }, WAVE_DECAY_INTERVAL_MS);
    }

    function resetWave() {
      stopWaveTimers();
      waveSamples.fill(0);
      renderWave();
    }

    function clampPosition(left: number, top: number) {
      if (!boxEl) return;
      const rect = boxEl.getBoundingClientRect();
      const maxLeft = Math.max(0, window.innerWidth - rect.width);
      const maxTop = Math.max(0, window.innerHeight - rect.height);
      boxEl.style.left = `${Math.min(Math.max(0, left), maxLeft)}px`;
      boxEl.style.top = `${Math.min(Math.max(0, top), maxTop)}px`;
    }

    function clampBounds() {
      if (!boxEl || !isOverlayVisible()) return;
      if (hasCustomSize && listEl) {
        const rect = boxEl.getBoundingClientRect();
        const maxWidth = Math.max(MIN_OVERLAY_WIDTH_PX, window.innerWidth - 16);
        if (rect.width > maxWidth) {
          boxEl.style.width = `${maxWidth}px`;
        }
        const headerHeight = headerEl?.getBoundingClientRect().height ?? 34;
        const maxListHeight = Math.max(
          MIN_LIST_HEIGHT_PX,
          window.innerHeight - headerHeight - 16,
        );
        const currentListHeight = listEl.getBoundingClientRect().height;
        if (currentListHeight > maxListHeight) {
          listEl.style.height = `${maxListHeight}px`;
          listEl.style.maxHeight = `${maxListHeight}px`;
        }
      }
      if (hasCustomPosition) {
        const rect = boxEl.getBoundingClientRect();
        clampPosition(rect.left, rect.top);
      }
    }

    function applyOverlaySettings(settings: OverlaySettings) {
      currentSettings = settings;
      if (boxEl) {
        boxEl.dataset.mode = settings.displayMode;
        boxEl.style.setProperty('--anysub-font-size', `${settings.fontSize}px`);
        boxEl.style.setProperty('--anysub-bg-opacity', String(settings.opacity));
      }
      if (modeBtnEl) {
        const badge = getDisplayModeBadge(settings.displayMode);
        modeBtnEl.textContent = badge.label;
        modeBtnEl.title = badge.title;
        modeBtnEl.setAttribute('aria-label', badge.title);
      }
    }

    function setMinimized(minimized: boolean) {
      isMinimized = minimized;
      if (boxEl) {
        boxEl.classList.toggle('is-minimized', minimized);
      }
      if (minimizeBtnEl) {
        const label = minimized
          ? i18n.t('overlay.expandSubtitles')
          : i18n.t('overlay.minimizeSubtitles');
        minimizeBtnEl.title = label;
        minimizeBtnEl.setAttribute('aria-label', label);
        minimizeBtnEl.setAttribute('aria-expanded', String(!minimized));
      }
      if (!minimized) {
        clampBounds();
      }
    }

    function lockBoxPosition(box: HTMLDivElement) {
      const rect = box.getBoundingClientRect();
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.bottom = 'auto';
      box.style.right = 'auto';
      box.style.transform = 'none';
      hasCustomPosition = true;
      return rect;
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
        const rect = lockBoxPosition(box);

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

      ctx.addEventListener(window, 'resize', clampBounds);
    }

    function setupResizing(
      box: HTMLDivElement,
      list: HTMLDivElement,
      handle: HTMLDivElement,
    ) {
      let resizing = false;
      let activePointerId: number | null = null;
      let startX = 0;
      let startY = 0;
      let startWidth = 0;
      let startListHeight = 0;
      let boxLeft = 0;
      let boxTop = 0;
      let headerHeight = 34;

      handle.addEventListener('pointerdown', (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const boxRect = lockBoxPosition(box);
        boxLeft = boxRect.left;
        boxTop = boxRect.top;
        headerHeight = headerEl?.getBoundingClientRect().height ?? 34;
        startX = e.clientX;
        startY = e.clientY;
        startWidth = boxRect.width;
        startListHeight = list.getBoundingClientRect().height;

        resizing = true;
        hasCustomSize = true;
        activePointerId = e.pointerId;
        handle.classList.add('is-resizing');
        handle.setPointerCapture(e.pointerId);
      });

      handle.addEventListener('pointermove', (e: PointerEvent) => {
        if (!resizing || e.pointerId !== activePointerId) return;
        const maxWidth = Math.max(
          MIN_OVERLAY_WIDTH_PX,
          window.innerWidth - boxLeft - 8,
        );
        const maxListHeight = Math.max(
          MIN_LIST_HEIGHT_PX,
          window.innerHeight - boxTop - headerHeight - 8,
        );

        const nextWidth = Math.min(
          maxWidth,
          Math.max(MIN_OVERLAY_WIDTH_PX, startWidth + (e.clientX - startX)),
        );
        const nextListHeight = Math.min(
          maxListHeight,
          Math.max(MIN_LIST_HEIGHT_PX, startListHeight + (e.clientY - startY)),
        );

        box.style.width = `${Math.round(nextWidth)}px`;
        box.style.maxWidth = 'none';
        list.style.height = `${Math.round(nextListHeight)}px`;
        list.style.maxHeight = `${Math.round(nextListHeight)}px`;
      });

      const endResize = (e: PointerEvent) => {
        if (!resizing || e.pointerId !== activePointerId) return;
        resizing = false;
        activePointerId = null;
        handle.classList.remove('is-resizing');
        if (handle.hasPointerCapture(e.pointerId)) {
          handle.releasePointerCapture(e.pointerId);
        }
      };

      handle.addEventListener('pointerup', endResize);
      handle.addEventListener('pointercancel', endResize);
    }

    function setCopyButtonState(copied: boolean) {
      isCopySuccess = copied;
      if (!copyBtnEl) return;
      copyBtnEl.textContent = copied
        ? i18n.t('overlay.copied')
        : i18n.t('common.actions.copy');
      copyBtnEl.classList.toggle('is-copied', copied);
    }

    function applyOverlayLocale() {
      if (headerEl) {
        headerEl.title = i18n.t('overlay.dragToMove');
      }
      if (modeBtnEl) {
        const badge = getDisplayModeBadge(currentSettings.displayMode);
        modeBtnEl.textContent = badge.label;
        modeBtnEl.title = badge.title;
        modeBtnEl.setAttribute('aria-label', badge.title);
      }
      if (minimizeBtnEl) {
        const label = isMinimized
          ? i18n.t('overlay.expandSubtitles')
          : i18n.t('overlay.minimizeSubtitles');
        minimizeBtnEl.title = label;
        minimizeBtnEl.setAttribute('aria-label', label);
      }
      if (copyBtnEl) {
        copyBtnEl.setAttribute('aria-label', i18n.t('overlay.copyAria'));
        copyBtnEl.title = i18n.t('overlay.copyTitle');
        copyBtnEl.textContent = isCopySuccess
          ? i18n.t('overlay.copied')
          : i18n.t('common.actions.copy');
      }
      if (clearBtnEl) {
        clearBtnEl.setAttribute('aria-label', i18n.t('overlay.clearAria'));
        clearBtnEl.title = i18n.t('overlay.clearTitle');
        clearBtnEl.textContent = i18n.t('common.actions.clear');
      }
      if (panelBtnEl) {
        panelBtnEl.setAttribute('aria-label', i18n.t('overlay.openSidePanel'));
        panelBtnEl.title = i18n.t('overlay.openSidePanel');
      }
      if (stopBtnEl) {
        stopBtnEl.setAttribute('aria-label', i18n.t('overlay.stopSubtitles'));
        stopBtnEl.title = i18n.t('overlay.stopSubtitles');
        stopBtnEl.textContent = i18n.t('common.actions.stop');
      }
      if (placeholderEl) {
        placeholderEl.textContent = i18n.t('overlay.listening');
      }
      if (resizeHandleEl) {
        resizeHandleEl.title = i18n.t('overlay.dragToResize');
      }
    }

    function getDefaultMountRoot(): Element | null {
      return document.documentElement ?? document.body;
    }

    function mountHost(target: Element) {
      if (!hostEl) return;
      if (hostEl.parentElement === target && target.lastElementChild === hostEl) {
        return;
      }
      const savedScrollTop = listEl?.scrollTop ?? 0;
      target.appendChild(hostEl);
      if (listEl) {
        listEl.scrollTop = savedScrollTop;
      }
    }

    function dismissTopLayer() {
      if (!hostEl) return;
      if (typeof hostEl.hidePopover === 'function') {
        try {
          if (hostEl.matches(':popover-open')) {
            hostEl.hidePopover();
          }
        } catch {
          // Ignore if popover was already closed or disconnected
        }
      }
      if (hostEl.hasAttribute('popover')) {
        hostEl.removeAttribute('popover');
      }
    }

    function promoteToTopLayer(forceRepromote = false): boolean {
      if (!hostEl || typeof hostEl.showPopover !== 'function') return false;
      const defaultRoot = getDefaultMountRoot();
      if (!defaultRoot) return false;
      mountHost(defaultRoot);
      if (!hostEl.isConnected) return false;
      const savedScrollTop = listEl?.scrollTop ?? 0;
      try {
        if (hostEl.getAttribute('popover') !== 'manual') {
          hostEl.setAttribute('popover', 'manual');
        }
        const isOpen = hostEl.matches(':popover-open');
        if (isOpen && !forceRepromote) {
          return true;
        }
        if (isOpen) {
          hostEl.hidePopover();
        }
        hostEl.showPopover();
        if (listEl) {
          listEl.scrollTop = savedScrollTop;
        }
        return true;
      } catch {
        dismissTopLayer();
        return false;
      }
    }

    function syncOverlayLayer(forceRepromote = false) {
      if (!hostEl || !boxEl) return;

      const defaultRoot = getDefaultMountRoot();
      const isVisible = isOverlayVisible();
      const fsEl = getFullscreenElement();

      if (isVisible) {
        // Always promote via Top Layer Popover API while visible so the overlay
        // renders above all page z-index stacking contexts, modals, and
        // fullscreen elements (<video>, <iframe>, Shadow DOM players, <div>).
        const promoted = promoteToTopLayer(forceRepromote);
        if (!promoted) {
          if (fsEl && canReparentInto(fsEl)) {
            mountHost(fsEl);
          } else if (defaultRoot) {
            mountHost(defaultRoot);
          }
        }
      } else {
        dismissTopLayer();
        if (defaultRoot) {
          mountHost(defaultRoot);
        }
      }

      if ((hasCustomPosition || hasCustomSize) && isVisible) {
        requestAnimationFrame(clampBounds);
      }
    }

    function showOverlay() {
      if (!boxEl) return;
      const wasHidden = !isOverlayVisible();
      if (wasHidden) {
        boxEl.style.display = 'flex';
        syncOverlayLayer(true);
        if (listEl) {
          listEl.scrollTop = listEl.scrollHeight;
        }
      }
    }

    function ensureOverlay() {
      if (boxEl) return;

      const host = document.createElement('div');
      host.id = 'anysub-shadow-host';
      host.style.cssText = HOST_RESET_CSS;
      hostEl = host;
      const shadow = host.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = OVERLAY_STYLES;

      boxEl = document.createElement('div');
      boxEl.className = 'anysub-overlay';

      headerEl = document.createElement('div');
      headerEl.className = 'anysub-header';
      headerEl.title = i18n.t('overlay.dragToMove');

      const dragHandle = document.createElement('div');
      dragHandle.className = 'anysub-drag-handle';

      const svgNs = 'http://www.w3.org/2000/svg';
      const grip = document.createElementNS(svgNs, 'svg');
      grip.setAttribute('class', 'anysub-grip');
      grip.setAttribute('viewBox', '0 0 10 14');
      grip.setAttribute('fill', 'currentColor');
      grip.setAttribute('aria-hidden', 'true');
      for (const cy of [3, 7, 11]) {
        for (const cx of [3, 7]) {
          const dot = document.createElementNS(svgNs, 'circle');
          dot.setAttribute('cx', String(cx));
          dot.setAttribute('cy', String(cy));
          dot.setAttribute('r', '1.15');
          grip.appendChild(dot);
        }
      }

      minimizeBtnEl = document.createElement('button');
      minimizeBtnEl.type = 'button';
      minimizeBtnEl.className = 'anysub-collapse-btn';
      const chevron = document.createElementNS(svgNs, 'svg');
      chevron.setAttribute('class', 'anysub-chevron');
      chevron.setAttribute('viewBox', '0 0 12 12');
      chevron.setAttribute('fill', 'none');
      chevron.setAttribute('stroke', 'currentColor');
      chevron.setAttribute('stroke-width', '1.75');
      chevron.setAttribute('stroke-linecap', 'round');
      chevron.setAttribute('stroke-linejoin', 'round');
      chevron.setAttribute('aria-hidden', 'true');
      const chevronPath = document.createElementNS(svgNs, 'path');
      chevronPath.setAttribute('d', 'M3 4.5 6 7.5 9 4.5');
      chevron.appendChild(chevronPath);
      minimizeBtnEl.appendChild(chevron);
      minimizeBtnEl.addEventListener('click', () => {
        setMinimized(!isMinimized);
      });

      const title = document.createElement('span');
      title.textContent = 'AnySub';

      dragHandle.append(grip, minimizeBtnEl, title);

      const waveEl = document.createElement('div');
      waveEl.className = 'anysub-wave';
      waveEl.setAttribute('aria-hidden', 'true');
      waveBars = [];
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const bar = document.createElement('span');
        bar.className = 'anysub-wave-bar';
        waveBars.push(bar);
        waveEl.appendChild(bar);
      }

      const actionsEl = document.createElement('div');
      actionsEl.className = 'anysub-actions';

      modeBtnEl = document.createElement('button');
      modeBtnEl.type = 'button';
      modeBtnEl.className = 'anysub-btn anysub-btn-mode';
      modeBtnEl.addEventListener('click', () => {
        const idx = DISPLAY_MODE_CYCLE.indexOf(currentSettings.displayMode);
        const nextMode =
          DISPLAY_MODE_CYCLE[(idx + 1) % DISPLAY_MODE_CYCLE.length] ??
          'bilingual';
        const nextSettings: OverlaySettings = {
          ...currentSettings,
          displayMode: nextMode,
        };
        applyOverlaySettings(nextSettings);
        const msg: ExtensionMessage = {
          target: 'background',
          type: 'UPDATE_OVERLAY_SETTINGS',
          settings: nextSettings,
        };
        browser.runtime.sendMessage(msg).catch(() => {});
      });

      copyBtnEl = document.createElement('button');
      copyBtnEl.type = 'button';
      copyBtnEl.className = 'anysub-btn';
      copyBtnEl.setAttribute('aria-label', i18n.t('overlay.copyAria'));
      copyBtnEl.title = i18n.t('overlay.copyTitle');
      copyBtnEl.textContent = i18n.t('common.actions.copy');
      copyBtnEl.addEventListener('click', () => {
        const text = formatEntriesForCopy(history, currentSettings.displayMode);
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

      clearBtnEl = document.createElement('button');
      clearBtnEl.type = 'button';
      clearBtnEl.className = 'anysub-btn';
      clearBtnEl.setAttribute('aria-label', i18n.t('overlay.clearAria'));
      clearBtnEl.title = i18n.t('overlay.clearTitle');
      clearBtnEl.textContent = i18n.t('common.actions.clear');
      clearBtnEl.addEventListener('click', () => {
        history.length = 0;
        if (listEl) listEl.replaceChildren();
        showPlaceholderIfEmpty();
      });

      panelBtnEl = document.createElement('button');
      panelBtnEl.type = 'button';
      panelBtnEl.className = 'anysub-btn anysub-btn-icon';
      panelBtnEl.setAttribute('aria-label', i18n.t('overlay.openSidePanel'));
      panelBtnEl.title = i18n.t('overlay.openSidePanel');
      const panelSvg = document.createElementNS(svgNs, 'svg');
      panelSvg.setAttribute('viewBox', '0 0 16 16');
      panelSvg.setAttribute('fill', 'none');
      panelSvg.setAttribute('stroke', 'currentColor');
      panelSvg.setAttribute('stroke-width', '1.5');
      panelSvg.setAttribute('stroke-linecap', 'round');
      panelSvg.setAttribute('stroke-linejoin', 'round');
      panelSvg.setAttribute('aria-hidden', 'true');
      const panelRect = document.createElementNS(svgNs, 'rect');
      panelRect.setAttribute('x', '2');
      panelRect.setAttribute('y', '2.5');
      panelRect.setAttribute('width', '12');
      panelRect.setAttribute('height', '11');
      panelRect.setAttribute('rx', '2');
      const panelLine = document.createElementNS(svgNs, 'line');
      panelLine.setAttribute('x1', '10');
      panelLine.setAttribute('y1', '2.5');
      panelLine.setAttribute('x2', '10');
      panelLine.setAttribute('y2', '13.5');
      panelSvg.append(panelRect, panelLine);
      panelBtnEl.appendChild(panelSvg);
      panelBtnEl.addEventListener('click', () => {
        const msg: ExtensionMessage = {
          target: 'background',
          type: 'OPEN_SIDE_PANEL',
        };
        browser.runtime.sendMessage(msg).catch(() => {});
      });

      const dividerEl = document.createElement('span');
      dividerEl.className = 'anysub-divider';
      dividerEl.setAttribute('aria-hidden', 'true');

      stopBtnEl = document.createElement('button');
      stopBtnEl.type = 'button';
      stopBtnEl.className = 'anysub-btn anysub-btn-danger';
      stopBtnEl.setAttribute('aria-label', i18n.t('overlay.stopSubtitles'));
      stopBtnEl.title = i18n.t('overlay.stopSubtitles');
      stopBtnEl.textContent = i18n.t('common.actions.stop');
      stopBtnEl.addEventListener('click', () => {
        const msg: ExtensionMessage = {
          target: 'background',
          type: 'STOP_CAPTURE_REQUEST',
        };
        browser.runtime.sendMessage(msg).catch(() => {});
      });

      actionsEl.append(
        modeBtnEl,
        copyBtnEl,
        clearBtnEl,
        panelBtnEl,
        dividerEl,
        stopBtnEl,
      );
      headerEl.append(dragHandle, waveEl, actionsEl);

      listEl = document.createElement('div');
      listEl.className = 'anysub-list';
      listEl.setAttribute('role', 'log');
      listEl.setAttribute('aria-live', 'polite');

      placeholderEl = document.createElement('div');
      placeholderEl.className = 'anysub-placeholder';
      placeholderEl.textContent = i18n.t('overlay.listening');

      resizeHandleEl = document.createElement('div');
      resizeHandleEl.className = 'anysub-resize-handle';
      resizeHandleEl.title = i18n.t('overlay.dragToResize');
      resizeHandleEl.setAttribute('aria-hidden', 'true');

      boxEl.append(headerEl, listEl, resizeHandleEl);
      shadow.append(style, boxEl);
      const mountRoot = getDefaultMountRoot();
      if (mountRoot) {
        mountRoot.appendChild(host);
      }

      applyOverlaySettings(currentSettings);
      setMinimized(isMinimized);
      setupDragging(boxEl, headerEl);
      setupResizing(boxEl, listEl, resizeHandleEl);
      void initI18n().then(applyOverlayLocale);

      // Lazily sync settings & suppression state only when overlay is actually activated
      const getSettingsMsg: ExtensionMessage = {
        target: 'background',
        type: 'GET_OVERLAY_SETTINGS',
      };
      browser.runtime
        .sendMessage(getSettingsMsg)
        .then((res: OverlaySettings | undefined) => {
          if (res) applyOverlaySettings(res);
        })
        .catch(() => {});

      const getSuppressedMsg: ExtensionMessage = {
        target: 'background',
        type: 'GET_OVERLAY_SUPPRESSED',
      };
      browser.runtime
        .sendMessage(getSuppressedMsg)
        .then((res: { suppressed?: boolean } | undefined) => {
          if (typeof res?.suppressed === 'boolean') {
            setOverlaySuppressed(res.suppressed);
          }
        })
        .catch(() => {});
    }

    function showPlaceholderIfEmpty() {
      if (!listEl || !placeholderEl || history.length > 0) return;
      if (!placeholderEl.parentNode) {
        listEl.appendChild(placeholderEl);
      }
    }

    function appendSubtitle(entry: SubtitleEntry) {
      if (!listEl) return;

      if (placeholderEl?.parentNode) {
        placeholderEl.remove();
      }

      const visible = isOverlayVisible();
      const isNearBottom = visible
        ? listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight <=
          AUTO_SCROLL_THRESHOLD_PX
        : false;

      history.push(entry);

      const itemEl = document.createElement('div');
      itemEl.className = 'anysub-item';

      const isSameLang = !entry.original || entry.original === entry.translated;

      const translatedEl = document.createElement('div');
      translatedEl.className = isSameLang
        ? 'anysub-translated is-same-lang'
        : 'anysub-translated';
      translatedEl.dir = 'auto';
      translatedEl.textContent = entry.translated;
      itemEl.appendChild(translatedEl);

      if (!isSameLang) {
        const originalEl = document.createElement('div');
        originalEl.className = 'anysub-original';
        originalEl.dir = 'auto';
        originalEl.textContent = entry.original;
        itemEl.appendChild(originalEl);
      }

      listEl.appendChild(itemEl);

      while (history.length > MAX_HISTORY) {
        history.shift();
        listEl.firstElementChild?.remove();
      }

      if (visible && isNearBottom) {
        listEl.scrollTop = listEl.scrollHeight;
      }

      if (visible && hasCustomPosition && boxEl) {
        const rect = boxEl.getBoundingClientRect();
        clampPosition(rect.left, rect.top);
      }
    }

    const handleFullscreenChange = () => syncOverlayLayer(true);
    ctx.addEventListener(document, 'fullscreenchange', handleFullscreenChange);
    ctx.addEventListener(
      document,
      'webkitfullscreenchange',
      handleFullscreenChange,
    );
    ctx.addEventListener(
      document,
      'toggle',
      (e: Event) => {
        if (!hostEl || e.target === hostEl || !isOverlayVisible()) return;
        if ('newState' in e && (e as { newState?: string }).newState === 'open') {
          promoteToTopLayer(true);
        }
      },
      true,
    );

    const onMessage = (
      rawMsg: unknown,
      _sender: unknown,
      sendResponse: (response?: unknown) => void,
    ) => {
      const msg = rawMsg as ExtensionMessage | undefined;
      if (!msg || msg.target !== 'content') return;

      if (msg.type === 'GET_PAGE_INFO') {
        sendResponse({
          title: document.title,
          url: location.href,
        });
        return;
      } else if (msg.type === 'APPLY_OVERLAY_SETTINGS') {
        applyOverlaySettings(msg.settings);
      } else if (msg.type === 'SET_OVERLAY_SUPPRESSED') {
        setOverlaySuppressed(msg.suppressed);
      } else if (msg.type === 'CLEAR_SUBTITLE') {
        hasActiveSession = false;
        stopTitleObserver();
        history.length = 0;
        resetWave();
        setMinimized(false);
        if (listEl) listEl.replaceChildren();
        if (boxEl) boxEl.style.display = 'none';
        syncOverlayLayer();
        if (copyFeedbackTimer) {
          clearTimeout(copyFeedbackTimer);
          copyFeedbackTimer = null;
        }
        setCopyButtonState(false);
      } else if (msg.type === 'AUDIO_LEVEL') {
        if (msg.level > 0) {
          hasActiveSession = true;
          startTitleObserver();
          if (isSuppressed) return;
          ensureOverlay();
          if (!isOverlayVisible()) {
            showOverlay();
            showPlaceholderIfEmpty();
          }
          stopWaveTimers();
          pushWaveSample(msg.level);
          waveIdleTimeout = setTimeout(() => {
            waveIdleTimeout = null;
            startWaveDecay();
          }, 180);
        } else if (boxEl && isOverlayVisible() && !isSuppressed) {
          if (waveIdleTimeout) {
            clearTimeout(waveIdleTimeout);
            waveIdleTimeout = null;
          }
          pushWaveSample(0);
          startWaveDecay();
        }
      } else if (msg.type === 'RENDER_SUBTITLE') {
        hasActiveSession = true;
        startTitleObserver();
        ensureOverlay();
        if (!boxEl || !listEl) return;

        if (!isSuppressed) {
          showOverlay();
        }
        appendSubtitle({
          original: msg.original,
          translated: msg.translated,
        });
      }
    };

    const unsubscribeI18n = subscribeI18n(applyOverlayLocale);

    browser.runtime.onMessage.addListener(onMessage);

    ctx.onInvalidated(() => {
      unsubscribeI18n();
      browser.runtime.onMessage.removeListener(onMessage);
      stopTitleObserver();
      stopWaveTimers();
      if (copyFeedbackTimer) {
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
      }
      dismissTopLayer();
      hostEl?.remove();
      hostEl = null;
      boxEl = null;
    });
  },
});
