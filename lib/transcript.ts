import type { SubtitleDisplayMode } from '@/lib/messages';

export const MAX_TRANSCRIPT_ENTRIES = 5000;
export const TRANSCRIPT_STORAGE_KEY = 'transcriptSession';

export type TimestampFormat = 'elapsed' | 'clock' | 'hidden';

export interface TranscriptEntry {
  id: number;
  /** Wall-clock Unix timestamp in ms */
  timestamp: number;
  /** Elapsed time in ms since the session started */
  elapsedMs: number;
  original: string;
  translated: string;
  sourceLang: string;
  targetLang: string;
}

export interface TranscriptSessionMeta {
  sessionId: number;
  startedAt: number | null;
  tabId: number | null;
  tabTitle: string;
  tabUrl: string;
  sourceLang: string;
  targetLang: string;
}

export interface TranscriptSession extends TranscriptSessionMeta {
  entries: TranscriptEntry[];
}

export function createEmptyTranscriptSession(
  sourceLang = 'en',
  targetLang = 'zh',
): TranscriptSession {
  return {
    sessionId: 0,
    startedAt: null,
    tabId: null,
    tabTitle: '',
    tabUrl: '',
    sourceLang,
    targetLang,
    entries: [],
  };
}

export function getTranscriptSessionMeta(
  session: TranscriptSession,
): TranscriptSessionMeta {
  return {
    sessionId: session.sessionId,
    startedAt: session.startedAt,
    tabId: session.tabId,
    tabTitle: session.tabTitle,
    tabUrl: session.tabUrl,
    sourceLang: session.sourceLang,
    targetLang: session.targetLang,
  };
}

export function sanitizeTranscriptSession(
  raw: unknown,
  fallbackSourceLang = 'en',
  fallbackTargetLang = 'zh',
): TranscriptSession {
  const empty = createEmptyTranscriptSession(
    fallbackSourceLang,
    fallbackTargetLang,
  );
  if (!raw || typeof raw !== 'object') return empty;

  const input = raw as Partial<TranscriptSession>;
  const entries: TranscriptEntry[] = [];

  if (Array.isArray(input.entries)) {
    for (const item of input.entries) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Partial<TranscriptEntry>;
      if (
        typeof e.id !== 'number' ||
        typeof e.timestamp !== 'number' ||
        typeof e.translated !== 'string'
      ) {
        continue;
      }
      entries.push({
        id: e.id,
        timestamp: e.timestamp,
        elapsedMs:
          typeof e.elapsedMs === 'number' && Number.isFinite(e.elapsedMs)
            ? Math.max(0, e.elapsedMs)
            : 0,
        original: typeof e.original === 'string' ? e.original : e.translated,
        translated: e.translated,
        sourceLang:
          typeof e.sourceLang === 'string' ? e.sourceLang : fallbackSourceLang,
        targetLang:
          typeof e.targetLang === 'string' ? e.targetLang : fallbackTargetLang,
      });
    }
  }

  const trimmed =
    entries.length > MAX_TRANSCRIPT_ENTRIES
      ? entries.slice(entries.length - MAX_TRANSCRIPT_ENTRIES)
      : entries;

  return {
    sessionId:
      typeof input.sessionId === 'number' && Number.isFinite(input.sessionId)
        ? input.sessionId
        : 0,
    startedAt:
      typeof input.startedAt === 'number' && Number.isFinite(input.startedAt)
        ? input.startedAt
        : null,
    tabId:
      typeof input.tabId === 'number' && Number.isFinite(input.tabId)
        ? input.tabId
        : null,
    tabTitle: typeof input.tabTitle === 'string' ? input.tabTitle : '',
    tabUrl: typeof input.tabUrl === 'string' ? input.tabUrl : '',
    sourceLang:
      typeof input.sourceLang === 'string'
        ? input.sourceLang
        : fallbackSourceLang,
    targetLang:
      typeof input.targetLang === 'string'
        ? input.targetLang
        : fallbackTargetLang,
    entries: trimmed,
  };
}

export function normalizeUrlForSession(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return url;
  }
}

export function formatElapsedTime(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatEntryTimestamp(
  entry: TranscriptEntry,
  format: TimestampFormat,
): string {
  if (format === 'hidden') return '';
  if (format === 'clock') return formatClockTime(entry.timestamp);
  return formatElapsedTime(entry.elapsedMs);
}

export function formatEntryText(
  entry: TranscriptEntry,
  mode: SubtitleDisplayMode,
): string {
  const isSameLang = !entry.original || entry.original === entry.translated;
  if (mode === 'translated') return entry.translated;
  if (mode === 'original') return entry.original || entry.translated;
  return isSameLang
    ? entry.translated
    : `${entry.translated}\n${entry.original}`;
}

export function formatTranscriptForExport(
  entries: TranscriptEntry[],
  mode: SubtitleDisplayMode,
  timestampFormat: TimestampFormat,
): string {
  return entries
    .map((entry) => {
      const body = formatEntryText(entry, mode);
      const ts = formatEntryTimestamp(entry, timestampFormat);
      return ts ? `[${ts}] ${body}` : body;
    })
    .join('\n\n');
}

export function buildExportFilename(session: TranscriptSession): string {
  const date = new Date(session.startedAt ?? Date.now());
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const slug = session.tabTitle
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const prefix = slug ? `anysub-${slug}` : 'anysub-transcript';
  return `${prefix}-${yyyy}${mm}${dd}-${hh}${min}.txt`;
}

export function entryMatchesQuery(
  entry: TranscriptEntry,
  normalizedQuery: string,
  mode: SubtitleDisplayMode,
): boolean {
  if (!normalizedQuery) return false;
  const isSameLang = !entry.original || entry.original === entry.translated;
  if (mode === 'translated') {
    return entry.translated.toLowerCase().includes(normalizedQuery);
  }
  if (mode === 'original') {
    const text = entry.original || entry.translated;
    return text.toLowerCase().includes(normalizedQuery);
  }
  if (entry.translated.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  if (!isSameLang && entry.original.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  return false;
}

export interface HighlightSegment {
  text: string;
  isMatch: boolean;
}

export function splitHighlightSegments(
  text: string,
  query: string,
): HighlightSegment[] {
  const trimmed = query.trim();
  if (!trimmed) return [{ text, isMatch: false }];

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const idx = lowerText.indexOf(lowerQuery, cursor);
    if (idx === -1) {
      segments.push({ text: text.slice(cursor), isMatch: false });
      break;
    }
    if (idx > cursor) {
      segments.push({ text: text.slice(cursor, idx), isMatch: false });
    }
    segments.push({
      text: text.slice(idx, idx + trimmed.length),
      isMatch: true,
    });
    cursor = idx + trimmed.length;
  }

  return segments.length > 0 ? segments : [{ text, isMatch: false }];
}
