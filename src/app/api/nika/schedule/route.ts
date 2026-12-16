import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDate, todayIso } from "@/lib/dates";
import { formatRanges, nextWeekStart, parseSchedule, scheduleTemplate, weekDays, WEEKDAY_SHORT } from "@/lib/schedule";
import { nikaAuthorized, nikaConfigured } from "@/server/nika";
import { loadSchedule, saveSchedule } from "@/server/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Weekly hours of an agent for an external bot (e.g. the call-centre Telegram bot), docs/NIKA.md.
 * Auth: Authorization: Bearer NIKA_API_KEY. The agent is identified by CRM login e-mail.
 *   GET  ?email=…            → next week's template (pre-filled with saved hours) and saved hours
 *   POST { email, besedilo, shrani } → parses the filled template; with shrani=true also saves it
 */
async function agentByEmail(email: string) {
  const { data } = await createAdminClient()
    .from("profiles")
    .select("id, first_name, last_name")
    .ilike("email", email.trim())
    .in("role", ["agent", "owner"])
    .eq("is_active", true)
    .maybeSingle();
  return data as { id: string; first_name: string; last_name: string } | null;
}

function summaryLines(monday: string, days: Record<string, [number, number][]>) {
  return weekDays(monday).map((d, i) => `${WEEKDAY_SHORT[i]} ${formatDate(d).slice(0, 6)}: ${d in days ? formatRanges(days[d]) : "ni vpisano (9–19)"}`);
}

export async function GET(req: NextRequest) {
  if (!nikaConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!nikaAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const agent = await agentByEmail(req.nextUrl.searchParams.get("email") ?? "");
  if (!agent) return NextResponse.json({ ok: false, error: "Zastopnik s to e-pošto ne obstaja ali ni aktiven." });
  const monday = nextWeekStart(todayIso());
  const saved = Object.fromEntries((await loadSchedule([agent.id], monday, weekDays(monday)[4])).get(agent.id) ?? []);
  return NextResponse.json({ ok: true, zastopnik: agent.first_name, teden_od: monday, predloga: scheduleTemplate(monday, saved), povzetek: summaryLines(monday, saved) });
}

const postSchema = z.object({ email: z.string().email(), besedilo: z.string().max(2000), shrani: z.boolean().default(false) });

export async function POST(req: NextRequest) {
  if (!nikaConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!nikaAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const v = postSchema.safeParse(await req.json().catch(() => null));
  if (!v.success) return NextResponse.json({ ok: false, error: "Manjka email ali besedilo." });
  const agent = await agentByEmail(v.data.email);
  if (!agent) return NextResponse.json({ ok: false, error: "Zastopnik s to e-pošto ne obstaja ali ni aktiven." });
  const p = parseSchedule(v.data.besedilo, nextWeekStart(todayIso()));
  if (!p) return NextResponse.json({ ok: false, error: "Besedilo se mora začeti z #urnik." });
  if (p.errors.length) return NextResponse.json({ ok: false, error: "Popravi in pošlji znova.", napake: p.errors });
  if (weekDays(p.monday)[4] <= todayIso()) return NextResponse.json({ ok: false, error: "Ta teden je že mimo." });
  if (!Object.keys(p.days).length) return NextResponse.json({ ok: false, error: "Ni vpisanega nobenega dne." });
  if (v.data.shrani) await saveSchedule(agent.id, agent.id, p.days);
  return NextResponse.json({ ok: true, shranjeno: v.data.shrani, teden_od: p.monday, povzetek: summaryLines(p.monday, p.days) });
}
