-- =============================================================================
-- Weekly availability of field agents ("urnik") + Telegram /urnik.
--   * agent_schedule: one row per agent per day. ranges = list of [from, to]
--     in minutes after local midnight (Europe/Ljubljana), meaning "an
--     appointment may START between from and to (inclusive)".
--     Empty list = the agent is off that day. No row = not filled in.
--   * Filled in by the agents themselves via the Telegram bot (/urnik) and
--     read by the AI caller's slot API (/api/nika/slots).
--   * telegram_submissions.command also accepts 'urnik'.
-- Additive only: no existing column, row or business rule is changed.
-- =============================================================================

create table public.agent_schedule (
  agent_id uuid not null references public.profiles (id),
  day date not null,
  ranges jsonb not null default '[]'::jsonb check (jsonb_typeof(ranges) = 'array'),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (agent_id, day)
);
create index agent_schedule_day_idx on public.agent_schedule (day);
create trigger agent_schedule_updated_at before update on public.agent_schedule
  for each row execute function public.tg_set_updated_at();

-- Server (service role) only for now: the app reads it through server code
alter table public.agent_schedule enable row level security;
revoke all on table public.agent_schedule from public, anon, authenticated;
grant select, insert, update, delete on table public.agent_schedule to service_role;

alter table public.telegram_submissions drop constraint telegram_submissions_command_check;
alter table public.telegram_submissions add constraint telegram_submissions_command_check
  check (command in ('novastranka', 'novapolica', 'dodajpolico', 'urnik'));
