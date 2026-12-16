import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "./harness";

let db: TestDb;
let owner: string, maks: string, nika: string;

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createUser("owner", "Zan", "6");
  maks = await db.createUser("agent", "Maks", "4.5");
  nika = await db.createUser("caller", "Nika");
});
afterAll(async () => db?.close());

describe("agent schedule (/urnik) and AI caller bookings", () => {
  it("stores one row per agent and day, server only", async () => {
    await db.query(`insert into agent_schedule (agent_id, day, ranges, updated_by) values ($1, '2026-12-21', '[[540,780],[900,1140]]', $1)`, [maks]);
    await db.query(
      `insert into agent_schedule (agent_id, day, ranges, updated_by) values ($1, '2026-12-21', '[]', $1)
       on conflict (agent_id, day) do update set ranges = excluded.ranges`,
      [maks],
    );
    expect((await db.one<{ ranges: unknown }>(`select ranges from agent_schedule where agent_id = $1`, [maks])).ranges).toEqual([]);
    await expect(db.query(`insert into agent_schedule (agent_id, day, ranges) values ($1, '2026-12-22', '{}')`, [maks])).rejects.toThrow();
    await expect(db.asUser(owner, `select * from agent_schedule`)).rejects.toThrow(/permission/);
  });

  it("accepts urnik Telegram submissions", async () => {
    await db.query(
      `insert into telegram_submissions (chat_id, message_id, telegram_user_id, actor_id, command, payload) values (1, 1, 1, $1, 'urnik', '{}')`,
      [maks],
    );
    await expect(
      db.query(`insert into telegram_submissions (chat_id, message_id, telegram_user_id, actor_id, command, payload) values (1, 2, 1, $1, 'neki', '{}')`, [maks]),
    ).rejects.toThrow();
  });

  it("an AI caller profile books a 60-min appointment credited to itself", async () => {
    const res = await db.rpc<{ customer_id: string; appointment_id: string }>("crm_create_customer_with_appointment", {
      p_actor: nika,
      p_customer: { first_name: "Žan", last_name: "Test", phone: "+38630420383", email: null, address: "Dunajska cesta 176, Ljubljana", postal_code: "", city: "Ljubljana" },
      p_appointment: { agent_id: owner, scheduled_at: "2026-12-18T16:30:00Z", duration_minutes: 60, note: "Termin dogovorila AI klicateljica (Nika)." },
    });
    const a = await db.one<{ caller_id: string; agent_id: string; duration_minutes: number }>(
      `select caller_id, agent_id, duration_minutes from appointments where id = $1`,
      [res.appointment_id],
    );
    expect(a).toEqual({ caller_id: nika, agent_id: owner, duration_minutes: 60 });
  });
});
