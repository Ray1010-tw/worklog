-- ============================================================
-- 部門工作回報系統 v2 — 自動化（LINE 下班提醒、Email 週報）
-- 先執行 schema.sql，再把這整份貼到 Supabase → SQL Editor → Run。
-- 可以重複執行（會覆蓋成最新版，不會重複建排程）。
-- ============================================================

-- 1) 擴充功能：排程（pg_cron）＋ 從資料庫發 HTTP（pg_net）
--    如果這兩行出錯，改到 Database → Extensions 搜尋 pg_cron、pg_net 手動打開，再重跑本檔。
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- 2) 週報密鑰：資料庫呼叫 Edge Function 時附上，避免別人亂打你的寄信網址
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'report_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'report_secret',
      '工時週報 Edge Function 的 REPORT_SECRET'
    );
  end if;
end $$;

-- ------------------------------------------------------------
-- 小工具
-- ------------------------------------------------------------

-- 只允許：排程（沒有登入身分）或管理員。anon 角色另外在最下面收回權限。
create or replace function public._automation_guard()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception '只有管理員可以執行';
  end if;
end $$;

create or replace function public._weekday_zh(d date)
returns text language sql immutable as $$
  select (array['一','二','三','四','五','六','日'])[extract(isodow from d)::int];
$$;

-- 管理員在後台存 LINE Token（存進 Vault，網頁讀不回來）
create or replace function public.set_line_token(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.is_admin() then raise exception '只有管理員可以執行'; end if;
  p_token := btrim(coalesce(p_token, ''));
  if length(p_token) < 20 then raise exception 'Token 看起來不完整，請到 LINE Developers 複製 Channel access token (long-lived)'; end if;
  select id into v_id from vault.secrets where name = 'line_channel_token';
  if v_id is null then
    perform vault.create_secret(p_token, 'line_channel_token', 'LINE Messaging API Channel access token');
  else
    perform vault.update_secret(v_id, p_token);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 後台「檢查清單」用
create or replace function public.automation_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_jobs jsonb := '[]'::jsonb; v_cron boolean; v_net boolean;
begin
  perform public._automation_guard();
  v_cron := exists (select 1 from pg_extension where extname = 'pg_cron');
  v_net  := exists (select 1 from pg_extension where extname = 'pg_net');
  if v_cron then
    execute $q$ select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule, 'active', active)), '[]'::jsonb)
                from cron.job where jobname like 'worklog-%' $q$ into v_jobs;
  end if;
  return jsonb_build_object(
    'pg_cron', v_cron,
    'pg_net', v_net,
    'line_token', exists (select 1 from vault.secrets where name = 'line_channel_token'),
    'report_secret', exists (select 1 from vault.secrets where name = 'report_secret'),
    'jobs', v_jobs
  );
end $$;

