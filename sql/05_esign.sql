-- =====================================================================
-- 05_esign.sql — staff document e-signing on the iPad (onboarding)
-- Uses the same employees + PIN + kiosk key as the time clock.
--
-- doc_templates     : document text, versioned. A published version never
--                     changes (only "active" can be switched off). Editing
--                     = publishing a new version.
-- doc_assignments   : "this employee should sign this template version",
--                     with owner-filled values (position, pay ...) and the
--                     owner's signature when the document needs one.
-- doc_signatures    : the signed record. Stores the exact document the
--                     employee saw (HTML), their answers, typed name, finger
--                     signature, time, device, and a server SHA-256 of all
--                     of it. Append-only: no UPDATE / DELETE.
-- esign_events      : consent declined / consent withdrawn / assignment
--                     cancelled. Append-only.
--
-- Electronic-records consent (ESIGN 15 USC 7001(c), CA UETA Civ. Code
-- 1633.5): the employee must sign the ESIGN consent document before any
-- other document is offered. Declining is always allowed and is recorded;
-- the owner then uses paper. Consent is never a condition of employment.
-- =====================================================================

create table if not exists public.doc_templates (
  id              uuid primary key default gen_random_uuid(),
  code            text not null check (code ~ '^[A-Z0-9_]{2,20}$'),
  lang            text not null default 'en' check (lang in ('en','es')),
  version         int  not null,
  title           text not null check (length(title) between 2 and 200),
  body_html       text not null check (length(body_html) between 10 and 200000),
  fields          jsonb not null default '[]'::jsonb,   -- what the employee fills in
  employer_fields jsonb not null default '[]'::jsonb,   -- what the owner fills in per employee
  needs_employer_signature boolean not null default false,
  is_consent      boolean not null default false,       -- the ESIGN consent document
  sort_order      int not null default 100,
  body_sha256     text not null,
  active          boolean not null default true,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  unique (code, lang, version)
);

create table if not exists public.doc_assignments (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.employees(id),
  template_id     uuid not null references public.doc_templates(id),
  employer_values jsonb not null default '{}'::jsonb,
  employer_signature_png text check (employer_signature_png is null or
                     (employer_signature_png like 'data:image/png;base64,%' and length(employer_signature_png) < 300000)),
  employer_signer text,
  employer_signed_at timestamptz,
  assigned_by     uuid not null,
  created_at      timestamptz not null default now()
);
create index if not exists doc_assignments_emp on public.doc_assignments(employee_id);

create table if not exists public.doc_signatures (
  id              uuid primary key default gen_random_uuid(),
  assignment_id   uuid not null unique references public.doc_assignments(id),
  employee_id     uuid not null references public.employees(id),
  template_id     uuid not null references public.doc_templates(id),
  consent_signature_id uuid references public.doc_signatures(id),
  signed_html     text not null check (length(signed_html) < 400000),
  signed_html_sha256 text not null,
  field_values    jsonb not null default '{}'::jsonb,
  typed_name      text not null check (length(trim(typed_name)) >= 2),
  signature_png   text not null check (signature_png like 'data:image/png;base64,%' and length(signature_png) < 300000),
  opened_at       timestamptz,
  read_to_end     boolean not null,
  device_label    text,
  user_agent      text,
  signed_at       timestamptz not null default now(),
  record_sha256   text not null
);
create index if not exists doc_signatures_emp on public.doc_signatures(employee_id);

create table if not exists public.esign_events (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.employees(id),
  kind          text not null check (kind in ('consent_declined','consent_withdrawn','assignment_cancelled')),
  assignment_id uuid references public.doc_assignments(id),
  note          text,
  device_label  text,
  created_by    uuid,          -- null when recorded from the iPad
  created_at    timestamptz not null default now()
);

-- Immutability -------------------------------------------------------
create or replace function public.doc_templates_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Records cannot be deleted'; end if;
  if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
    raise exception 'A published document version cannot be changed. Publish a new version instead.';
  end if;
  return new;
end $$;
drop trigger if exists doc_templates_guard on public.doc_templates;
create trigger doc_templates_guard before update or delete on public.doc_templates
  for each row execute function public.doc_templates_guard();
drop trigger if exists doc_assignments_no_update on public.doc_assignments;
create trigger doc_assignments_no_update before update or delete on public.doc_assignments
  for each row execute function public.block_change();
drop trigger if exists doc_signatures_no_update on public.doc_signatures;
create trigger doc_signatures_no_update before update or delete on public.doc_signatures
  for each row execute function public.block_change();
