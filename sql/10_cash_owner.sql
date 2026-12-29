-- 10: Dr. Pae in the cash drawer count, and "Add money to the box".
-- Run after 08_cash.sql and 09_cash_slack.sql. Safe to run twice.
-- (If 08_cash.sql is ever run again, run this file again after it.)
--
--  * Dr. Pae shows up ONLY in the cash drawer count on the iPad. He is not an employee row,
--    so he never appears in clock-in, hours, sign-off or payroll.
--  * His PIN is set on the iPad itself, but only with a one-time setup code that the owner
--    makes on the admin page (Cash drawer tab). Staff can't claim the PIN first.
--  * After his PIN, Dr. Pae also gets "Add money to the box" (e.g. a new pack of $1 bills).
--    The expected amount for the next count goes up by what he added, so it isn't flagged.
--    He can also make the added bills part of the box from now on (target mix + fund go up).
--  * Trading bills with no change in total (a $20 out, twenty $1 in) stays "Change swap".

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
alter table public.cash_settings add column if not exists owner_name          text not null default 'Dr. Pae';
alter table public.cash_settings add column if not exists owner_pin_hash      text;
alter table public.cash_settings add column if not exists owner_setup_hash    text;
alter table public.cash_settings add column if not exists owner_setup_expires timestamptz;

-- Counts by Dr. Pae have no employee row.
alter table public.cash_counts alter column employee_id drop not null;
alter table public.cash_counts add column if not exists by_owner boolean not null default false;
do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.cash_counts'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%kind%' loop
    execute format('alter table public.cash_counts drop constraint %I', c);
  end loop;
  alter table public.cash_counts add constraint cash_counts_kind_check
    check (kind in ('open','close','swap','add'));
  if not exists (select 1 from pg_constraint where conname = 'cash_counts_who_check') then
    alter table public.cash_counts add constraint cash_counts_who_check
      check (employee_id is not null or by_owner);
  end if;
end $$;

-- Wrong-PIN / wrong-setup-code tries for Dr. Pae (5 in 15 minutes locks it).
create table if not exists public.cash_owner_attempts (
  id           bigserial primary key,
  ok           boolean not null,
  what         text not null default 'pin',      -- pin | setup
  device_label text,
  attempted_at timestamptz not null default now()
);
alter table public.cash_owner_attempts enable row level security;
revoke all on public.cash_owner_attempts from anon, authenticated;
grant select on public.cash_owner_attempts to authenticated;
drop policy if exists admin_read on public.cash_owner_attempts;
create policy admin_read on public.cash_owner_attempts for select to authenticated using (public.is_admin());

