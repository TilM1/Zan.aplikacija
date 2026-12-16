import { revalidatePath } from "next/cache";
import { after, NextResponse, type NextRequest } from "next/server";
import { bookForNika, bookingSchema, nikaAuthorized, nikaConfigured } from "@/server/nika";
import { notifyAppointmentAgent } from "@/server/events";
import { syncAppointmentInvite } from "@/server/invites";
import { WorkflowError } from "@/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Books an appointment for the AI caller (docs/NIKA.md).
 * POST /api/nika/book  (Authorization: Bearer NIKA_API_KEY)
 * Body: { start, ime, priimek, telefon, naslov, kraj, posta?, zastopnik?, opomba? }
 * Always answers 200 with { ok }, so the caller gets the reason instead of a tool error.
 */
export async function POST(req: NextRequest) {
  if (!nikaConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!nikaAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = bookingSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: `Manjkajo podatki: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}` });
  }
  try {
    const res = await bookForNika(parsed.data);
    if (res.ok) {
      revalidatePath("/", "layout");
      after(async () => {
        await notifyAppointmentAgent(res.appointment_id, process.env.NIKA_CALLER_ID!);
        await syncAppointmentInvite(res.appointment_id);
      });
    }
    return NextResponse.json(res);
  } catch (e) {
    if (e instanceof WorkflowError) return NextResponse.json({ ok: false, error: e.message });
    console.error("[nika] booking failed", e);
    return NextResponse.json({ ok: false, error: "Rezervacija ni uspela." });
  }
}
