-- 首部曲：各章「自學版」線上開啟（2026-12-16 新增）
--
-- 規則（與 lm_admin_only.sql、lm_can_download.sql 第 3 段完全相同；三檔重跑任一個結果都一樣）：
--   admin/…                          → 只限管理老師 is_admin()
--   chapters/chNN/teaching.html      → 有效授權教師（含 can_download=0）
--   chapters/chNN/selfstudy.html     → 有效授權教師（含 can_download=0）  ← 本次新增
--   其他檔案                          → 有效授權教師且 can_download
--
-- 說明：自學版要讓 can_download=0 的教師也能「線上開啟」，所以讀取權與教學網頁相同；
--       網站上的「下載」按鈕對 can_download=0 仍為停用（與教學網頁相同的取捨）。
--
-- ⚠ 共用二部曲的 Supabase 專案 AI_WMS_TMS：本檔只改寫 lm-protected 的讀取政策。
-- ⚠ 整份貼進 SQL Editor 一次執行。可重複執行。

drop policy if exists "lm_protected_read_allowed_teachers" on storage.objects;
create policy "lm_protected_read_allowed_teachers"
on storage.objects for select
to authenticated
using (
  bucket_id = 'lm-protected'
  and (
    (name like 'admin/%' and public.is_admin())
    or
    (
      name not like 'admin/%'
      and public.is_lm_teacher(auth.jwt() ->> 'email')
      and (
        name like 'chapters/%/teaching.html'
        or name like 'chapters/%/selfstudy.html'
        or public.lm_can_download(auth.jwt() ->> 'email')
      )
    )
  )
);

-- 驗證（逐段執行；SQL Editor 預設 postgres 會繞過 RLS，務必模擬 authenticated）
--
--   1) 政策內容應含 selfstudy：
--     select qual from pg_policies
--      where schemaname = 'storage' and policyname = 'lm_protected_read_allowed_teachers';
--
--   2) can_download=0 的教師看得到 13 份自學版（檔案上傳後）：
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"<can_download=0 教師 email>"}';
--     set local role authenticated;
--     select count(*) from storage.objects where bucket_id = 'lm-protected' and name like 'chapters/%/selfstudy.html';  -- 應為 13
--     select count(*) from storage.objects where bucket_id = 'lm-protected' and name like 'chapters/%/slides.pptx';     -- 應為 0
--   rollback;
