-- Run after 0001 + 0002 + 0003. Each block raises on failure and prints PASS lines on success.
\set ON_ERROR_STOP on
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111','user@example.com'), ('22222222-2222-2222-2222-222222222222','admin@example.com');
update public.profiles set role='admin' where id='22222222-2222-2222-2222-222222222222';
do $$ begin assert (select count(*) from public.audit_log) = 1, 'role change should be audited'; raise notice 'PASS role changes are audited'; end $$;

-- ---- admin curates the catalog -> audit rows ---------------------------------
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.categories (name, slug) values ('Weather','weather');
insert into public.apis (name, slug, description, website_url, base_url) values ('Open-Meteo','open-meteo','Weather API','https://open-meteo.com','https://api.open-meteo.com/v1');
update public.apis set description = 'Free weather forecast API';
do $$ declare a uuid; begin
  assert (select count(*) from public.audit_log where table_name = 'apis') = 2, 'insert + update of apis should be audited';
  select actor into a from public.audit_log where table_name='apis' and action='UPDATE';
  assert a = '22222222-2222-2222-2222-222222222222', 'audit row records the admin as actor';
  assert (select old_data->>'description' from public.audit_log where action='UPDATE' and table_name='apis') = 'Weather API', 'old value kept';
  raise notice 'PASS admin catalog changes are audited with actor and old value';
end $$;
do $$ begin assert (select count(*) from public.audit_log) >= 3; raise notice 'PASS admin can read the audit log'; end $$;
do $$ begin
  begin update public.audit_log set action = 'X'; raise exception 'AUDIT EDITED';
  exception when insufficient_privilege or sqlstate '42501' then raise notice 'PASS audit log cannot be edited (even by admins)'; end;
end $$;
do $$ begin
  begin insert into public.audit_log (action, table_name) values ('FAKE','apis'); raise exception 'AUDIT FORGED';
  exception when insufficient_privilege or sqlstate '42501' then raise notice 'PASS audit log cannot be forged'; end;
end $$;

-- ---- normal user --------------------------------------------------------------
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin assert (select count(*) from public.audit_log) = 0, 'users must not see the audit log'; raise notice 'PASS normal users cannot read the audit log'; end $$;

-- duplicate detection
insert into public.api_submissions (submitted_by, api_name, website_url, documentation_url, description)
  values (auth.uid(), 'Brand New', 'https://www.brand-new.io/', 'https://brand-new.io/docs', 'A brand new API');
do $$ begin
  begin insert into public.api_submissions (submitted_by, api_name, website_url, documentation_url, description)
    values (auth.uid(), 'Brand New again', 'http://brand-new.io', 'https://brand-new.io/d', 'dup'); raise exception 'DUPLICATE ACCEPTED';
  exception when unique_violation then raise notice 'PASS duplicate open submissions are rejected (scheme / www / slash insensitive)'; end;
end $$;
do $$ begin
  begin insert into public.api_submissions (submitted_by, api_name, website_url, documentation_url, description)
    values (auth.uid(), 'Open Meteo', 'https://open-meteo.com/', 'https://open-meteo.com/en/docs', 'already there'); raise exception 'CATALOG DUPLICATE ACCEPTED';
  exception when unique_violation then raise notice 'PASS submissions that duplicate a catalog API are rejected'; end;
end $$;
do $$ begin
  begin insert into public.api_submissions (submitted_by, api_name, website_url, documentation_url, description)
    values (auth.uid(), 'Long', 'https://long.example', 'https://long.example/d', repeat('x', 2001)); raise exception 'OVERSIZE ACCEPTED';
  exception when check_violation then raise notice 'PASS oversized submission text is rejected'; end;
end $$;

-- saved requests never hold credentials
do $$ begin
  begin insert into public.saved_requests (user_id, name, http_method, request_url, request_configuration)
    values (auth.uid(), 'leaky', 'GET', 'https://a.example/x', '{"headers":{"Authorization":"Bearer abc"}}'); raise exception 'SECRET STORED';
  exception when check_violation then raise notice 'PASS saved requests reject live Authorization headers'; end;
end $$;
do $$ begin
  begin insert into public.saved_requests (user_id, name, http_method, request_url)
    values (auth.uid(), 'leaky', 'GET', 'https://a.example/x?api_key=abcdef123456'); raise exception 'SECRET STORED';
  exception when check_violation then raise notice 'PASS saved requests reject credentials in the URL'; end;
end $$;
insert into public.saved_requests (user_id, name, http_method, request_url, request_configuration)
  values (auth.uid(), 'ok', 'GET', 'https://a.example/x?api_key=[redacted]&q=cats', '{"headers":{"Authorization":"[redacted]","Accept":"application/json"}}');
do $$ begin assert (select count(*) from public.saved_requests) = 1; raise notice 'PASS redacted saved requests are accepted'; end $$;

-- per-user ceilings
do $$ begin
  begin insert into public.collections (user_id, name) select auth.uid(), 'c' || g from generate_series(1, 101) g; raise exception 'LIMIT NOT ENFORCED';
  exception when sqlstate '54000' then raise notice 'PASS per-user collection ceiling is enforced'; end;
end $$;

-- ---- admin review rules --------------------------------------------------------
reset role; set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  begin update public.api_submissions set description = 'rewritten by admin'; raise exception 'CONTENT EDITED';
  exception when insufficient_privilege or sqlstate '42501' then raise notice 'PASS reviewers cannot rewrite a contributor''s submission'; end;
end $$;
do $$ begin
  begin update public.api_submissions set review_status = 'Rejected'; raise exception 'REJECTED WITHOUT REASON';
  exception when check_violation then raise notice 'PASS rejecting requires admin notes'; end;
end $$;
update public.api_submissions set review_status = 'Rejected', admin_notes = 'Already covered by another API';
do $$ declare r uuid; begin
  select reviewed_by into r from public.api_submissions;
  assert r = '22222222-2222-2222-2222-222222222222' and (select reviewed_at from public.api_submissions) is not null, 'reviewer recorded';
  assert (select count(*) from public.audit_log where table_name = 'api_submissions' and action = 'UPDATE') = 1, 'review audited';
  raise notice 'PASS review records reviewer and timestamp and is audited';
end $$;

-- ---- anonymous ------------------------------------------------------------------
reset role; set role anon; reset request.jwt.claim.sub;
do $$ begin
  begin perform count(*) from public.audit_log; raise exception 'ANON READ AUDIT';
  exception when insufficient_privilege or sqlstate '42501' then raise notice 'PASS anon cannot read the audit log'; end;
end $$;
reset role;
