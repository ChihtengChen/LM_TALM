// base-aware 連結組裝（支援 GitHub Pages 子路徑 /LM_TALM/ 與本機 /）
const BASE = import.meta.env.BASE_URL; // 由 astro.config base 提供

export function withBase(p: string): string {
  return BASE.replace(/\/$/, '/') + String(p).replace(/^\//, '');
}

export function chapterHref(code: string): string {
  return withBase(`ch/${code.slice(2)}/`); // CH01 → ch/01/
}

export function partHref(part: number): string {
  return withBase(`part/${part}/`);
}

export function caseHref(id: string): string {
  return withBase(`cases/${id}/`);
}

/** 不需登入即可瀏覽的路徑前綴（AuthGuard 用；與規劃書第四節的權限表一致） */
export const PUBLIC_PATHS = ['', 'login/', 'cases/', 'errata/', 'ksa/'];
