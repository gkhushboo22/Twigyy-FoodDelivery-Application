"use client";

export function MicButton({
  supported,
  listening,
  disabled,
  onToggle,
}: {
  supported: boolean;
  listening: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  if (!supported) {
    return null;
  }

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={listening}
      aria-label={listening ? "Stop voice input" : "Start voice input"}
      title={listening ? "Tap to stop listening" : "Tap to speak (en-IN)"}
      onClick={onToggle}
      className={
        listening
          ? "flex shrink-0 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
          : "flex shrink-0 items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
      }
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={listening ? "h-4 w-4 animate-pulse" : "h-4 w-4"}
        aria-hidden="true"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <line x1="12" x2="12" y1="19" y2="22" />
      </svg>
      <span>{listening ? "Listening…" : "Mic"}</span>
    </button>
  );
}
