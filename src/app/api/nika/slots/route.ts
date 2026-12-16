import { NextResponse, type NextRequest } from "next/server";
import { nikaAuthorized, nikaConfigured } from "@/server/nika";
import { freeSlots, slotsForCaller } from "@/server/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Free appointment start times for the AI caller (docs/NIKA.md).
 * GET /api/nika/slots?dni=7  (Authorization: Bearer NIKA_API_KEY)
 * Only from tomorrow, only inside the agents' weekly hours (/urnik), 2 h apart.
 */
export async function GET(req: NextRequest) {
  if (!nikaConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!nikaAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const days = Number(req.nextUrl.searchParams.get("dni") ?? 7) || 7;
  try {
    const dnevi = slotsForCaller(await freeSlots({ days }));
    return NextResponse.json({
      navodilo: "Ponudi samo ure iz tega seznama. Za rezervacijo pošlji start dobesedno. Polje zastopniki pove, kdo je takrat prost.",
      dnevi,
      ni_terminov: dnevi.length === 0,
    });
  } catch (e) {
    console.error("[nika] slots failed", e);
    return NextResponse.json({ error: "Napaka pri branju terminov." }, { status: 500 });
  }
}
