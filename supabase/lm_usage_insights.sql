-- 首部曲：使用狀況頁第二階段的資料層——採用漏斗（2026-12-21）。冪等，可重跑。
-- 移植自二部曲 AI_WMS_TMS 的 supabase/usage_insights.sql。
--
-- ★ 只建一個 view：lm_usage_paths（漏斗「開過題庫測驗頁」靠它）。
--   二部曲的 usage_items／usage_item_choices（題目檢查）本站不需要——本站沒有線上作答紀錄。
--   「續約提醒」只用 lm_usage_teachers 既有欄位，在前端計算，不需要 SQL。
--
-- **請於 lm_usage_log.sql 之後執行**（本 view 以 lm_usage_roster、lm_usage_log_rows 為底）。
-- 前端（UsageDashboard）會一併查這個 view，**本檔沒跑之前佈署前端，
-- 使用狀況頁會整頁顯示讀取失敗**——先跑本檔，再推前端。
--
-- ⚠ 共用二部曲的 Supabase 專案 AI_WMS_TMS：本檔只新增 lm_usage_paths，
--   不動 public.access_log、usage_* view、admins、is_admin() 等二部曲物件。
--
-- ⚠ **整份貼進 SQL Editor 一次執行，不要逐條跑。**
--   view 建好到檔尾 revoke 之間，anon 讀得到（Supabase 的預設權限）。
--
-- ⚠ 規矩與 lm_usage_log.sql 相同：
--   · 必須 `with (security_invoker = true)`，否則 RLS 不生效，
--     等於把全體教師的瀏覽紀錄開放給任何登入者
--   · 必須 join `public.lm_usage_roster`——它帶著 `where public.is_admin()`，
--     是「普通教師查這個 view 一律 0 列」的保證。

-- ---- 1. 每位教師 × 每個非章頁路徑 ----
-- 哪些路徑算「用過題庫或出題工具」定義在 src/lib/usageInsights.ts 的 TOOL_PATHS，
-- **不寫死在 SQL 裡**——改定義不必重跑 SQL。
-- 列數＝人數 × 看過的非章頁數；前端以 fetchAllRows 分頁，排序鍵 email+path。
create or replace view public.lm_usage_paths with (security_invoker = true) as
select
  r.email,
  g.path,
  count(*)  as opens,
  min(g.at) as first_at
from public.lm_usage_roster r
join public.lm_usage_log_rows g on g.email = r.email
where g.chapter is null
group by r.email, g.path;

-- ---- 2. 權限（同 lm_usage_log.sql：grant 給 authenticated、收回 anon）----
grant select on public.lm_usage_paths to authenticated;
revoke all on public.lm_usage_paths from anon, public;

-- =============================================================
-- ============ 驗收（一次只 Run 一個區塊；SQL Editor 只顯示最後一個結果）============
--
-- ⚠ 一定要模擬 authenticated。下面兩段的 email 請自行換成實際帳號。
--
-- ---- 區塊 1：管理老師（有人開過非章頁就應有列）----
--   begin;
--   set local role authenticated;
--   set local request.jwt.claims = '{"role":"authenticated","email":"<管理老師 email>"}';
--   select '管理老師' as "身分", (select count(*) from public.lm_usage_paths) as lm_usage_paths;
--   rollback;
--
-- ---- 區塊 2：普通教師（必須 0）----
--   begin;
--   set local role authenticated;
--   set local request.jwt.claims = '{"role":"authenticated","email":"<名單上一位非管理老師的 email>"}';
--   select '普通教師（必須 0）' as "身分", (select count(*) from public.lm_usage_paths) as lm_usage_paths;
--   rollback;
--   ⚠ 不是 0 就是漏了 security_invoker 或沒有 join lm_usage_roster。**這一條沒過不要佈署前端。**
--
-- 前端若回「找不到 lm_usage_paths」（PGRST205），在 SQL Editor 執行
--   notify pgrst, 'reload schema';
-- =============================================================
