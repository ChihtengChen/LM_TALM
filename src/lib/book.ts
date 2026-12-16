// 全書資料（來源：Book_LM/data/chapters.json，由 scripts/sync_member.py 同步進來）
import raw from '../data/chapters.json';
import protectedRaw from '../data/protected.json';

export type Section = { no: string; title: string; keywords: string[] };
export type Chapter = {
  ch: number;
  code: string;
  title: string;
  exam: '必考' | '選考' | '延伸';
  special: string | null;
  subtitle?: string;
  pages?: string;
  sections?: Section[];
  objectives?: string[];
  core_question?: string;
  case?: string;
  case_link?: { url: string; label: string };
  figure?: { file: string; caption: string; ref: string };
};
export type CaseItem = { id: string; title: string; section: string };
export type Part = {
  part: number;
  name: string;
  chapters: Chapter[];
  cases?: CaseItem[];
  public?: boolean;
  note?: string;
};
export type ProtectedItem = {
  key: string;
  kind: 'teaching' | 'slides' | 'quiz' | 'errata' | 'selfstudy';
  /** 上傳腳本用：'media' ＝ src 相對 LM_MEDIA_DIR（影音_v3），省略＝相對 LM_SOURCE_DIR */
  root?: 'media';
  ch?: string;
  label: string;
  filename: string;
  /** 只開放管理老師：bucket 路徑必須在 admin/ 下（由 Storage 政策把關，前端只負責隱藏按鈕） */
  adminOnly?: boolean;
};

export const BOOK = raw as { book: string; publisher: string; series: string; exam_note: Record<string, string>; parts: Part[]; updated: string };
export const PARTS = BOOK.parts;
export const CHAPTERS: (Chapter & { part: number; partName: string })[] = PARTS.flatMap((p) =>
  p.chapters.map((c) => ({ ...c, part: p.part, partName: p.name })),
);
export const CASES: CaseItem[] = PARTS.find((p) => p.cases)?.cases ?? [];

export const PROTECTED = protectedRaw as { bucket: string; items: ProtectedItem[] };
export const protectedFor = (code: string, kind: ProtectedItem['kind']) =>
  PROTECTED.items.find((i) => i.ch === code && i.kind === kind);
export const protectedOfKind = (kind: ProtectedItem['kind']) => PROTECTED.items.filter((i) => i.kind === kind);

export const PART_NUM = ['', '第一篇', '第二篇', '第三篇', '第四篇', '第五篇'];

/** 各篇一句話（與廣宣頁 content.js 的 partTaglines 同文） */
export const PART_TAGLINES: Record<number, string> = {
  1: '奠定物流運籌的概念框架',
  2: '從系統、物流中心到倉儲與配送，建立操作認知',
  3: '物流資訊與設備，提升技術視野',
  4: '管理、規劃、全球運籌與職涯，拓展策略視野',
  5: '2 篇競爭力專文＋7 家物流服務案例，對照在地實務',
};

export const EXAM_CLASS: Record<string, string> = { 必考: 'must', 選考: 'opt', 延伸: 'ext' };
