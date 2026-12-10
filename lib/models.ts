import type { WhisperModelId } from '@/lib/messages';

export interface CachedWhisperModel {
  modelId: WhisperModelId;
  label: string;
  sizeBytes: number;
  fileCount: number;
}

const TRANSFORMERS_CACHE_NAME = 'transformers-cache';

const KNOWN_WHISPER_MODELS: Array<{ id: WhisperModelId; label: string }> = [
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny' },
  { id: 'onnx-community/whisper-tiny.en', label: 'Whisper Tiny (EN)' },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base' },
  { id: 'onnx-community/whisper-base.en', label: 'Whisper Base (EN)' },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small' },
  { id: 'onnx-community/whisper-small.en', label: 'Whisper Small (EN)' },
];

function matchesModelUrl(url: string, modelId: WhisperModelId): boolean {
  return url.includes(`/${modelId}/`);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Inspect Transformers.js Cache Storage to list downloaded Whisper models
 * along with their exact cached size in bytes.
 */
export async function listCachedWhisperModels(): Promise<CachedWhisperModel[]> {
  if (typeof caches === 'undefined') return [];

  const hasCache = await caches.has(TRANSFORMERS_CACHE_NAME);
  if (!hasCache) return [];

  const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
  const requests = await cache.keys();

  const stats = new Map<
    WhisperModelId,
    { label: string; sizeBytes: number; fileCount: number }
  >();

  for (const req of requests) {
    const matched = KNOWN_WHISPER_MODELS.find((m) =>
      matchesModelUrl(req.url, m.id),
    );
    if (!matched) continue;

    let entrySize = 0;
    const res = await cache.match(req);
    if (res) {
      const contentLength = res.headers.get('content-length');
      if (contentLength && Number.isFinite(Number(contentLength))) {
        entrySize = Number(contentLength);
      } else {
        try {
          const buf = await res.clone().arrayBuffer();
          entrySize = buf.byteLength;
        } catch {
          entrySize = 0;
        }
      }
    }

    const prev = stats.get(matched.id) ?? {
      label: matched.label,
      sizeBytes: 0,
      fileCount: 0,
    };
    prev.sizeBytes += entrySize;
    prev.fileCount += 1;
    stats.set(matched.id, prev);
  }

  return Array.from(stats.entries()).map(([modelId, info]) => ({
    modelId,
    label: info.label,
    sizeBytes: info.sizeBytes,
    fileCount: info.fileCount,
  }));
}

/** Delete all cached weight/tokenizer files for a specific Whisper model. */
export async function deleteCachedWhisperModel(
  modelId: WhisperModelId,
): Promise<void> {
  if (typeof caches === 'undefined') return;
  const hasCache = await caches.has(TRANSFORMERS_CACHE_NAME);
  if (!hasCache) return;

  const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
  const requests = await cache.keys();
  await Promise.all(
    requests
      .filter((req) => matchesModelUrl(req.url, modelId))
      .map((req) => cache.delete(req)),
  );
}
