/**
 * Weekly availability of field agents (pure, testable).
 *  - Agents fill in next week's hours via Telegram (/urnik).
 *  - The AI caller may only offer start times on a fixed grid (every 2 h from
 *    9:00 to 19:00) that fall inside the agent's hours, are at least 2 h away
 *    from the agent's other appointments, and are never today.
 *  - A weekday that is not filled in counts as 9:00–19:00.
 */
import { addDays, formatDate, weekStart } from "@/lib/dates";

/** [from, to] in minutes after local midnight: an appointment may START in this window (inclusive). */
export type Range = [number, number];

/** Start times offered to customers: 9:00, 11:00, …, 19:00. */
export const SLOT_GRID_MINUTES = [9, 11, 13, 15, 17, 19].map((h) => h * 60);
/** Minimum distance between two appointments of the same agent. */
export const MIN_GAP_MINUTES = 120;
/** How long an AI-booked appointment blocks the agent's calendar. */
export const BOOKED_DURATION_MINUTES = 60;
/** Hours used for a weekday the agent did not fill in: 9:00–19:00. */
export const DEFAULT_DAY: Range[] = [[9 * 60, 19 * 60]];
/** Earliest / latest start an agent may enter. */
export const DAY_MIN = 7 * 60;
export const DAY_MAX = 21 * 60;

export const WEEKDAY_SHORT = ["Pon", "Tor", "Sre", "Čet", "Pet"] as const;

/** Monday of the week after the one containing `today` (YYYY-MM-DD). */
export function nextWeekStart(today: string): string {
  return addDays(weekStart(today), 7);
}

/** Mon–Fri dates of the week starting at `monday`. */
export function weekDays(monday: string): string[] {
  return WEEKDAY_SHORT.map((_, i) => addDays(monday, i));
}

const dayLabel = (date: string, i: number) => `${WEEKDAY_SHORT[i]} ${formatDate(date).slice(0, 6)}`;

export function minutesToHm(m: number): string {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h}:${String(mm).padStart(2, "0")}` : String(h);
}

export function formatRanges(ranges: Range[]): string {
  return ranges.length ? ranges.map(([a, b]) => `${minutesToHm(a)}–${minutesToHm(b)}`).join(", ") : "prost";
}

/** Template the agent copies, fills in and sends back. Pre-filled with what is already saved. */
export function scheduleTemplate(monday: string, saved: Record<string, Range[]> = {}): string {
  const lines = weekDays(monday).map((d, i) => `${dayLabel(d, i)}: ${saved[d] ? formatRanges(saved[d]).replace(/–/g, "-") : ""}`);
  return [`#urnik ${formatDate(monday)}`, ...lines].join("\n");
}

const OFF_WORDS = new Set(["prost", "prosto", "ne", "nic", "nič", "-", "–", "x", "dopust", "off", "0"]);

function parseTime(s: string): number | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/** "9-13, 15-19" → [[540,780],[900,1140]]; "prost" → []; error text on bad input. */
export function parseRanges(text: string): { ranges: Range[] } | { error: string } {
  const t = text.trim().toLowerCase();
  if (OFF_WORDS.has(t)) return { ranges: [] };
  const ranges: Range[] = [];
  for (const part of t.split(/[,;]|\bin\b/).map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d{1,2}(?:[:.]\d{2})?)\s*(?:-|–|—|do)\s*(\d{1,2}(?:[:.]\d{2})?)$/.exec(part.replace(/^od\s+/, ""));
    if (!m) return { error: `»${part}« ni v obliki 9-13` };
    const a = parseTime(m[1]);
    const b = parseTime(m[2]);
    if (a === null || b === null) return { error: `»${part}« ni veljavna ura` };
    if (b < a) return { error: `»${part}«: konec je pred začetkom` };
    if (a < DAY_MIN || b > DAY_MAX) return { error: `»${part}«: ure morajo biti med ${minutesToHm(DAY_MIN)} in ${minutesToHm(DAY_MAX)}` };
    ranges.push([a, b]);
  }
  if (!ranges.length) return { error: "manjkajo ure (npr. 9-13) ali »prost«" };
  ranges.sort((x, y) => x[0] - y[0]);
  return { ranges };
}

const DAY_ALIASES: Record<string, number> = {
  pon: 0, ponedeljek: 0, tor: 1, torek: 1, sre: 2, sreda: 2, cet: 3, čet: 3, cetrtek: 3, četrtek: 3, pet: 4, petek: 4,
};

export type ParsedSchedule = { monday: string; days: Record<string, Range[]>; missing: string[]; errors: string[] };

/**
 * Parses a filled template. First line "#urnik <date of Monday>" (optional
 * date: defaults to `defaultMonday`). Each further line "Pon 21.12: 9-13, 15-19".
 * Days left empty are reported in `missing` and not saved.
 */
export function parseSchedule(text: string, defaultMonday: string): ParsedSchedule | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const header = /^#urnik\b\s*(.*)$/i.exec(lines[0] ?? "");
  if (!header) return null;
  let monday = defaultMonday;
  const hd = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(header[1]);
  if (hd) monday = `${hd[3]}-${hd[2].padStart(2, "0")}-${hd[1].padStart(2, "0")}`;
  const dates = weekDays(monday);
  const days: Record<string, Range[]> = {};
  const errors: string[] = [];
  for (const l of lines.slice(1)) {
    const m = /^([a-zčšž]+)\.?[^:]*:\s*(.*)$/i.exec(l);
    const idx = m ? DAY_ALIASES[m[1].toLowerCase()] : undefined;
    if (!m || idx === undefined) {
      errors.push(`Ne razumem vrstice »${l}«`);
      continue;
    }
    if (!m[2].trim()) continue;
    const r = parseRanges(m[2]);
    if ("error" in r) errors.push(`${WEEKDAY_SHORT[idx]}: ${r.error}`);
    else days[dates[idx]] = r.ranges;
  }
  const missing = dates.filter((d) => !(d in days));
  return { monday, days, missing, errors };
}

export interface BusyAppointment {
  /** minutes after local midnight of that day */
  start: number;
}

/** Grid start times (minutes) that are inside the agent's hours and ≥ 2 h from the agent's appointments that day. */
export function freeGridSlots(ranges: Range[], busy: BusyAppointment[]): number[] {
  return SLOT_GRID_MINUTES.filter(
    (s) => ranges.some(([a, b]) => s >= a && s <= b) && busy.every((x) => Math.abs(x.start - s) >= MIN_GAP_MINUTES),
  );
}

/** Slovenian spoken form of a start time, e.g. 17:00 → "ob petih popoldne" (whole hours). */
const HOUR_WORDS = ["dvanajstih", "enih", "dveh", "treh", "štirih", "petih", "šestih", "sedmih", "osmih", "devetih", "desetih", "enajstih"];
export function spokenTime(m: number): string {
  const h = Math.floor(m / 60);
  const part = h < 10 ? "zjutraj" : h < 12 ? "dopoldne" : h < 18 ? "popoldne" : "zvečer";
  const base = `ob ${HOUR_WORDS[h % 12]} ${part}`;
  return m % 60 === 30 ? `ob pol ${HOUR_WORDS[(h + 1) % 12]} ${part}` : base;
}
