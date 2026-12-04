#!/usr/bin/env node
/**
 * ★ 首部曲版（Book_LM/site-member）：名單表改為 public.lm_allowed_teachers，
 *   與二部曲共用 Supabase 專案 AI_WMS_TMS 的 Auth；--revoke 已停用（見 main()）。
 *
 * 依 CSV 批次建立教師帳號，並把 lm_allowed_teachers 名單「雙向」同步成與 CSV 一致。
 *
 * 作法沿用 ProbStat 課程網站的 seed_students.mjs：正向補齊、反向列差異，
 * 而「移除」永遠要多帶一個旗標才會真的動手。
 *
 *   node scripts/invite_teachers.mjs scripts/lm_teachers.csv --check    # 只驗 CSV 格式，不連線、不寫入
 *   node scripts/invite_teachers.mjs scripts/lm_teachers.csv            # 補齊；只列出名單多出來的人，不停用
 *   node scripts/invite_teachers.mjs scripts/lm_teachers.csv --prune    # 補齊 ＋ 把多出來的人 active=false
 *   （--revoke 在首部曲版已停用：Auth 與二部曲共用，刪帳號會影響二部曲）
 *
 * 正向（CSV → Supabase）每一列做兩件事：
 *   1) 在 Auth 建立「已確認、無密碼」的帳號 —— 登入頁用 signInWithOtp({ shouldCreateUser:false })，
 *      只有已存在的帳號收得到 magic link，所以「有沒有被這支腳本建過」就是登入白名單本身。
 *   2) upsert 到 public.lm_allowed_teachers（active=true）—— 這張表管的是「登入之後能做什麼」：
 *      is_lm_teacher() 被 lm-protected bucket 的 Storage 政策引用（見 supabase/lm_teachers.sql）。
 *
 * 反向（Supabase → CSV）把「表裡有、CSV 裡沒有」的人列出來，加 --prune 才 active=false。
 *
 * 為什麼停用要另外加 --prune、而不是預設就做：
 * teachers.csv 是人工維護的檔案，少貼一段、存檔存到一半、開錯檔案，在「預設就停用」
 * 之下會一次把整份名單掃掉；反過來漏停用一位已離開的師資，代價只是他多看幾天教材。
 * 兩種錯的代價不對稱，所以預設先把差異印出來給人看，確認無誤再加旗標重跑。
 *
 * --prune 與 --revoke 擋掉的東西不一樣，這點務必分清楚：
 *   --prune（active=false）  帳號還在 → 人仍收得到 magic link、仍登得進站，
 *                            但 is_allowed_teacher() 回 false → 題庫、受保護素材、出題工具都取用不到。
 *   --revoke（刪 Auth 帳號） 收不到 magic link → 真的登不進來。但 learning_records 等表對
 *                            auth.users 是 on delete cascade，該員的作答與進度會一併消失，
 *                            無法復原。要保留紀錄就只用 --prune。
 *
 * CSV 欄位：email,name,org,access_from,access_until,can_download
 *   can_download：1＝可下載 PPTX／題庫等檔案（空白或缺欄＝1）；0＝只能線上開啟教學網頁。
 *   真正的門禁在 Storage 政策（supabase/lm_can_download.sql），不是前端。
 *   後兩欄是授權期間（台北日期，含起迄兩端），**空白＝該端不限**。
 *   接受 2026-09-01、2026/09/01、2026.09.01 三種寫法，一律正規化成 -。
 *   期間外的人**仍登得進站**（登入白名單是「Auth 裡有沒有帳號」），但
 *   is_allowed_teacher() 回 false → 題庫、受保護素材、出題工具都取用不到，
 *   與 --prune 同一個層級。要連登入都擋掉只有 --revoke。
 *   欄位與判斷邏輯見 supabase/access_window.sql。
 *
 * 同時把 Auth 帳號的 id 寫進 lm_allowed_teachers.user_id：使用狀況查詢頁要靠它把
 * 學習紀錄（只有 user_id）對到名單（只有 email），前端才不必去讀 auth.users。
 * 見 supabase/usage_log.sql 第 0 節。
 *
 * 金鑰放專案根目錄的 .dev.vars（見 .dev.vars.example，已被 .gitignore 排除）：
 *   SUPABASE_URL=https://xxx.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=...
 * 當場設定的環境變數優先於檔案，臨時要對別的專案跑一次時不必改檔案。
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { loadDevVars } from './devvars.mjs';

// 首部曲專用名單（supabase/lm_teachers.sql）。二部曲的 allowed_teachers 不在本腳本處理範圍。
const TABLE = 'lm_allowed_teachers';

// 先把 .dev.vars 讀進 process.env，下面才讀得到金鑰（既有環境變數優先）。
loadDevVars();

/**
 * CSV 的日期欄 → 'YYYY-MM-DD' 或 null（空白＝該端不限）。
 *
 * 接受 -、/、. 三種分隔（使用者交代名單時寫的是 2026.09.01，而 Excel 存檔常寫成
 * 2026/9/1）——擋掉不如收下，反正正規化之後都一樣。但**格式不對一定要丟錯**，
 * 不可以回 null：那會讓「打錯的迄日」安靜變成「永不到期」，錯得剛好是最不該錯的方向。
 *
 * 也擋掉月／日超範圍的值（2026-13-01）。Postgres 會擋，但那時已經送出一半的列了，
 * 而這支腳本的第一個原則是「格式問題要在連線之前就報出來」。
 */