-- 後台按「測試」後，查詢 LINE／Edge Function 回了什麼
create or replace function public.http_request_result(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  perform public._automation_guard();
  select status_code, left(content::text, 500) as content, error_msg, timed_out
    into r from net._http_response where id = p_id;
  if not found then return jsonb_build_object('done', false); end if;
  return jsonb_build_object('done', true, 'status_code', r.status_code, 'content', r.content,
                            'error_msg', coalesce(r.error_msg, case when r.timed_out then '連線逾時' end));
end $$;

-- ------------------------------------------------------------
-- 每日下班提醒（LINE 群組）
-- ------------------------------------------------------------
create or replace function public.send_daily_reminder(p_test boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.app_settings;
  d date := public.tw_today();
  v_token text;
  v_names text;
  v_msg text;
  v_id bigint;
begin
  perform public._automation_guard();
  select * into s from public.app_settings where id = 1;

  if not p_test then
    if not coalesce(s.remind_enabled, false) then
      return jsonb_build_object('sent', false, 'reason', '每日提醒沒有啟用');
    end if;
    if extract(isodow from d) in (6, 7) or exists (select 1 from public.holidays where day = d) then
      return jsonb_build_object('sent', false, 'reason', '今天是週末或假日');
    end if;
  end if;

  if coalesce(btrim(s.line_group_id), '') = '' then
    return jsonb_build_object('sent', false, 'reason', '還沒設定 LINE 群組 ID');
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'line_channel_token' limit 1;
  if v_token is null then
    return jsonb_build_object('sent', false, 'reason', '還沒存 LINE Channel access token');
  end if;

  -- 列入提醒、在職、今天（工作＋請假）未滿 8 小時的人
  select string_agg('・' || x.name || '：已填 ' || trim_scale(x.h)::text || 'h，還差 ' || trim_scale(8 - x.h)::text || 'h', chr(10) order by x.username nulls last, x.name)
    into v_names
  from (
    select p.name, p.username, coalesce(sum(w.hours), 0) as h
    from public.profiles p
    left join public.work_logs w on w.user_id = p.id and w.work_date = d
    where p.is_active and p.remind
    group by p.id, p.name, p.username
    having coalesce(sum(w.hours), 0) < 8
  ) x;

  if v_names is null and not p_test then
    return jsonb_build_object('sent', false, 'reason', '大家都填滿了，不用提醒');
  end if;

  v_msg := case when p_test then '【測試訊息】設定成功 ✓ 正式提醒會長這樣：' || chr(10) || chr(10) else '' end
        || '【工時提醒】' || extract(month from d)::int || '/' || extract(day from d)::int || '（' || public._weekday_zh(d) || '）'
        || chr(10) || '以下同仁今日工時尚未填滿 8 小時：' || chr(10)
        || coalesce(v_names, '（無，大家都填滿了）')
        || case when coalesce(s.site_url, '') <> '' then chr(10) || chr(10) || '請下班前至系統回報：' || s.site_url else '' end;

  select net.http_post(
    url := 'https://api.line.me/v2/bot/message/push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    body := jsonb_build_object('to', btrim(s.line_group_id),
                               'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', v_msg))),
    timeout_milliseconds := 10000
  ) into v_id;

  return jsonb_build_object('sent', true, 'request_id', v_id, 'names', v_names, 'message', v_msg);
end $$;

-- ------------------------------------------------------------
-- 工時週報：整理一個月的資料（格式跟網頁下載用的一模一樣）
-- ------------------------------------------------------------
create or replace function public.build_report_payload(p_month date, p_as_of date default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with b as (
    select date_trunc('month', p_month)::date as f,
           (date_trunc('month', p_month) + interval '1 month - 1 day')::date as t
  ),
  l as (
    select w.user_id, w.work_date, w.hours, w.entry_type, w.leave_type, w.project_id, w.task_text, w.content, w.created_at,
           pr.code, pr.name, pr.work_type
    from public.work_logs w
    left join public.projects pr on pr.id = w.project_id, b
    where w.work_date between b.f and b.t
  )
  select jsonb_build_object(
    'month', to_char((select f from b), 'YYYY-MM'),
    'as_of', to_char(p_as_of, 'YYYY-MM-DD'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', to_char(h.day, 'YYYY-MM-DD'), 'name', h.name) order by h.day)
                          from public.holidays h, b where h.day between b.f and b.t), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'department', p.department, 'username', p.username, 'report_attach', p.report_attach))
                        from public.profiles p
                        where p.is_active or exists (select 1 from l where l.user_id = p.id)), '[]'::jsonb),
    'logs', coalesce((select jsonb_agg(jsonb_build_object(
                        'user_id', user_id, 'work_date', to_char(work_date, 'YYYY-MM-DD'), 'hours', hours,
                        'entry_type', entry_type, 'leave_type', leave_type, 'project_id', project_id, 'task_text', task_text,
                        'content', coalesce(content, ''), 'code', code, 'name', name, 'work_type', work_type)
                        order by work_date, created_at) from l), '[]'::jsonb)
  );
$$;

-- 某一天所在的那一週，哪天該寄週報：週一～五之中最後一個上班日（整週放假回傳 null）
create or replace function public.weekly_report_day(p_day date)
returns date language sql stable security definer set search_path = public as $$
  select max(g::date)
  from generate_series(date_trunc('week', p_day), date_trunc('week', p_day) + interval '4 days', interval '1 day') g
  where not exists (select 1 from public.holidays h where h.day = g::date);
$$;

