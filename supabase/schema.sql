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
                   check (status in ('active','paused','done')),            -- 在建/暫停/結案
  note             text,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
create unique index if not exists idx_projects_code on public.projects (upper(code));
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
  max(w.work_date)                       as last_work_date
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
