-- 首部曲《物流運籌管理》使用狀況查詢的資料層（2026-12-01）。冪等，可重跑。
--
-- 移植自二部曲 AI_WMS_TMS 的 supabase/usage_log.sql（設計見該 repo
-- docs/superpowers/specs/2026-09-27-使用狀況查詢與授權期間-design.md 第四節）。
--
-- ⚠ 共用二部曲的 Supabase 專案 AI_WMS_TMS：本檔「只新增」首部曲物件，前綴一律 lm_。
--   不動：public.access_log 與 usage_* view（二部曲）、public.admins、public.is_admin()、
--         public.taipei_today()（沿用，不重建、不改權限）
--   新增：public.lm_access_log、lm_usage_roster／lm_usage_log_rows／lm_usage_teachers／
--         lm_usage_chapters／lm_usage_daily
--   為什麼不共用二部曲的 access_log：兩本書的名單、章數（14 vs 13）與路徑都不同，
--   混在一起時二部曲的矩陣會出現首部曲的「第 3 章」，反之亦然。
--
-- 前置：lm_teachers.sql、lm_can_download.sql 已執行（lm_allowed_teachers 已有 user_id、
--       can_download 欄）；二部曲已有 is_admin() 與 admins。
--
-- ⚠ **整份貼進 SQL Editor 一次執行，不要逐條跑。**
--   每個 view 建好到檔尾 revoke 之間，anon 讀得到（Supabase 的預設權限）。
--
-- ⚠ 本站是 GitHub Pages 靜態站，**沒有伺服器**，讀 view 的就是瀏覽器裡的 authenticated。
--   所以每一個 view 都必須加 `with (security_invoker = true)`，讓底層表的 RLS 生效。
--   → 漏掉那一行＝把全體教師的 email 與瀏覽紀錄開放給任何登入者。
--   → 頁面 /usage/ 與導覽列連結的顯隱只是體驗，**不是防護**；把關只有 RLS 一層。

-- ---- 1. 存取紀錄 ----
-- **由前端寫入**（沒有伺服器可以寫），所以它是「使用統計」不是「稽核軌跡」：
-- 登入者可以偽造 path，也可以停用 JS 完全不留紀錄。降低偽造價值的三件事，缺一不可：
--   1) email 與 user_id 的欄位預設值從 JWT 取，前端不必送、也送不錯
--   2) insert 政策同時檢查 user_id 與 email 都等於自己的
--      （欄位預設值只在該欄沒出現在 INSERT 時生效，只靠 default 擋不住明確送別人的 email）
--   3) 不給 update／delete 政策 → 沒人能改掉或刪掉自己的紀錄
create table if not exists public.lm_access_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email      text not null default lower(auth.jwt() ->> 'email'),
  path       text not null,
  -- 章頁才有值（1..13），其餘 null。矩陣靠這一欄，不必在 SQL 裡解路徑字串。
  chapter    int check (chapter is null or chapter between 1 and 13),
  user_agent text,
  at         timestamptz not null default now()
);

comment on table public.lm_access_log is
  '首部曲授權網頁的頁面開啟紀錄（前端寫入，屬使用統計非稽核軌跡）。僅 is_admin() 可讀。';

alter table public.lm_access_log enable row level security;

create index if not exists lm_access_log_email_at_idx on public.lm_access_log (email, at);
create index if not exists lm_access_log_at_idx       on public.lm_access_log (at);

drop policy if exists lm_al_insert     on public.lm_access_log;
drop policy if exists lm_al_read_admin on public.lm_access_log;

create policy lm_al_insert on public.lm_access_log
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and email = lower(auth.jwt() ->> 'email')
  );

-- **這一條就是「僅網頁管理老師方可看到」的全部實作。**
-- 普通教師拿自己的 JWT 查這張表與下面的 view，一律 0 列。
create policy lm_al_read_admin on public.lm_access_log
  for select to authenticated
  using (public.is_admin());

-- 刻意不給 update／delete 政策。清理舊紀錄請用 service_role。

-- ---- 2. 基底 view ----
-- 名單（含已停用與期間外的人，狀態另外標）。
-- ⚠ **`where public.is_admin()` 不可拿掉**：lm_allowed_teachers 有 lm_at_read_own 政策
--   （讓教師讀自己那一列以顯示授權期間），少了這行時普通教師會拿到自己那一列而不是 0 列，
--   「普通教師查這些 view 必須是 0 列」的驗收就驗不動了。
create or replace view public.lm_usage_roster with (security_invoker = true) as
select
  a.email,
  a.name,
  a.org,
  a.active,
  a.can_download,
  a.user_id,
  a.access_from,
  a.access_until,
  -- in_window 的定義必須與 is_lm_teacher() 一致（共用 taipei_today()）
  (a.active
   and (a.access_from  is null or a.access_from  <= public.taipei_today())
   and (a.access_until is null or a.access_until >= public.taipei_today())) as in_window
from public.lm_allowed_teachers a
where public.is_admin();

create or replace view public.lm_usage_log_rows with (security_invoker = true) as
select
  lower(l.email) as email,
  l.path,
  l.chapter,
  l.at,
  case
    when coalesce(btrim(l.user_agent), '') = '' then 'unknown'
    when l.user_agent ~* '(mobi|android|iphone|ipad)' then 'mobile'
    else 'desktop'
  end as device
