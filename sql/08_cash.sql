-- 08: Cash drawer (change fund) counts on the kiosk.
-- Paste this whole file into Supabase > SQL Editor and press Run. Safe to run twice.
--
-- How it works
--  * The drawer always starts the day with a fixed change fund ("float", default $200).
--  * Morning: a staff member counts the drawer by bill/coin, then signs with their PIN.
--  * Evening: a staff member counts again and enters the day's cash total from Cornerstone
--    and any cash paid out. The app works out what should be there, keeps the float
--    (small bills first) and puts the rest in a numbered deposit envelope.
--  * Counts are blind (staff do not see the expected amount first). If a count is off by
--    more than the alert amount, the iPad asks for one recount; both numbers are kept.
--  * Change swaps with the reserve bag (e.g. a $20 out, twenty $1 in) are logged too.
--  * Every record is append-only. The owner marks envelopes as deposited on the admin page.
--  * Optional: a Slack incoming-webhook URL gets a message when something is off.

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.cash_settings (
  id              int primary key default 1 check (id = 1),
  float_amount    numeric(10,2) not null default 200 check (float_amount >= 0),
  alert_over      numeric(10,2) not null default 5 check (alert_over >= 0),
  min_counts      jsonb not null default '{"1":10,"5":5}'::jsonb,   -- fewest bills to keep, by bill
  target_counts   jsonb,                                             -- bills the box should start with; float = their total
  reserve_amount  numeric(10,2),                                     -- change bag in the safe (info only)
  slack_webhook   text,                                              -- optional Slack incoming webhook
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);
insert into public.cash_settings (id) values (1) on conflict do nothing;
alter table public.cash_settings add column if not exists target_counts jsonb;

create sequence if not exists public.cash_envelope_seq;

create table if not exists public.cash_counts (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('open','close','swap')),
  business_date   date not null,                 -- Pacific date
  employee_id     uuid not null references public.employees(id),
  witness_id      uuid references public.employees(id),
  counts          jsonb not null default '{}'::jsonb,  -- {"1":n,"5":n,"10":n,"20":n,"50":n,"100":n,"coins":12.35}
  total           numeric(10,2) not null,
  first_total     numeric(10,2),                 -- first count, when a recount was needed
  expected        numeric(10,2),
  variance        numeric(10,2),                 -- total - expected (negative = short)
  cash_sales      numeric(10,2),                 -- close: Cornerstone cash total for the day
  paid_out        numeric(10,2),                 -- close: cash taken out (refund, purchase)
  paid_out_note   text,
  keep_counts     jsonb,                         -- close: left in the drawer (the float)
  keep_total      numeric(10,2),
  deposit_counts  jsonb,                         -- close: into the envelope; swap: bills taken OUT of the drawer
  deposit_total   numeric(10,2),
  envelope_no     int,
  flags           text[] not null default '{}',
  note            text,
  device_label    text,
  created_at      timestamptz not null default now()
);
create index if not exists cash_counts_date on public.cash_counts (business_date, created_at);

create table if not exists public.cash_deposit_marks (
  id            uuid primary key default gen_random_uuid(),
  count_id      uuid not null references public.cash_counts(id),
  deposited_on  date not null,
  amount        numeric(10,2),                  -- amount on the bank slip, if different
  note          text,
  marked_by     uuid,
  marked_at     timestamptz not null default now()
);
create index if not exists cash_marks_count on public.cash_deposit_marks (count_id);

drop trigger if exists cash_counts_no_update on public.cash_counts;
create trigger cash_counts_no_update before update or delete on public.cash_counts
  for each row execute function public.block_change();
drop trigger if exists cash_marks_no_update on public.cash_deposit_marks;
create trigger cash_marks_no_update before update or delete on public.cash_deposit_marks
  for each row execute function public.block_change();

