-- 首部曲：僅限管理老師的檔案（2026-12-02 新增）
--
-- 規則：bucket lm-protected 內 admin/ 開頭的物件，只有 is_admin() 為 true 的帳號讀得到；
--       授權教師（不論 can_download）一律讀不到。其餘物件維持 lm_can_download.sql 的規則：
--         教學網頁 chapters/chNN/teaching.html → 有效授權教師
--         自學版   chapters/chNN/selfstudy.html → 有效授權教師（2026-12-16，見 lm_selfstudy.sql）
--         其他檔案                            → 有效授權教師且 can_download
--
-- 目前 admin/ 只有：admin/exercise-solutions.xlsx（習題詳解完整版，含校訂紀錄）
--
-- ⚠ 共用二部曲的 Supabase 專案 AI_WMS_TMS：本檔只改寫 lm-protected 的讀取政策；
--   public.is_admin() 與 public.admins 是二部曲既有物件，只呼叫、不修改。
-- ⚠ 整份貼進 SQL Editor 一次執行。可重複執行。
-- ⚠ 本政策與 lm_can_download.sql 第 3 段內容相同；兩檔之後無論重跑哪一個，結果都一樣。

drop policy if exists "lm_protected_read_allowed_teachers" on storage.objects;
create policy "lm_protected_read_allowed_teachers"
on storage.objects for select
to authenticated
using (
  bucket_id = 'lm-protected'
  and (
    -- 僅限管理老師
    (name like 'admin/%' and public.is_admin())
    or
    -- 授權教師
    (
      name not like 'admin/%'
      and public.is_lm_teacher(auth.jwt() ->> 'email')
      and (
        name like 'chapters/%/teaching.html'
        or name like 'chapters/%/selfstudy.html'   -- 自學版線上開啟（2026-12-16）
        or public.lm_can_download(auth.jwt() ->> 'email')
      )
    )
  )
);

-- 驗證（逐段執行；SQL Editor 預設是 postgres 會繞過 RLS，務必模擬 authenticated）
--
--   1) 政策內容應含 admin/%：
--     select policyname, qual from pg_policies
--      where schemaname = 'storage' and policyname = 'lm_protected_read_allowed_teachers';
--
--   2) 管理老師看得到 admin/ 檔案（檔案上傳後才會是 1）：
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"<管理老師 email>"}';
--     set local role authenticated;
--     select count(*) from storage.objects where bucket_id = 'lm-protected' and name like 'admin/%';  -- 應為 1
--   rollback;
--
--   3) 一般授權教師看不到 admin/ 檔案：
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"<名單上一位非管理老師的 email>"}';
--     set local role authenticated;
--     select count(*) from storage.objects where bucket_id = 'lm-protected' and name like 'admin/%';  -- 應為 0
--     select count(*) from storage.objects where bucket_id = 'lm-protected' and name like 'quiz/%';   -- 應為 3
--   rollback;