-- 每週寄送：本月（統計到今天）；每個月第一次寄出時，再附上個月完整版
create or replace function public.send_weekly_report(p_test boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.app_settings;
  d date := public.tw_today();
  v_secret text;
  v_to text[];
  v_reports jsonb;
  v_id bigint;
begin
  perform public._automation_guard();
  select * into s from public.app_settings where id = 1;

  if not p_test and not coalesce(s.report_enabled, false) then
    return jsonb_build_object('sent', false, 'reason', 'Email 週報沒有啟用');
  end if;
  -- 排程週一～五都會來問，只有「本週最後一個上班日」才寄
  if not p_test and d is distinct from public.weekly_report_day(d) then
    return jsonb_build_object('sent', false, 'reason', '今天不是本週最後一個上班日');
  end if;
  if coalesce(btrim(s.report_function_url), '') = '' then
    return jsonb_build_object('sent', false, 'reason', '還沒設定 Edge Function 網址（系統設定分頁）');
  end if;
  select array_agg(e) into v_to
    from regexp_split_to_table(coalesce(s.report_emails, ''), '[,，;\s]+') e where e <> '';
  if v_to is null then
    return jsonb_build_object('sent', false, 'reason', '還沒設定收件信箱（系統設定分頁）');
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'report_secret' limit 1;
  if v_secret is null then
    return jsonb_build_object('sent', false, 'reason', 'Vault 裡沒有 report_secret，請重跑 automation.sql');
  end if;

  v_reports := jsonb_build_array(public.build_report_payload(d, d));
  -- 這個月在今天之前還沒有寄過週報 → 附上個月完整版
  if not exists (
    select 1 from generate_series(date_trunc('month', d), d - interval '1 day', interval '1 day') g
    where public.weekly_report_day(g::date) = g::date
  ) then
    v_reports := jsonb_build_array(public.build_report_payload((d - interval '1 month')::date, null)) || v_reports;
  end if;

  select net.http_post(
    url := btrim(s.report_function_url),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-report-secret', v_secret),
    body := jsonb_build_object('to', to_jsonb(v_to), 'as_of', to_char(d, 'YYYY-MM-DD'), 'test', p_test, 'reports', v_reports),
    timeout_milliseconds := 60000
  ) into v_id;

  return jsonb_build_object('sent', true, 'request_id', v_id, 'recipients', array_to_string(v_to, ', '));
end $$;

-- ------------------------------------------------------------
-- 權限：只有登入的人能呼叫（函式裡再檢查是不是管理員）
-- ------------------------------------------------------------
revoke all on function public._automation_guard() from public, anon;
revoke all on function public.set_line_token(text) from public, anon;
revoke all on function public.automation_status() from public, anon;
revoke all on function public.http_request_result(bigint) from public, anon;
revoke all on function public.send_daily_reminder(boolean) from public, anon;
revoke all on function public.build_report_payload(date, date) from public, anon, authenticated;
revoke all on function public.send_weekly_report(boolean) from public, anon;
revoke all on function public.weekly_report_day(date) from public, anon, authenticated;
grant execute on function public._automation_guard() to authenticated;
grant execute on function public.set_line_token(text) to authenticated;
grant execute on function public.automation_status() to authenticated;
grant execute on function public.http_request_result(bigint) to authenticated;
grant execute on function public.send_daily_reminder(boolean) to authenticated;
grant execute on function public.send_weekly_report(boolean) to authenticated;

-- ------------------------------------------------------------
-- 排程（時間是 UTC：台灣時間 − 8 小時）
--   每日提醒：週一～五 17:50 → UTC 09:50
--   週報：    週一～五 17:50 檢查，只有本週最後一個上班日才寄 → UTC 09:50
-- 想改時間：改下面的 cron 字串後重跑這一段即可。
-- ------------------------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname in ('worklog-daily-reminder', 'worklog-weekly-report');
select cron.schedule('worklog-daily-reminder', '50 9 * * 1-5',  'select public.send_daily_reminder();');
select cron.schedule('worklog-weekly-report',  '50 9 * * 1-5',  'select public.send_weekly_report();');

-- 最後顯示週報密鑰：等一下建立 Edge Function 時，要貼到它的 REPORT_SECRET
select decrypted_secret as "REPORT_SECRET（複製這串）" from vault.decrypted_secrets where name = 'report_secret';