-- audit log: never copy PIN or setup-code hashes
create or replace function public.cash_settings_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare hide text[] := array['slack_webhook','slack_bot_token','owner_pin_hash','owner_setup_hash'];
begin
  if tg_op = 'DELETE' then raise exception 'cash settings row cannot be deleted'; end if;
  insert into public.audit_log(table_name, row_id, action, old_data, new_data, actor)
    values ('cash_settings', '1', tg_op, to_jsonb(old) - hide,
            (to_jsonb(new) - hide) ||
              case when old.slack_webhook is distinct from new.slack_webhook
                   then '{"slack_webhook_changed":true}'::jsonb else '{}'::jsonb end ||
              case when old.slack_bot_token is distinct from new.slack_bot_token
                   then '{"slack_bot_token_changed":true}'::jsonb else '{}'::jsonb end ||
              case when old.owner_pin_hash is distinct from new.owner_pin_hash
                   then '{"owner_pin_changed":true}'::jsonb else '{}'::jsonb end,
            auth.uid());
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- Dr. Pae's PIN check. Returns an error code, or null when OK.
create or replace function public._cash_owner_check(p_pin text, p_device text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text; v_fails int;
begin
  select owner_pin_hash into v_hash from public.cash_settings where id = 1;
  if v_hash is null then return 'OWNER_PIN_NOT_SET'; end if;
  select count(*) into v_fails from public.cash_owner_attempts
   where not ok and attempted_at > now() - interval '15 minutes';
  if v_fails >= 5 then return 'LOCKED'; end if;
  if p_pin is null or v_hash <> extensions.crypt(p_pin, v_hash) then
    insert into public.cash_owner_attempts(ok, what, device_label) values (false, 'pin', p_device);
    return 'WRONG_PIN';
  end if;
  return null;
end $$;

-- What should be in the box right now: the latest morning count today (or else the last
-- close's kept amount, or else the fund), plus any money Dr. Pae added after that.
create or replace function public._cash_drawer_base(p_date date) returns numeric
language sql stable security definer set search_path = public as $$
  with anchor as (
    select amt, at from (
      (select c.total as amt, c.created_at as at, 1 as pri from public.cash_counts c
        where c.business_date = p_date and c.kind = 'open' order by c.created_at desc limit 1)
      union all
      (select c.keep_total, c.created_at, 2 from public.cash_counts c
        where c.kind = 'close' and c.business_date <= p_date order by c.business_date desc, c.created_at desc limit 1)
    ) a order by pri limit 1)
  select coalesce((select amt from anchor), (select float_amount from public.cash_settings where id = 1))
       + coalesce((select sum(c.total) from public.cash_counts c
                    where c.kind = 'add' and c.business_date <= p_date
                      and c.created_at > coalesce((select at from anchor), '-infinity'::timestamptz)), 0);
$$;

-- ---------------------------------------------------------------------
-- Kiosk functions
-- ---------------------------------------------------------------------
create or replace function public.kiosk_cash_status(p_kiosk_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_date date := (now() at time zone 'America/Los_Angeles')::date; s public.cash_settings%rowtype;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  select * into s from public.cash_settings where id = 1;
  return jsonb_build_object('ok', true, 'date', v_date,
    'float', s.float_amount, 'min_counts', s.min_counts, 'target', s.target_counts,
    'owner', jsonb_build_object('name', s.owner_name, 'pin_set', s.owner_pin_hash is not null),
    'open_done',  exists (select 1 from public.cash_counts where business_date = v_date and kind = 'open'),
    'close_done', exists (select 1 from public.cash_counts where business_date = v_date and kind = 'close'));
end $$;

-- p_employee_id null = Dr. Pae.
create or replace function public.kiosk_cash_check(p_kiosk_key text, p_employee_id uuid, p_pin text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  if p_employee_id is null then
    v_err := public._cash_owner_check(p_pin, p_device);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
    return jsonb_build_object('ok', true, 'owner', true);
  end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  if exists (select 1 from public.employees where id = p_employee_id and must_change_pin) then
    return jsonb_build_object('ok', false, 'error', 'MUST_CHANGE_PIN');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Dr. Pae sets (or resets) his PIN on the iPad with the one-time code from the admin page.
create or replace function public.kiosk_cash_owner_set_pin(p_kiosk_key text, p_setup_code text, p_new_pin text,
                                                           p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s public.cash_settings%rowtype; v_fails int;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  select count(*) into v_fails from public.cash_owner_attempts
   where not ok and attempted_at > now() - interval '15 minutes';
  if v_fails >= 5 then return jsonb_build_object('ok', false, 'error', 'LOCKED'); end if;
  select * into s from public.cash_settings where id = 1 for update;
  if s.owner_setup_hash is null or s.owner_setup_expires < now() then
    return jsonb_build_object('ok', false, 'error', 'NO_SETUP_CODE');
  end if;
  if p_setup_code is null or s.owner_setup_hash <> extensions.crypt(p_setup_code, s.owner_setup_hash) then
    insert into public.cash_owner_attempts(ok, what, device_label) values (false, 'setup', p_device);
    return jsonb_build_object('ok', false, 'error', 'WRONG_SETUP_CODE');
  end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4,6}$' or public.pin_is_weak(p_new_pin) then
    return jsonb_build_object('ok', false, 'error', 'WEAK_PIN');
  end if;
  insert into public.cash_owner_attempts(ok, what, device_label) values (true, 'setup', p_device);
  update public.cash_settings
     set owner_pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf')),
         owner_setup_hash = null, owner_setup_expires = null, updated_at = now()
   where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- Save a count. p_kind: open | close | swap. p_employee_id null = Dr. Pae (p_pin = his PIN).
--  open/close: p_counts = what is in the drawer. If off by more than alert_over and p_recount is
--    false, nothing is saved and the iPad asks for a recount (first count is sent back as p_first_total).
--  close: also p_cash_sales, p_paid_out, p_keep (what stays in the drawer). Rest goes to the Doctor's drawer.
--  swap: p_counts = bills put INTO the drawer from the reserve bag, p_keep = bills taken OUT. Must be equal.
create or replace function public.kiosk_cash_submit(
  p_kiosk_key text, p_employee_id uuid, p_pin text, p_kind text, p_counts jsonb,
  p_cash_sales numeric default null, p_paid_out numeric default null, p_paid_out_note text default null,
  p_keep jsonb default null, p_recount boolean default false, p_first_total numeric default null,
  p_witness_id uuid default null, p_witness_pin text default null,
  p_note text default null, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_err text; v_date date := (now() at time zone 'America/Los_Angeles')::date;
  s public.cash_settings%rowtype;
  v_counts jsonb; v_total numeric; v_expected numeric; v_var numeric;
  v_keep jsonb; v_keep_total numeric; v_dep jsonb := null; v_dep_total numeric := null;
  v_env int := null; v_flags text[] := '{}'; v_id uuid; d text; v_name text; v_min int;
  v_has_open boolean; v_owner boolean := p_employee_id is null;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  if p_kind not in ('open','close','swap') then return jsonb_build_object('ok', false, 'error', 'BAD_KIND'); end if;
  if v_owner then
    v_err := public._cash_owner_check(p_pin, p_device);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  else
    v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
    if exists (select 1 from public.employees where id = p_employee_id and must_change_pin) then
      return jsonb_build_object('ok', false, 'error', 'MUST_CHANGE_PIN');
    end if;
  end if;
  if p_witness_id is not null then
    if p_witness_id = p_employee_id then return jsonb_build_object('ok', false, 'error', 'SAME_WITNESS'); end if;
    v_err := public._kiosk_check_pin(p_witness_id, p_witness_pin, p_device);
    if v_err is not null then return jsonb_build_object('ok', false, 'error', 'WITNESS_' || v_err); end if;
  end if;

  select * into s from public.cash_settings where id = 1;
  begin
    v_counts := public._cash_clean(p_counts);
    if p_keep is not null then v_keep := public._cash_clean(p_keep); end if;
  exception when others then return jsonb_build_object('ok', false, 'error', 'BAD_COUNTS');
  end;
  v_total := public._cash_total(v_counts);
  if v_owner then v_name := s.owner_name;
  else select display_name into v_name from public.employees where id = p_employee_id; end if;

  if p_kind = 'swap' then
    if v_keep is null or public._cash_total(v_keep) <> v_total or v_total = 0 then
      return jsonb_build_object('ok', false, 'error', 'SWAP_NOT_EQUAL');
    end if;
    insert into public.cash_counts(kind, business_date, employee_id, by_owner, witness_id, counts, total, deposit_counts, deposit_total,
                                   note, device_label)
    values ('swap', v_date, p_employee_id, v_owner, p_witness_id, v_counts, v_total, v_keep, v_total, nullif(trim(p_note), ''), p_device)
    returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;

  v_has_open := exists (select 1 from public.cash_counts where business_date = v_date and kind = 'open');
  v_expected := public._cash_drawer_base(v_date);
  if p_kind = 'close' then
    if p_cash_sales is null or p_cash_sales < 0 or coalesce(p_paid_out, 0) < 0 then
      return jsonb_build_object('ok', false, 'error', 'NEED_SALES');
    end if;
    if coalesce(p_paid_out, 0) > 0 and length(trim(coalesce(p_paid_out_note, ''))) < 3 then
      return jsonb_build_object('ok', false, 'error', 'NEED_PAID_OUT_NOTE');
    end if;
    v_expected := v_expected + round(p_cash_sales, 2) - round(coalesce(p_paid_out, 0), 2);
  end if;
  v_var := v_total - v_expected;

  -- blind count: one recount before anything off is saved
  if abs(v_var) > s.alert_over and not coalesce(p_recount, false) then
    return jsonb_build_object('ok', false, 'error', 'RECOUNT', 'total', v_total);
  end if;

  if abs(v_var) > s.alert_over then v_flags := array_append(v_flags, case when v_var < 0 then 'short' else 'over' end); end if;
  if p_kind = 'close' and not v_has_open then v_flags := array_append(v_flags, 'no_open_count'); end if;

  if p_kind = 'close' then
    if v_keep is null then return jsonb_build_object('ok', false, 'error', 'NEED_KEEP'); end if;
    v_dep := '{}'::jsonb;
    foreach d in array array['1','5','10','20','50','100','coins'] loop
      if (v_keep->>d)::numeric > (v_counts->>d)::numeric then return jsonb_build_object('ok', false, 'error', 'KEEP_TOO_MUCH'); end if;
      v_dep := v_dep || jsonb_build_object(d, (v_counts->>d)::numeric - (v_keep->>d)::numeric);
    end loop;
    v_keep_total := public._cash_total(v_keep);
    v_dep_total := v_total - v_keep_total;
    if v_keep_total <> s.float_amount then v_flags := array_append(v_flags, 'float_not_exact'); end if;
    if v_dep_total > 0 then v_env := nextval('public.cash_envelope_seq'); end if;
  else
    v_keep := v_counts; v_keep_total := v_total;
  end if;
  for d, v_min in select key, value::int from jsonb_each_text(s.min_counts) loop
    if coalesce((v_keep->>d)::int, 0) < v_min then v_flags := array_append(v_flags, 'low_' || d); end if;
  end loop;

  insert into public.cash_counts(kind, business_date, employee_id, by_owner, witness_id, counts, total, first_total, expected, variance,
      cash_sales, paid_out, paid_out_note, keep_counts, keep_total, deposit_counts, deposit_total, envelope_no,
      flags, note, device_label)
  values (p_kind, v_date, p_employee_id, v_owner, p_witness_id, v_counts, v_total,
      case when p_recount then p_first_total end, v_expected, v_var,
      case when p_kind = 'close' then round(p_cash_sales, 2) end,
      case when p_kind = 'close' then round(coalesce(p_paid_out, 0), 2) end,
      nullif(trim(p_paid_out_note), ''),
      case when p_kind = 'close' then v_keep end, case when p_kind = 'close' then v_keep_total end,
      v_dep, v_dep_total, v_env, v_flags, nullif(trim(p_note), ''), p_device)
  returning id into v_id;

  -- Slack: every closing count with cash taken out (what is in the Doctor's drawer), and anything off.
  if (p_kind = 'close' and coalesce(v_dep_total, 0) > 0) or array_length(v_flags, 1) > 0 then
    perform public._cash_notify(
      case when p_kind = 'close' then
        format(E':moneybag: *Closing count %s* by %s\n*$%s in the Doctor''s drawer* (#%s): %s',
          to_char(v_date, 'Dy MM/DD'), v_name, to_char(coalesce(v_dep_total, 0), 'FM999990.00'), coalesce(v_env::text, '-'),
          coalesce(public._cash_bills_text(v_dep), 'nothing'))
        || format(E'\nCash box left with $%s. Cornerstone cash $%s%s.',
          to_char(v_keep_total, 'FM999990.00'), to_char(round(p_cash_sales, 2), 'FM999990.00'),
          case when coalesce(p_paid_out, 0) > 0 then format(', paid out $%s (%s)', to_char(p_paid_out, 'FM999990.00'), trim(p_paid_out_note)) else '' end)
      else format(':sunrise: *Morning count %s* by %s', to_char(v_date, 'Dy MM/DD'), v_name)
      end
      || case when abs(v_var) < 0.005 then E'\n:white_check_mark: Drawer matched.'
              else format(E'\n%s Counted $%s, expected $%s (%s$%s)%s.',
                     case when abs(v_var) > s.alert_over then ':warning:' else '' end,
                     to_char(v_total, 'FM999990.00'), to_char(v_expected, 'FM999990.00'),
                     case when v_var < 0 then 'short ' else 'over ' end, to_char(abs(v_var), 'FM999990.00'),
                     case when p_recount then format(', first count $%s', to_char(p_first_total, 'FM999990.00')) else '' end) end
      || case when array_length(v_flags, 1) > 0 then E'\nFlags: ' || array_to_string(v_flags, ', ') else '' end);
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'total', v_total, 'expected', v_expected, 'variance', v_var,
    'keep_total', v_keep_total, 'deposit_total', v_dep_total, 'deposit_counts', v_dep,
    'envelope_no', v_env, 'flags', to_jsonb(v_flags));
end $$;

-- Dr. Pae adds new money to the box (e.g. a pack of $1 bills from the bank).
--  p_counts = bills added. p_keep_in_box true = these bills are part of the box from now on
--  (the target mix and the change fund go up). false = one-time top-up: the extra comes back
--  out at the next closing count.
create or replace function public.kiosk_cash_add(p_kiosk_key text, p_pin text, p_counts jsonb,
                                                 p_keep_in_box boolean default true, p_note text default null,
                                                 p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_err text; v_date date := (now() at time zone 'America/Los_Angeles')::date;
  s public.cash_settings%rowtype; v_counts jsonb; v_total numeric; v_target jsonb; d text; v_id uuid;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._cash_owner_check(p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  begin v_counts := public._cash_clean(p_counts);
  exception when others then return jsonb_build_object('ok', false, 'error', 'BAD_COUNTS'); end;
  v_total := public._cash_total(v_counts);
  if v_total <= 0 then return jsonb_build_object('ok', false, 'error', 'BAD_COUNTS'); end if;

  select * into s from public.cash_settings where id = 1 for update;
  insert into public.cash_counts(kind, business_date, employee_id, by_owner, counts, total, note, device_label)
  values ('add', v_date, null, true, v_counts, v_total,
          concat_ws(' · ', case when coalesce(p_keep_in_box, true) then 'kept in box from now on' else 'one-time top-up' end,
                    nullif(trim(p_note), '')),
          p_device)
  returning id into v_id;

  if coalesce(p_keep_in_box, true) then
    v_target := coalesce(s.target_counts, '{}'::jsonb);
    foreach d in array array['1','5','10','20','50','100'] loop
      if coalesce((v_counts->>d)::int, 0) > 0 then
        v_target := v_target || jsonb_build_object(d, coalesce((v_target->>d)::int, 0) + (v_counts->>d)::int);
      end if;
    end loop;
    update public.cash_settings
       set target_counts = v_target,
           float_amount = case when s.target_counts is null then s.float_amount + v_total - coalesce((v_counts->>'coins')::numeric, 0)
                               else public._cash_total(v_target) end,
           updated_at = now()
     where id = 1;
  end if;

  perform public._cash_notify(format(E':heavy_plus_sign: *%s added $%s to the cash box*: %s%s',
    s.owner_name, to_char(v_total, 'FM999990.00'), public._cash_bills_text(v_counts),
    case when coalesce(p_keep_in_box, true)
         then format(E'\nBox fund is now $%s.', to_char((select float_amount from public.cash_settings where id = 1), 'FM999990.00'))
         else E'\nOne-time top-up: it comes back out at the next closing count.' end));

  return jsonb_build_object('ok', true, 'id', v_id, 'total', v_total,
    'float', (select float_amount from public.cash_settings where id = 1),
    'target', (select target_counts from public.cash_settings where id = 1));
end $$;

-- ---------------------------------------------------------------------
-- Admin: one-time setup code for Dr. Pae's iPad PIN (good for 30 minutes)
-- ---------------------------------------------------------------------
create or replace function public.admin_cash_owner_setup_code() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_code text;
begin
  perform public.assert_admin();
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.cash_settings
     set owner_setup_hash = extensions.crypt(v_code, extensions.gen_salt('bf')),
         owner_setup_expires = now() + interval '30 minutes', updated_at = now(), updated_by = auth.uid()
   where id = 1;
  return v_code;
end $$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._cash_owner_check(text,text) from public, anon, authenticated;
revoke execute on function public._cash_drawer_base(date) from public, anon, authenticated;
revoke execute on function public.cash_settings_audit() from public, anon, authenticated;
revoke execute on function public.kiosk_cash_status(text) from public;
revoke execute on function public.kiosk_cash_check(text,uuid,text,text) from public;
revoke execute on function public.kiosk_cash_submit(text,uuid,text,text,jsonb,numeric,numeric,text,jsonb,boolean,numeric,uuid,text,text,text) from public;
revoke execute on function public.kiosk_cash_owner_set_pin(text,text,text,text) from public;
revoke execute on function public.kiosk_cash_add(text,text,jsonb,boolean,text,text) from public;
revoke execute on function public.admin_cash_owner_setup_code() from public, anon;
grant execute on function public.kiosk_cash_status(text) to anon, authenticated;
grant execute on function public.kiosk_cash_check(text,uuid,text,text) to anon, authenticated;
grant execute on function public.kiosk_cash_submit(text,uuid,text,text,jsonb,numeric,numeric,text,jsonb,boolean,numeric,uuid,text,text,text) to anon, authenticated;
grant execute on function public.kiosk_cash_owner_set_pin(text,text,text,text) to anon, authenticated;
grant execute on function public.kiosk_cash_add(text,text,jsonb,boolean,text,text) to anon, authenticated;
grant execute on function public.admin_cash_owner_setup_code() to authenticated;