from public.lm_access_log l
where l.email is not null;

-- ---- 3. 每位名單教師一列 ----
-- left join：從未登入的人仍然出現（first_at／last_at 為 null）——「誰沒跟上」全靠它。
-- 主要裝置用一次 group by 的衍生表（不要改成相關子查詢：成本是人數 × 總列數）。
create or replace view public.lm_usage_teachers with (security_invoker = true) as
select
  r.email,
  r.name,
  r.org,
  r.active,
  r.can_download,
  r.in_window,
  r.access_from,
  r.access_until,
  min(g.at) as first_at,
  max(g.at) as last_at,
  count(distinct (g.at at time zone 'Asia/Taipei')::date) as active_days,
  count(g.at) as page_views,
  md.device as main_device
from public.lm_usage_roster r
left join public.lm_usage_log_rows g on g.email = r.email
left join (
  select distinct on (x.email) x.email, x.device
  from (
    select d.email, d.device, count(*) as n
    from public.lm_usage_log_rows d
    group by d.email, d.device
  ) x
  order by x.email, x.n desc, x.device
) md on md.email = r.email
group by r.email, r.name, r.org, r.active, r.can_download, r.in_window,
         r.access_from, r.access_until, md.device;

-- ---- 4. 每位教師 × 每個看過的章 ----
-- ⚠ Supabase 的 Max rows（預設 1000）超過時不報錯、只安靜回前 1000 列。
--   前端 src/lib/fetchAllRows.ts 以 count:'exact'＋range() 分頁撈完並核對總數；
--   前提是查詢一定帶唯一排序鍵（本 view 是 email + chapter）。
create or replace view public.lm_usage_chapters with (security_invoker = true) as
select
  r.email,
  g.chapter,
  count(*) as opens,
  min(g.at) as first_at
from public.lm_usage_roster r
join public.lm_usage_log_rows g on g.email = r.email
where g.chapter is not null
group by r.email, g.chapter;

-- ---- 5. 每個有紀錄的台北日期一列 ----
create or replace view public.lm_usage_daily with (security_invoker = true) as
select
  (g.at at time zone 'Asia/Taipei')::date as day,
  count(distinct r.email) as users
from public.lm_usage_roster r
join public.lm_usage_log_rows g on g.email = r.email
group by (g.at at time zone 'Asia/Taipei')::date;

-- ---- 6. 權限 ----
-- 讀取者是瀏覽器裡的 authenticated，所以 grant 給它、只收回 anon；
-- 真正的把關是上面的 lm_al_read_admin 政策（security_invoker 讓它生效）。
grant select, insert on public.lm_access_log to authenticated;
revoke all on public.lm_access_log from anon;

grant select on
  public.lm_usage_roster,
  public.lm_usage_log_rows,
  public.lm_usage_teachers,
  public.lm_usage_chapters,
  public.lm_usage_daily
to authenticated;

revoke all on
  public.lm_usage_roster,
  public.lm_usage_log_rows,
  public.lm_usage_teachers,
  public.lm_usage_chapters,
  public.lm_usage_daily
from anon, public;

-- is_admin() 的執行權限二部曲已設定（authenticated 可執行、anon 收回），本檔不重設。

-- ============ 驗收（一次只 Run 一個區塊；SQL Editor 只顯示最後一個結果）============
--
-- ⚠ 一定要模擬 authenticated。SQL Editor 是 postgres 身分沒有 JWT，
--   直接 select 會因 is_admin()=false 得到 0 列——那是正常的。
-- 下面兩段的 email 請自行換成實際帳號（區塊 1 用 admins 表裡的管理老師 email）。
--
-- ---- 區塊 1：管理老師（應有列）----
--   begin;
--   set local role authenticated;
--   set local request.jwt.claims = '{"role":"authenticated","email":"<管理老師 email>"}';
--   select '管理老師'                                     as "身分",
--          (select count(*) from public.lm_usage_teachers) as lm_usage_teachers,
--          (select count(*) from public.lm_usage_chapters) as lm_usage_chapters,
--          (select count(*) from public.lm_usage_daily)    as lm_usage_daily,
--          (select count(*) from public.lm_access_log)     as lm_access_log;
--   rollback;
--   期望（剛上線、還沒有紀錄時）：lm_usage_teachers＝名單人數，其餘 0。
--
-- ---- 區塊 2：普通教師（必須全部 0）----
--   begin;
--   set local role authenticated;
--   set local request.jwt.claims = '{"role":"authenticated","email":"<名單上一位非管理老師的 email>"}';
--   select '普通教師'                                     as "身分",
--          (select count(*) from public.lm_usage_teachers) as lm_usage_teachers,
--          (select count(*) from public.lm_usage_chapters) as lm_usage_chapters,
--          (select count(*) from public.lm_usage_daily)    as lm_usage_daily,
--          (select count(*) from public.lm_access_log)     as lm_access_log;
--   rollback;
--   ⚠ 任何一個不是 0，就是 view 漏了 security_invoker 或政策寫錯。**這一條沒過不要佈署前端。**
--
-- 前端若回「找不到 lm_usage_teachers」（PGRST205），在 SQL Editor 執行
--   notify pgrst, 'reload schema';
