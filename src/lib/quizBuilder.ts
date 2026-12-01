// 出題頁的純邏輯：與 DOM、網路無關，可獨立測試。
// ★ 首部曲版：移植自二部曲 AI_WMS_TMS（設計見該 repo docs/superpowers/specs/2026-08-01-web-quiz-builder-design.md）。
//   出題端點是首部曲自己的 Apps Script（tools/gas-quiz-lm/），權限查 is_lm_teacher()。

export const MAX_CHAPTER = 13;
/** 有題庫的章。第 12 章（職能與職涯發展）不列入 TALM 考試，題庫沒有這一章。 */
export const QUIZ_CHAPTERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13];
export const FALLBACK_CAP = { single: 30, multiple: 5 };  // 不在下表的章才用
/** 各章題數（題庫正式版 2026-12-01，共 533 題）；stats 端點取不到時用這張表。題庫增刪題時要同步改。 */
export const BANK_CAPS: Record<number, { single: number; multiple: number }> = {
  1: { single: 40, multiple: 8 }, 2: { single: 40, multiple: 8 }, 3: { single: 40, multiple: 8 },
  4: { single: 35, multiple: 8 }, 5: { single: 35, multiple: 8 }, 6: { single: 30, multiple: 8 },
  7: { single: 40, multiple: 8 }, 8: { single: 40, multiple: 8 }, 9: { single: 45, multiple: 8 },
  10: { single: 40, multiple: 8 }, 11: { single: 40, multiple: 8 }, 13: { single: 15, multiple: 5 },
};

export type QuizConfig = {
  chapter: number;
  nSingle: number;
  ptSingle: number;
  nMulti: number;
  ptMulti: number;
  title: string;
  editors: string;      // 原始輸入字串，送出前才拆
  shuffle: boolean;
  collectEmail: boolean;
};

export type ChapterStat = { chapter: number; single: number; multiple: number };

export type DetailRow = {
  seq: number; no: number | string; type: string;
  points: number; answer: string; stem: string; explain: string;
};

/** 逗號、分號、空白、全形標點皆可分隔；去空白、去重、保留輸入順序 */
export function parseEmails(raw: string): string[] {
  const seen = new Set<string>();
  return String(raw || '')
    .split(/[,，;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((e) => {
      const k = e.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export function isEmail(s: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

/** 上限由 stats 決定，取不到就用保底值——避免整頁因為統計端點掛掉而不能用 */
export function capsFor(chapter: number, stats: ChapterStat[]): { single: number; multiple: number } {
  const hit = (stats || []).find((s) => Number(s.chapter) === Number(chapter));
  if (hit) return { single: hit.single, multiple: hit.multiple };
  return { ...(BANK_CAPS[Number(chapter)] || FALLBACK_CAP) };
}

/** 實際會出到的題數（要求超過題庫上限時只抽得到上限，滿分要跟著算） */
export function effectiveCounts(cfg: QuizConfig, caps: { single: number; multiple: number }) {
  return {
    single: Math.max(0, Math.min(Number(cfg.nSingle) || 0, caps.single)),
    multiple: Math.max(0, Math.min(Number(cfg.nMulti) || 0, caps.multiple)),
  };
}

export function totalPoints(cfg: QuizConfig, caps = FALLBACK_CAP): number {
  const n = effectiveCounts(cfg, caps);
  return n.single * (Number(cfg.ptSingle) || 0) + n.multiple * (Number(cfg.ptMulti) || 0);
}

export type Validation = { ok: boolean; errors: Record<string, string>; warnings: string[] };

export function validateConfig(cfg: QuizConfig, stats: ChapterStat[] = []): Validation {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];
  const caps = capsFor(cfg.chapter, stats);

  const ch = Number(cfg.chapter);
  if (!QUIZ_CHAPTERS.includes(ch)) errors.chapter = '請選擇第 1–11 章或第 13 章（第 12 章不列入考試，沒有題庫）';

  const nS = Number(cfg.nSingle) || 0;
  const nM = Number(cfg.nMulti) || 0;
  if (nS < 0 || nM < 0) errors.count = '題數不可為負數';
  else if (nS + nM < 1) errors.count = '至少要出一題';
  if (nS > caps.single) warnings.push(`單選只有 ${caps.single} 題可抽，會抽到上限`);
  if (nM > caps.multiple) warnings.push(`複選只有 ${caps.multiple} 題可抽，會抽到上限`);

  if ((Number(cfg.ptSingle) || 0) < 0 || (Number(cfg.ptMulti) || 0) < 0) errors.points = '配分不可為負數';

  const bad = parseEmails(cfg.editors).filter((e) => !isEmail(e));
  if (bad.length) errors.editors = `email 格式有誤：${bad.join('、')}`;

  if (!cfg.collectEmail) warnings.push('未勾選登入作答：表單會自動加一題必填的「姓名／學號」，否則成績對不上人');

  return { ok: Object.keys(errors).length === 0, errors, warnings };
}

/** CSV 欄位跳脫：含逗號、引號或換行時要包引號，引號本身要加倍 */
function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function detailToCsv(detail: DetailRow[]): string {
  const head = ['序', '原題號', '題型', '配分', '正解', '題幹', '解析'];
  const rows = (detail || []).map((d) => [d.seq, d.no, d.type, d.points, d.answer, d.stem, d.explain]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** 端點回傳的 error 代碼轉成看得懂的話。GAS 無法設 HTTP 狀態碼，成敗只能看 payload。 */
export function errorMessage(code: string, extra?: string): string {
  // 端點把「不在師資名單」也歸在 server 代碼底下，但那是權限問題不是故障——
  // 不可套用下方 server 分支的「可改用試算表選單」，因為不在名單的人開試算表
  // 一樣不能出題，那句話只會讓人白跑一趟。
  //
  // 兩種訊息都要認：新版端點回「不在種子師資名單內」並自帶處理方式；
  // 舊版（ADMIN_EMAILS 時代）回「無出題權限」且沒說該怎麼辦，由前端補上。
  // Apps Script 要手動更新部署，過渡期間兩種都可能出現。
  // 首部曲端點回「不在《物流運籌管理》授權教師名單內」，已自帶處理方式，原樣顯示。
  if (code === 'server' && extra && extra.indexOf('授權教師名單內') >= 0) return extra;
  if (code === 'server' && extra
      && (extra.indexOf('不在種子師資名單內') >= 0 || extra.indexOf('無出題權限') >= 0)) {
    return extra.indexOf('allowed_teachers') >= 0
      ? extra
      : `${extra}　出題資格與登入白名單是同一份，請洽課程管理員把你的 email 加入師資名單。`;
  }
  switch (code) {
    case 'unauthorized': return '登入狀態已失效，請重新登入後再試。';
    case 'rate_limited': return '短時間內出題次數過多，請稍候一分鐘再試。';
    case 'invalid':      return '設定有誤，請檢查標示的欄位。';
    case 'bad_json':     return '送出的資料格式有誤，請重新整理頁面再試。';
    case 'bad_action':   return '端點不認得這個請求。';
    case 'server':       return `出題失敗：${extra || '伺服器錯誤'}。可改用試算表選單出題。`;
    default:             return `出題失敗：${extra || code}`;
  }
}
