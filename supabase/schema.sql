-- Supabase Health Monitor — Application Database Schema
-- Execute this script ONLY against the application's own Supabase PostgreSQL database.
-- Do NOT run this script against monitored external Supabase projects.

create extension if not exists pgcrypto;

-- 1. Linked Supabase Accounts (organizational metadata only)
create table if not exists public.supabase_accounts (
  id uuid primary key default gen_random_uuid(),
  linked_email text not null,
  display_name text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_supabase_accounts_email_nonempty check (char_length(trim(linked_email)) > 3),
  constraint chk_supabase_accounts_name_nonempty check (char_length(trim(display_name)) > 0)
);

create unique index if not exists idx_supabase_accounts_email_lower
  on public.supabase_accounts (lower(linked_email));

-- 2. Monitored Supabase Projects (includes system-managed Application Database)
create table if not exists public.supabase_projects (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.supabase_accounts(id) on delete restrict,
  name text not null,
  project_url text not null,
  description text not null default '',
  encrypted_anon_key text,
  encrypted_service_role_key text,
  use_service_role_fallback boolean not null default false,
  monitoring_table text not null,
  monitoring_frequency text not null default 'twice_weekly',
  monitoring_enabled boolean not null default true,
  is_system boolean not null default false,
  health_status text not null default 'pending',
  last_response_time_ms integer,
  last_record_count integer,
  last_checked_at timestamptz,
  last_successful_at timestamptz,
  next_expected_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_supabase_projects_name_nonempty check (char_length(trim(name)) > 0),
  constraint chk_supabase_projects_table_valid check (monitoring_table ~ '^[a-zA-Z_][a-zA-Z0-9_]{0,62}$'),
  constraint chk_supabase_projects_frequency check (monitoring_frequency in ('twice_weekly', 'every_two_days', 'daily')),
  constraint chk_supabase_projects_status check (health_status in (
    'healthy',
    'unreachable',
    'auth_failed',
    'permission_denied',
    'config_error',
    'possibly_paused',
    'unknown',
    'disabled',
    'pending'
  )),
  constraint chk_supabase_projects_system_or_account check (is_system = true or account_id is not null),
  constraint chk_supabase_projects_response_time check (last_response_time_ms is null or last_response_time_ms >= 0),
  constraint chk_supabase_projects_record_count check (last_record_count is null or last_record_count >= 0)
);

create unique index if not exists idx_supabase_projects_single_system
  on public.supabase_projects (is_system)
  where is_system = true;

create unique index if not exists idx_supabase_projects_url_unique
  on public.supabase_projects (lower(project_url));

create index if not exists idx_supabase_projects_account_id
  on public.supabase_projects (account_id);

create index if not exists idx_supabase_projects_due
  on public.supabase_projects (monitoring_enabled, next_expected_at);

-- 3. Batch Scheduler Executions
create table if not exists public.scheduler_runs (
  id uuid primary key default gen_random_uuid(),
  execution_type text not null,
  status text not null,
  lock_key text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_ms integer,
  projects_due integer not null default 0,
  projects_checked integer not null default 0,
  successful_checks integer not null default 0,
  failed_checks integer not null default 0,
  error_summary text,
  created_at timestamptz not null default now(),
  constraint chk_scheduler_runs_type check (execution_type in ('scheduled', 'manual')),
  constraint chk_scheduler_runs_status check (status in ('running', 'completed', 'partial_failure', 'failed')),
  constraint chk_scheduler_runs_counts check (
    projects_due >= 0 and projects_checked >= 0 and successful_checks >= 0 and failed_checks >= 0
  )
);

create unique index if not exists idx_scheduler_runs_active_lock
  on public.scheduler_runs (lock_key)
  where status = 'running';

create index if not exists idx_scheduler_runs_started_at
  on public.scheduler_runs (started_at desc);

-- 4. Individual Monitoring Execution Logs
create table if not exists public.monitoring_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.supabase_projects(id) on delete cascade,
  scheduler_run_id uuid references public.scheduler_runs(id) on delete set null,
  execution_type text not null,
  started_at timestamptz not null,
  completed_at timestamptz not null,
  execution_duration_ms integer not null,
  response_time_ms integer,
  record_count integer,
  result_status text not null,
  error_code text,
  error_message text,
  retry_count integer not null default 0,
  created_at timestamptz not null default now(),
  constraint chk_monitoring_logs_type check (execution_type in ('scheduled', 'manual')),
  constraint chk_monitoring_logs_status check (result_status in (
    'healthy',
    'unreachable',
    'auth_failed',
    'permission_denied',
    'config_error',
    'possibly_paused',
    'unknown',
    'disabled',
    'pending'
  )),
  constraint chk_monitoring_logs_duration check (execution_duration_ms >= 0),
  constraint chk_monitoring_logs_response check (response_time_ms is null or response_time_ms >= 0),
  constraint chk_monitoring_logs_record_count check (record_count is null or record_count >= 0),
  constraint chk_monitoring_logs_retry check (retry_count >= 0)
);

