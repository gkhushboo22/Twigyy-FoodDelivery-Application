"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cleanTextForSpeech } from "@/components/voice/speechText";

function pickIndianEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  const exactIn = voices.find((v) => v.lang.toLowerCase() === "en-in");
  if (exactIn) return exactIn;
  const prefixIn = voices.find((v) => v.lang.toLowerCase().startsWith("en-in"));
  if (prefixIn) return prefixIn;
  const anyEn = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  return anyEn ?? null;
}

export interface UseSpeechOutputReturn {
  supported: boolean;
  enabled: boolean;
  speaking: boolean;
  setEnabled: (next: boolean) => void;
  speak: (rawText: string) => void;
  stop: () => void;
}

export function useSpeechOutput(): UseSpeechOutputReturn {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabledState] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const enabledRef = useRef(false);

  const stop = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors in restricted environments.
      }
    }
    setSpeaking(false);
  }, []);

  const setEnabled = useCallback(
    (next: boolean) => {
      enabledRef.current = next;
      setEnabledState(next);
      if (!next) {
        stop();
      }
    },
    [stop],
  );

  const speak = useCallback((rawText: string) => {
    if (!enabledRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const cleaned = cleanTextForSpeech(rawText);
    if (!cleaned) return;

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.lang = "en-IN";
      const preferredVoice = pickIndianEnglishVoice();
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  }, []);

  // SSR-safe detection + stop speaking on page unload or unmount.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSupported("speechSynthesis" in window);
    }, 0);

    const handleBeforeUnload = () => {
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore errors during unload.
        }
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      handleBeforeUnload();
    };
  }, []);

  return { supported, enabled, speaking, setEnabled, speak, stop };
}