-- settings changes are kept in the audit log like the other settings
create or replace function public.cash_settings_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'cash settings row cannot be deleted'; end if;
  insert into public.audit_log(table_name, row_id, action, old_data, new_data, actor)
    values ('cash_settings', '1', tg_op, to_jsonb(old) - 'slack_webhook',
            (to_jsonb(new) - 'slack_webhook') ||
              case when old.slack_webhook is distinct from new.slack_webhook
                   then '{"slack_webhook_changed":true}'::jsonb else '{}'::jsonb end,
            auth.uid());
  return new;
end $$;
drop trigger if exists cash_settings_audit on public.cash_settings;
create trigger cash_settings_audit before update or delete on public.cash_settings
  for each row execute function public.cash_settings_audit();

alter table public.cash_settings       enable row level security;
alter table public.cash_counts         enable row level security;
alter table public.cash_deposit_marks  enable row level security;
revoke all on public.cash_settings, public.cash_counts, public.cash_deposit_marks from anon, authenticated;
grant select on public.cash_settings, public.cash_counts, public.cash_deposit_marks to authenticated;
do $$
declare t text;
begin
  foreach t in array array['cash_settings','cash_counts','cash_deposit_marks'] loop
    execute format('drop policy if exists admin_read on public.%I', t);
    execute format('create policy admin_read on public.%I for select to authenticated using (public.is_admin())', t);
  end loop;
end $$;

-- Slack needs pg_net (on by default in most Supabase projects). Skipped quietly if missing.
do $$ begin
  create extension if not exists pg_net;
exception when others then raise notice 'pg_net not available: Slack alerts are off, admin page still shows them';
end $$;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- Clean a counts object: only known keys, whole bills >= 0, coins >= 0 dollars.
create or replace function public._cash_clean(p jsonb) returns jsonb
language plpgsql immutable as $$
declare d text; v numeric; r jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'BAD_COUNTS'; end if;
  foreach d in array array['1','5','10','20','50','100'] loop
    v := coalesce((p->>d)::numeric, 0);
    if v < 0 or v <> trunc(v) or v > 10000 then raise exception 'BAD_COUNTS'; end if;
    r := r || jsonb_build_object(d, v::int);
  end loop;
  v := round(coalesce((p->>'coins')::numeric, 0), 2);
  if v < 0 or v > 1000 then raise exception 'BAD_COUNTS'; end if;
  return r || jsonb_build_object('coins', v);
end $$;

create or replace function public._cash_total(p jsonb) returns numeric
language sql immutable as $$
  select coalesce((p->>'1')::numeric,0) + 5*coalesce((p->>'5')::numeric,0) + 10*coalesce((p->>'10')::numeric,0)
       + 20*coalesce((p->>'20')::numeric,0) + 50*coalesce((p->>'50')::numeric,0) + 100*coalesce((p->>'100')::numeric,0)
       + coalesce((p->>'coins')::numeric,0);
$$;

-- What should be in the drawer right now (before this count):
-- last close's kept amount (or the float if none yet), plus/minus any swaps (always net 0),
-- plus for a close: today's cash sales minus paid out.
create or replace function public._cash_drawer_base(p_date date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.total from public.cash_counts c
      where c.business_date = p_date and c.kind = 'open' order by c.created_at desc limit 1),
    (select c.keep_total from public.cash_counts c
      where c.kind = 'close' and c.business_date <= p_date order by c.business_date desc, c.created_at desc limit 1),
    (select float_amount from public.cash_settings where id = 1));
$$;

-- "4 x $20, 1 x $10, coins $0.25" (null when empty)
create or replace function public._cash_bills_text(p jsonb) returns text
language sql immutable as $$
  select nullif(concat_ws(', ',
    variadic array(select format('%s x $%s', (p->>d)::int, d) from unnest(array['100','50','20','10','5','1']) d
                    where coalesce((p->>d)::numeric, 0) > 0)
    || case when coalesce((p->>'coins')::numeric, 0) > 0 then array['coins $' || to_char((p->>'coins')::numeric, 'FM990.00')] else '{}'::text[] end), '');
$$;

