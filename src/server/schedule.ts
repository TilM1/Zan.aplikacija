import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, formatDate, localDateTimeToIso, localParts, todayIso } from "@/lib/dates";
import { BOOKED_DURATION_MINUTES, DEFAULT_DAY, freeGridSlots, minutesToHm, spokenTime, type Range } from "@/lib/schedule";

export interface Agent {
  id: string;
  first_name: string;
  last_name: string;
}

/** Active field agents (role agent or owner) that appear in the schedule. */
export async function activeAgents(): Promise<Agent[]> {
  const { data } = await createAdminClient()
    .from("profiles")
    .select("id, first_name, last_name, role")
    .in("role", ["agent", "owner"])
    .eq("is_active", true)
    .order("first_name");
  return (data ?? []) as Agent[];
}

export async function loadSchedule(agentIds: string[], from: string, to: string): Promise<Map<string, Map<string, Range[]>>> {
  const out = new Map<string, Map<string, Range[]>>();
  if (!agentIds.length) return out;
  const { data, error } = await createAdminClient()
    .from("agent_schedule")
    .select("agent_id, day, ranges")
    .in("agent_id", agentIds)
    .gte("day", from)
    .lte("day", to);
  if (error) throw error;
  for (const r of data ?? []) {
    if (!out.has(r.agent_id)) out.set(r.agent_id, new Map());
    out.get(r.agent_id)!.set(r.day as string, r.ranges as Range[]);
  }
  return out;
}

export async function saveSchedule(agentId: string, actorId: string, days: Record<string, Range[]>): Promise<void> {
  const rows = Object.entries(days).map(([day, ranges]) => ({ agent_id: agentId, day, ranges, updated_by: actorId }));
  if (!rows.length) return;
  const { error } = await createAdminClient().from("agent_schedule").upsert(rows, { onConflict: "agent_id,day" });
  if (error) throw error;
}

export interface FreeSlot {
  /** ISO with offset as returned to the AI caller, e.g. 2026-12-18T17:00:00.000Z */
  start: string;
  date: string;
  time: string;
  spoken: string;
  agent_id: string;
  agent_name: string;
}

/**
 * Free start times from tomorrow for `days` days, per agent: grid times inside
 * the agent's hours (default 9–19 on weekdays when not filled in), ≥ 2 h from
 * the agent's scheduled appointments. Never today, never on weekends unless
 * the agent entered hours for that day.
 */
export async function freeSlots(opts: { days?: number; agentIds?: string[]; now?: Date } = {}): Promise<FreeSlot[]> {
  const today = todayIso(opts.now);
  const from = addDays(today, 1);
  const to = addDays(today, Math.min(Math.max(opts.days ?? 7, 1), 21));
  const agents = (await activeAgents()).filter((a) => !opts.agentIds || opts.agentIds.includes(a.id));
  const ids = agents.map((a) => a.id);
  const schedule = await loadSchedule(ids, from, to);

  const { data: appts, error } = await createAdminClient()
    .from("appointments")
    .select("agent_id, scheduled_at")
    .in("agent_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])
    .eq("status", "scheduled")
    .gte("scheduled_at", localDateTimeToIso(addDays(from, -1), "00:00"))
    .lt("scheduled_at", localDateTimeToIso(addDays(to, 2), "00:00"));
  if (error) throw error;
  const busy = new Map<string, { start: number }[]>(); // key agent|date
  for (const a of appts ?? []) {
    const p = localParts(a.scheduled_at as string);
    const [h, m] = p.time.split(":").map(Number);
    const key = `${a.agent_id}|${p.date}`;
    if (!busy.has(key)) busy.set(key, []);
    busy.get(key)!.push({ start: h * 60 + m });
  }

  const out: FreeSlot[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const weekend = [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());
    for (const a of agents) {
      if (weekend && !schedule.get(a.id)?.has(date)) continue;
      const ranges = schedule.get(a.id)?.get(date) ?? DEFAULT_DAY; // not filled in → default 9–19
      for (const s of freeGridSlots(ranges, busy.get(`${a.id}|${date}`) ?? [])) {
        const time = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
        out.push({ start: localDateTimeToIso(date, time), date, time, spoken: spokenTime(s), agent_id: a.id, agent_name: a.first_name });
      }
    }
  }
  return out.sort((x, y) => x.start.localeCompare(y.start) || x.agent_name.localeCompare(y.agent_name));
}

const DAY_NAMES = ["nedelja", "ponedeljek", "torek", "sreda", "četrtek", "petek", "sobota"];

/** Compact, LLM-friendly view: per date, the free times and which agents are free. */
export function slotsForCaller(slots: FreeSlot[]) {
  const byDate = new Map<string, Map<string, { start: string; ura: string; izgovori: string; zastopniki: string[] }>>();
  for (const s of slots) {
    if (!byDate.has(s.date)) byDate.set(s.date, new Map());
    const m = byDate.get(s.date)!;
    if (!m.has(s.time)) m.set(s.time, { start: s.start, ura: minutesToHm(Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3))), izgovori: s.spoken, zastopniki: [] });
    m.get(s.time)!.zastopniki.push(s.agent_name);
  }
  return [...byDate.entries()].map(([date, times]) => ({
    datum: date,
    dan: `${DAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()]}, ${formatDate(date)}`,
    termini: [...times.values()],
  }));
}

export { BOOKED_DURATION_MINUTES };
