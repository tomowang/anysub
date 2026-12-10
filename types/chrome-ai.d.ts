/**
 * Type declarations for Chrome Built-in Translator API (Chrome 138+).
 * https://developer.chrome.com/docs/ai/translator-api
 */

declare global {
  type TranslatorAvailability =
    | 'unavailable'
    | 'downloadable'
    | 'downloading'
    | 'available';

  interface TranslatorCreateMonitor extends EventTarget {
    addEventListener(
      type: 'downloadprogress',
      listener: (event: ProgressEvent) => void,
      options?: boolean | AddEventListenerOptions,
    ): void;
  }

  interface TranslatorOptions {
    sourceLanguage: string;
    targetLanguage: string;
  }

  interface TranslatorCreateOptions extends TranslatorOptions {
    signal?: AbortSignal;
    monitor?: (monitor: TranslatorCreateMonitor) => void;
  }

  interface ChromeTranslator {
    readonly sourceLanguage: string;
    readonly targetLanguage: string;
    translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
    translateStreaming(
      input: string,
      options?: { signal?: AbortSignal },
    ): ReadableStream<string>;
    destroy(): void;
  }

  interface ChromeTranslatorConstructor {
    availability(options: TranslatorOptions): Promise<TranslatorAvailability>;
    create(options: TranslatorCreateOptions): Promise<ChromeTranslator>;
  }

  interface Window {
    Translator?: ChromeTranslatorConstructor;
  }

  const Translator: ChromeTranslatorConstructor | undefined;
}

export {};
