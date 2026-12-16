-- 首部曲：教師「可否下載檔案」（teachers.csv 的 can_download 欄，2026-11-30 新增）
--
-- 規則：
--   can_download = true （CSV 填 1 或空白，預設）→ 教學網頁可線上開啟，PPTX／題庫／勘誤表可下載
--   can_download = false（CSV 填 0）            → 只能線上開啟教學網頁（chapters/chNN/teaching.html），
--                                                  其餘檔案讀取一律被 Storage 擋下
--
-- ⚠ 共用二部曲的 Supabase 專案 AI_WMS_TMS：本檔只動首部曲物件
--   （lm_allowed_teachers 加一欄、新增 lm_can_download()、改寫 lm-protected 的讀取政策），
--   二部曲的 allowed_teachers／admins／quiz-bank 等一律不動。
-- ⚠ 整份貼進 SQL Editor 一次執行。可重複執行。
-- 執行後，再跑一次 node scripts/invite_teachers.mjs scripts/lm_teachers.csv 把 CSV 的值寫進來。

-- 1) 欄位：既有的人一律預設可下載（與 CSV 空白＝1 一致）
alter table public.lm_allowed_teachers
  add column if not exists can_download boolean not null default true;

comment on column public.lm_allowed_teachers.can_download is
  'true＝可下載 PPTX／題庫等檔案；false＝只能線上開啟教學網頁。來源是 teachers.csv 的 can_download 欄。';

-- 2) 是否可下載（只看這一欄；授權期間與 active 由 is_lm_teacher() 判斷，政策裡兩者一起用）
--    security definer：從 storage 政策內被呼叫時要能讀到 lm_allowed_teachers（同 is_lm_teacher 的理由）
create or replace function public.lm_can_download(p_email text)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select a.can_download from public.lm_allowed_teachers a where a.email = lower(p_email)),
    false
  );
$$;

revoke execute on function public.lm_can_download(text) from public, anon;
grant  execute on function public.lm_can_download(text) to authenticated, service_role;

-- 3) 讀取政策改寫：有效授權教師才讀得到；其中「非教學網頁」的檔案另外要求 can_download。
--    admin/ 開頭的檔案只限 is_admin()（2026-12-02 起，與 lm_admin_only.sql 內容相同，兩檔重跑哪個結果都一樣）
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
        or name like 'chapters/%/selfstudy.html'   -- 自學版線上開啟（2026-12-16）
        or public.lm_can_download(auth.jwt() ->> 'email')
      )
    )
  )
);

-- 4) 驗證（逐段執行；SQL Editor 預設是 postgres 會繞過 RLS，務必模擬 authenticated）
--   先查欄位：
--     select email, active, can_download from public.lm_allowed_teachers;
--
--   模擬一位 can_download=false 的教師（先把某人暫時設成 false 再測，測完改回）：
--   begin;
--     set local request.jwt.claims = '{"role":"authenticated","email":"某位教師@email"}';
--     set local role authenticated;
--     select count(*) from storage.objects
--      where bucket_id = 'lm-protected' and name like 'chapters/%/teaching.html';  -- 應為 13
--     select count(*) from storage.objects
--      where bucket_id = 'lm-protected' and name not like 'chapters/%/teaching.html'; -- 應為 0
--   rollback;
