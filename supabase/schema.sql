-- ============================================================
--  部門工作回報管理系統 · Supabase 資料庫結構
--  用法：Supabase 主控台 → SQL Editor → New query → 貼上整段 → Run
--  （整段可重複執行，不會刪掉既有資料）
-- ============================================================

-- ------------------------------------------------------------
-- 1. 人員（對應 auth.users，註冊時自動建立）
-- ------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text,                                -- 登入帳號，例如 FSE001
  name        text not null,                       -- 姓名，例如 謝昌叡
  department  text,                                -- 部門，例如 工程一部
  role        text not null default 'user' check (role in ('user','admin')),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists idx_profiles_username
  on public.profiles (lower(username)) where username is not null;

-- ------------------------------------------------------------
-- 2. 專案（工程案）
-- ------------------------------------------------------------
create table if not exists public.projects (
  id               uuid primary key default gen_random_uuid(),
  code             text not null,                  -- 工程案號，例如 FU26-0106
  name             text not null,                  -- 專案名稱
  estimated_hours  numeric(10,2) not null default 0 check (estimated_hours >= 0),
  due_date         date,                           -- 交期 / 預計完成日
  owner_id         uuid references public.profiles(id) on delete set null,  -- 負責人
  customer         text,                           -- 客戶
  machine_model    text,                           -- 機台型號
  status           text not null default 'active'
                   check (status in ('active','paused','done')),            -- 在線/暫停/結案
  note             text,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
-- （案號可重複：同一案號可有多個工作事項，索引在下面 v2 區塊建立）
create index if not exists idx_projects_status on public.projects (status);

-- ------------------------------------------------------------
-- 3. 工作紀錄（一列 = 某人某天在某案號花的工時）
-- ------------------------------------------------------------
create table if not exists public.work_logs (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  work_date   date not null default current_date,
  hours       numeric(5,2) not null check (hours > 0 and hours <= 24),
  content     text not null,                       -- 工作內容
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_work_logs_project on public.work_logs (project_id);
create index if not exists idx_work_logs_user_date on public.work_logs (user_id, work_date desc);
create index if not exists idx_work_logs_date on public.work_logs (work_date desc);

-- updated_at 自動更新
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end; $$;

drop trigger if exists trg_work_logs_touch on public.work_logs;
create trigger trg_work_logs_touch
  before update on public.work_logs
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------
-- 4. 專案進度彙總（列表頁直接讀這個，不用把全部紀錄撈回前端算）
-- ------------------------------------------------------------
create or replace view public.project_progress
with (security_invoker = true) as
select
  p.id                                   as project_id,
  coalesce(sum(w.hours), 0)::numeric(12,2) as used_hours,
  count(w.id)                            as log_count,
  count(distinct w.user_id)              as people_count,
  max(w.work_date)                       as last_work_date,
  min(w.work_date)                       as first_work_date
from public.projects p
left join public.work_logs w on w.project_id = p.id
group by p.id;

-- ============================================================
--  權限判斷輔助函式（security definer 以避免 RLS 遞迴查 profiles）
-- ============================================================
create or replace function public.is_admin()
returns boolean
language sql security definer stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- ============================================================
--  註冊時自動建立 profile
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, name, department)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'username',''), split_part(new.email,'@',1)),
    coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
    nullif(new.raw_user_meta_data->>'department','')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
--  RLS
--  原則：登入者都看得到人員、專案、所有人的工作紀錄（部門要互相看得到進度），
--        但只有管理員能建立/修改專案，一般同事只能動自己的工作紀錄。
-- ============================================================
alter table public.profiles  enable row level security;
alter table public.projects  enable row level security;
alter table public.work_logs enable row level security;

-- ---------- profiles ----------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated using (true);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all on public.profiles
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- projects ----------
drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects
  for select to authenticated using (true);

drop policy if exists projects_admin on public.projects;
create policy projects_admin on public.projects
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- work_logs ----------
drop policy if exists work_logs_select on public.work_logs;
create policy work_logs_select on public.work_logs
  for select to authenticated using (true);

