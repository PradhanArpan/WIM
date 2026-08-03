-- WIM cloud ingestion control plane.
-- This migration uses wim_ prefixes so it can coexist with the recovered
-- singular/plural schemas until the live database contract is reconciled.

create extension if not exists pgcrypto;

create table if not exists public.wim_ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  connector text not null,
  mode text not null,
  status text not null check (status in ('running', 'done', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  discovered_count integer not null default 0 check (discovered_count >= 0),
  deleted_count integer not null default 0 check (deleted_count >= 0),
  processed_count integer not null default 0 check (processed_count >= 0),
  note text
);

create table if not exists public.wim_ingestion_cursors (
  connector text primary key,
  delta_link text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.wim_source_items (
  id uuid primary key default gen_random_uuid(),
  connector text not null,
  item_id text not null,
  parent_item_id text,
  item_kind text not null check (item_kind in ('file', 'folder')),
  name text not null,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  mime_type text,
  e_tag text,
  c_tag text,
  last_modified_at timestamptz,
  web_url text,
  status text not null default 'discovered'
    check (status in ('discovered', 'hashed', 'classified', 'processed', 'quarantined', 'deleted')),
  content_hash_sha256 text check (
    content_hash_sha256 is null or content_hash_sha256 ~ '^[0-9a-f]{64}$'
  ),
  metadata jsonb not null default '{}'::jsonb,
  discovered_at timestamptz not null default now(),
  hashed_at timestamptz,
  processed_at timestamptz,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (connector, item_id)
);

create index if not exists wim_source_items_parent_idx
  on public.wim_source_items (connector, parent_item_id);
create index if not exists wim_source_items_status_idx
  on public.wim_source_items (connector, status, item_kind);
create index if not exists wim_source_items_hash_idx
  on public.wim_source_items (content_hash_sha256)
  where content_hash_sha256 is not null;

create table if not exists public.wim_schema_families (
  schema_id text primary key,
  logical_dataset_id text not null,
  registry_version integer not null check (registry_version > 0),
  status text not null check (status in ('planning_seed', 'validated', 'retired')),
  definition jsonb not null,
  updated_at timestamptz not null default now()
);

create or replace function public.wim_set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists wim_ingestion_cursors_updated_at on public.wim_ingestion_cursors;
create trigger wim_ingestion_cursors_updated_at
before update on public.wim_ingestion_cursors
for each row execute function public.wim_set_updated_at();

drop trigger if exists wim_source_items_updated_at on public.wim_source_items;
create trigger wim_source_items_updated_at
before update on public.wim_source_items
for each row execute function public.wim_set_updated_at();

drop trigger if exists wim_schema_families_updated_at on public.wim_schema_families;
create trigger wim_schema_families_updated_at
before update on public.wim_schema_families
for each row execute function public.wim_set_updated_at();

alter table public.wim_ingestion_runs enable row level security;
alter table public.wim_ingestion_cursors enable row level security;
alter table public.wim_source_items enable row level security;
alter table public.wim_schema_families enable row level security;

revoke all on public.wim_ingestion_runs from anon, authenticated;
revoke all on public.wim_ingestion_cursors from anon, authenticated;
revoke all on public.wim_source_items from anon, authenticated;
revoke all on public.wim_schema_families from anon, authenticated;

grant all on public.wim_ingestion_runs to service_role;
grant all on public.wim_ingestion_cursors to service_role;
grant all on public.wim_source_items to service_role;
grant all on public.wim_schema_families to service_role;

comment on table public.wim_source_items is
  'Metadata and content identity for OneDrive source items; no source file bytes are stored here.';
comment on table public.wim_ingestion_cursors is
  'Durable Microsoft Graph delta links committed only after source-item updates succeed.';
comment on table public.wim_schema_families is
  'Versioned schema-to-dataset adapter definitions; planning seeds require validation before publication.';