export function normalizeDate(raw, where) {
  const s = String(raw == null ? '' : raw).trim();
  if (s === '') return null;
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (!m) throw new Error(`${where} 日期格式不正確：「${s}」。請寫成 YYYY-MM-DD（例 2026-09-01），或留空表示不限。`);
  const [, y, mo, d] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12) throw new Error(`${where} 月份超出範圍：「${s}」`);
  if (day < 1 || day > 31) throw new Error(`${where} 日期超出範圍：「${s}」`);
  const iso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // 2026-02-30 這種「格式對但日子不存在」的值：Date 會自動滾到 3/2，
  // 比對回去就抓得到。用 UTC 建構避免時區把日期推掉一天。
  const probe = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== iso) {
    throw new Error(`${where} 沒有這一天：「${s}」`);
  }
  return iso;
}

/**
 * CSV 的 can_download 欄 → boolean。空白＝1（預設可下載）。
 * 只收 1／0（也接受 true／false、y／n、是／否），其他值一律丟錯：
 * 打錯字若安靜地當成 1，會讓本該「只能瀏覽」的人拿到下載權。
 */
export function normalizeFlag(raw, where) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (s === '' || ['1', 'true', 'y', 'yes', '是'].includes(s)) return true;
  if (['0', 'false', 'n', 'no', '否'].includes(s)) return false;
  throw new Error(`${where} 只能填 1 或 0（空白＝1）：「${raw}」`);
}

/**
 * 解析 email,name,org,access_from,access_until,can_download 六欄 CSV。
 * 假設欄位本身不含逗號（師資名單的姓名與單位都不會有），故不做引號處理。
 * 後兩欄可以不存在（舊格式的 CSV 照樣讀得進來，期間視為不限）。
 */
