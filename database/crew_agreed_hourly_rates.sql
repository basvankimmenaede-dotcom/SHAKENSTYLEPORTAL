-- Crew hourly rates are negotiated freelancer purchase rates, independent of Rentman
-- sales rates and employee contract hours. Apply to the SHAKENSTYLE Supabase project.
-- Server-only: no access granted to anon/authenticated Data API roles.
begin;
create table if not exists public.crew_agreed_hourly_rates (
 id uuid primary key default gen_random_uuid(),
 crew_member_id uuid not null references public.crew_portal_members(id) on delete restrict,
 valid_from date not null,
 hourly_rate_eur numeric(8,2) not null check (hourly_rate_eur > 0 and hourly_rate_eur <= 999),
 note text check (note is null or char_length(note) <= 300),
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 unique(crew_member_id,valid_from)
);
create index if not exists crew_agreed_hourly_rates_lookup
 on public.crew_agreed_hourly_rates (crew_member_id, valid_from desc);
alter table public.crew_agreed_hourly_rates enable row level security;
revoke all on public.crew_agreed_hourly_rates from anon, authenticated;
-- Application accesses this table exclusively from server-side admin client
-- after requireAdmin/finance permission checks.
grant select,insert on public.crew_agreed_hourly_rates to service_role;
commit;
