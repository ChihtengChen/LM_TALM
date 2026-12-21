// 使用狀況查詢頁的純函式：排序、彙總、矩陣、CSV、路徑解析。
//
// ★ 首部曲版（移植自二部曲 AI_WMS_TMS 的 src/lib/usageStats.ts，2026-12-01）：
//   章數 13；首部曲沒有線上作答與章節完成紀錄，名冊不含「完成章數／作答題數」，
//   改列「可下載」（teachers.csv 的 can_download）。
//
// 不碰網路也不碰 DOM，可單元測試（scripts/test_usageStats.mjs）。
// 作法沿用 Allen_Courses/NetZero_C/functions/lib/activity.js。
//
// **門檻與中文標籤只在這裡定義一份。** 頁面不准再寫第二份「7 天」——
// 兩份一定會有一天對不起來，而對不起來時畫面不會報錯，只是數字與說明不一致。

/** 多久沒上線算「很久」。 */
export const STALE_DAYS = 7;

/** 全書章數。矩陣的欄數，也是 lm_access_log.chapter 的上限。 */
export const CHAPTER_COUNT = 13;

export type Attention = 'never' | 'stale' | 'ok';
export type Device = 'mobile' | 'desktop' | 'unknown';

export const ATTENTION_LABELS: Record<Attention, string> = {
  never: '從未登入',
  stale: `${STALE_DAYS} 天以上未上線`,
  ok: '正常',
};

export const DEVICE_LABELS: Record<Device, string> = {
  mobile: '手機／平板',
  desktop: '電腦',
  unknown: '未知',
};

/** usage_teachers 的一列，加上前端算出來的欄位。 */
export interface TeacherRow {
  email: string;
  name?: string | null;
  org?: string | null;
  active?: boolean;
  in_window?: boolean;
  access_from?: string | null;
  access_until?: string | null;
  first_at?: string | null;
  last_at?: string | null;
  active_days?: number | null;
  page_views?: number | null;
  main_device?: Device | null;
  /** teachers.csv 的 can_download（false＝只能線上看教學網頁） */
  can_download?: boolean | null;
  /** 前端由矩陣算出 */
  chapters_opened?: number;
  attention?: Attention;
  /** 前端由 lm_usage_paths 算出：開過題庫測驗頁（usageInsights.toolUsers） */
  used_tool?: boolean;
  /** 前端由 usageInsights.stageOf 算出的漏斗階段名稱 */
  stage_label?: string;
}

export interface ChapterRow {
  email: string;
  chapter: number;
  opens?: number | null;
  first_at?: string | null;
}

export interface Cell {
  opens: number;
  firstAt: string | null;
}

const DAY_MS = 86400000;

const lower = (v: unknown) => String(v == null ? '' : v).trim().toLowerCase();
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** 解析不了回 0，不回 NaN——comparator 回 NaN 時排序結果未定義。 */
const tsOf = (iso: unknown) => {
  const t = iso ? Date.parse(String(iso)) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/**
 * 'never'｜'stale'｜'ok'。
 * **解析不了的時間當成 never**：寧可多提醒一個人，也不要把資料壞掉的人標成「正常」
 * ——「正常」的人不會有人再去看一眼。
 */
export function attentionOf(
  lastAt: string | null | undefined,
  now: number = Date.now(),
  staleDays: number = STALE_DAYS,
): Attention {
  const t = lastAt ? Date.parse(lastAt) : NaN;
  if (!Number.isFinite(t)) return 'never';
  return now - t >= staleDays * DAY_MS ? 'stale' : 'ok';
}

const RANK: Record<Attention, number> = { never: 0, stale: 1, ok: 2 };
const rankOf = (r: TeacherRow) => (r.attention && r.attention in RANK ? RANK[r.attention] : 0);

// 姓名排序用 zh-Hant 的 collator（筆劃／注音序），再以 email 打破平手讓順序穩定。
const byName = (a: TeacherRow, b: TeacherRow) =>
  String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant')
  || String(a.email || '').localeCompare(String(b.email || ''));

/**
 * mode：'attention'（預設）｜'name'。**回新陣列，不改傳進來的**
 * ——頁面兩個地方（總表與矩陣）共用同一份資料，原地排序會讓另一邊跟著動。
 */
export function sortTeachers(rows: TeacherRow[], mode?: string): TeacherRow[] {
  const list = (Array.isArray(rows) ? rows : []).slice();
  if (mode === 'name') return list.sort(byName);
  // 需關心：never → stale → ok；同組內最久沒來的在前（最需要先處理）。
  return list.sort(
    (a, b) => rankOf(a) - rankOf(b) || tsOf(a.last_at) - tsOf(b.last_at) || byName(a, b),
  );
}

/** 依每位師資的主要裝置計人數。從未登入的人（main_device 為 null）不計入。 */
export function deviceSummary(rows: TeacherRow[]): Record<Device, number> {
  const out: Record<Device, number> = { mobile: 0, desktop: 0, unknown: 0 };
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.main_device) continue;
    const k = (r.main_device in out ? r.main_device : 'unknown') as Device;
    out[k] += 1;
  }
  return out;
}