export function parseCsv(text) {
  // 去掉 Excel 另存 UTF-8 CSV 會加的 BOM，否則第一個欄位名變成 "﻿email"，
  // 找不到 email 欄而誤判成格式錯誤。
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return [];

  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const emailIdx = header.indexOf('email');
  if (emailIdx === -1) {
    throw new Error(`CSV 第一列必須含有 email 欄位，實際讀到：${header.join(', ')}`);
  }
  const nameIdx = header.indexOf('name');
  const orgIdx = header.indexOf('org');
  const fromIdx = header.indexOf('access_from');
  const untilIdx = header.indexOf('access_until');
  const dlIdx = header.indexOf('can_download');

  const rows = [];
  const seen = new Map();
  lines.slice(1).forEach((line, i) => {
    const cells = line.split(',').map((c) => c.trim());
    // email 一律轉小寫：Supabase 存的是小寫，CSV 是人工維護的，
    // 大小寫不一致會讓同一個人在反向比對時被判成「多出來的」而遭停用。
    const email = (cells[emailIdx] || '').toLowerCase();
    if (!email) return;
    const lineNo = i + 2; // +1 表頭、+1 從 1 起算
    if (seen.has(email)) {
      // 重複列不致命（後寫的蓋前寫的，結果一樣），但通常是貼上時多貼了一段，
      // 而那一段裡往往還夾帶了別人 —— 提醒使用者回頭看一眼。
      console.warn(`⚠ 第 ${lineNo} 列 ${email} 與第 ${seen.get(email)} 列重複，以後者為準`);
    }
    seen.set(email, lineNo);
    const accessFrom = fromIdx === -1 ? null : normalizeDate(cells[fromIdx], `第 ${lineNo} 列 access_from`);
    const accessUntil = untilIdx === -1 ? null : normalizeDate(cells[untilIdx], `第 ${lineNo} 列 access_until`);
    // 顛倒的期間等於「誰都進不來」，而且資料表的 check 條件也會擋。
    // 在這裡先擋，才不會跑到一半才失敗、只寫進前面幾列。
    if (accessFrom && accessUntil && accessFrom > accessUntil) {
      throw new Error(`第 ${lineNo} 列 ${email} 的授權起日（${accessFrom}）晚於迄日（${accessUntil}）`);
    }
    rows.push({
      email,
      name: nameIdx === -1 ? '' : cells[nameIdx] || '',
      org: orgIdx === -1 ? '' : cells[orgIdx] || '',
      accessFrom,
      accessUntil,
      // 缺欄（舊格式 CSV）＝ 1，與資料表預設一致
      canDownload: dlIdx === -1 ? true : normalizeFlag(cells[dlIdx], `第 ${lineNo} 列 can_download`),
    });
  });
  return rows;
}

