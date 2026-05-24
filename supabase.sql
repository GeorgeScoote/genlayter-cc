create extension if not exists pgcrypto;

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  criteria text not null,
  amount numeric not null check (amount > 0),
  deadline date not null,
  status text not null check (status in ('open', 'submitted', 'judged_pass', 'judged_fail')),
  delivery text default '',
  verdict jsonb,
  creator text,
  claimed_by text,
  submitted_by text,
  judged_by text,
  chain_record jsonb not null default jsonb_build_object(
    'network', 'bradbury',
    'contractTaskId', null,
    'createTxHash', null,
    'verdictTxHash', null
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_created_at_idx on public.tasks (created_at desc);
create index if not exists tasks_status_idx on public.tasks (status);
create index if not exists tasks_creator_idx on public.tasks (creator);

alter table public.tasks enable row level security;

create policy "service role can manage tasks"
on public.tasks
for all
using (auth.role() = 'service_role')
with check (auth.role() = 'service_role');