export interface Summary {
  listed: number;
  everLoggedIn: number;
  activeToday: number;
  never: number;
  stale: number;
  outsideWindow: number;
  devices: Record<Device, number>;
}

/**
 * 摘要磚的數字。`today` 是台北日期字串，由呼叫端給（accessWindow.taipeiToday()）
 * ——這支不自己算，才測得出跨日的行為。
 */
export function summarize(rows: TeacherRow[], today: string): Summary {
  const list = Array.isArray(rows) ? rows : [];
  return {
    listed: list.length,
    everLoggedIn: list.filter((r) => r.last_at).length,
    // 「今日上線」比的是台北日期的前 10 碼。last_at 是 UTC 的 ISO 字串，
    // 不可以直接 slice(0,10) 去比——台灣時間早上 8 點以前 UTC 還是前一天。
    activeToday: list.filter((r) => r.last_at && taipeiDayOf(r.last_at) === today).length,
    never: list.filter((r) => r.attention === 'never').length,
    stale: list.filter((r) => r.attention === 'stale').length,
    outsideWindow: list.filter((r) => r.in_window === false).length,
    devices: deviceSummary(list),
  };
}

/** ISO 時間字串在台北是哪一天，'YYYY-MM-DD'。解析不了回空字串（不會等於任何日期）。 */
export function taipeiDayOf(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(t));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 'M/D'（台北）。給矩陣格子用，空值回空字串。 */
export function shortDay(iso: string | null | undefined): string {
  const day = taipeiDayOf(iso);
  if (!day) return '';
  const [, m, d] = day.split('-');
  return `${Number(m)}/${Number(d)}`;
}

/**
 * usage_chapters 的列 → 矩陣與「看過幾章」。
 *
 * 用 Object.create(null)：key 是 email，不要讓 '__proto__' 之類的值碰到原型。
 * 章號不在 1..CHAPTER_COUNT 的列丟掉（資料壞了或日後章數改了留下的舊列）。
 */
export function buildMatrix(chapterRows: ChapterRow[]): {
  matrix: Record<string, Record<number, Cell>>;
  opened: Record<string, number>;
} {
  const matrix: Record<string, Record<number, Cell>> = Object.create(null);
  const opened: Record<string, number> = Object.create(null);
  for (const r of Array.isArray(chapterRows) ? chapterRows : []) {
    const email = lower(r && r.email);
    const ch = Number(r && r.chapter);
    if (!email) continue;
    if (!Number.isInteger(ch) || ch < 1 || ch > CHAPTER_COUNT) continue;
    const row = matrix[email] || (matrix[email] = Object.create(null));
    const opens = num(r.opens);
    const firstAt = r.first_at || null;
    const cell = row[ch];
    if (!cell) {
      row[ch] = { opens, firstAt };
      opened[email] = (opened[email] || 0) + 1;
    } else {
      // view 已經 group by (email, chapter)，理論上不會重複；真重複時合併而非後蓋前，
      // 否則次數會少算。
      cell.opens += opens;
      if (firstAt && (!cell.firstAt || tsOf(firstAt) < tsOf(cell.firstAt))) cell.firstAt = firstAt;
    }
  }
  return { matrix, opened };
}