/** 台北的今天 'YYYY-MM-DD'。理由同 src/lib/accessWindow.ts：不靠 en-CA 的輸出格式。 */
export function taipeiToday(ms = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 在授權期間內嗎。'YYYY-MM-DD' 的字串比較就是日期比較；**迄日當天整天都算在內**。 */
export function inWindow(row, today = taipeiToday()) {
  const from = (row && row.accessFrom) || null;
  const until = (row && row.accessUntil) || null;
  return !((from && today < from) || (until && today > until));
}

/**
 * 期間的人話字串。與 src/lib/accessWindow.ts 的 describeWindow 同樣行為，
 * 但**刻意各寫一份**：這支是 .mjs 腳本、那支是前端 .ts，本專案的 node 腳本
 * 不帶 --experimental-strip-types 執行（見 package.json 的 test 與 assets:push），
 * 硬要共用會讓維運腳本多一個執行條件。兩份都有測試守著。
 */
export function describeWindow(from, until) {
  const slash = (d) => String(d).replace(/-/g, '/');
  if (from && until) return `${slash(from)}–${slash(until)}`;
  if (from) return `自 ${slash(from)} 起`;
  if (until) return `至 ${slash(until)} 止`;
  return '不限';
}

/**
 * 比對 CSV 與資料表，算出三種差異。呼叫端只負責照著做，不再自己判斷。
 *   extra      表裡有、CSV 裡沒有且仍啟用 → 待停用
 *   reactivate CSV 裡有、但表裡是 active=false → 這次會被重新啟用
 *   outside    CSV 裡有、但授權期間已過或還沒開始 → 只列出來提醒
 *
 * outside **刻意不自動 prune**：授權期間是資料表自己會判斷的（is_allowed_teacher()），
 * 不必也不該再把 active 設成 false。兩者混用會讓「到期」與「被移除」分不出來，
 * 而日後延長期間時還得記得把 active 改回來。
 */
export function diffRoster(csvRows, tableRows, today = taipeiToday()) {
  const norm = (e) => (e || '').trim().toLowerCase();
  const csvEmails = new Set(csvRows.map((r) => norm(r.email)));
  const byEmail = new Map(tableRows.map((r) => [norm(r.email), r]));
  return {
    extra: tableRows.filter((r) => !csvEmails.has(norm(r.email)) && r.active !== false),
    reactivate: csvRows.filter((r) => byEmail.get(norm(r.email))?.active === false),
    outside: csvRows.filter((r) => !inWindow(r, today)),
  };
}

function requireEnv(name, fallback) {
  const value = process.env[name] || (fallback ? process.env[fallback] : '');
  if (!value) {
    console.error(`缺少 ${name}。`);
    console.error('請把它填進專案根目錄的 .dev.vars（範本：.dev.vars.example），或當場設定環境變數。');
    process.exit(1);
  }
  return value;
}

// 撈出整張首部曲名單，用來跟 CSV 對差異。
async function listAllowed(admin) {
  const { data, error } = await admin
    .from(TABLE)
    .select('email,name,org,active,access_from,access_until,can_download');
  if (error) throw new Error(`查詢 ${TABLE} 失敗：${error.message}`);
  // 查詢出錯卻回了非陣列時，若當成「名單是空的」，會把 CSV 裡的人全算成新增、
  // 把差異算成 0，錯得很安靜 —— 所以視為查詢失敗往上拋。
  if (!Array.isArray(data)) throw new Error(`查詢 ${TABLE} 回傳非陣列，視為查詢失敗`);
  return data;
}

/**
 * 撈出所有 Auth 帳號的 email → id 對照。
 *
 * **一定要翻頁**：listUsers 的 perPage 有上限（Supabase 目前是 1000），而名單
 * 日後可能超過。只取第一頁的話，後面的人 user_id 會是 null，使用狀況頁的
 * 學習紀錄欄就會安靜地少掉那些人——不會報錯，只是數字偏低。
 */
async function listAuthUsers(admin) {
  const byEmail = new Map();
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`查詢帳號失敗：${error.message}`);
    const users = data?.users;
    if (!Array.isArray(users)) throw new Error('查詢帳號回傳非陣列，視為查詢失敗');
    for (const u of users) if (u.email) byEmail.set(u.email.toLowerCase(), u.id);
    if (users.length < 1000) break;
  }
  return byEmail;
}

