"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithSpeechRecognition;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function friendlySpeechError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission denied. Please allow mic access or type instead.";
    case "no-speech":
      return "No speech detected. Tap the mic and try again.";
    case "audio-capture":
      return "No microphone found. Please connect one or type instead.";
    case "network":
      return "Speech service unavailable right now. Please type instead.";
    case "aborted":
      return "";
    default:
      return "Could not capture voice input. Please try again or type instead.";
  }
}

export interface UseSpeechInputOptions {
  lang?: string;
  onTranscript: (transcript: string) => void;
  onStartListening?: () => void;
}

export interface UseSpeechInputReturn {
  supported: boolean;
  listening: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  clearError: () => void;
}

export function useSpeechInput({
  lang = "en-IN",
  onTranscript,
  onStartListening,
}: UseSpeechInputOptions): UseSpeechInputReturn {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  const onStartListeningRef = useRef(onStartListening);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    onStartListeningRef.current = onStartListening;
  }, [onStartListening]);

  // SSR-safe feature detection after mount to avoid hydration mismatches.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSupported(getSpeechRecognitionCtor() !== null);
    }, 0);
    return () => {
      window.clearTimeout(id);
      const current = recognitionRef.current;
      if (current) {
        current.onstart = null;
        current.onresult = null;
        current.onerror = null;
        current.onend = null;
        try {
          current.abort();
        } catch {
          // Ignore abort errors during unmount.
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const stop = useCallback(() => {
    const current = recognitionRef.current;
    if (!current) return;
    try {
      current.stop();
    } catch {
      // Ignore stop errors if already ended.
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    setError(null);
    onStartListeningRef.current?.();

    const prev = recognitionRef.current;
    if (prev) {
      try {
        prev.abort();
      } catch {
        // Ignore abort errors from previous instance.
      }
      recognitionRef.current = null;
    }

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    let gotResult = false;

    recognition.onstart = () => {
      setListening(true);
    };

    recognition.onresult = (event) => {
      const firstResult = event.results[0];
      const best = firstResult?.[0];
      const transcript = best?.transcript.trim() ?? "";
      if (transcript) {
        gotResult = true;
        onTranscriptRef.current(transcript);
      }
    };

    recognition.onerror = (event) => {
      const message = friendlySpeechError(event.error);
      if (message) {
        setError(message);
      }
      setListening(false);
    };

    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      if (!gotResult) {
        setError((current) => current ?? "No speech detected. Tap the mic and try again.");
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setError("Could not start microphone. Please try again.");
    }
  }, [lang]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
    } else {
      start();
    }
  }, [listening, start, stop]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return { supported, listening, error, start, stop, toggle, clearError };
}