drop policy if exists work_logs_insert_self on public.work_logs;
create policy work_logs_insert_self on public.work_logs
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists work_logs_update_self on public.work_logs;
create policy work_logs_update_self on public.work_logs
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists work_logs_delete_self on public.work_logs;
create policy work_logs_delete_self on public.work_logs
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists work_logs_admin on public.work_logs;
create policy work_logs_admin on public.work_logs
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.project_progress to authenticated;

-- ============================================================
--  ★ 最後一步：把自己設為管理員
--  先在網站上註冊一個帳號，再回來執行下面這行（帳號換成你註冊的）
-- ============================================================
-- update public.profiles set role = 'admin' where lower(username) = lower('FSE001');

-- ============================================================
--  v2 升級（2026/11）：請假、工時性質、無案號工作、下班提醒、假日
--  已經跑過 v1 的人，把整份 schema.sql 重新貼上執行即可；
--  這段全部可重複執行，不會動到既有資料。
-- ============================================================

-- ---------- 專案：案號可留空（內部研發等無案號工作）、工時性質 ----------
alter table public.projects alter column code drop not null;
-- 同一個案號底下可以有多個工作事項（例：FU26-0316 鍍膜測試／UL 文件製作／電控箱修改），所以案號不再唯一
drop index if exists public.idx_projects_code;
create index if not exists idx_projects_code_lookup on public.projects (upper(code));
alter table public.projects add column if not exists work_type text not null default '有效';
alter table public.projects drop constraint if exists projects_work_type_chk;
alter table public.projects add constraint projects_work_type_chk
  check (work_type in ('有效', '無效', '無效中有效'));

-- ---------- 工作紀錄：可以是「工作」或「請假」 ----------
--   工作：一定有 project_id，沒有 leave_type
--   請假：一定有 leave_type（特休、病假…），沒有 project_id
alter table public.work_logs add column if not exists entry_type text not null default 'work';
alter table public.work_logs add column if not exists leave_type text;
alter table public.work_logs alter column project_id drop not null;
-- （work_logs_kind_chk 檢查條件在下面 v3 區塊統一建立）
alter table public.work_logs alter column content set default '';

-- ---------- 人員：是否列入下班提醒（管理員在後台勾選） ----------
alter table public.profiles add column if not exists remind boolean not null default true;

-- ---------- 假日清單（平日不用填滿 8 小時、不發提醒） ----------
create table if not exists public.holidays (
  day        date primary key,
  name       text not null default '',
  created_at timestamptz not null default now()
);

