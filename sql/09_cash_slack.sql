-- 09: Slack DMs for the cash drawer. Run after 08_cash.sql. Safe to run twice.
--  * Closing count (and any count that is off) -> Slack DM to the owner.
--  * No morning count by 10:00 AM (Mon-Sat) -> Slack DM to the receptionist(s) clocked in right now
--    (or the owner if none), once per day.
-- Needs a Slack app bot token (xoxb-...) with chat:write and im:write, pasted by the owner on the
-- admin page (Cash drawer tab), and each person's Slack member ID. The old webhook still works as a fallback.

alter table public.cash_settings add column if not exists slack_bot_token text;
alter table public.cash_settings add column if not exists owner_slack_id  text;
alter table public.cash_settings add column if not exists remind_at       time not null default '10:00';
alter table public.employees     add column if not exists slack_user_id   text;

create table if not exists public.cash_reminders (
  business_date date not null,
  kind          text not null,
  sent_to       text[] not null default '{}',
  sent_at       timestamptz not null default now(),
  primary key (business_date, kind)
);
alter table public.cash_reminders enable row level security;
revoke all on public.cash_reminders from anon, authenticated;
grant select on public.cash_reminders to authenticated;
drop policy if exists admin_read on public.cash_reminders;
create policy admin_read on public.cash_reminders for select to authenticated using (public.is_admin());

-- audit log: hide the bot token too
create or replace function public.cash_settings_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'cash settings row cannot be deleted'; end if;
  insert into public.audit_log(table_name, row_id, action, old_data, new_data, actor)
    values ('cash_settings', '1', tg_op, to_jsonb(old) - 'slack_webhook' - 'slack_bot_token',
            (to_jsonb(new) - 'slack_webhook' - 'slack_bot_token') ||
              case when old.slack_webhook is distinct from new.slack_webhook
                   then '{"slack_webhook_changed":true}'::jsonb else '{}'::jsonb end ||
              case when old.slack_bot_token is distinct from new.slack_bot_token
                   then '{"slack_bot_token_changed":true}'::jsonb else '{}'::jsonb end,
            auth.uid());
  return new;
end $$;

-- Post a Slack message to a user (DM) or channel ID with the bot token. Never raises.
create or replace function public._slack_post(p_channel text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare v_tok text;
begin
  select slack_bot_token into v_tok from public.cash_settings where id = 1;
  if v_tok is null or p_channel is null or p_text is null then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3)'
      using 'https://slack.com/api/chat.postMessage',
            jsonb_build_object('channel', p_channel, 'text', p_text),
            jsonb_build_object('Content-Type', 'application/json; charset=utf-8', 'Authorization', 'Bearer ' || v_tok);
  exception when others then null;
  end;
end $$;

-- Owner alerts: DM with the bot when set up, otherwise the webhook.
create or replace function public._cash_notify(p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.cash_settings%rowtype;
begin
  select * into s from public.cash_settings where id = 1;
  if s.slack_bot_token is not null and s.owner_slack_id is not null then
    perform public._slack_post(s.owner_slack_id, p_text);
    return;
  end if;
  if s.slack_webhook is null or s.slack_webhook !~ '^https://hooks\.slack\.com/' then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2)' using s.slack_webhook, jsonb_build_object('text', p_text);
  exception when others then null;
  end;
end $$;

-- Morning reminder. Called every 10 minutes by pg_cron; does something at most once a day.
create or replace function public.cash_morning_reminder() returns text
language plpgsql security definer set search_path = public as $$
declare
  v_now timestamp := now() at time zone 'America/Los_Angeles';
  v_date date := v_now::date;
  s public.cash_settings%rowtype;
  v_ids text[]; v_names text[];
