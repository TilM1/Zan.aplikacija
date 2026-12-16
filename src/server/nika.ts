import "server-only";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, formatDate, formatTime, localParts, todayIso, weekStart } from "@/lib/dates";
import { normalizePhone } from "@/lib/phone";
import { BOOKED_DURATION_MINUTES } from "@/lib/schedule";
import { callWorkflow } from "@/server/workflow";
import { freeSlots } from "@/server/schedule";

/**
 * AI caller ("Nika", ElevenLabs) integration, docs/NIKA.md.
 *   NIKA_API_KEY     shared secret, sent by the caller's tools as "Authorization: Bearer <key>"
 *   NIKA_CALLER_ID   CRM profile id (role caller) credited for AI-booked appointments
 */
export function nikaConfigured(): boolean {
  return (process.env.NIKA_API_KEY ?? "").length >= 32 && !!process.env.NIKA_CALLER_ID;
}

export function nikaAuthorized(authHeader: string | null): boolean {
  const key = process.env.NIKA_API_KEY ?? "";
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const a = Buffer.from(token);
  const b = Buffer.from(key);
  return key.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}

export const bookingSchema = z.object({
  start: z.string().min(10).max(40),
  ime: z.string().trim().min(1).max(80),
  priimek: z.string().trim().min(1).max(80),
  telefon: z.string().trim().min(6).max(30),
  naslov: z.string().trim().max(200).default(""),
  kraj: z.string().trim().max(80).default(""),
  posta: z.string().trim().max(10).default(""),
  zastopnik: z.string().trim().max(80).optional(),
  opomba: z.string().trim().max(1000).optional(),
});
export type BookingInput = z.infer<typeof bookingSchema>;

export type BookingResult =
  | { ok: true; appointment_id: string; customer_id: string; zastopnik: string; datum: string; ura: string }
  | { ok: false; error: string; prosti_termini_isti_dan?: string[] };

export async function bookForNika(input: BookingInput): Promise<BookingResult> {
  const startMs = Date.parse(input.start);
  if (Number.isNaN(startMs)) return { ok: false, error: "Neveljaven start. Uporabi niz start iz prosti_termini." };
  const startIso = new Date(startMs).toISOString();
  const { date } = localParts(startIso);
  if (date <= todayIso()) return { ok: false, error: "Termin mora biti najprej jutri." };

  const slots = await freeSlots({ days: 21 });
  const atTime = slots.filter((s) => s.start === startIso);
  if (!atTime.length) {
    const sameDay = [...new Set(slots.filter((s) => s.date === date).map((s) => s.spoken))];
    return { ok: false, error: "Ta ura ni več prosta.", prosti_termini_isti_dan: sameDay };
  }

  // Prefer the agent the customer was told about; else the one with fewer appointments that week
  let chosen = input.zastopnik ? atTime.find((s) => s.agent_name.toLowerCase() === input.zastopnik!.toLowerCase()) : undefined;
  if (!chosen) {
    const monday = weekStart(date);
    const { data: week } = await createAdminClient()
      .from("appointments")
      .select("agent_id")
      .in("agent_id", atTime.map((s) => s.agent_id))
      .eq("status", "scheduled")
      .gte("scheduled_at", `${monday}T00:00:00Z`)
      .lt("scheduled_at", `${addDays(monday, 7)}T00:00:00Z`);
    const load = (id: string) => (week ?? []).filter((w) => w.agent_id === id).length;
    chosen = [...atTime].sort((x, y) => load(x.agent_id) - load(y.agent_id))[0];
  }

  const actor = process.env.NIKA_CALLER_ID!;
  const phone = normalizePhone(input.telefon) ?? input.telefon;
  const note = ["Termin dogovorila AI klicateljica (Nika).", input.opomba].filter(Boolean).join(" ");
  const appointment = { agent_id: chosen.agent_id, scheduled_at: startIso, duration_minutes: BOOKED_DURATION_MINUTES, note };

  const { data: existing } = await createAdminClient()
    .from("customers")
    .select("id")
    .eq("phone_normalized", phone)
    .is("archived_at", null)
    .limit(2);

  let res: { customer_id?: string; appointment_id: string };
  if (existing?.length === 1) {
    res = await callWorkflow<{ appointment_id: string }>("crm_schedule_appointment", {
      p_actor: actor,
      p_customer_id: existing[0].id,
      p_appointment: appointment,
    });
    res.customer_id = existing[0].id;
  } else {
    res = await callWorkflow<{ customer_id: string; appointment_id: string }>("crm_create_customer_with_appointment", {
      p_actor: actor,
      p_customer: {
        first_name: input.ime,
        last_name: input.priimek,
        phone,
        email: null,
        address: [input.naslov, input.kraj].filter(Boolean).join(", "),
        postal_code: input.posta,
        city: input.kraj || null,
      },
      p_appointment: appointment,
    });
  }
  return {
    ok: true,
    appointment_id: res.appointment_id,
    customer_id: res.customer_id!,
    zastopnik: chosen.agent_name,
    datum: formatDate(startIso),
    ura: formatTime(startIso),
  };
}
