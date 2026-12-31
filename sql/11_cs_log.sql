-- 11: Online controlled substance log (DEA registration FP1220374).
-- Run after 10_cash_owner.sql. Safe to run twice. Only adds things; no existing data changes.
--
--  * One running log per drug, balance = total mL in the safe (same as the paper log).
--  * Lines are append-only: nobody can change or delete one. A mistake is fixed by a VOID line
--    (who / when / why) that puts the amount back, plus a new correct line. Line numbers per drug
--    have no gaps, so a missing line would show.
--  * Only Dr. Pae (same PIN as the cash drawer) and staff the owner switches on (employees.cs_access:
--    DVM, RVT, or assistant with a VACSP permit) can open or write the log.
--  * A drug can't be used here until Dr. Pae enters its starting balance (from the last paper line).

alter table public.employees add column if not exists cs_access boolean not null default false;

create table if not exists public.cs_settings (
  id          int primary key default 1 check (id = 1),
  registrant  text not null default 'VZ Veterinary Service, Inc dba Firestone Animal Hospital',
  dea_no      text not null default 'FP1220374',
  address     text not null default '7539 Firestone Blvd, Downey, CA 90241',
  owner_name  text not null default 'Sung-Do Pae, DVM',         -- how Dr. Pae is written in the log
  dvms        text[] not null default array['Sung-Do Pae, DVM'] -- choices for "Ordered by"
);
insert into public.cs_settings(id) values (1) on conflict do nothing;

