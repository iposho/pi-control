import {useCallback, useEffect, useRef, useState} from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly results: {
    readonly length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

export function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Склеивает уже набранный текст с распознанной речью через один пробел. */
export function mergeTranscript(base: string, recognized: string): string {
  const chunk = recognized.trim();
  if (!chunk) return base;
  if (!base.trim()) return chunk;
  return /\s$/.test(base) ? `${base}${chunk}` : `${base} ${chunk}`;
}

/** Переводит код ошибки Web Speech API в понятную фразу. null — ошибку показывать не нужно. */
export function voiceErrorMessage(code: string): string | null {
  switch (code) {
    case 'aborted':
    case 'no-speech':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Нет доступа к микрофону. Разрешите его в настройках браузера.';
    case 'audio-capture':
      return 'Микрофон не найден.';
    case 'network':
      return 'Нет связи с сервисом распознавания речи.';
    default:
      return 'Не удалось распознать речь.';
  }
}

export function useVoiceInput(options: {
  onText: (value: string) => void;
  onError: (message: string) => void;
  lang?: string;
}) {
  const {onText, onError, lang = 'ru-RU'} = options;
  const [supported] = useState(() => getSpeechRecognition() !== null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const baseRef = useRef('');
  const onTextRef = useRef(onText);
  const onErrorRef = useRef(onError);
  onTextRef.current = onText;
  onErrorRef.current = onError;

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Распознавание уже остановлено.
    }
  }, []);

  const start = useCallback(
    (initialText: string) => {
      const Ctor = getSpeechRecognition();
      if (!Ctor) return;
      try {
        recognitionRef.current?.abort();
      } catch {
        // Игнорируем ошибку остановки предыдущей сессии.
      }
      baseRef.current = initialText;
      const recognition = new Ctor();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let recognized = '';
        for (let i = 0; i < event.results.length; i++) {
          recognized += event.results[i][0]?.transcript ?? '';
        }
        onTextRef.current(mergeTranscript(baseRef.current, recognized));
      };

      recognition.onerror = (event) => {
        const message = voiceErrorMessage(event.error);
        if (message) onErrorRef.current(message);
        setListening(false);
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
        setListening(true);
      } catch {
        recognitionRef.current = null;
        setListening(false);
        onErrorRef.current('Не удалось запустить микрофон.');
      }
    },
    [lang]
  );

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ничего делать не нужно при размонтировании.
      }
    };
  }, []);

  return {supported, listening, start, stop};
}