-- ---------- 系統設定（只有一列） ----------
create table if not exists public.app_settings (
  id                  int primary key default 1 check (id = 1),
  site_url            text,                           -- 系統網址，提醒訊息裡會附上
  remind_enabled      boolean not null default false, -- 17:50 LINE 群組提醒總開關
  line_group_id       text,                           -- 天才小助手所在群組的 ID（C 開頭）
  report_enabled      boolean not null default false, -- 週五自動寄週報總開關
  report_emails       text,                           -- 收件信箱，多個用逗號分隔
  report_function_url text,                           -- Edge Function 網址
  updated_at          timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- ---------- 台灣時區的「今天」 ----------
create or replace function public.tw_today()
returns date language sql stable as $$
  select (now() at time zone 'Asia/Taipei')::date;
$$;

-- ---------- RLS ----------
alter table public.holidays     enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists holidays_select on public.holidays;
create policy holidays_select on public.holidays
  for select to authenticated using (true);

drop policy if exists holidays_admin on public.holidays;
create policy holidays_admin on public.holidays
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 系統設定只有管理員看得到（裡面有群組 ID、收件信箱）
drop policy if exists app_settings_admin on public.app_settings;
create policy app_settings_admin on public.app_settings
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ============================================================
--  ★ 把自己設為管理員（帳號換成你的）
-- ============================================================
-- update public.profiles set role = 'admin' where lower(username) = lower('FSE163');


-- ============================================================
-- v3：專案型態（協助幫忙）、工作事項可自由填寫
-- ============================================================
alter table public.projects add column if not exists kind text not null default 'project';
alter table public.projects drop constraint if exists projects_kind_chk;
alter table public.projects add constraint projects_kind_chk check (kind in ('project','assist'));

alter table public.work_logs add column if not exists task_text text;
alter table public.work_logs drop constraint if exists work_logs_kind_chk;
alter table public.work_logs add constraint work_logs_kind_chk check (
  (entry_type = 'work'  and leave_type is null and (project_id is not null or coalesce(btrim(task_text), '') <> '')) or
  (entry_type = 'leave' and project_id is null and leave_type is not null)
);

-- ============================================================
-- v4：自填工作 → 自動併入專案：建立專案（或修改案號）時，把「打過這個案號」的自填紀錄併進來
create or replace function public.link_free_logs(p_project uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_code text; v_pat text; n int;
begin
  select upper(btrim(code)) into v_code from public.projects where id = p_project;
  if coalesce(v_code, '') = '' then return 0; end if;
  -- 同一個案號有好幾個工作事項時，不知道該併到哪個，就不動
  if (select count(*) from public.projects where upper(btrim(code)) = v_code) <> 1 then return 0; end if;
  v_pat := '(^|[^0-9A-Z])' || regexp_replace(v_code, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '([^0-9]|$)';
  update public.work_logs set project_id = p_project
   where entry_type = 'work' and project_id is null and upper(coalesce(task_text, '')) ~ v_pat;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.trg_projects_link_logs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.link_free_logs(new.id);
  return new;
end $$;

drop trigger if exists projects_link_logs on public.projects;
create trigger projects_link_logs after insert or update of code on public.projects
  for each row execute function public.trg_projects_link_logs();

revoke all on function public.link_free_logs(uuid) from public, anon, authenticated;
revoke all on function public.trg_projects_link_logs() from public, anon, authenticated;



-- ============================================================
-- v5：結案日（算執行效率用）
--   狀態改成「結案」時自動記下結案日（台灣日期），改回在線／暫停就清掉
-- ============================================================
alter table public.projects add column if not exists closed_at date;

create or replace function public.trg_projects_closed()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'done' then
    new.closed_at := coalesce(new.closed_at, public.tw_today());
  else
    new.closed_at := null;
  end if;
  return new;
end $$;

drop trigger if exists projects_closed on public.projects;
create trigger projects_closed before insert or update on public.projects
  for each row execute function public.trg_projects_closed();

-- 之前就已經結案的專案：用最後一筆工時的日期當結案日
update public.projects p
   set closed_at = coalesce((select max(w.work_date) from public.work_logs w where w.project_id = p.id), p.created_at::date)
 where p.status = 'done' and p.closed_at is null;

-- 進度彙總加上「第一筆工時日期」（算實際工期）
create or replace view public.project_progress
with (security_invoker = true) as
select
  p.id                                   as project_id,
  coalesce(sum(w.hours), 0)::numeric(12,2) as used_hours,
  count(w.id)                            as log_count,
  count(distinct w.user_id)              as people_count,
  max(w.work_date)                       as last_work_date,
  min(w.work_date)                       as first_work_date
from public.projects p
left join public.work_logs w on w.project_id = p.id
group by p.id;


-- ============================================================
-- v6：週報附件勾選（沒勾的人，週五寄信時不附他的個人工時表）
-- ============================================================
alter table public.profiles add column if not exists report_attach boolean not null default true;

-- ============================================================
-- v7：指定人員可修改專案狀態（只限狀態：在線／暫停／結案）
-- ============================================================
alter table public.profiles add column if not exists can_manage_status boolean not null default false;

create or replace function public.set_project_status(p_project uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('active', 'paused', 'done') then raise exception '狀態不正確'; end if;
  if not (public.is_admin() or exists (
      select 1 from public.profiles where id = auth.uid() and is_active and can_manage_status)) then
    raise exception '你沒有修改專案狀態的權限';
  end if;
  update public.projects set status = p_status where id = p_project;
  if not found then raise exception '找不到這個專案'; end if;
end $$;
revoke all on function public.set_project_status(uuid, text) from public, anon;
grant execute on function public.set_project_status(uuid, text) to authenticated;

-- 安全修正：一般同仁可以改自己的資料，但不能改權限類欄位（管理員、停用、提醒、附件、專案狀態權限）
create or replace function public.trg_profiles_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.role := old.role;
    new.is_active := old.is_active;
    new.remind := old.remind;
    new.report_attach := old.report_attach;
    new.can_manage_status := old.can_manage_status;
    new.username := old.username;
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.trg_profiles_guard();
