import { Converter, type ConverterFunction } from 'opencc-js';

let toSimplified: ConverterFunction | null = null;
let toTraditional: ConverterFunction | null = null;

/**
 * Normalize Chinese text to match the selected BCP-47 script tag:
 * - 'zh'      -> Simplified Chinese (Traditional -> Simplified)
 * - 'zh-Hant' -> Traditional Chinese (Simplified -> Traditional)
 * Non-Chinese language codes are returned unchanged.
 */
export function normalizeChineseScript(text: string, langCode: string): string {
  if (!text) return text;
  if (langCode === 'zh') {
    toSimplified ??= Converter({ from: 'tw', to: 'cn' });
    return toSimplified(text);
  }
  if (langCode === 'zh-Hant') {
    toTraditional ??= Converter({ from: 'cn', to: 'tw' });
    return toTraditional(text);
  }
  return text;
}
