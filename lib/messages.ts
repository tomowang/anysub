import type {
  TranscriptEntry,
  TranscriptSession,
  TranscriptSessionMeta,
} from '@/lib/transcript';

export const TOGGLE_CAPTURE_COMMAND = 'toggle-capture';
export const SIDEPANEL_PORT_NAME = 'anysub-sidepanel';

export interface LanguageOption {
  /** BCP-47 language code for Chrome Translator API (e.g. 'es', 'en', 'zh') */
  code: string;
  /** Whisper language name (e.g. 'spanish', 'english', 'chinese') */
  whisperName: string;
  label: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'ar', whisperName: 'arabic', label: 'Arabic (العربية)' },
  { code: 'bn', whisperName: 'bengali', label: 'Bengali (বাংলা)' },
  { code: 'bg', whisperName: 'bulgarian', label: 'Bulgarian (Български)' },
  { code: 'zh', whisperName: 'chinese', label: 'Chinese (Simplified · 简体中文)' },
  { code: 'zh-Hant', whisperName: 'chinese', label: 'Chinese (Traditional · 繁體中文)' },
  { code: 'hr', whisperName: 'croatian', label: 'Croatian (Hrvatski)' },
  { code: 'cs', whisperName: 'czech', label: 'Czech (Čeština)' },
  { code: 'da', whisperName: 'danish', label: 'Danish (Dansk)' },
  { code: 'nl', whisperName: 'dutch', label: 'Dutch (Nederlands)' },
  { code: 'en', whisperName: 'english', label: 'English' },
  { code: 'fi', whisperName: 'finnish', label: 'Finnish (Suomi)' },
  { code: 'fr', whisperName: 'french', label: 'French (Français)' },
  { code: 'de', whisperName: 'german', label: 'German (Deutsch)' },
  { code: 'el', whisperName: 'greek', label: 'Greek (Ελληνικά)' },
  { code: 'he', whisperName: 'hebrew', label: 'Hebrew (עברית)' },
  { code: 'hi', whisperName: 'hindi', label: 'Hindi (हिन्दी)' },
  { code: 'hu', whisperName: 'hungarian', label: 'Hungarian (Magyar)' },
  { code: 'id', whisperName: 'indonesian', label: 'Indonesian (Bahasa Indonesia)' },
  { code: 'it', whisperName: 'italian', label: 'Italian (Italiano)' },
  { code: 'ja', whisperName: 'japanese', label: 'Japanese (日本語)' },
  { code: 'kn', whisperName: 'kannada', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ko', whisperName: 'korean', label: 'Korean (한국어)' },
  { code: 'lt', whisperName: 'lithuanian', label: 'Lithuanian (Lietuvių)' },
  { code: 'mr', whisperName: 'marathi', label: 'Marathi (मराठी)' },
  { code: 'no', whisperName: 'norwegian', label: 'Norwegian (Norsk)' },
  { code: 'pl', whisperName: 'polish', label: 'Polish (Polski)' },
  { code: 'pt', whisperName: 'portuguese', label: 'Portuguese (Português)' },
  { code: 'ro', whisperName: 'romanian', label: 'Romanian (Română)' },
  { code: 'ru', whisperName: 'russian', label: 'Russian (Русский)' },
  { code: 'sk', whisperName: 'slovak', label: 'Slovak (Slovenčina)' },
  { code: 'sl', whisperName: 'slovenian', label: 'Slovenian (Slovenščina)' },
  { code: 'es', whisperName: 'spanish', label: 'Spanish (Español)' },
  { code: 'sv', whisperName: 'swedish', label: 'Swedish (Svenska)' },
  { code: 'ta', whisperName: 'tamil', label: 'Tamil (தமிழ்)' },
  { code: 'te', whisperName: 'telugu', label: 'Telugu (తెలుగు)' },
  { code: 'th', whisperName: 'thai', label: 'Thai (ไทย)' },
  { code: 'tr', whisperName: 'turkish', label: 'Turkish (Türkçe)' },
  { code: 'uk', whisperName: 'ukrainian', label: 'Ukrainian (Українська)' },
  { code: 'vi', whisperName: 'vietnamese', label: 'Vietnamese (Tiếng Việt)' },
];

export type WhisperModelId =
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-tiny.en'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-base.en'
  | 'onnx-community/whisper-small'
  | 'onnx-community/whisper-small.en';

export type WhisperQuantization = 'auto' | 'quantized' | 'fp32';

export type InferenceDevice = 'webgpu' | 'wasm';

export type SubtitleDisplayMode = 'bilingual' | 'translated' | 'original';

export interface OverlaySettings {
  displayMode: SubtitleDisplayMode;
  /** Translated subtitle font size in px (14-32) */
  fontSize: number;
  /** Background opacity (0.2-0.95) */
  opacity: number;
}

export const DEFAULT_OVERLAY_SETTINGS: OverlaySettings = {
  displayMode: 'bilingual',
  fontSize: 20,
  opacity: 0.56,
};

export interface CaptureConfig {
  sourceLang: string;
  targetLang: string;
  modelId: WhisperModelId;
  quantization: WhisperQuantization;
}

