/**
 * Pure text cleanup helper for browser speechSynthesis.
 * Strips markdown, converts rupee amounts and symbols to natural speech,
 * and avoids spelling out 24-character hex MongoDB order IDs.
 */
export function cleanTextForSpeech(raw: string): string {
  if (!raw) return "";

  let text = raw;

  // Replace markdown links [label](url) with just the label.
  text = text.replaceAll(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // Strip fenced code blocks markers, headings, and list bullet prefixes.
  text = text.replaceAll(/```[a-z]*\n?/gi, " ");
  text = text.replaceAll(/^#{1,6}\s+/gm, "");
  text = text.replaceAll(/^\s*[-*•]\s+/gm, "");

  // Strip inline markdown markers (**bold**, *italic*, `code`, _emphasis_).
  text = text.replaceAll(/\*\*([^*\n]+)\*\*/g, "$1");
  text = text.replaceAll(/\*([^*\n]+)\*/g, "$1");
  text = text.replaceAll(/`([^`\n]+)`/g, "$1");
  text = text.replaceAll(/_{1,2}([^_\n]+)_{1,2}/g, "$1");

  // Remove any leftover stray markdown asterisks or backticks.
  text = text.replaceAll(/[*`]/g, "");

  // Replace 24-char MongoDB ObjectIds so speech doesn't spell random hex aloud.
  text = text.replaceAll(/\b[a-f0-9]{24}\b/gi, "your order ID");

  // Convert Indian rupee symbols with optional commas (e.g. ₹1,250 -> 1250 rupees).
  text = text.replaceAll(/₹\s*(\d[\d,]*)/g, (_match, digits: string) => {
    const cleanDigits = digits.replaceAll(",", "");
    return `${cleanDigits} rupees`;
  });

  // Convert common compact delivery/quantity notations.
  text = text.replaceAll(/~\s*(\d+)\s*min(?:utes?|s)?\b/gi, "about $1 minutes");
  text = text.replaceAll(/\b(\d+)\s*[x×]\s+/gi, "$1 ");
  text = text.replaceAll(/★\s*(\d+(?:\.\d+)?)/g, "$1 stars");
  text = text.replaceAll(/\|/g, ", ");

  // Collapse excess whitespace and newlines into natural pauses.
  text = text.replaceAll(/\n+/g, ". ");
  text = text.replaceAll(/\s{2,}/g, " ");
  text = text.replaceAll(/\.\s*\./g, ".");
  text = text.replaceAll(/\s+([.,!?])/g, "$1");

  return text.trim();
}