begin
  select * into s from public.cash_settings where id = 1;
  if s.slack_bot_token is null then return 'no bot token'; end if;
  if extract(isodow from v_now) = 7 then return 'sunday'; end if;
  if v_now::time < s.remind_at or v_now::time >= s.remind_at + interval '3 hours' then return 'not time'; end if;
  if exists (select 1 from public.cash_counts where business_date = v_date and kind = 'open') then return 'done'; end if;
  if exists (select 1 from public.cash_reminders where business_date = v_date and kind = 'open') then return 'already sent'; end if;

  -- receptionists on the clock right now (clocked in or on meal), with a Slack ID
  select array_agg(e.slack_user_id), array_agg(e.display_name) into v_ids, v_names
    from public.employees e
    cross join lateral public.last_punch(e.id) lp
   where e.active and e.slack_user_id is not null and e.position ilike '%recep%'
     and lp.kind in ('in', 'meal_start', 'meal_end') and lp.punched_at > now() - interval '16 hours';

  insert into public.cash_reminders(business_date, kind, sent_to) values (v_date, 'open', coalesce(v_names, '{}'));

  if v_ids is not null then
    perform public._slack_post(x, format(
      E':alarm_clock: Good morning! The *cash drawer morning count* is not done yet (%s).\nPlease count the cash box on the tablet now: *Cash drawer count* > your name > *Morning count*. Thank you!',
      to_char(s.remind_at, 'FMHH12:MI AM')))
      from unnest(v_ids) x;
    perform public._cash_notify(format(':alarm_clock: No morning cash count by %s. Reminder sent to %s.',
      to_char(s.remind_at, 'FMHH12:MI AM'), array_to_string(v_names, ', ')));
    return 'sent to ' || array_to_string(v_names, ', ');
  end if;
  perform public._cash_notify(format(':alarm_clock: No morning cash count by %s, and no receptionist with Slack is clocked in.',
    to_char(s.remind_at, 'FMHH12:MI AM')));
  return 'sent to owner';
end $$;

-- Admin: Slack setup. p_token null = keep the saved token; '' = remove it.
create or replace function public.admin_cash_slack(p_token text, p_owner_id text, p_remind_at time default '10:00')
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if p_token is not null and trim(p_token) <> '' and trim(p_token) !~ '^xoxb-' then
    raise exception 'The bot token starts with xoxb-';
  end if;
  if nullif(trim(p_owner_id), '') is not null and trim(p_owner_id) !~ '^[UW][A-Z0-9]{6,}$' then
    raise exception 'Slack member ID looks like U0ABC123';
  end if;
  update public.cash_settings
     set slack_bot_token = case when p_token is null then slack_bot_token else nullif(trim(p_token), '') end,
         owner_slack_id = nullif(trim(p_owner_id), ''), remind_at = coalesce(p_remind_at, '10:00'),
         updated_at = now(), updated_by = auth.uid()
   where id = 1;
end $$;

create or replace function public.admin_set_slack_id(p_id uuid, p_slack_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  if nullif(trim(p_slack_id), '') is not null and trim(p_slack_id) !~ '^[UW][A-Z0-9]{6,}$' then
    raise exception 'Slack member ID looks like U0ABC123';
  end if;
  update public.employees set slack_user_id = nullif(trim(p_slack_id), ''), updated_at = now() where id = p_id;
end $$;

create or replace function public.admin_slack_test_staff(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  perform public._slack_post((select slack_user_id from public.employees where id = p_id),
    ':wave: Test from the Firestone time clock. You will get reminders here (for example, the morning cash count).');
end $$;

revoke execute on function public._slack_post(text,text) from public, anon, authenticated;
revoke execute on function public._cash_notify(text) from public, anon, authenticated;
revoke execute on function public.cash_morning_reminder() from public, anon, authenticated;
revoke execute on function public.admin_cash_slack(text,text,time) from public, anon;
revoke execute on function public.admin_set_slack_id(uuid,text) from public, anon;
revoke execute on function public.admin_slack_test_staff(uuid) from public, anon;
grant execute on function public.admin_cash_slack(text,text,time) to authenticated;
grant execute on function public.admin_set_slack_id(uuid,text) to authenticated;
grant execute on function public.admin_slack_test_staff(uuid) to authenticated;

-- every 10 minutes (the function itself checks the Pacific time window)
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'cash-morning-reminder';
  perform cron.schedule('cash-morning-reminder', '*/10 * * * *', 'select public.cash_morning_reminder()');
exception when others then raise notice 'pg_cron not available: morning reminder not scheduled';
end $$;
