# site-member｜《物流運籌管理》第三版 授權使用網頁（LM_TALM）

> 規格：`../docs/授權頁規格書_v1.md`　｜　專案規則：`../CLAUDE.md`
> 架構沿用二部曲 `AI_WMS_TMS`（Astro 4＋Supabase magic link＋白名單），**並共用其 Supabase 專案**；將來 `git init` 成獨立 repo `LM_TALM`。

## 本機開發

```bash
npm install
npm run dev            # http://localhost:4321（local 模式：無登入、無受保護素材）
npm run build:local    # 離線版 dist/
npm test               # 名單同步與授權期間的單元測試（移植自二部曲）
```

更新書籍資料（章節、案例、代表圖）後，在 `Book_LM/` 執行 `python scripts/sync_member.py`。

## 受保護素材

- 教學網頁來源為大字版 `TO宇柏_種子教師_大字版/`（由 `../scripts/enlarge_slides.py` 產生）；PPTX 維持原版。只重傳一類：`node scripts/protected.mjs push --kind teaching`
- 清單：`src/data/protected.json`（31 項：教學網頁、PPTX、題庫、勘誤表；A／B／C 卷屬正式考試用，不上網）
- 只存在 Supabase 私有 bucket `lm-protected`，**不進 repo、不進 public/、不進 dist**
- 上傳：`.dev.vars` 填好後 `npm run protected:push`；檢查：`npm run protected:list`
- 前端以登入者身分下載（`src/lib/protected.ts`），RLS 判斷 `is_lm_teacher()`

## Supabase（共用二部曲專案 AI_WMS_TMS，免費方案）

只新增、不改二部曲任何既有物件。依序整份執行：

1. `supabase/lm_teachers.sql`（首部曲名單 `lm_allowed_teachers`＋`is_lm_teacher()`；先跑檔頭的前置檢查）
2. `supabase/lm_protected.sql`（私有 bucket `lm-protected` 與讀取政策）
3. `supabase/lm_can_download.sql`（`can_download` 欄；改寫讀取政策，重跑 2 之後也要重跑本檔）
4. `supabase/lm_usage_log.sql`（使用狀況：`lm_access_log`＋`lm_usage_*` view，僅 `is_admin()` 可讀）
5. `supabase/lm_admin_only.sql`（bucket 內 `admin/` 開頭的檔案只限 `is_admin()`；目前是習題詳解完整版。清單項目標 `"adminOnly": true`，路徑必須在 `admin/` 下，`protected.mjs` 會檢查）

**不要**在這個專案重跑二部曲的 `allowed_teachers.sql`／`access_window.sql`／`learning_records.sql`。
共用規則全文見規格書 §1.1。

## 教師名單

`scripts/lm_teachers.csv` 是唯一來源（不進版控，範例 `teachers.sample.csv`）：

```bash
node scripts/invite_teachers.mjs            # 建帳號＋更新名單（只印出 CSV 沒有的人）
node scripts/invite_teachers.mjs --prune    # 停用 CSV 沒有的人（仍可登入，但拿不到受保護素材）
```

名單寫入 `lm_allowed_teachers`；與二部曲共用 Auth 帳號。`--revoke`（刪帳號）在首部曲版已停用，
因為會連帶影響該員的二部曲授權與學習紀錄。

欄位：`email,name,org,access_from,access_until,can_download`
- `access_from`／`access_until`：授權期間（台北日期，含兩端），空白＝不限
- `can_download`：`1`＝可下載 PPTX、題庫、勘誤表（空白或缺欄＝1）；`0`＝只能線上開啟教學網頁。
  由 Storage 政策把關（`lm_can_download.sql`），前端只負責把下載鈕變灰並說明。

## 出題工具與使用狀況

- 出題：`tools/gas-quiz-lm/`（Apps Script，建置見《使用說明.md》）＋ `src/components/QuizBuilder.astro`；`.env` 的 `PUBLIC_GAS_QUIZ_ENDPOINT` 留空時頁面只顯示「將於題庫校對完成後開放」。
- 題庫試算表：`python ../scripts/build_quiz_bank.py <習題詳解_第三版_題庫正式版_教師_20261201.xlsx> <輸出.xlsx>`（輸出含正解，不可進 repo）。
- 使用狀況：`/usage/`（僅管理老師），資料層 `supabase/lm_usage_log.sql`，紀錄由 `src/components/AccessLogger.astro` 寫入。

## 檔案結構

```
src/
├─ data/chapters.json      ← sync_member.py（勿手改）
├─ data/protected.json     受保護素材清單
├─ content/cases/*.md      ← sync_member.py（勿手改）
├─ lib/book.ts             讀取全書資料
├─ lib/protected.ts        受保護素材下載（blob）
├─ lib/accessWindow.ts     授權期間（移植）
├─ components/             SiteNav、AuthGuard、TeachingViewer、ProtectedFile…
├─ pages/                  index、login、part、ch、cases、errata、cert、quiz
└─ styles/                 global.css（移植）＋tokens.css（二部曲 token＋本書主色）＋lm.css
public/figures/            各章代表圖（重繪 SVG）← sync_member.py
public/cases/media/        案例圖片 ← sync_member.py
```