function connect() {
  const url = requireEnv('SUPABASE_URL', 'PUBLIC_SUPABASE_URL');
  const key = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function main() {
  const args = process.argv.slice(2);

  if (args[0] === '--revoke') {
    // 首部曲與二部曲共用同一個 Supabase Auth：刪帳號會讓該員連二部曲也登不進去，
    // 並以 on delete cascade 刪掉他在二部曲的學習紀錄。首部曲一律只用 --prune（active=false）。
    console.error('首部曲版已停用 --revoke：帳號與二部曲共用，刪除會影響二部曲。請改用 --prune。');
    process.exit(1);
  }

  const prune = args.includes('--prune');
  const csvPath = args.find((a) => !a.startsWith('--')) || 'scripts/lm_teachers.csv';

  // 先讀 CSV 再要金鑰：格式錯、檔名打錯這類問題最常見，
  // 讓它們在還沒翻出 service_role 金鑰之前就報出來。
  const rows = parseCsv(readFileSync(csvPath, 'utf8'));

  // 一列都沒讀到，幾乎一定是檔案出事（只剩表頭、存檔存到一半、開錯檔），
  // 不會是「這門課真的沒有師資」。此時若往下走，反向比對會把整份名單算成
  // 「多出來的」，再加上 --prune 就是一次全部停用。與其信任這個輸入，不如直接停。
  if (rows.length === 0) {
    console.error(`${csvPath} 一列資料都沒有，中止（不做任何寫入）。`);
    process.exit(1);
  }
  console.log(`讀入 ${rows.length} 筆：${csvPath}`);

  // --check：只驗 CSV，不連線、不寫入。用來在拿到金鑰前先確認名單本身沒問題。
  // 日期格式錯、起迄顛倒在 parseCsv 就已經丟錯中止了，走到這裡代表格式都對。
  if (args.includes('--check')) {
    const today = taipeiToday();
    const out = rows.filter((r) => !inWindow(r, today));
    const windows = new Map();
    for (const r of rows) {
      const w = describeWindow(r.accessFrom, r.accessUntil);
      windows.set(w, (windows.get(w) || 0) + 1);
    }
    console.log('授權期間分布：');
    for (const [w, n] of [...windows].sort((a, b) => b[1] - a[1])) console.log(`  ${w}　${n} 位`);
    const viewOnly = rows.filter((r) => !r.canDownload);
    console.log(`可下載 ${rows.length - viewOnly.length} 位；僅線上瀏覽 ${viewOnly.length} 位` +
      (viewOnly.length ? `：${viewOnly.map((r) => r.email).join('、')}` : ''));
    console.log(out.length === 0
      ? `全部在期間內（台北時間 ${today}）。`
      : `⚠ 有 ${out.length} 位目前在期間外：${out.map((r) => r.email).join('、')}`);
    console.log('（--check：只驗 CSV，未連線 Supabase、未做任何寫入）');
    return;
  }

  const admin = connect();
  const today = taipeiToday();

  // 先把表撈出來，才知道這次哪些是「重新啟用」—— upsert 之後就分不出來了。
  const before = await listAllowed(admin);
  const { extra, reactivate, outside } = diffRoster(rows, before, today);

  // user_id 要寫進名單（使用狀況頁靠它把學習紀錄對到 email）。先一次撈完對照表，
  // 不要在迴圈裡每人查一次——那是 32 次額外的 API 往返。
  const authIds = await listAuthUsers(admin);

  // ---- 正向：CSV → Supabase ----
  let created = 0;
  let existed = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const { data: cData, error: cErr } = await admin.auth.admin.createUser({ email: row.email, email_confirm: true });
      // 重跑時帳號已存在是預期情況，不算錯 —— 這支腳本必須可以重複執行。
      if (cErr && !/already|registered|exists/i.test(cErr.message)) throw cErr;
      // 新建的直接拿回傳的 id；既有的查上面那份對照表。
      const userId = cData?.user?.id || authIds.get(row.email) || null;
      const { error: uErr } = await admin
        .from(TABLE)
        .upsert({
          email: row.email,
          name: row.name,
          org: row.org,
          active: true,
          access_from: row.accessFrom,
          access_until: row.accessUntil,
          can_download: row.canDownload,
          // null 時不要覆蓋掉既有值？—— 不對，要覆蓋。CSV 是唯一來源（SPEC §9.3），
          // 把某人的期間清空就是「改成不限」，upsert 必須照做。
          user_id: userId,
        }, { onConflict: 'email' });
      if (uErr) throw uErr;
      const win = describeWindow(row.accessFrom, row.accessUntil);
      const mark = (inWindow(row, today) ? '' : '  ⚠ 目前在期間外') + (row.canDownload ? '' : '  （僅線上瀏覽）');
      console.log(`  ${cErr ? '既有' : '新建'}  ${row.email}  ${row.name}  ${win}${mark}`);
      if (cErr) existed += 1;
      else created += 1;
    } catch (e) {
      console.error(`  ✗ ${row.email}：${e.message}`);
      failed += 1;
    }
  }
  console.log(`完成：新建 ${created}、既有 ${existed}、失敗 ${failed}`);

  // 期間外的人要明講。他們仍登得進站，只是拿不到受保護資源——
  // 不印出來的話，日後「某位師資說下載不了題庫」會查很久。
  if (outside.length > 0) {
    console.log(`\n⚠ 以下 ${outside.length} 位目前不在授權期間內（台北時間 ${today}）：`);
    for (const r of outside) {
      console.log(`  ${r.name || '(無姓名)'}  ${r.email}  ${describeWindow(r.accessFrom, r.accessUntil)}`);
    }
    console.log('  他們仍收得到 magic link、仍登得進站，但題庫、受保護素材與出題工具取用不到。');
  }

  if (reactivate.length > 0) {
    console.log(`\n重新啟用 ${reactivate.length} 位（原本 active=false，這次又出現在 CSV 裡）：`);
    for (const r of reactivate) console.log(`  ${r.name || '(無姓名)'}  ${r.email}`);
  }

  // ---- 反向：Supabase → CSV ----
  if (extra.length === 0) {
    // 顯示同步「之後」的列數；用 before 會在第一次執行時印出 0，讓人以為沒寫進去
    const after = await listAllowed(admin);
    console.log(`\n名單共 ${after.length} 列，啟用中的部分與 CSV 完全一致，沒有要停用的人。`);
    if (failed > 0) process.exitCode = 1;
    return;
  }

  console.log(`\n名單裡有、CSV 裡沒有（且仍啟用中）${extra.length} 位：`);
  for (const r of extra) {
    console.log(`  ${r.name || '(無姓名)'}  ${r.org || '(無單位)'}  ${r.email}`);
  }

  if (!prune) {
    console.log('\n目前是「只補不停用」，上面這些人仍在名單內。');
    console.log('確認這份名單真的都該移除之後，加上 --prune 重跑一次才會實際停用。');
    if (failed > 0) process.exitCode = 1;
    return;
  }

  let pruned = 0;
  for (const r of extra) {
    const { data, error } = await admin
      .from(TABLE)
      .update({ active: false })
      .eq('email', r.email)
      // 要回被改到的列，才能確認「真的改到，而且只改到一列」。
      // PostgREST 的 update 在條件沒配到任何列時一樣回 2xx，光看狀態碼分不出來。
      .select();
    if (error || !Array.isArray(data) || data.length !== 1) {
      console.error(`  ✗ 停用失敗 ${r.email}：${error ? error.message : `預期改到 1 列，實際 ${data?.length}`}`);
      failed += 1;
      continue;
    }
    console.log(`  已停用  ${r.email}`);
    pruned += 1;
  }
  console.log(`完成：停用 ${pruned} 位，名單剩 ${before.length - pruned} 位啟用中。`);
  console.log('（Auth 帳號與學習紀錄未受影響；這些人仍登得進站，但取用不到題庫與受保護素材。');
  console.log('  首部曲不提供刪帳號：Auth 與二部曲共用。停用後該員仍登得進站，但讀不到首部曲受保護素材。）');
  if (failed > 0) process.exitCode = 1;
}

// 被 import 時（測試）不要執行主流程：只有直接以本檔為進入點才跑。
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/invite_teachers.mjs')) {
  // 這支是給人在 PowerShell 手動跑的維運腳本，堆疊追蹤只會蓋掉真正要看的那一行
  // （CSV 欄位錯、檔名打錯、金鑰不對）。訊息本身已寫清楚該怎麼修，故只印訊息。
  await main().catch((e) => {
    console.error(`\n中止：${e.message}`);
    // 用 exitCode 而非 process.exit()：金鑰錯時 supabase-js 還有未結束的 fetch，
    // 硬中斷會在 Windows 上觸發 libuv 的 assertion 崩潰，把剛印好的錯誤訊息淹掉。
    process.exitCode = 1;
  });
}
