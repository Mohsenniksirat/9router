import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppLanguage } from '../types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface UseSpeechToTextOptions {
  language: AppLanguage;
  onFinalTranscript: (text: string) => void;
  onError?: (message: string) => void;
}

export interface UseSpeechToTextReturn {
  isSupported: boolean;
  isListening: boolean;
  interimTranscript: string;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

function mapSpeechError(code: string, language: AppLanguage): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return language === 'fa'
        ? 'دسترسی میکروفون برای تبدیل گفتار به متن رد شد.'
        : 'Microphone permission was denied for speech recognition.';
    case 'audio-capture':
      return language === 'fa'
        ? 'میکروفونی روی دستگاه پیدا نشد.'
        : 'No microphone was detected on this device.';
    case 'network':
      return language === 'fa'
        ? 'سرویس تشخیص گفتار مرورگر به اینترنت نیاز دارد.'
        : 'Browser speech recognition service requires a network connection.';
    case 'no-speech':
      return language === 'fa'
        ? 'صدایی تشخیص داده نشد؛ دوباره تلاش کنید.'
        : 'No speech detected. Please try speaking again.';
    default:
      return language === 'fa'
        ? `خطای تشخیص گفتار: ${code}`
        : `Speech recognition error: ${code}`;
  }
}

export function useSpeechToText({
  language,
  onFinalTranscript,
  onError,
}: UseSpeechToTextOptions): UseSpeechToTextReturn {
  const [isSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionConstructor()));
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const onFinalRef = useRef(onFinalTranscript);
  const onErrorRef = useRef(onError);
  const langRef = useRef(language);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    langRef.current = language;
  }, [language]);

  const stop = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if already ended
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimTranscript('');
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      onErrorRef.current?.(
        langRef.current === 'fa'
          ? 'مرورگر فعلی از Web Speech API پشتیبانی نمی‌کند.'
          : 'Web Speech API is not supported in this browser.'
      );
      return;
    }

    if (recognitionRef.current) {
      stop();
    }

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.lang = langRef.current === 'fa' ? 'fa-IR' : 'en-US';

      rec.onstart = () => {
        setIsListening(true);
        setInterimTranscript('');
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }

        setInterimTranscript(interimChunk.trim());

        const cleanFinal = finalChunk.trim();
        if (cleanFinal) {
          onFinalRef.current(cleanFinal);
        }
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error !== 'aborted') {
          onErrorRef.current?.(mapSpeechError(event.error, langRef.current));
        }
        setIsListening(false);
        setInterimTranscript('');
        recognitionRef.current = null;
      };

      rec.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      setIsListening(false);
      setInterimTranscript('');
      recognitionRef.current = null;
      onErrorRef.current?.(
        err instanceof Error
          ? err.message
          : langRef.current === 'fa'
            ? 'امکان شروع تشخیص گفتار وجود ندارد.'
            : 'Unable to start speech recognition.'
      );
    }
  }, [stop]);

  const toggle = useCallback(() => {
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  return {
    isSupported,
    isListening,
    interimTranscript,
    start,
    stop,
    toggle,
  };
}