/** 以 email 為鍵把兩組列併起來。回新物件。（首部曲目前只有一組，保留供日後加入其他統計） */
export function mergeByEmail<T extends { email: string }>(
  base: TeacherRow[],
  extra: T[],
): TeacherRow[] {
  const by = new Map<string, T>();
  for (const e of Array.isArray(extra) ? extra : []) by.set(lower(e && e.email), e);
  return (Array.isArray(base) ? base : []).map((r) => ({ ...r, ...(by.get(lower(r.email)) || {}) }));
}

// ---- CSV ----

// Excel 開 UTF-8 CSV 需要 BOM，否則中文變亂碼。
const BOM = '﻿';

/**
 * 一個欄位的跳脫。含逗號、雙引號、換行、或前後有空白時一律加引號；
 * 內含的雙引號要加倍。
 *
 * **前面不加 = ' 之類的防注入前綴**：本檔輸出的是給人看的名單，
 * 加了之後 Excel 裡每一格都多一個怪符號。欄位來源是 teachers.csv（自己維護）
 * 與 Supabase 的統計數字，沒有外人可以塞公式進來。
 */
export function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // 用 CRLF：Excel 對 LF-only 的多行欄位（姓名裡有換行時）處理得不一致。
  return BOM + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** 名冊總表的匯出。**含 email**——這份檔是拿來寄信提醒人的，沒有 email 就沒用。 */
export function rosterCsv(rows: TeacherRow[]): string {
  return toCsv(
    ['狀態', '姓名', '單位', 'email', '授權起日', '授權迄日', '期間內', '可下載',
      '首次上線', '最後上線', '上線天數', '頁面瀏覽', '看過章數', '主要裝置', '使用階段'],
    rows.map((r) => [
      ATTENTION_LABELS[r.attention || 'never'],
      r.name || '',
      r.org || '',
      r.email,
      r.access_from || '',
      r.access_until || '',
      r.in_window === false ? '否' : '是',
      r.can_download === false ? '否' : '是',
      taipeiDayOf(r.first_at) || '',
      taipeiDayOf(r.last_at) || '',
      num(r.active_days),
      num(r.page_views),
      num(r.chapters_opened),
      r.main_device ? DEVICE_LABELS[r.main_device] : '',
      r.stage_label || '',
    ]),
  );
}

// ---- 存取紀錄的路徑解析（AccessLogger 用） ----

/**
 * 把 location.pathname 變成要記的 path：去掉 base 前綴與結尾斜線，一律以 / 起頭。
 * base 是 import.meta.env.BASE_URL（GitHub Pages 專案站是 /LM_TALM/）。
 *
 * 不記 base 的理由：同一份站在本機（/）與 Pages（/LM_TALM/）下的路徑不同，
 * 記進去之後矩陣會把同一頁算成兩頁。
 */
export function logPath(pathname: string, base: string = '/'): string {
  let p = String(pathname || '/').split(/[?#]/)[0];
  const b = String(base || '/').replace(/\/+$/, '');
  if (b && (p === b || p.startsWith(b + '/'))) p = p.slice(b.length);
  p = ('/' + p).replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return p || '/';
}

/**
 * 章頁的章號，非章頁回 null。路徑形如 /ch/03（logPath 已去掉結尾斜線）。
 * 超出 1..CHAPTER_COUNT 的回 null，不要讓壞路徑違反 lm_access_log 的 check 條件
 * 而讓整筆 insert 失敗（那會讓該頁完全不留紀錄）。
 */
export function chapterOf(path: string): number | null {
  const m = /^\/ch\/(\d{1,2})$/.exec(String(path || ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= CHAPTER_COUNT ? n : null;
}