create table if not exists public.cs_drugs (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(trim(name)) > 0),
  strength   text not null,
  schedule   text not null check (schedule in ('C-II','C-III','C-IV','C-V')),
  container  text not null,
  unit       text not null default 'mL' check (unit in ('mL','tablets')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.cs_drugs(name, strength, schedule, container) values
  ('Ketamine HCl', '100 mg/mL', 'C-III', '10 mL vial'),
  ('Euthaphen (pentobarbital/phenytoin)', '390 mg/mL pentobarbital', 'C-III', '100 mL vial'),
  ('Torphadine (butorphanol tartrate)', '10 mg/mL', 'C-IV', '50 mL vial'),
  ('Zoletil (tiletamine/zolazepam)', 'per label, after mixing', 'C-III', '5 mL vial (after mixing)'),
  ('Midazolam', '5 mg/mL', 'C-IV', '10 mL vial')
on conflict (name) do nothing;

create table if not exists public.cs_log (
  id               uuid primary key default gen_random_uuid(),
  drug_id          uuid not null references public.cs_drugs(id),
  line_no          int not null,
  client_id        uuid not null,          -- one per Save press, so a retry never doubles a line
  kind             text not null check (kind in ('start','received','given','takehome','wasted','count','adjust','disposed','void')),
  event_at         timestamptz not null,   -- when it happened (the screen asks for the date only; an earlier day is saved as noon)
  created_at       timestamptz not null default now(), -- when it was entered (server clock)
  patient_name     text,
  client_last_name text,
  patient_no       text,
  qty_in           numeric(10,3) check (qty_in > 0),
  qty_given        numeric(10,3) check (qty_given >= 0),
  qty_wasted       numeric(10,3) check (qty_wasted >= 0),
  counted          numeric(10,3) check (counted >= 0),
  delta            numeric(10,3) not null,
  balance_after    numeric(10,3) not null,
  ordered_by       text,
  given_by_id      uuid references public.employees(id),
  given_by         text,
  recorded_by_id   uuid references public.employees(id),  -- null = Dr. Pae
  recorded_by      text not null,
  witness_id       uuid references public.employees(id),
  witness          text,
  containers       int check (containers > 0),
  lot              text,
  expires          date,
  party            text,    -- supplier (received) or reverse distributor (disposed)
  party_dea        text,
  party_address    text,
  invoice_no       text,
  note             text,
  voids            uuid unique references public.cs_log(id),
  device_label     text,
  unique (drug_id, line_no)
);
create index if not exists cs_log_client on public.cs_log (client_id);
create index if not exists cs_log_event on public.cs_log (event_at);

drop trigger if exists cs_log_no_update on public.cs_log;
create trigger cs_log_no_update before update or delete on public.cs_log
  for each row execute function public.block_change();
drop trigger if exists cs_log_no_truncate on public.cs_log;
create trigger cs_log_no_truncate before truncate on public.cs_log
  for each statement execute function public.block_change();

create or replace function public.cs_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception '% rows cannot be deleted', tg_table_name; end if;
  insert into public.audit_log(table_name, row_id, action, old_data, new_data, actor)
    values (tg_table_name, new.id::text, tg_op, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;
drop trigger if exists cs_drugs_audit on public.cs_drugs;
create trigger cs_drugs_audit before insert or update or delete on public.cs_drugs for each row execute function public.cs_audit();
drop trigger if exists cs_settings_audit on public.cs_settings;
create trigger cs_settings_audit before update or delete on public.cs_settings for each row execute function public.cs_audit();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public._cs_balance(p_drug uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select balance_after from public.cs_log where drug_id = p_drug order by line_no desc limit 1;
$$;

-- p_emp null = Dr. Pae. Returns an error code, or null when OK.
create or replace function public._cs_check(p_key text, p_emp uuid, p_pin text, p_device text) returns text
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  if not public.check_kiosk_key(p_key) then return 'KIOSK_KEY_INVALID'; end if;
  if p_emp is null then return public._cash_owner_check(p_pin, p_device); end if;
  v_err := public._kiosk_check_pin(p_emp, p_pin, p_device);
  if v_err is not null then return v_err; end if;
  if not exists (select 1 from public.employees where id = p_emp and active and cs_access) then return 'NO_CS_ACCESS'; end if;
  return null;
end $$;

create or replace function public._cs_name(p_emp uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when p_emp is null then (select owner_name from public.cs_settings where id = 1)
              else (select coalesce(nullif(trim(legal_name), ''), display_name) from public.employees where id = p_emp) end;
$$;

create or replace function public._cs_people(p_all boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_array(jsonb_build_object('id', null, 'name', public._cs_name(null))) ||
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', display_name) order by display_name)
                from public.employees where active and (p_all or cs_access)), '[]');
$$;

-- ---------------------------------------------------------------------
-- Kiosk functions
-- ---------------------------------------------------------------------
create or replace function public.kiosk_cs_names(p_kiosk_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  return jsonb_build_object('ok', true, 'names', public._cs_people(false));
end $$;

create or replace function public.kiosk_cs_home(p_kiosk_key text, p_employee_id uuid, p_pin text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  v_err := public._cs_check(p_kiosk_key, p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  return jsonb_build_object('ok', true, 'owner', p_employee_id is null, 'name', public._cs_name(p_employee_id),
    'dvms', (select to_jsonb(dvms) from public.cs_settings where id = 1),
    'drugs', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'strength', d.strength, 'schedule', d.schedule,
                'container', d.container, 'unit', d.unit, 'balance', public._cs_balance(d.id)) order by d.name), '[]')
              from public.cs_drugs d where d.active),
    'givers', public._cs_people(false), 'staff', public._cs_people(true),
    'patients', coalesce((select jsonb_agg(jsonb_build_object('name', patient_name, 'last', client_last_name, 'no', patient_no) order by at desc)
                  from (select patient_name, client_last_name, patient_no, max(l.created_at) as at from public.cs_log l
                         where l.kind in ('given','takehome') and l.created_at > now() - interval '14 days'
                           and not exists (select 1 from public.cs_log v where v.voids = l.id)
                         group by 1, 2, 3 order by 4 desc limit 8) r), '[]'));
end $$;

-- Newest lines of one drug's log.
create or replace function public.kiosk_cs_lines(p_kiosk_key text, p_employee_id uuid, p_pin text, p_drug_id uuid,
                                                 p_before int default null, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  v_err := public._cs_check(p_kiosk_key, p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  return jsonb_build_object('ok', true, 'lines', coalesce((
    select jsonb_agg(to_jsonb(x) order by x.line_no desc) from (
      select l.*, vb.line_no as voided_by_line, vo.line_no as voids_line,
             (l.voids is null and vb.id is null and l.kind <> 'start'
               and (p_employee_id is null or l.recorded_by_id = p_employee_id)) as can_void
        from public.cs_log l
        left join public.cs_log vb on vb.voids = l.id
        left join public.cs_log vo on vo.id = l.voids
       where l.drug_id = p_drug_id and (p_before is null or l.line_no < p_before)
       order by l.line_no desc limit 40) x), '[]'));
end $$;

-- Save. p_data:
--  { kind, event_at, note, lines: [ { drug_id, given, wasted, in, counted, containers, lot, expires } ],
--    patient_name, client_last_name, patient_no, ordered_by, given_by_id (missing = Dr. Pae),
--    witness ('owner' | employee id), witness_pin, no_witness_note,
--    party, party_dea, party_address, invoice_no,
--    void_id, reason }          -- void_id alone (kind 'void') cancels a line; with another kind it replaces it
-- Everything in one call is saved together or not at all.
create or replace function public.kiosk_cs_submit(p_kiosk_key text, p_employee_id uuid, p_pin text,
                                                  p_client_id uuid, p_data jsonb, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_err text; k text := p_data->>'kind'; v_owner boolean := p_employee_id is null;
  v_at timestamptz; v_lines jsonb := coalesce(p_data->'lines', '[]'); ln jsonb; v_ids uuid[] := '{}';
  v_me text; v_old public.cs_log%rowtype; v_void uuid;
  v_reason text := nullif(trim(p_data->>'reason'), ''); v_note text := nullif(trim(p_data->>'note'), '');
  v_wit text := nullif(p_data->>'witness', ''); v_wit_id uuid; v_wit_name text; v_waste boolean := false;
  v_giver uuid; v_giver_name text;
  v_bal numeric; v_no int; v_delta numeric; g numeric; w numeric; i numeric; c numeric;
  d public.cs_drugs%rowtype; v_start timestamptz; v_out jsonb := '[]'; v_msg text := '';
begin
  v_err := public._cs_check(p_kiosk_key, p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  if p_client_id is null then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 11));

  -- same Save sent twice (lost connection): give back what was saved
  if exists (select 1 from public.cs_log where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'saved', (
      select jsonb_agg(jsonb_build_object('drug', dr.name, 'unit', dr.unit, 'line', l.line_no, 'kind', l.kind, 'balance', l.balance_after,
                                          'diff', case when l.kind = 'count' then l.counted - l.balance_after end) order by dr.name, l.line_no)
        from public.cs_log l join public.cs_drugs dr on dr.id = l.drug_id where l.client_id = p_client_id));
  end if;

  begin   -- anything unreadable (bad number, bad date) = BAD_DATA, nothing saved
    v_void := nullif(p_data->>'void_id', '')::uuid;
    v_giver := nullif(p_data->>'given_by_id', '')::uuid;
    v_at := coalesce(nullif(p_data->>'event_at', '')::timestamptz, now());
    if v_wit is not null and v_wit <> 'owner' then v_wit_id := v_wit::uuid; end if;
    for ln in select * from jsonb_array_elements(v_lines) loop
      v_ids := v_ids || (ln->>'drug_id')::uuid;
      perform (ln->>'given')::numeric(10,3), (ln->>'wasted')::numeric(10,3), (ln->>'in')::numeric(10,3), (ln->>'counted')::numeric(10,3),
              (ln->>'containers')::int, nullif(ln->>'expires', '')::date;
    end loop;
  exception when data_exception then return jsonb_build_object('ok', false, 'error', 'BAD_DATA');
  end;

  if k is null or k not in ('start','received','given','takehome','wasted','count','adjust','disposed','void') then
    return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  if k in ('start','adjust','disposed') and not v_owner then return jsonb_build_object('ok', false, 'error', 'OWNER_ONLY'); end if;
  if v_at > now() + interval '5 minutes' then return jsonb_build_object('ok', false, 'error', 'FUTURE'); end if;
  if k <> 'void' and jsonb_array_length(v_lines) = 0 then return jsonb_build_object('ok', false, 'error', 'NO_DRUG'); end if;
  if k = 'void' and (v_void is null or jsonb_array_length(v_lines) > 0) then return jsonb_build_object('ok', false, 'error', 'BAD_DATA'); end if;
  if v_void is not null and length(coalesce(v_reason, '')) < 5 then return jsonb_build_object('ok', false, 'error', 'NEED_REASON'); end if;
  if k in ('adjust','wasted') and length(coalesce(v_note, '')) < 5 then return jsonb_build_object('ok', false, 'error', 'NEED_NOTE'); end if;
  if k in ('given','takehome') then
    if coalesce(trim(p_data->>'patient_name'), '') = '' or coalesce(trim(p_data->>'client_last_name'), '') = ''
       or coalesce(trim(p_data->>'patient_no'), '') = '' then return jsonb_build_object('ok', false, 'error', 'NEED_PATIENT'); end if;
    if not exists (select 1 from public.cs_settings where id = 1 and (p_data->>'ordered_by') = any(dvms)) then
      return jsonb_build_object('ok', false, 'error', 'NEED_DVM'); end if;
    if v_giver is not null and not exists (select 1 from public.employees where id = v_giver and active and cs_access) then
      return jsonb_build_object('ok', false, 'error', 'NEED_GIVER'); end if;
    v_giver_name := public._cs_name(v_giver);
  else v_giver := null;
  end if;
  if k in ('received','disposed') and (coalesce(trim(p_data->>'party'), '') = '' or coalesce(trim(p_data->>'party_dea'), '') = ''
       or coalesce(trim(p_data->>'party_address'), '') = '') then
    return jsonb_build_object('ok', false, 'error', 'NEED_PARTY'); end if;

  -- check every number before anything is saved
  for ln in select * from jsonb_array_elements(v_lines) loop
    g := coalesce((ln->>'given')::numeric, 0); w := coalesce((ln->>'wasted')::numeric, 0);
    i := coalesce((ln->>'in')::numeric, 0); c := (ln->>'counted')::numeric;
    if least(g, w, i, coalesce(c, 0)) < 0 or greatest(g, w, i, coalesce(c, 0)) > 100000
       or g <> round(g, 3) or w <> round(w, 3) or i <> round(i, 3) or c <> round(c, 3)
       or (k in ('given','takehome') and g <= 0) or (k = 'wasted' and w <= 0) or (k in ('received','disposed') and i <= 0)
       or (k in ('start','count','adjust') and c is null) then
      return jsonb_build_object('ok', false, 'error', 'BAD_AMOUNT'); end if;
    if k = 'received' and (coalesce(trim(ln->>'lot'), '') = '' or coalesce((ln->>'containers')::int, 0) < 1) then
      return jsonb_build_object('ok', false, 'error', 'NEED_LOT'); end if;
    if (ln->>'containers')::int < 1 then return jsonb_build_object('ok', false, 'error', 'BAD_AMOUNT'); end if;
    if k in ('given','wasted') and w > 0 then v_waste := true; end if;
  end loop;
  if (select count(distinct x) <> count(*) from unnest(v_ids) x) then return jsonb_build_object('ok', false, 'error', 'SAME_DRUG_TWICE'); end if;

  -- waste: a second person with their own PIN, or a written reason why nobody was there
  if v_waste then
    if v_wit is null then
      if length(coalesce(trim(p_data->>'no_witness_note'), '')) < 5 then return jsonb_build_object('ok', false, 'error', 'NEED_WITNESS'); end if;
      v_note := concat_ws(' · ', v_note, 'No waste witness: ' || trim(p_data->>'no_witness_note'));
    elsif v_wit = 'owner' then
      if v_owner then return jsonb_build_object('ok', false, 'error', 'SAME_WITNESS'); end if;
      v_err := public._cash_owner_check(p_data->>'witness_pin', p_device);
      v_wit_name := public._cs_name(null);
    else
      if v_wit_id = p_employee_id then return jsonb_build_object('ok', false, 'error', 'SAME_WITNESS'); end if;
      v_err := public._kiosk_check_pin(v_wit_id, p_data->>'witness_pin', p_device);
      v_wit_name := public._cs_name(v_wit_id);
    end if;
    if v_err is not null then return jsonb_build_object('ok', false, 'error', 'WITNESS_' || v_err); end if;
  end if;

  if v_void is not null then
    select * into v_old from public.cs_log where id = v_void;
    if not found or v_old.voids is not null or v_old.kind = 'start' then return jsonb_build_object('ok', false, 'error', 'CANT_VOID'); end if;
    if not v_owner and v_old.recorded_by_id is distinct from p_employee_id then return jsonb_build_object('ok', false, 'error', 'NOT_YOURS'); end if;
  end if;

  -- lock every drug involved, always in the same order
  perform 1 from public.cs_drugs where id = any(v_ids) or id = v_old.drug_id order by id for update;
  if v_void is not null and exists (select 1 from public.cs_log where voids = v_void) then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_VOIDED'); end if;
  for ln in select * from jsonb_array_elements(v_lines) loop
    select * into d from public.cs_drugs where id = (ln->>'drug_id')::uuid and active;
    if not found then return jsonb_build_object('ok', false, 'error', 'NO_DRUG'); end if;
    v_start := null;
    select event_at into v_start from public.cs_log where drug_id = d.id and kind = 'start';
    if k = 'start' then
      if v_start is not null then return jsonb_build_object('ok', false, 'error', 'ALREADY_STARTED'); end if;
    elsif v_start is null then return jsonb_build_object('ok', false, 'error', 'NOT_STARTED');
    elsif (v_at at time zone 'America/Los_Angeles')::date < (v_start at time zone 'America/Los_Angeles')::date then return jsonb_build_object('ok', false, 'error', 'BEFORE_START');
    end if;
  end loop;

  v_me := public._cs_name(p_employee_id);
  if v_void is not null then
    select balance_after - v_old.delta, line_no + 1 into v_bal, v_no from public.cs_log
     where drug_id = v_old.drug_id order by line_no desc limit 1;
    insert into public.cs_log(drug_id, line_no, client_id, kind, event_at, delta, balance_after, recorded_by_id, recorded_by, note, voids, device_label)
    values (v_old.drug_id, v_no, p_client_id, 'void', now(), -v_old.delta, v_bal, p_employee_id, v_me, v_reason, v_void, p_device);
    select * into d from public.cs_drugs where id = v_old.drug_id;
    v_out := v_out || jsonb_build_object('drug', d.name, 'unit', d.unit, 'line', v_no, 'kind', 'void', 'balance', v_bal);
    v_msg := v_msg || format(E'\n• %s: line %s cancelled (%s)', d.name, v_old.line_no, v_reason);
  end if;

  for ln in select * from jsonb_array_elements(v_lines) loop
    select * into d from public.cs_drugs where id = (ln->>'drug_id')::uuid;
    g := coalesce((ln->>'given')::numeric, 0); w := coalesce((ln->>'wasted')::numeric, 0);
    i := (ln->>'in')::numeric; c := (ln->>'counted')::numeric;
    if k <> 'given' and k <> 'wasted' then w := 0; end if;
    v_bal := null; v_no := null;
    select balance_after, line_no into v_bal, v_no from public.cs_log where drug_id = d.id order by line_no desc limit 1;
    v_bal := coalesce(v_bal, 0); v_no := coalesce(v_no, 0) + 1;
    v_delta := case k when 'received' then i when 'given' then -(g + w) when 'takehome' then -g when 'wasted' then -w
                      when 'disposed' then -i when 'count' then 0 else c - v_bal end;   -- start, adjust
    insert into public.cs_log(drug_id, line_no, client_id, kind, event_at, patient_name, client_last_name, patient_no,
        qty_in, qty_given, qty_wasted, counted, delta, balance_after, ordered_by, given_by_id, given_by,
        recorded_by_id, recorded_by, witness_id, witness, containers, lot, expires, party, party_dea, party_address, invoice_no, note, device_label)
    values (d.id, v_no, p_client_id, k, v_at,
        case when k in ('given','takehome') then trim(p_data->>'patient_name') end,
        case when k in ('given','takehome') then trim(p_data->>'client_last_name') end,
        case when k in ('given','takehome') then trim(p_data->>'patient_no') end,
        case when k = 'received' then i end,
        case when k in ('given','takehome') then g end,
        case when w > 0 then w end,
        case when k in ('start','count','adjust') then c end,
        v_delta, v_bal + v_delta,
        case when k in ('given','takehome') then p_data->>'ordered_by' end, v_giver, v_giver_name,
        p_employee_id, v_me,
        case when w > 0 then v_wit_id end, case when w > 0 then v_wit_name end,
        case when k in ('received','disposed') then (ln->>'containers')::int end,
        nullif(trim(ln->>'lot'), ''), nullif(ln->>'expires', '')::date,
        case when k in ('received','disposed') then trim(p_data->>'party') end,
        case when k in ('received','disposed') then trim(p_data->>'party_dea') end,
        case when k in ('received','disposed') then trim(p_data->>'party_address') end,
        case when k in ('received','disposed') then nullif(trim(p_data->>'invoice_no'), '') end, v_note, p_device);
    v_out := v_out || jsonb_build_object('drug', d.name, 'unit', d.unit, 'line', v_no, 'kind', k, 'balance', v_bal + v_delta,
                                         'diff', case when k = 'count' then c - v_bal end);
    if k = 'count' and c <> v_bal then
      v_msg := v_msg || format(E'\n• %s: counted %s, log says %s %s', d.name, trim_scale(c), trim_scale(v_bal), d.unit); end if;
    if v_bal + v_delta < 0 then
      v_msg := v_msg || format(E'\n• %s: log balance is below zero (%s %s)', d.name, trim_scale(v_bal + v_delta), d.unit); end if;
  end loop;

  -- Slack DM to the owner: only things to look at, never patient or client names
  if v_msg <> '' and not v_owner then
    begin perform public._cash_notify(':pill: *Controlled drug log* by ' || v_me || v_msg);
    exception when others then null; end;   -- a Slack problem must never lose a log line
  end if;
  return jsonb_build_object('ok', true, 'saved', v_out);
end $$;

-- ---------------------------------------------------------------------
-- Admin (owner) functions
-- ---------------------------------------------------------------------
create or replace function public.admin_cs_access(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  update public.employees set cs_access = p_on where id = p_id;
  if not found then raise exception 'Employee not found'; end if;
end $$;

create or replace function public.admin_cs_dvms(p_dvms text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v text[];
begin
  perform public.assert_admin();
  select array_agg(trim(x)) into v from unnest(p_dvms) x where trim(x) <> '';
  if v is null then raise exception 'At least one veterinarian is needed'; end if;
  update public.cs_settings set dvms = v where id = 1;
end $$;

-- A drug's name/strength/schedule never changes here (that would rewrite old lines). New strength = new drug.
create or replace function public.admin_cs_add_drug(p_name text, p_strength text, p_schedule text, p_container text, p_unit text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform public.assert_admin();
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_strength), '') = '' or coalesce(trim(p_container), '') = '' then
    raise exception 'Name, strength and container are needed'; end if;
  insert into public.cs_drugs(name, strength, schedule, container, unit)
    values (trim(p_name), trim(p_strength), p_schedule, trim(p_container), p_unit) returning id into v;
  return v;
end $$;

create or replace function public.admin_cs_drug_active(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if not p_on and coalesce(public._cs_balance(p_id), 0) <> 0 then
    raise exception 'The log still shows stock of this drug. Bring the balance to 0 first.'; end if;
  update public.cs_drugs set active = p_on where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
do $$
declare t text; f text;
begin
  foreach t in array array['cs_settings','cs_drugs','cs_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists admin_read on public.%I', t);
    execute format('create policy admin_read on public.%I for select to authenticated using (public.is_admin())', t);
  end loop;
  foreach f in array array['cs_audit()','_cs_balance(uuid)','_cs_check(text,uuid,text,text)','_cs_name(uuid)','_cs_people(boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['kiosk_cs_names(text)','kiosk_cs_home(text,uuid,text,text)','kiosk_cs_lines(text,uuid,text,uuid,int,text)',
                           'kiosk_cs_submit(text,uuid,text,uuid,jsonb,text)'] loop
    execute format('revoke execute on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['admin_cs_access(uuid,boolean)','admin_cs_dvms(text[])','admin_cs_add_drug(text,text,text,text,text)',
                           'admin_cs_drug_active(uuid,boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