create or replace function public._cash_notify(p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text;
begin
  select slack_webhook into v_url from public.cash_settings where id = 1;
  if v_url is null or v_url !~ '^https://hooks\.slack\.com/' then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2)' using v_url, jsonb_build_object('text', p_text);
  exception when others then null;   -- never block a count because Slack failed
  end;
end $$;

-- ---------------------------------------------------------------------
-- Kiosk functions (kiosk key + staff PIN)
-- ---------------------------------------------------------------------
-- Status for the button on the name screen. No money amounts (blind count).
create or replace function public.kiosk_cash_status(p_kiosk_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_date date := (now() at time zone 'America/Los_Angeles')::date; s public.cash_settings%rowtype;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  select * into s from public.cash_settings where id = 1;
  return jsonb_build_object('ok', true, 'date', v_date,
    'float', s.float_amount, 'min_counts', s.min_counts, 'target', s.target_counts,
    'open_done',  exists (select 1 from public.cash_counts where business_date = v_date and kind = 'open'),
    'close_done', exists (select 1 from public.cash_counts where business_date = v_date and kind = 'close'));
end $$;

-- Check a staff PIN before counting (so nobody counts a whole drawer and then finds a typo in the PIN).
create or replace function public.kiosk_cash_check(p_kiosk_key text, p_employee_id uuid, p_pin text, p_device text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_err text;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  if exists (select 1 from public.employees where id = p_employee_id and must_change_pin) then
    return jsonb_build_object('ok', false, 'error', 'MUST_CHANGE_PIN');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Save a count. p_kind: open | close | swap.
--  open/close: p_counts = what is in the drawer. If off by more than alert_over and p_recount is
--    false, nothing is saved and the iPad asks for a recount (first count is sent back as p_first_total).
--  close: also p_cash_sales, p_paid_out, p_keep (what stays in the drawer). Rest goes in the envelope.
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
  v_has_open boolean;
begin
  if not public.check_kiosk_key(p_kiosk_key) then return jsonb_build_object('ok', false, 'error', 'KIOSK_KEY_INVALID'); end if;
  if p_kind not in ('open','close','swap') then return jsonb_build_object('ok', false, 'error', 'BAD_KIND'); end if;
  v_err := public._kiosk_check_pin(p_employee_id, p_pin, p_device);
  if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
  if exists (select 1 from public.employees where id = p_employee_id and must_change_pin) then
    return jsonb_build_object('ok', false, 'error', 'MUST_CHANGE_PIN');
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
  select display_name into v_name from public.employees where id = p_employee_id;

  if p_kind = 'swap' then
    if v_keep is null or public._cash_total(v_keep) <> v_total or v_total = 0 then
      return jsonb_build_object('ok', false, 'error', 'SWAP_NOT_EQUAL');
    end if;
    insert into public.cash_counts(kind, business_date, employee_id, witness_id, counts, total, deposit_counts, deposit_total,
                                   note, device_label)
    values ('swap', v_date, p_employee_id, p_witness_id, v_counts, v_total, v_keep, v_total, nullif(trim(p_note), ''), p_device)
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

  insert into public.cash_counts(kind, business_date, employee_id, witness_id, counts, total, first_total, expected, variance,
      cash_sales, paid_out, paid_out_note, keep_counts, keep_total, deposit_counts, deposit_total, envelope_no,
      flags, note, device_label)
  values (p_kind, v_date, p_employee_id, p_witness_id, v_counts, v_total,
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

-- ---------------------------------------------------------------------
-- Admin functions (owner)
-- ---------------------------------------------------------------------
drop function if exists public.admin_cash_settings(numeric,numeric,jsonb,numeric,text);
-- p_target: bills the box should start each day with, e.g. {"1":16,"5":11,"10":11,"20":5}.
-- When given, the change fund = its total (p_float is ignored).
create or replace function public.admin_cash_settings(p_float numeric, p_alert_over numeric, p_min_counts jsonb,
                                                      p_reserve numeric default null, p_slack_webhook text default null,
                                                      p_target jsonb default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_target jsonb := null; v_float numeric := p_float;
begin
  perform public.assert_admin();
  if p_target is not null then
    begin v_target := public._cash_clean(p_target) - 'coins';
    exception when others then raise exception 'Check the bill counts.'; end;
    v_float := public._cash_total(v_target);
    if v_float = 0 then v_target := null; v_float := p_float; end if;
  end if;
  if v_float is null or v_float < 0 or p_alert_over is null or p_alert_over < 0
     or p_min_counts is null or jsonb_typeof(p_min_counts) <> 'object' then
    raise exception 'Check the numbers.';
  end if;
  if nullif(trim(p_slack_webhook), '') is not null and trim(p_slack_webhook) !~ '^https://hooks\.slack\.com/' then
    raise exception 'Slack webhook must start with https://hooks.slack.com/';
  end if;
  update public.cash_settings
     set float_amount = v_float, target_counts = v_target, alert_over = p_alert_over, min_counts = p_min_counts,
         reserve_amount = p_reserve, slack_webhook = nullif(trim(p_slack_webhook), ''), updated_at = now(), updated_by = auth.uid()
   where id = 1;
end $$;

create or replace function public.admin_cash_mark_deposited(p_count_id uuid, p_deposited_on date,
                                                            p_amount numeric default null, p_note text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if not exists (select 1 from public.cash_counts where id = p_count_id and kind = 'close' and deposit_total > 0) then
    raise exception 'Not a deposit envelope.';
  end if;
  if p_deposited_on is null then raise exception 'Pick the deposit date.'; end if;
  insert into public.cash_deposit_marks(count_id, deposited_on, amount, note, marked_by)
  values (p_count_id, p_deposited_on, p_amount, nullif(trim(p_note), ''), auth.uid());
end $$;

create or replace function public.admin_cash_test_slack() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  perform public._cash_notify(':wave: Test from the Firestone time clock. Closing counts (cash in the Doctor''s drawer) will show up here.');
end $$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._cash_clean(jsonb) from public, anon, authenticated;
revoke execute on function public._cash_drawer_base(date) from public, anon, authenticated;
revoke execute on function public._cash_notify(text) from public, anon, authenticated;
revoke execute on function public.cash_settings_audit() from public, anon, authenticated;
revoke execute on function public.kiosk_cash_status(text) from public;
revoke execute on function public.kiosk_cash_check(text,uuid,text,text) from public;
revoke execute on function public.kiosk_cash_submit(text,uuid,text,text,jsonb,numeric,numeric,text,jsonb,boolean,numeric,uuid,text,text,text) from public;
revoke execute on function public.admin_cash_settings(numeric,numeric,jsonb,numeric,text,jsonb) from public, anon;
revoke execute on function public.admin_cash_mark_deposited(uuid,date,numeric,text) from public, anon;
revoke execute on function public.admin_cash_test_slack() from public, anon;
grant execute on function public.kiosk_cash_status(text) to anon, authenticated;
grant execute on function public.kiosk_cash_check(text,uuid,text,text) to anon, authenticated;
grant execute on function public.kiosk_cash_submit(text,uuid,text,text,jsonb,numeric,numeric,text,jsonb,boolean,numeric,uuid,text,text,text) to anon, authenticated;
grant execute on function public.admin_cash_settings(numeric,numeric,jsonb,numeric,text,jsonb) to authenticated;
grant execute on function public.admin_cash_mark_deposited(uuid,date,numeric,text) to authenticated;
grant execute on function public.admin_cash_test_slack() to authenticated;

-- Starting change fund = what the owner put in the box on 2026-12-14: 16x$1, 11x$5, 11x$10, 5x$20 = $281.
-- Only on the first run (later runs keep whatever was set on the admin page).
update public.cash_settings set target_counts = '{"1":16,"5":11,"10":11,"20":5}'::jsonb, float_amount = 281
 where id = 1 and target_counts is null and float_amount = 200 and updated_by is null;
