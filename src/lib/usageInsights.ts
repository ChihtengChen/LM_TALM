// 使用狀況頁第二階段的純函式：採用漏斗、續約提醒（2026-12-21）。
// 移植自二部曲 AI_WMS_TMS 的 src/lib/usageInsights.ts；資料層見 supabase/lm_usage_insights.sql。
//
// ★ 首部曲版與二部曲的差別：
//   · 沒有「題目檢查」——本站沒有線上作答紀錄（題庫是下載檔＋Google 表單出題工具）。
//   · 漏斗第四階只看「開過題庫測驗頁」（/quiz），沒有「題庫作答」這條路。
//
// 不碰網路也不碰 DOM，可單元測試（scripts/test_usageInsights.mjs）。
// **門檻只在這裡定義一份**：頁面上的說明文字一律從這些常數組出來，不准另寫「3 章」「14 天」。

import type { TeacherRow } from './usageStats';

const DAY_MS = 86400000;

/** 漏斗第三階：看過幾章以上，才算「真的在讀這本書」。 */
export const FUNNEL_MIN_CHAPTERS = 3;

/** 漏斗第五階：首次與最後上線相隔幾天以上，才算「隔一段時間又回來」。 */
export const RETURN_GAP_DAYS = 14;

/**
 * 算「用過題庫或出題工具」的頁面（logPath 之後的路徑）。
 * 題庫下載與出題工具同在 /quiz 一頁，所以開過這頁就算。
 */
export const TOOL_PATHS: readonly string[] = ['/quiz'];

/** 續約提醒：授權迄日落在今天起幾天內。 */
export const RENEW_WINDOW_DAYS = 30;

/** 續約提醒：幾天以上沒上線算「閒置」，建議先關心再談續約。 */
export const RENEW_IDLE_DAYS = 30;

// ---- 採用漏斗 ----

export type FunnelKey = 'listed' | 'logged_in' | 'read' | 'tool' | 'returned';

export interface FunnelStageDef {
  key: FunnelKey;
  label: string;
  hint: string;
}

export const FUNNEL_STAGES: readonly FunnelStageDef[] = [
  { key: 'listed', label: '名單', hint: '受邀的授權教師' },
  { key: 'logged_in', label: '曾經登入', hint: '至少登入過一次' },
  { key: 'read', label: `看過 ${FUNNEL_MIN_CHAPTERS} 章以上`, hint: '開過的章頁數' },
  { key: 'tool', label: '開過題庫測驗頁', hint: '題庫下載與出題工具所在的頁面' },
  { key: 'returned', label: `隔 ${RETURN_GAP_DAYS} 天以上再回來`, hint: '首次與最後上線的間隔' },
];

const lower = (v: unknown) => String(v == null ? '' : v).trim().toLowerCase();
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const parse = (iso: unknown) => (iso ? Date.parse(String(iso)) : NaN);

export interface PathRow {
  email: string;
  path: string;
  opens?: number | null;
}

/** lm_usage_paths 的列 → 開過題庫測驗頁的教師 email（小寫）集合。 */
export function toolUsers(pathRows: PathRow[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const r of Array.isArray(pathRows) ? pathRows : []) {
    const email = lower(r && r.email);
    if (email && r && TOOL_PATHS.includes(String(r.path))) out.add(email);
  }
  return out;
}

/**
 * 這位教師走到漏斗的第幾階（0 起算，對應 FUNNEL_STAGES 的索引）。
 *
 * **階段層層包含，不可跳級**：沒看滿 3 章的人即使開過題庫測驗頁也停在「曾經登入」。
 * 否則後段人數可能大於前段，「少最多人的一步」就會算錯。
 * 解析不了的時間一律當作沒有——寧可少算一個人通過，也不要讓壞資料過關。
 */
export function stageOf(r: TeacherRow): number {
  const first = parse(r && r.first_at);
  const last = parse(r && r.last_at);
  if (!Number.isFinite(first) && !Number.isFinite(last)) return 0;
  if (num(r.chapters_opened) < FUNNEL_MIN_CHAPTERS) return 1;
  if (r.used_tool !== true) return 2;
  if (!(Number.isFinite(first) && Number.isFinite(last)
    && last - first >= RETURN_GAP_DAYS * DAY_MS)) return 3;
  return 4;
}

export interface FunnelStage extends FunnelStageDef {
  count: number;
  /** 占名單人數的比例；名單為空時 null。 */
  ofListed: number | null;
  /** 占上一階的比例；第一階或上一階為 0 時 null。 */
  fromPrev: number | null;
}

export function funnel(rows: TeacherRow[]): FunnelStage[] {
  const list = Array.isArray(rows) ? rows : [];
  const reached = list.map(stageOf);
  const counts = FUNNEL_STAGES.map((_, i) => reached.filter((s) => s >= i).length);
  return FUNNEL_STAGES.map((def, i) => ({
    ...def,
    count: counts[i],
    ofListed: counts[0] > 0 ? counts[i] / counts[0] : null,
    fromPrev: i > 0 && counts[i - 1] > 0 ? counts[i] / counts[i - 1] : null,
  }));
}

/** 少最多人的那一步；同數取較前面的一步。沒有人流失時回 null。 */
export function biggestDrop(stages: FunnelStage[]):
  { from: FunnelStage; to: FunnelStage; lost: number } | null {
  let best: { from: FunnelStage; to: FunnelStage; lost: number } | null = null;
  for (let i = 1; i < stages.length; i += 1) {
    const lost = stages[i - 1].count - stages[i].count;
    if (lost > 0 && (!best || lost > best.lost)) best = { from: stages[i - 1], to: stages[i], lost };
  }
  return best;
}

// ---- 續約提醒 ----

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 兩個 'YYYY-MM-DD' 相差幾個日曆日（b − a）。格式不對回 NaN。 */
export function daysBetween(a: string | null | undefined, b: string | null | undefined): number {
  const ma = DATE_RE.exec(String(a || ''));
  const mb = DATE_RE.exec(String(b || ''));
  if (!ma || !mb) return NaN;
  const ta = Date.UTC(+ma[1], +ma[2] - 1, +ma[3]);
  const tb = Date.UTC(+mb[1], +mb[2] - 1, +mb[3]);
  return Math.round((tb - ta) / DAY_MS);
}

export interface RenewalItem {
  row: TeacherRow;
  daysLeft: number;
  /** RENEW_IDLE_DAYS 天以上沒上線（含從未登入） */
  idle: boolean;
}

/**
 * 授權將在 RENEW_WINDOW_DAYS 天內到期、且名單仍啟用的人。閒置的排前面
 * ——那些人到期前最需要先聯絡；仍在使用的人通常只要一封續約通知。
 * `today` 是台北日期字串（accessWindow.taipeiToday()），由呼叫端給。
 */
export function renewalList(rows: TeacherRow[], today: string, now: number = Date.now()): RenewalItem[] {
  const out: RenewalItem[] = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.active === false || !r.access_until) continue;
    const daysLeft = daysBetween(today, r.access_until);
    if (!Number.isFinite(daysLeft) || daysLeft < 0 || daysLeft > RENEW_WINDOW_DAYS) continue;
    const last = parse(r.last_at);
    const idle = !Number.isFinite(last) || now - last >= RENEW_IDLE_DAYS * DAY_MS;
    out.push({ row: r, daysLeft, idle });
  }
  return out.sort((a, b) => Number(b.idle) - Number(a.idle) || a.daysLeft - b.daysLeft
    || String(a.row.email).localeCompare(String(b.row.email)));
}
