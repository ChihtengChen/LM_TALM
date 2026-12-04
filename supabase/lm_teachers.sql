-- 首部曲《物流運籌管理》授權教師名單
--
-- ⚠ 本專案與二部曲共用 Supabase 專案「AI_WMS_TMS」（免費方案，2026-11-30 定案）。
--   本檔「只新增」首部曲專用物件，不改動二部曲任何既有物件：
--     不動：public.allowed_teachers、public.is_allowed_teacher()、public.admins、
--           public.is_admin()、public.taipei_today()、quiz-bank／lecture-assets bucket
--     新增：public.lm_allowed_teachers、public.is_lm_teacher()
--   二部曲的 allowed_teachers.sql／access_window.sql／learning_records.sql 不要在這裡重跑。
--
-- 為什麼另開一張名單而不共用 allowed_teachers：兩本書的授權各自獨立（教師可能只授權其中一本），
-- 而且共用時 invite_teachers.mjs --prune 會把另一本書的教師當成「CSV 沒有的人」停用。
--
-- 執行順序：先確認下方「前置檢查」兩支函式存在 → 本檔 → lm_protected.sql
-- ⚠ 整份貼進 SQL Editor 一次執行（create function 與 revoke 之間不留窗口）。

-- ---- 前置檢查（先單獨執行，兩列都應出現）----
--   select proname from pg_proc
--   where pronamespace = 'public'::regnamespace and proname in ('is_admin', 'taipei_today');

create table if not exists public.lm_allowed_teachers (
  email        text primary key,
  name         text,
  org          text,
  active       boolean not null default true,
  access_from  date,
  access_until date,
  user_id      uuid,
  added_at     timestamptz not null default now(),
  constraint lm_allowed_teachers_window_order
    check (access_from is null or access_until is null or access_from <= access_until)
);

comment on table public.lm_allowed_teachers is
  '首部曲《物流運籌管理》授權教師。唯一來源是 site-member/scripts/lm_teachers.csv，以 invite_teachers.mjs 同步。';

alter table public.lm_allowed_teachers enable row level security;

-- 本人讀自己那一列（AuthGuard 顯示授權期間橫幅用）；管理老師讀全部。沒有任何寫入政策。
drop policy if exists lm_at_read_own on public.lm_allowed_teachers;
create policy lm_at_read_own on public.lm_allowed_teachers
  for select to authenticated
  using (email = lower(auth.jwt() ->> 'email'));

drop policy if exists lm_at_read_admin on public.lm_allowed_teachers;
create policy lm_at_read_admin on public.lm_allowed_teachers
  for select to authenticated
  using (public.is_admin());

-- 是否為首部曲有效授權教師（active 且在授權期間內；迄日當天整天都算）。
-- security definer：從 storage 政策內被呼叫時要能讀到本表（同 is_allowed_teacher 的理由）。
create or replace function public.is_lm_teacher(p_email text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.lm_allowed_teachers a
    where a.email = lower(p_email)
      and a.active
      and (a.access_from  is null or a.access_from  <= public.taipei_today())
      and (a.access_until is null or a.access_until >= public.taipei_today())
  );
$$;

revoke execute on function public.is_lm_teacher(text) from public, anon;
grant  execute on function public.is_lm_teacher(text) to authenticated, service_role;
