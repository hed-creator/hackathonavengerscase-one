-- Run in the Supabase SQL editor. Keep the service-role key server-side only.
create table if not exists public.chat_sessions (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.demo_orders (
  id text primary key,
  created_at timestamptz not null default now(),
  status text not null default 'Ожидает подтверждения оператора',
  payload jsonb not null
);
alter table public.chat_sessions enable row level security;
alter table public.demo_orders enable row level security;
-- No anon/authenticated policies are added; the application uses service-role REST calls on the server.
