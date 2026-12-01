// scripts/ 下維運腳本共用的本機設定載入器。
//
// 優先序（前者勝出，一律「不覆寫已設定的值」）：
//   1. 當場設定的環境變數  ——  臨時要對別的 Supabase 專案跑一次時直接蓋過檔案，
//                              也讓 CI 注入的 secrets 不會被本機檔案蓋掉
//   2. .dev.vars           ——  機密：service_role 金鑰、SMTP 密碼
//   3. .env                ——  前端建置設定；其中非 PUBLIC_* 的值維運腳本也用得到
//
// 為什麼機密另立 .dev.vars 而不是塞進 .env：
// .env 是「前端建置」用的，PUBLIC_* 會被 Astro 打進靜態產物，所以那個檔案裡明確
// 寫著「service_role 金鑰不要放這裡」。維運腳本要的是相反的東西——只在本機、只給
// node 用、絕不進建置。兩者分開放，就不會有人為了少設一次環境變數，
// 而把等同資料庫最高權限的金鑰放進一個會被打包的檔案。
// 命名沿用 Cloudflare Wrangler 的 .dev.vars 慣例（ProbStat 也在同一套工具鏈上）。
//
// 零相依：只是逐行 KEY=VALUE，不值得為它裝 dotenv。
//
// 安全前提：.gitignore 已排除 .dev.vars 與 .dev.vars.*（只有 .dev.vars.example 進版控）。
// 改動這裡之前先確認那三行還在。
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 解析 KEY=VALUE 檔案成物件。匯出供測試。
 *
 * 註：未加引號的值會被截掉行尾的 ` # 註解`。值本身若真的含有「空白＋#」
 * （例如某些 SMTP 密碼），請用引號包起來。
 */
export function parseDevVars(text) {
  const out = {};
  // 去掉 Windows 記事本另存 UTF-8 會加的 BOM，否則第一個鍵名會多一個看不見的字元，
  // 變成「明明填了 SUPABASE_URL 卻說缺少環境變數」。
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    // 空行與 # 註解都不會命中。允許貼上時連 `export ` 一起帶進來
    // （從 shell 指令複製過來很常見）。
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    // 去掉成對的引號。JWT 金鑰本身沒有引號，但從後台複製時常被順手包起來，
    // 而帶著引號的金鑰送出去只會得到一句沒頭沒尾的 401。
    const quoted = /^(["'])(.*)\1$/s.exec(value);
    value = quoted ? quoted[2] : value.replace(/\s+#.*$/, '').trim();
    out[m[1]] = value;
  }
  return out;
}

/** 讀單一檔案填入 process.env，回傳實際填入的鍵名。 */
function applyFile(file) {
  if (!existsSync(file)) return [];
  const applied = [];
  for (const [k, v] of Object.entries(parseDevVars(readFileSync(file, 'utf8')))) {
    if (process.env[k]) continue; // 已設定的一律不覆寫
    process.env[k] = v;
    applied.push(k);
  }
  return applied;
}

/**
 * 依序載入 .dev.vars、.env（都沒有就靜靜跳過，CI 就是這種情況）。
 * 回傳實際填入的鍵名，供呼叫端在出錯時提示「值是哪裡來的」。
 */
export function loadDevVars(root = ROOT) {
  return [...applyFile(join(root, '.dev.vars')), ...applyFile(join(root, '.env'))];
}