drop trigger if exists esign_events_no_update on public.esign_events;
create trigger esign_events_no_update before update or delete on public.esign_events
  for each row execute function public.block_change();

-- Read access: owner only ---------------------------------------------
alter table public.doc_templates   enable row level security;
alter table public.doc_assignments enable row level security;
alter table public.doc_signatures  enable row level security;
alter table public.esign_events    enable row level security;
revoke all on public.doc_templates, public.doc_assignments, public.doc_signatures, public.esign_events from anon, authenticated;
grant select on public.doc_templates, public.doc_assignments, public.doc_signatures, public.esign_events to authenticated;
do $$ declare t text; begin
  foreach t in array array['doc_templates','doc_assignments','doc_signatures','esign_events'] loop
    execute format('drop policy if exists admin_read on public.%I', t);
    execute format('create policy admin_read on public.%I for select to authenticated using (public.is_admin())', t);
  end loop;
end $$;

-- Helpers (in a schema the API does not expose) ---------------------------
create schema if not exists esign_private;
-- Consent state for one employee: the latest of (consent signed, declined, withdrawn)
create or replace function esign_private.consent(p_emp uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  with ev as (
    select s.signed_at as at, 'signed' as state, s.id as sig_id
      from public.doc_signatures s join public.doc_templates t on t.id = s.template_id
     where s.employee_id = p_emp and t.is_consent
    union all
    select e.created_at, case e.kind when 'consent_declined' then 'declined' else 'withdrawn' end, null
      from public.esign_events e
     where e.employee_id = p_emp and e.kind in ('consent_declined','consent_withdrawn')
  )
  select coalesce((select jsonb_build_object('state', state, 'at', at, 'signature_id', sig_id)
                     from ev order by at desc limit 1), jsonb_build_object('state', 'none'));
$$;

-- Assignments still waiting for this employee's signature
create or replace function esign_private.pending(p_emp uuid)
returns setof public.doc_assignments
language sql stable security definer set search_path = public as $$
  select a.* from public.doc_assignments a
   where a.employee_id = p_emp
     and not exists (select 1 from public.doc_signatures s where s.assignment_id = a.id)
     and not exists (select 1 from public.esign_events e where e.assignment_id = a.id and e.kind = 'assignment_cancelled');
$$;

-- Kiosk: list documents for an employee --------------------------------
create or replace function public.kiosk_docs_get(p_kiosk_key text, p_employee_id uuid, p_pin text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text; v_consent jsonb; v_pending jsonb; v_signed jsonb;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  v_consent := esign_private.consent(p_employee_id);
  select coalesce(jsonb_agg(jsonb_build_object(
           'assignment_id', a.id, 'template_id', t.id, 'code', t.code, 'lang', t.lang, 'version', t.version,
           'title', t.title, 'body_html', t.body_html, 'fields', t.fields, 'employer_fields', t.employer_fields,
           'employer_values', a.employer_values, 'is_consent', t.is_consent,
           'employer_signature_png', a.employer_signature_png, 'employer_signer', a.employer_signer,
           'employer_signed_at', a.employer_signed_at, 'body_sha256', t.body_sha256)
         order by t.is_consent desc, t.sort_order, a.created_at), '[]'::jsonb)
    into v_pending
    from esign_private.pending(p_employee_id) a join public.doc_templates t on t.id = a.template_id;
  -- signed in the last 30 days (for "print my copy" on the iPad)
  select coalesce(jsonb_agg(jsonb_build_object('signature_id', s.id, 'title', t.title, 'signed_at', s.signed_at)
                            order by s.signed_at), '[]'::jsonb)
    into v_signed
    from public.doc_signatures s join public.doc_templates t on t.id = s.template_id
   where s.employee_id = p_employee_id and s.signed_at > now() - interval '30 days';
  return jsonb_build_object('ok', true, 'consent', v_consent, 'pending', v_pending, 'signed', v_signed,
    'employee', (select jsonb_build_object('display_name', display_name, 'legal_name', coalesce(nullif(trim(legal_name),''), display_name))
                   from public.employees where id = p_employee_id));
end $$;

-- Kiosk: fetch one of my signed copies (to print / save on the iPad)
create or replace function public.kiosk_docs_copy(p_kiosk_key text, p_employee_id uuid, p_pin text, p_signature_id uuid, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text; r record;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  select s.*, t.title, t.code, t.version, t.lang into r
    from public.doc_signatures s join public.doc_templates t on t.id = s.template_id
   where s.id = p_signature_id and s.employee_id = p_employee_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'id', r.id, 'title', r.title, 'code', r.code, 'version', r.version,
    'signed_html', r.signed_html, 'typed_name', r.typed_name, 'signature_png', r.signature_png,
    'signed_at', r.signed_at, 'record_sha256', r.record_sha256, 'device_label', r.device_label);
end $$;

-- Kiosk: decline electronic signing (paper instead)
create or replace function public.kiosk_docs_decline(p_kiosk_key text, p_employee_id uuid, p_pin text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  insert into public.esign_events(employee_id, kind, note, device_label)
  values (p_employee_id, 'consent_declined', 'Employee chose paper on the iPad', p_device);
  return jsonb_build_object('ok', true);
end $$;

-- Kiosk: sign one document
create or replace function public.kiosk_docs_sign(
  p_kiosk_key text, p_employee_id uuid, p_pin text, p_assignment_id uuid,
  p_signed_html text, p_field_values jsonb, p_typed_name text, p_signature text,
  p_opened_at timestamptz, p_read_to_end boolean, p_device text default null, p_user_agent text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_err text; a public.doc_assignments%rowtype; t public.doc_templates%rowtype;
        v_consent jsonb; v_id uuid := gen_random_uuid(); v_at timestamptz := now();
        v_html_sha text; v_rec_sha text; f jsonb; v_val text; v_vals jsonb;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;

  select * into a from public.doc_assignments where id = p_assignment_id and employee_id = p_employee_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if exists (select 1 from public.doc_signatures where assignment_id = a.id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if exists (select 1 from public.esign_events where assignment_id = a.id and kind = 'assignment_cancelled') then
    return jsonb_build_object('ok', false, 'error', 'CANCELLED');
  end if;
  select * into t from public.doc_templates where id = a.template_id;

  v_consent := esign_private.consent(p_employee_id);
  if not t.is_consent and v_consent->>'state' <> 'signed' then
    return jsonb_build_object('ok', false, 'error', 'NEED_CONSENT');
  end if;
  if t.needs_employer_signature and a.employer_signature_png is null then
    return jsonb_build_object('ok', false, 'error', 'NEED_EMPLOYER_SIGNATURE');
  end if;
  if not coalesce(p_read_to_end, false) then return jsonb_build_object('ok', false, 'error', 'NOT_READ'); end if;
  if p_typed_name is null or length(trim(p_typed_name)) < 2 then return jsonb_build_object('ok', false, 'error', 'NEED_NAME'); end if;
  if p_signature is null or p_signature not like 'data:image/png;base64,%' or length(p_signature) >= 300000 then
    return jsonb_build_object('ok', false, 'error', 'BAD_SIGNATURE');
  end if;
  if p_signed_html is null or length(p_signed_html) >= 400000 or position(t.body_sha256 in p_signed_html) = 0 then
    -- the signed copy must carry the template fingerprint (proves which version was shown)
    return jsonb_build_object('ok', false, 'error', 'BAD_DOCUMENT');
  end if;

  -- keep only declared fields; check required ones
  v_vals := '{}'::jsonb;
  for f in select * from jsonb_array_elements(t.fields) loop
    v_val := left(coalesce(p_field_values->>(f->>'key'), ''), 2000);
    if coalesce((f->>'required')::boolean, false) and length(trim(v_val)) = 0 then
      return jsonb_build_object('ok', false, 'error', 'MISSING_FIELD', 'field', f->>'key');
    end if;
    v_vals := v_vals || jsonb_build_object(f->>'key', v_val);
  end loop;

  v_html_sha := encode(extensions.digest(p_signed_html, 'sha256'), 'hex');
  v_rec_sha := encode(extensions.digest(concat_ws('|',
                 v_id::text, a.id::text, p_employee_id::text, t.id::text, t.body_sha256,
                 a.employer_values::text, v_vals::text, trim(p_typed_name), v_html_sha,
                 encode(extensions.digest(p_signature, 'sha256'), 'hex'),
                 to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')), 'sha256'), 'hex');

  insert into public.doc_signatures(id, assignment_id, employee_id, template_id, consent_signature_id,
         signed_html, signed_html_sha256, field_values, typed_name, signature_png, opened_at, read_to_end,
         device_label, user_agent, signed_at, record_sha256)
  values (v_id, a.id, p_employee_id, t.id,
          case when t.is_consent then null else (v_consent->>'signature_id')::uuid end,
          p_signed_html, v_html_sha, v_vals, trim(p_typed_name), p_signature,
          case when p_opened_at between v_at - interval '1 day' and v_at then p_opened_at end,
          true, left(p_device, 100), left(p_user_agent, 300), v_at, v_rec_sha);
  return jsonb_build_object('ok', true, 'signature_id', v_id, 'signed_at', v_at, 'record_sha256', v_rec_sha);
end $$;

-- Owner: publish a template version --------------------------------------
create or replace function public.admin_publish_template(
  p_code text, p_lang text, p_title text, p_body_html text, p_fields jsonb, p_employer_fields jsonb,
  p_needs_employer_signature boolean, p_is_consent boolean, p_sort_order int
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_ver int; v_id uuid;
begin
  perform public.assert_admin();
  if jsonb_typeof(coalesce(p_fields,'[]')) <> 'array' or jsonb_typeof(coalesce(p_employer_fields,'[]')) <> 'array' then
    raise exception 'fields must be a JSON list';
  end if;
  if p_body_html ~* '<\s*(script|iframe|object|embed)|\son[a-z]+\s*=|javascript:' then
    raise exception 'Document text may not contain scripts';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.doc_templates where code = upper(p_code) and lang = p_lang;
  insert into public.doc_templates(code, lang, version, title, body_html, fields, employer_fields,
                                   needs_employer_signature, is_consent, sort_order, body_sha256, created_by)
  values (upper(p_code), p_lang, v_ver, p_title, p_body_html, coalesce(p_fields,'[]'), coalesce(p_employer_fields,'[]'),
          coalesce(p_needs_employer_signature,false), coalesce(p_is_consent,false), coalesce(p_sort_order,100),
          encode(extensions.digest(concat_ws('|', upper(p_code), p_lang, v_ver::text, p_title, p_body_html,
                 coalesce(p_fields,'[]')::text, coalesce(p_employer_fields,'[]')::text), 'sha256'), 'hex'),
          auth.uid())
  returning id into v_id;
  -- older versions of the same document stop being offered for new assignments
  update public.doc_templates set active = false where code = upper(p_code) and lang = p_lang and id <> v_id and active;
  return v_id;
end $$;

create or replace function public.admin_set_template_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  update public.doc_templates set active = p_active where id = p_id;
end $$;

-- Owner: assign a document to an employee ----------------------------------
create or replace function public.admin_assign_doc(
  p_employee_id uuid, p_template_id uuid, p_employer_values jsonb, p_employer_signature text, p_employer_signer text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare t public.doc_templates%rowtype; f jsonb; v_vals jsonb := '{}'::jsonb; v_val text; v_id uuid;
begin
  perform public.assert_admin();
  select * into t from public.doc_templates where id = p_template_id;
  if not found or not t.active then raise exception 'Pick an active document'; end if;
  if not exists (select 1 from public.employees where id = p_employee_id and active) then raise exception 'Employee not active'; end if;
  if position('[TO CONFIRM' in upper(t.body_html)) > 0 then
    raise exception '"%" still has [TO CONFIRM] items. Fill them in and publish a new version first.', t.title;
  end if;
  if exists (select 1 from esign_private.pending(p_employee_id) a where a.template_id = p_template_id) then
    raise exception '"%" is already waiting for this employee', t.title;
  end if;
  for f in select * from jsonb_array_elements(t.employer_fields) loop
    v_val := left(trim(coalesce(p_employer_values->>(f->>'key'), '')), 1000);
    if coalesce((f->>'required')::boolean, true) and v_val = '' then
      raise exception 'Fill in "%"', f->>'label';
    end if;
    if upper(v_val) like '%TO CONFIRM%' then raise exception '"%" still says TO CONFIRM', f->>'label'; end if;
    v_vals := v_vals || jsonb_build_object(f->>'key', v_val);
  end loop;
  if t.needs_employer_signature and (p_employer_signature is null or p_employer_signature not like 'data:image/png;base64,%') then
    raise exception 'Sign as the employer first';
  end if;
  insert into public.doc_assignments(employee_id, template_id, employer_values, employer_signature_png,
                                     employer_signer, employer_signed_at, assigned_by)
  values (p_employee_id, p_template_id, v_vals,
          case when t.needs_employer_signature then p_employer_signature end,
          case when t.needs_employer_signature then coalesce(nullif(trim(p_employer_signer),''), 'Sung-Do Pae, DVM, President') end,
          case when t.needs_employer_signature then now() end, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_cancel_assignment(p_assignment_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.doc_assignments%rowtype;
begin
  perform public.assert_admin();
  select * into a from public.doc_assignments where id = p_assignment_id;
  if not found then raise exception 'Not found'; end if;
  if exists (select 1 from public.doc_signatures where assignment_id = a.id) then raise exception 'Already signed; signed records cannot be cancelled'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Write a short reason'; end if;
  insert into public.esign_events(employee_id, kind, assignment_id, note, created_by)
  values (a.employee_id, 'assignment_cancelled', a.id, trim(p_reason), auth.uid());
end $$;

-- Owner: record that an employee withdrew consent to electronic records
create or replace function public.admin_record_withdrawal(p_employee_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  insert into public.esign_events(employee_id, kind, note, created_by)
  values (p_employee_id, 'consent_withdrawn', nullif(trim(coalesce(p_note,'')),''), auth.uid());
end $$;

-- Owner: re-check a signed record's fingerprint
create or replace function public.admin_verify_signature(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.doc_signatures%rowtype; t public.doc_templates%rowtype; a public.doc_assignments%rowtype; v_html text; v_rec text;
begin
  perform public.assert_admin();
  select * into s from public.doc_signatures where id = p_id;
  if not found then raise exception 'Not found'; end if;
  select * into t from public.doc_templates where id = s.template_id;
  select * into a from public.doc_assignments where id = s.assignment_id;
  v_html := encode(extensions.digest(s.signed_html, 'sha256'), 'hex');
  v_rec := encode(extensions.digest(concat_ws('|',
             s.id::text, a.id::text, s.employee_id::text, t.id::text, t.body_sha256,
             a.employer_values::text, s.field_values::text, s.typed_name, v_html,
             encode(extensions.digest(s.signature_png, 'sha256'), 'hex'),
             to_char(s.signed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')), 'sha256'), 'hex');
  return jsonb_build_object('ok', v_html = s.signed_html_sha256 and v_rec = s.record_sha256,
                            'record_sha256', s.record_sha256, 'recomputed', v_rec);
end $$;

-- Grants ------------------------------------------------------------------
revoke execute on function esign_private.consent(uuid) from public, anon, authenticated;
revoke execute on function esign_private.pending(uuid) from public, anon, authenticated;
revoke execute on function public.doc_templates_guard() from public, anon, authenticated;
revoke execute on function public.kiosk_docs_get(text,uuid,text,text) from public;
revoke execute on function public.kiosk_docs_copy(text,uuid,text,uuid,text) from public;
revoke execute on function public.kiosk_docs_decline(text,uuid,text,text) from public;
revoke execute on function public.kiosk_docs_sign(text,uuid,text,uuid,text,jsonb,text,text,timestamptz,boolean,text,text) from public;
revoke execute on function public.admin_publish_template(text,text,text,text,jsonb,jsonb,boolean,boolean,int) from public, anon;
revoke execute on function public.admin_set_template_active(uuid,boolean) from public, anon;
revoke execute on function public.admin_assign_doc(uuid,uuid,jsonb,text,text) from public, anon;
revoke execute on function public.admin_cancel_assignment(uuid,text) from public, anon;
revoke execute on function public.admin_record_withdrawal(uuid,text) from public, anon;
revoke execute on function public.admin_verify_signature(uuid) from public, anon;
grant execute on function public.kiosk_docs_get(text,uuid,text,text) to anon, authenticated;
grant execute on function public.kiosk_docs_copy(text,uuid,text,uuid,text) to anon, authenticated;
grant execute on function public.kiosk_docs_decline(text,uuid,text,text) to anon, authenticated;
grant execute on function public.kiosk_docs_sign(text,uuid,text,uuid,text,jsonb,text,text,timestamptz,boolean,text,text) to anon, authenticated;
grant execute on function public.admin_publish_template(text,text,text,text,jsonb,jsonb,boolean,boolean,int) to authenticated;
grant execute on function public.admin_set_template_active(uuid,boolean) to authenticated;
grant execute on function public.admin_assign_doc(uuid,uuid,jsonb,text,text) to authenticated;
grant execute on function public.admin_cancel_assignment(uuid,text) to authenticated;
grant execute on function public.admin_record_withdrawal(uuid,text) to authenticated;
grant execute on function public.admin_verify_signature(uuid) to authenticated;
