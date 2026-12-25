import { describe, expect, it } from "vitest";
import { cleanTextForSpeech } from "@/components/voice/speechText";

describe("cleanTextForSpeech (pure)", () => {
  it("strips markdown and reads rupee amounts naturally", () => {
    expect(
      cleanTextForSpeech("Added **Paneer Butter Masala** for ₹343!"),
    ).toBe("Added Paneer Butter Masala for 343 rupees!");

    expect(
      cleanTextForSpeech("Total: **₹1,250** · *Note: exceeds budget*"),
    ).toBe("Total: 1250 rupees · Note: exceeds budget");
  });

  it("handles links, code ticks, bullets, ETA, and quantities", () => {
    expect(
      cleanTextForSpeech(
        "- 1× **Rava Upma** (`D2107`) — ₹272\n- ETA: ~19 min\nCheck [Profile](/profile)",
      ),
    ).toBe("1 Rava Upma (D2107) — 272 rupees. ETA: about 19 minutes. Check Profile");
  });

  it("replaces 24-character hex MongoDB order IDs instead of spelling them", () => {
    expect(
      cleanTextForSpeech(
        "Order placed! Order ID: **6b2d167e726b4ed56ee172ef** | Total: **₹184**",
      ),
    ).toBe("Order placed! Order ID: your order ID, Total: 184 rupees");
  });

  it("returns empty string for empty input", () => {
    expect(cleanTextForSpeech("")).toBe("");
    expect(cleanTextForSpeech("   ")).toBe("");
  });
});
