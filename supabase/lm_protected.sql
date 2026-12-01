-- 首部曲受保護素材的真門禁（改寫自二部曲 AI_WMS_TMS 的 quiz_bank.sql）
-- 執行順序：lm_teachers.sql → 本檔 → lm_can_download.sql（共用二部曲的 Supabase 專案 AI_WMS_TMS，只新增、不改既有物件）
-- ⚠ lm_can_download.sql 會改寫下方的讀取政策（加上「非教學網頁要 can_download」）。
--   本檔若單獨重跑，會把政策改回舊版；重跑後務必接著再跑 lm_can_download.sql。
--
-- bucket 內容（清單見 src/data/protected.json）：
--   chapters/chNN/teaching.html   13 章教學網頁（含課本原圖擷取，全華同意前不得公開）
--   chapters/chNN/slides.pptx     13 章教學投影片
--   quiz/*                        題庫學生版／教師版、練習題解答、習題詳解
--   errata/*                      習題勘誤表
--
-- 與二部曲的差異：二部曲的簡報與圖在 CI 建置時被拉進 dist、隨 GitHub Pages 公開，
-- 只有題庫是真門禁。首部曲「所有」受保護素材都只在這個 bucket，不進 repo、不進 dist；
-- 瀏覽器登入後以使用者自己的 JWT 下載，RLS 判斷 is_lm_teacher()（首部曲名單，含授權期間）。
-- 二部曲教師（allowed_teachers）若不在首部曲名單，登得進站但讀不到本 bucket。

insert into storage.buckets (id, name, public)
values ('lm-protected', 'lm-protected', false)
on conflict (id) do nothing;

-- 只開 select：createSignedUrl()／download() 以呼叫者身分檢查 select 權限。
-- 沒有 insert／update／delete 政策 → 前端（anon key）永遠寫不進去，
-- 上傳一律走 service_role（scripts/protected.mjs），service_role 不受 RLS 限制。
drop policy if exists "lm_protected_read_allowed_teachers" on storage.objects;
create policy "lm_protected_read_allowed_teachers"
on storage.objects for select
to authenticated
using (
  bucket_id = 'lm-protected'
  and public.is_lm_teacher(auth.jwt() ->> 'email')
);

-- 驗證：務必「模擬 authenticated 身分」測。SQL Editor 預設是 postgres，會繞過 RLS，
-- 政策寫錯也照樣回 true（二部曲 2026-08-02 就是這樣漏掉 security definer）。
-- 另驗一位「只在二部曲名單」的教師：本 bucket 應讀到 0 列。
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"某位教師@email"}';
--     set local role authenticated;
--     select public.is_lm_teacher(auth.jwt() ->> 'email');   -- 應為 true
--     select count(*) from storage.objects where bucket_id = 'lm-protected';  -- 應 > 0
--   rollback;
--
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"nobody@example.com"}';
--     set local role authenticated;
--     select count(*) from storage.objects where bucket_id = 'lm-protected';  -- 應為 0
--   rollback;
