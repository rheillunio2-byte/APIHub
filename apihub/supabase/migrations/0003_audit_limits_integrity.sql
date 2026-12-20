-- 0003: audit log, review integrity, duplicate-submission detection, abuse limits, secret-free saved requests.
-- Apply after 0001 and 0002. Constraints are added NOT VALID so existing rows never block the migration;
-- they are enforced for every new or changed row. Run `alter table ... validate constraint <name>` once old data is clean.

-- ---------------------------------------------------------------------------
-- 1. Append-only audit log (admin-readable, written only by triggers).
-- ---------------------------------------------------------------------------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,                       -- auth.uid() of the caller; null for service-role / SQL console changes
  action text not null,             -- INSERT | UPDATE | DELETE
  table_name text not null,
  row_id text,
  old_data jsonb,
  new_data jsonb
);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
create policy "Admins read audit log" on public.audit_log for select using (public.is_admin());
create index if not exists audit_log_table_idx on public.audit_log (table_name, at desc);

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.audit_log (actor, action, table_name, row_id, old_data, new_data)
  values (auth.uid(), tg_op, tg_table_name, rec ->> 'id',
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return null;
end $$;
revoke all on function public.audit_row_change() from public;

create or replace function public.audit_log_is_append_only() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append-only' using errcode = '42501'; end $$;
drop trigger if exists audit_log_no_change on public.audit_log;
create trigger audit_log_no_change before update or delete on public.audit_log for each row execute function public.audit_log_is_append_only();

drop trigger if exists apis_audit on public.apis;
create trigger apis_audit after insert or update or delete on public.apis for each row execute function public.audit_row_change();
drop trigger if exists categories_audit on public.categories;
create trigger categories_audit after insert or update or delete on public.categories for each row execute function public.audit_row_change();
drop trigger if exists submissions_audit on public.api_submissions;
create trigger submissions_audit after update or delete on public.api_submissions for each row execute function public.audit_row_change();
drop trigger if exists profiles_role_audit on public.profiles;
create trigger profiles_role_audit after update on public.profiles for each row when (old.role is distinct from new.role) execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- 2. Review integrity: reviewers may only change the review fields, never the contributor's content.
-- ---------------------------------------------------------------------------
alter table public.api_submissions
  add column if not exists reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists reviewed_at timestamptz;

create or replace function public.guard_submission_review() returns trigger language plpgsql as $$
begin
  if (new.submitted_by, new.api_name, new.website_url, new.documentation_url, new.description, new.category_id, new.created_at)
     is distinct from
     (old.submitted_by, old.api_name, old.website_url, old.documentation_url, old.description, old.category_id, old.created_at) then
    raise exception 'submission content is immutable; only the review fields can change' using errcode = '42501';
  end if;
  if new.review_status is distinct from old.review_status then
    if new.review_status in ('Rejected', 'Needs More Information') and coalesce(btrim(new.admin_notes), '') = '' then
      raise exception 'admin_notes are required when rejecting or requesting more information' using errcode = '23514';
    end if;
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists submissions_review_guard on public.api_submissions;
create trigger submissions_review_guard before update on public.api_submissions for each row execute function public.guard_submission_review();

-- ---------------------------------------------------------------------------
-- 3. Duplicate-submission detection.
-- ---------------------------------------------------------------------------
-- host + path, lower-case, no scheme / www. / query / fragment / trailing slash.
create or replace function public.normalize_url(u text) returns text language sql immutable as $$
  select lower(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(u, ''), '^[a-z][a-z0-9+.-]*://', '', 'i'), '^www\.', '', 'i'), '[?#].*$', ''), '/+$', ''))
$$;

-- Only one open submission per website.
create unique index if not exists submissions_open_website_uniq on public.api_submissions (public.normalize_url(website_url))
  where review_status in ('Pending', 'Needs More Information');

-- A submission for a website that is already in the catalog is rejected with a clear message.
create or replace function public.reject_catalog_duplicate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.apis a where public.normalize_url(a.website_url) = public.normalize_url(new.website_url)
                                          or public.normalize_url(a.base_url) = public.normalize_url(new.website_url)) then
    raise exception 'this API is already in the catalog' using errcode = '23505';
  end if;
  return new;
end $$;
revoke all on function public.reject_catalog_duplicate() from public;
drop trigger if exists submissions_catalog_duplicate on public.api_submissions;
create trigger submissions_catalog_duplicate before insert on public.api_submissions for each row execute function public.reject_catalog_duplicate();

-- ---------------------------------------------------------------------------
-- 4. Size limits (no minimums, so existing flows are unaffected).
-- ---------------------------------------------------------------------------
alter table public.api_submissions
  add constraint submissions_lengths check (char_length(api_name) <= 200 and char_length(description) <= 2000 and char_length(website_url) <= 2048
    and char_length(documentation_url) <= 2048 and coalesce(char_length(admin_notes), 0) <= 2000) not valid;
alter table public.apis
  add constraint apis_lengths check (char_length(name) <= 200 and char_length(description) <= 2000 and char_length(slug) <= 200) not valid;
alter table public.collections
  add constraint collections_lengths check (char_length(name) <= 200 and coalesce(char_length(description), 0) <= 1000) not valid;
alter table public.saved_requests
  add constraint saved_requests_lengths check (char_length(name) <= 200 and char_length(request_url) <= 2048 and pg_column_size(request_configuration) <= 65536) not valid;

-- Per-user row ceilings so one account cannot fill the database.
create or replace function public.enforce_row_limit() returns trigger language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from %I.%I where %I = $1', tg_table_schema, tg_table_name, tg_argv[0])
    into n using (to_jsonb(new) ->> tg_argv[0])::uuid;
  if n >= tg_argv[1]::bigint then raise exception 'limit of % rows reached for %', tg_argv[1], tg_table_name using errcode = '54000'; end if;
  return new;
end $$;
drop trigger if exists favorites_limit on public.favorites;
create trigger favorites_limit before insert on public.favorites for each row execute function public.enforce_row_limit('user_id', '2000');
drop trigger if exists collections_limit on public.collections;
create trigger collections_limit before insert on public.collections for each row execute function public.enforce_row_limit('user_id', '100');
drop trigger if exists collection_apis_limit on public.collection_apis;
create trigger collection_apis_limit before insert on public.collection_apis for each row execute function public.enforce_row_limit('collection_id', '500');
drop trigger if exists saved_requests_limit on public.saved_requests;
create trigger saved_requests_limit before insert on public.saved_requests for each row execute function public.enforce_row_limit('user_id', '500');
drop trigger if exists submissions_limit on public.api_submissions;
create trigger submissions_limit before insert on public.api_submissions for each row execute function public.enforce_row_limit('submitted_by', '50');

-- ---------------------------------------------------------------------------
-- 5. Saved requests must never contain live credentials (the client redacts them; this enforces it server-side).
-- ---------------------------------------------------------------------------
alter table public.saved_requests
  add constraint saved_requests_no_secrets check (
    request_configuration::text !~* '"(authorization|proxy-authorization|x-api-key|api[_-]?key|apikey|access[_-]?token|client[_-]?secret|password|secret|cookie|token)"\s*:\s*"(?!\[redacted\]|YOUR_)'
    and request_url !~* '[?&](api[_-]?key|apikey|access[_-]?token|token|secret|password|appid|client[_-]?secret|signature)=(?!%5Bredacted%5D|\[redacted\]|YOUR_|DEMO_KEY)[^&#]+'
  ) not valid;
