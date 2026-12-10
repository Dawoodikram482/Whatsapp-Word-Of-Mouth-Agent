import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWhatsAppExport } from "../src/parser/whatsappExport.js";

describe("parseWhatsAppExport", () => {
  it("parses Android 24h lines", () => {
    const { messages } = parseWhatsAppExport("09/12/2026, 14:03 - Anna: Any coffee tips?\n");
    expect(messages).toEqual([
      { index: 0, timestamp: "2026-12-09T14:03:00", author: "Anna", text: "Any coffee tips?", isMedia: false },
    ]);
  });

  it("parses iOS lines with seconds, 12h clock and a narrow no-break space before PM", () => {
    const { messages } = parseWhatsAppExport("[11/14/26, 2:03:22 PM] Carlos: Singel Sip is great\n");
    expect(messages[0]).toMatchObject({ timestamp: "2026-11-14T14:03:22", author: "Carlos", text: "Singel Sip is great" });
  });

  it("parses Dutch Android lines with dashes and no comma", () => {
    const { messages } = parseWhatsAppExport("01-11-2026 09:15 - Kees: Goedemorgen\n");
    expect(messages[0]).toMatchObject({ timestamp: "2026-11-01T09:15:00", author: "Kees" });
  });

  it("treats 12 AM as midnight and 12 PM as noon", () => {
    const { messages } = parseWhatsAppExport(
      "[11/14/26, 12:05:00 AM] A: night\n[11/14/26, 12:05:00 PM] B: noon\n",
    );
    expect(messages.map((m) => m.timestamp)).toEqual(["2026-11-14T00:05:00", "2026-11-14T12:05:00"]);
  });

  it("detects month-first dates from the file", () => {
    const { messages } = parseWhatsAppExport("11/13/26, 10:00 - A: hi\n11/02/26, 10:00 - B: hey\n");
    expect(messages[1]?.timestamp).toBe("2026-11-02T10:00:00");
  });

  it("defaults to day-first when the dates are ambiguous", () => {
    const { messages } = parseWhatsAppExport("02/03/2026, 10:00 - A: hi\n");
    expect(messages[0]?.timestamp).toBe("2026-03-02T10:00:00");
  });

  it("joins continuation lines into one multi-line message", () => {
    const { messages } = parseWhatsAppExport(
      "09/12/2026, 14:03 - Joost: My list:\n- Bean Theory\n- Molenbrood\n09/12/2026, 14:05 - Anna: thanks\n",
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]?.text).toBe("My list:\n- Bean Theory\n- Molenbrood");
  });

  it("skips Android system lines and their continuation", () => {
    const { messages, skipped } = parseWhatsAppExport(
      [
        "01/10/2026, 14:42 - Messages and calls are end-to-end encrypted. Only people in this chat can read them.",
        '01/10/2026, 18:16 - Anna created group "Oost"',
        "01/10/2026, 18:44 - Bram joined using this group's invite link",
        "01/10/2026, 19:04 - Noor: real message",
      ].join("\n"),
    );
    expect(messages.map((m) => m.text)).toEqual(["real message"]);
    expect(skipped).toBe(3);
  });

  it("skips iOS system lines written as the group, with left-to-right marks", () => {
    const { messages } = parseWhatsAppExport(
      "‎[11/13/26, 9:17:54 AM] Utrecht Expats: ‎Messages and calls are end-to-end encrypted.\n" +
        "[11/13/26, 9:20:00 AM] Mia: hello\n",
    );
    expect(messages.map((m) => m.author)).toEqual(["Mia"]);
  });

  it("skips other iOS system lines (group created, member joined)", () => {
    const { messages, skipped } = parseWhatsAppExport(
      '‎[11/13/26, 2:34:22 PM] Utrecht Expats: ‎Carlos created group "Utrecht Expats"\n' +
        "[11/13/26, 2:40:00 PM] Carlos: welcome!\n",
    );
    expect(messages.map((m) => m.text)).toEqual(["welcome!"]);
    expect(skipped).toBe(1);
  });

  it("flags media placeholders from both platforms", () => {
    const { messages } = parseWhatsAppExport(
      "09/12/2026, 14:03 - A: <Media omitted>\n[11/13/26, 9:20:00 AM] B: ‎image omitted\n09/12/2026, 14:04 - C: text\n",
    );
    expect(messages.map((m) => m.isMedia)).toEqual([true, true, false]);
  });

  it("skips deleted messages", () => {
    const { messages } = parseWhatsAppExport("09/12/2026, 14:03 - A: This message was deleted\n");
    expect(messages).toHaveLength(0);
  });

  it("keeps colons inside the message text", () => {
    const { messages } = parseWhatsAppExport("09/12/2026, 14:03 - A: Tip: go at 8:30, no queue\n");
    expect(messages[0]?.text).toBe("Tip: go at 8:30, no queue");
  });

  it("handles Windows line endings", () => {
    const { messages } = parseWhatsAppExport("09/12/2026, 14:03 - A: one\r\n09/12/2026, 14:04 - B: two\r\n");
    expect(messages.map((m) => m.text)).toEqual(["one", "two"]);
  });

  it.each(["amsterdam-oost-neighbours", "utrecht-expats", "rotterdam-foodies"])(
    "parses the synthetic %s export",
    (name) => {
      const text = readFileSync(new URL(`../data/communities/${name}.txt`, import.meta.url), "utf8");
      const { messages, skipped } = parseWhatsAppExport(text);
      expect(messages.length).toBeGreaterThanOrEqual(50);
      expect(skipped).toBe(3);
      for (const m of messages) {
        expect(m.timestamp).toMatch(/^2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
        expect(m.author.length).toBeGreaterThan(0);
      }
    },
  );
});