create index if not exists idx_monitoring_logs_project_started
  on public.monitoring_logs (project_id, started_at desc);

create index if not exists idx_monitoring_logs_started_at
  on public.monitoring_logs (started_at desc);

create index if not exists idx_monitoring_logs_status
  on public.monitoring_logs (result_status);

-- 5. Administrator Security (TOTP & Recovery Codes)
create table if not exists public.admin_security (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null unique,
  totp_enabled boolean not null default false,
  encrypted_totp_secret text,
  pending_encrypted_totp_secret text,
  last_totp_step bigint,
  recovery_code_hashes jsonb not null default '[]'::jsonb,
  failed_totp_attempts integer not null default 0,
  totp_locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_admin_security_attempts check (failed_totp_attempts >= 0)
);

-- 6. Hashed Email OTP Challenges
create table if not exists public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null,
  otp_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  consumed_at timestamptz,
  invalidated_at timestamptz,
  created_at timestamptz not null default now(),
  constraint chk_otp_challenges_attempts check (attempts >= 0 and max_attempts > 0)
);

create index if not exists idx_otp_challenges_email_created
  on public.otp_challenges (lower(admin_email), created_at desc);

-- 7. Server-Side Administrator Sessions
create table if not exists public.admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null,
  session_token_hash text not null unique,
  csrf_token_hash text not null,
  auth_stage text not null,
  totp_verified_at timestamptz,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_active_at timestamptz not null default now(),
  user_agent text,
  created_at timestamptz not null default now(),
  constraint chk_admin_sessions_stage check (auth_stage in ('otp_verified_pending_totp', 'authenticated'))
);

create index if not exists idx_admin_sessions_expires
  on public.admin_sessions (expires_at);

-- 8. Application Settings (Singleton Row)
create table if not exists public.app_settings (
  id integer primary key default 1,
  default_monitoring_frequency text not null default 'twice_weekly',
  monitoring_timeout_ms integer not null default 8000,
  history_retention_days integer not null default 90,
  timezone text not null default 'Asia/Kolkata',
  monitoring_run_time text not null default '02:00',
  daily_report_time text not null default '08:00',
  last_daily_report_date text,
  theme text not null default 'system',
  updated_at timestamptz not null default now(),
  constraint chk_app_settings_singleton check (id = 1),
  constraint chk_app_settings_frequency check (default_monitoring_frequency in ('twice_weekly', 'every_two_days', 'daily')),
  constraint chk_app_settings_timeout check (monitoring_timeout_ms between 1000 and 20000),
  constraint chk_app_settings_retention check (history_retention_days between 7 and 365),
  constraint chk_app_settings_monitoring_time check (monitoring_run_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  constraint chk_app_settings_report_time check (daily_report_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  constraint chk_app_settings_theme check (theme in ('light', 'dark', 'system'))
);

alter table public.supabase_projects
  add column if not exists last_record_count integer;
alter table public.monitoring_logs
  add column if not exists record_count integer;
alter table public.app_settings
  add column if not exists monitoring_run_time text not null default '02:00';
alter table public.app_settings
  add column if not exists daily_report_time text not null default '08:00';
alter table public.app_settings
  add column if not exists last_daily_report_date text;

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- Updated-at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_supabase_accounts_updated_at on public.supabase_accounts;
create trigger trg_supabase_accounts_updated_at
  before update on public.supabase_accounts
  for each row execute function public.set_updated_at();

drop trigger if exists trg_supabase_projects_updated_at on public.supabase_projects;
create trigger trg_supabase_projects_updated_at
  before update on public.supabase_projects
  for each row execute function public.set_updated_at();

drop trigger if exists trg_admin_security_updated_at on public.admin_security;
create trigger trg_admin_security_updated_at
  before update on public.admin_security
  for each row execute function public.set_updated_at();

drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at
  before update on public.app_settings
  for each row execute function public.set_updated_at();

-- Strict Row Level Security & Permissions
-- Block ALL direct access from anonymous and authenticated PostgREST clients.
-- Only the backend server using SUPABASE_SERVICE_ROLE_KEY may access these tables.

alter table public.supabase_accounts enable row level security;
alter table public.supabase_projects enable row level security;
alter table public.scheduler_runs enable row level security;
alter table public.monitoring_logs enable row level security;
alter table public.admin_security enable row level security;
alter table public.otp_challenges enable row level security;
alter table public.admin_sessions enable row level security;
alter table public.app_settings enable row level security;

revoke all on table public.supabase_accounts from anon, authenticated, public;
revoke all on table public.supabase_projects from anon, authenticated, public;
revoke all on table public.scheduler_runs from anon, authenticated, public;
revoke all on table public.monitoring_logs from anon, authenticated, public;
revoke all on table public.admin_security from anon, authenticated, public;
revoke all on table public.otp_challenges from anon, authenticated, public;
revoke all on table public.admin_sessions from anon, authenticated, public;
revoke all on table public.app_settings from anon, authenticated, public;