export type CaptureState =
  | 'idle'
  | 'loading_models'
  | 'capturing'
  | 'error';

export interface StatusPayload {
  state: CaptureState;
  tabId: number | null;
  config: CaptureConfig;
  message: string;
  progress?: number;
  device?: InferenceDevice;
}

/** Messages routed between popup, background, offscreen, and content script */
export type ExtensionMessage =
  // Popup -> Background
  | {
      target: 'background';
      type: 'GET_STATUS';
    }
  | {
      target: 'background';
      type: 'UPDATE_CAPTURE_CONFIG';
      config: CaptureConfig;
    }
  | {
      target: 'background';
      type: 'START_CAPTURE_REQUEST';
      tabId: number;
      config: CaptureConfig;
    }
  | {
      target: 'background';
      type: 'STOP_CAPTURE_REQUEST';
    }
  | {
      target: 'background';
      type: 'RESET_OFFSCREEN_MODELS';
      scope: 'translator' | 'whisper' | 'all';
    }
  | {
      target: 'background';
      type: 'GET_OVERLAY_SETTINGS';
    }
  | {
      target: 'background';
      type: 'UPDATE_OVERLAY_SETTINGS';
      settings: OverlaySettings;
    }
  | {
      target: 'background';
      type: 'GET_TRANSCRIPT';
    }
  | {
      target: 'background';
      type: 'CLEAR_TRANSCRIPT';
    }
  | {
      target: 'background';
      type: 'GET_OVERLAY_SUPPRESSED';
    }
  | {
      target: 'background';
      type: 'OPEN_SIDE_PANEL';
      windowId?: number;
    }
  | {
      target: 'background';
      type: 'PAGE_META_UPDATE';
      title: string;
      url: string;
    }
  // Background -> Offscreen
  | {
      target: 'offscreen';
      type: 'START_CAPTURE';
      streamId: string;
      tabId: number;
      config: CaptureConfig;
      sessionId?: number;
    }
  | {
      target: 'offscreen';
      type: 'STOP_CAPTURE';
    }
  | {
      target: 'offscreen';
      type: 'RESET_MODELS';
      scope: 'translator' | 'whisper' | 'all';
    }
  // Offscreen -> Background (to relay to Content Script & Popup)
  | {
      target: 'background';
      type: 'SUBTITLE_RESULT';
      tabId: number;
      original: string;
      translated: string;
      sessionId?: number;
    }
  | {
      target: 'background';
      type: 'OFFSCREEN_STATUS';
      state: CaptureState;
      message: string;
      progress?: number;
      device?: InferenceDevice;
      sessionId?: number;
    }
  | {
      target: 'background';
      type: 'AUDIO_LEVEL';
      tabId: number;
      level: number;
    }
  // Background -> Popup
  | {
      target: 'popup';
      type: 'STATUS_UPDATE';
      status: StatusPayload;
    }
  | {
      target: 'popup';
      type: 'OVERLAY_SETTINGS_UPDATE';
      settings: OverlaySettings;
    }
  // Background -> Side Panel
  | {
      target: 'sidepanel';
      type: 'STATUS_UPDATE';
      status: StatusPayload;
    }
  | {
      target: 'sidepanel';
      type: 'TRANSCRIPT_SYNC';
      session: TranscriptSession;
    }
  | {
      target: 'sidepanel';
      type: 'TRANSCRIPT_APPEND';
      entry: TranscriptEntry;
      meta: TranscriptSessionMeta;
    }
  | {
      target: 'sidepanel';
      type: 'TRANSCRIPT_META_UPDATE';
      meta: TranscriptSessionMeta;
    }
  | {
      target: 'sidepanel';
      type: 'AUDIO_LEVEL';
      level: number;
    }
  // Background -> Content Script
  | {
      target: 'content';
      type: 'RENDER_SUBTITLE';
      original: string;
      translated: string;
    }
  | {
      target: 'content';
      type: 'AUDIO_LEVEL';
      level: number;
    }
  | {
      target: 'content';
      type: 'CLEAR_SUBTITLE';
    }
  | {
      target: 'content';
      type: 'APPLY_OVERLAY_SETTINGS';
      settings: OverlaySettings;
    }
  | {
      target: 'content';
      type: 'SET_OVERLAY_SUPPRESSED';
      suppressed: boolean;
    }
  | {
      target: 'content';
      type: 'GET_PAGE_INFO';
    };

export function getWhisperLanguageName(code: string): string {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code)?.whisperName ?? 'english'
  );
}

export function isChineseScriptPair(
  sourceLang: string,
  targetLang: string,
): boolean {
  return (
    (sourceLang === 'zh' && targetLang === 'zh-Hant') ||
    (sourceLang === 'zh-Hant' && targetLang === 'zh')
  );
}

export function isEnglishOnlyModel(modelId: WhisperModelId): boolean {
  return modelId.endsWith('.en');
}

export function toMultilingualModel(modelId: WhisperModelId): WhisperModelId {
  return (
    modelId.endsWith('.en') ? modelId.slice(0, -3) : modelId
  ) as WhisperModelId;
}
