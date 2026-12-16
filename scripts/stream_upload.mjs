#!/usr/bin/env node
/**
 * 各章影音 → Cloudflare Stream，並把 uid 寫回 src/data/videos.json。
 *
 *   node scripts/stream_upload.mjs --dry-run     列出要上傳的檔案與總分鐘數，不連線
 *   node scripts/stream_upload.mjs               上傳 uid 仍為 null 的影片（已上傳的跳過，可重跑續傳）
 *   node scripts/stream_upload.mjs --only CH05   只處理某一章
 *
 * 每支影片上傳後設定：
 *   allowedOrigins = github.io＋ctone.com.tw＋*.ctone.com.tw   只能在本站（GitHub Pages）與日後的 ctone.com.tw 嵌入播放
 *   requireSignedURLs = false                     GitHub Pages 無後端可簽章；改以允許來源限制（同二部曲）
 *   不開啟下載（Stream 預設即不產生下載檔）
 *
 * 機密（.dev.vars，不進版控）：
 *   CF_ACCOUNT_ID     Cloudflare 帳號 ID（Stream 後台右側或網址中的那串）
 *   CF_STREAM_TOKEN   API 權杖，權限只勾「Account → Stream → Edit」
 *   LM_MEDIA_DIR      影音_v3 資料夾（videos.json 的 file 位於 LM_MEDIA_DIR/CHxx/）
 */
import { readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { loadDevVars } from './devvars.mjs';

loadDevVars();
const DATA = new URL('../src/data/videos.json', import.meta.url);
const ORIGINS = ['chihtengchen.github.io', 'ctone.com.tw', '*.ctone.com.tw'];
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const oi = args.indexOf('--only');
const only = oi > -1 ? args[oi + 1]?.toUpperCase() : null;

const { CF_ACCOUNT_ID: acct, CF_STREAM_TOKEN: token, LM_MEDIA_DIR: media } = process.env;
if (!media) { console.error('缺少 LM_MEDIA_DIR（.dev.vars）'); process.exit(1); }
if (!dry && (!acct || !token)) {
  console.error('缺少 CF_ACCOUNT_ID 或 CF_STREAM_TOKEN，請寫進 .dev.vars（權杖只需 Stream:Edit）。');
  process.exit(1);
}

const data = JSON.parse(await readFile(DATA, 'utf8'));
const KIND = { main: '影音', quiz: '快問快答與重點提醒' };
const todo = [];
for (const [code, v] of Object.entries(data.chapters)) {
  if (only && code !== only) continue;
  for (const k of ['main', 'quiz']) if (v[k] && !v[k].uid) todo.push({ code, k, item: v[k] });
}
const mins = (d) => { const [m, s] = d.split(':').map(Number); return m + s / 60; };
const total = todo.reduce((a, t) => a + mins(t.item.d), 0);
console.log(`待上傳 ${todo.length} 支，共約 ${total.toFixed(0)} 分鐘`);

const api = (path, init = {}) =>
  fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/stream${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.success) throw new Error(`${r.status} ${JSON.stringify(j.errors || j).slice(0, 300)}`);
    return j.result;
  });

let ok = 0;
for (const t of todo) {
  const file = join(media, t.code, t.item.file);
  const size = (await stat(file)).size;
  const name = `物流運籌管理第三版 ${t.code} ${KIND[t.k]}`;
  if (dry) { console.log(`  ${t.code} ${t.k.padEnd(4)} ${t.item.d.padStart(5)}  ${(size / 1048576).toFixed(1)} MB  ${t.item.file}`); continue; }
  process.stdout.write(`  ${t.code} ${t.k} 上傳中（${(size / 1048576).toFixed(1)} MB）… `);
  try {
    const form = new FormData();
    form.append('file', new Blob([await readFile(file)], { type: 'video/mp4' }), t.item.file);
    const up = await api('', { method: 'POST', body: form });
    await api(`/${up.uid}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowedOrigins: ORIGINS, requireSignedURLs: false, meta: { name } }),
    });
    t.item.uid = up.uid;
    await writeFile(DATA, JSON.stringify(data, null, 2) + '\n');   // 每支成功就寫回，中斷可續傳
    ok++;
    console.log(`✓ ${up.uid}`);
  } catch (e) {
    console.log(`✗ ${e.message}`);
  }
}
if (!dry) console.log(`\n完成 ${ok}／${todo.length}；uid 已寫回 src/data/videos.json，建置部署後章頁即出現播放器。`);
