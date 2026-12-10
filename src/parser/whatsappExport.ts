import type { ParsedMessage } from "../types.js";

/**
 * Parser for WhatsApp "Export chat" .txt files.
 *
 * There is no single export format. It depends on the phone (iOS vs Android)
 * and the phone's locale. This parser handles the common shapes:
 *
 *   Android, 24h:  09/12/2026, 14:03 - Anna: Any coffee tips?
 *   Android, 12h:  12/9/26, 2:03 PM - Anna: Any coffee tips?
 *   iOS, 24h:      [09/12/2026, 14:03:22] Anna: Any coffee tips?
 *   iOS, 12h:      [12/9/26, 2:03:22 PM] Anna: Any coffee tips?
 *
 * Quirks it deals with:
 * - Messages spanning several lines (continuation lines have no timestamp).
 * - System lines ("Messages and calls are end-to-end encrypted", "X joined"),
 *   which are skipped.
 * - Media placeholders ("<Media omitted>", "image omitted"), flagged isMedia.
 * - Invisible Unicode: iOS puts U+200E (left-to-right mark) before system and
 *   media lines, and newer iOS versions put U+202F (narrow no-break space)
 *   before AM/PM.
 * - Day/month order: detected per file. If any date has a first number > 12
 *   it's day-first; if any second number > 12 it's month-first; otherwise we
 *   assume day-first (the European default, and the test communities are Dutch).
 */

const HEADER =
  /^\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*([AaPp])\.?\s?[Mm]\.?)?\]?(?:\s+-\s+|\s+)(.*)$/;

const MEDIA =
  /^(<media omitted>|<attached: .+>|(image|video|audio|sticker|gif|document|contact card) omitted|.+\(file attached\))$/i;

const DELETED = /^(this message was deleted|you deleted this message|this message was edited)$/i;

/** Remove direction marks and normalise odd spaces so the regex sees plain text. */
function clean(line: string): string {
  return line
    .replace(/[‎‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/[  ]/g, " ")
    .trimEnd();
}

type Order = "dmy" | "mdy";

function detectOrder(lines: string[]): Order {
  let dayFirstEvidence = false;
  let monthFirstEvidence = false;
  for (const raw of lines) {
    const m = HEADER.exec(clean(raw));
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12) dayFirstEvidence = true;
    if (b > 12) monthFirstEvidence = true;
  }
  if (monthFirstEvidence && !dayFirstEvidence) return "mdy";
  return "dmy";
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toIso(m: RegExpExecArray, order: Order): string | null {
  const first = Number(m[1]);
  const second = Number(m[2]);
  let year = Number(m[3]);
  let hour = Number(m[4]);
  const minute = Number(m[5]);
  const second_ = m[6] ? Number(m[6]) : 0;
  const ampm = m[7]?.toLowerCase();

  const day = order === "dmy" ? first : second;
  const month = order === "dmy" ? second : first;
  if (year < 100) year += 2000;
  if (ampm === "p" && hour < 12) hour += 12;
  if (ampm === "a" && hour === 12) hour = 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second_)}`;
}

export interface ParseResult {
  messages: ParsedMessage[];
  /** Lines that looked like a header but couldn't be read, plus skipped system lines. */
  skipped: number;
}

export function parseWhatsAppExport(content: string): ParseResult {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const order = detectOrder(lines);
  const messages: ParsedMessage[] = [];
  let skipped = 0;
  // True while we're inside a system line, so its continuation lines are dropped too.
  let inSystem = false;

  for (const raw of lines) {
    const line = clean(raw);
    const m = HEADER.exec(line);

    if (!m) {
      // Continuation of the previous message (multi-line text).
      if (inSystem) continue;
      const last = messages.at(-1);
      if (last && line.length > 0) last.text += `\n${line}`;
      continue;
    }

    const timestamp = toIso(m, order);
    const rest = m[8] ?? "";
    const sep = rest.indexOf(": ");
    if (!timestamp || sep <= 0) {
      // No "Author: " part means a system line ("Anna joined", "You created group ...").
      skipped++;
      inSystem = true;
      continue;
    }

    const author = rest.slice(0, sep).trim();
    const text = rest.slice(sep + 2).trim();

    // iOS writes system lines ("X created group", the encryption notice) as if
    // the group itself sent them, and marks the text with U+200E. Media
    // placeholders carry the same mark, so those are kept.
    const iosSystem = raw.includes(": ‎") && !MEDIA.test(text);
    if (iosSystem || /end-to-end encrypted/i.test(text) || DELETED.test(text)) {
      skipped++;
      inSystem = true;
      continue;
    }

    inSystem = false;
    messages.push({
      index: messages.length,
      timestamp,
      author,
      text,
      isMedia: MEDIA.test(text),
    });
  }

  return { messages, skipped };
}
