-- Purge step 1: jobs becomes a self-serve call record.
-- Run by hand in the Supabase SQL editor on 2026-12-25.
-- Recorded here so a fresh clone builds the same schema.

alter table public.jobs alter column router_model drop not null;
alter table public.jobs alter column address drop not null;

drop policy if exists "jobs select own" on public.jobs;
create policy "jobs select own"
on public.jobs
for select
to authenticated
using (assigned_tech_id = auth.uid());

drop policy if exists "jobs insert own" on public.jobs;
create policy "jobs insert own"
on public.jobs
for insert
to authenticated
with check (assigned_tech_id = auth.uid());