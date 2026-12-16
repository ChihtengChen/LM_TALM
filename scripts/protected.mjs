#!/usr/bin/env node
/**
 * 受保護素材 → Supabase 私有 bucket（lm-protected）。
 *
 * 清單：src/data/protected.json（key＝bucket 內路徑，ASCII；src＝相對 LM_SOURCE_DIR 的原始檔；"root": "media" 的項目改相對 LM_MEDIA_DIR）
 *
 *   npm run protected:push   上傳（同 key 覆蓋）
 *   npm run protected:list   列出 bucket 現況與清單差異
 *   node scripts/protected.mjs push --kind teaching   只上傳某一類（teaching／slides／quiz／errata／selfstudy）
 *
 * 與二部曲 assets.mjs 的差異：只有 push，沒有 pull。
 * 受保護素材絕不下載進 public/ 或 dist/——那會讓它們隨 GitHub Pages 公開。
 *
 * 機密：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、LM_SOURCE_DIR、LM_MEDIA_DIR 放 .dev.vars（見 .dev.vars.example）。
 */
import { createClient } from '@supabase/supabase-js';
import { readFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { loadDevVars } from './devvars.mjs';

loadDevVars();

const manifest = JSON.parse(await readFile(new URL('../src/data/protected.json', import.meta.url), 'utf8'));
const BUCKET = manifest.bucket;
// 貼成 Data API 網址（…/rest/v1/）也接受：只取 https://<ref>.supabase.co
const url = (process.env.SUPABASE_URL || '').replace(/^(https:\/\/[^/]+).*$/, '$1');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const srcDir = process.env.LM_SOURCE_DIR;
const mediaDir = process.env.LM_MEDIA_DIR;   // 影音_v3（自學版 HTML）
const cmd = process.argv[2];

if (cmd !== 'push' && cmd !== 'list') {
  console.error('用法：node scripts/protected.mjs push|list');
  process.exit(1);
}
if (!url || !key) {
  console.error('缺少 SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY，請寫進 .dev.vars（範本 .dev.vars.example）。');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pdf': 'application/pdf',
};

// A／B／C 卷（正式考題、出題者檢視）供 TALM 正式考試使用，務必不可放上網（2026-11-30 作者指示）。
// 清單裡就算被誤加回來，也在上傳前擋下。
const FORBIDDEN = (it) => /^exams\//.test(it.key) || /正式考題|出題者檢視/.test(`${it.label || ''}${it.src || ''}`);
const banned = manifest.items.filter(FORBIDDEN);
if (banned.length) {
  console.error('清單含有正式考試用檔案，不可上傳：\n  ' + banned.map((b) => `${b.key}（${b.label}）`).join('\n  '));
  process.exit(1);
}

// 僅管理老師的檔案只能放 admin/（Storage 政策以 admin/ 前綴判斷 is_admin()），反之亦然。
// 放錯位置會讓教師讀得到，或管理老師讀不到，所以上傳前就擋下。
const misplaced = manifest.items.filter((it) => !!it.adminOnly !== it.key.startsWith('admin/'));
if (misplaced.length) {
  console.error('adminOnly 與 admin/ 路徑不一致：\n  ' + misplaced.map((b) => `${b.key}（adminOnly=${!!b.adminOnly}）`).join('\n  '));
  process.exit(1);
}

const sb = createClient(url, key, { auth: { persistSession: false } });

async function listBucket(prefix = '') {
  // 遞迴列出（Storage list 一次只列一層）
  const out = [];
  const { data, error } = await sb.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw new Error(`列出 ${prefix || '/'} 失敗：${error.message}`);
  for (const it of data) {
    const p = prefix ? `${prefix}/${it.name}` : it.name;
    if (it.id === null) out.push(...(await listBucket(p)));
    else out.push({ key: p, size: it.metadata?.size ?? 0 });
  }
  return out;
}

if (cmd === 'push') {
  if (!srcDir) {
    console.error('缺少 LM_SOURCE_DIR（受保護素材的本機來源資料夾），請寫進 .dev.vars。');
    process.exit(1);
  }
  let ok = 0;
  const failed = [];
  const ki = process.argv.indexOf('--kind');
  const kind = ki > -1 ? process.argv[ki + 1] : null;
  const items = kind ? manifest.items.filter((it) => it.kind === kind) : manifest.items;
  if (kind && items.length === 0) {
    console.error(`清單沒有 kind=${kind} 的項目`);
    process.exit(1);
  }
  for (const it of items) {
    const root = it.root === 'media' ? mediaDir : srcDir;
    if (!root) {
      failed.push(`${it.key}：缺少 ${it.root === 'media' ? 'LM_MEDIA_DIR' : 'LM_SOURCE_DIR'}`);
      continue;
    }
    const file = join(root, it.src);
    try {
      await stat(file);
    } catch {
      failed.push(`${it.key}：找不到來源 ${it.src}`);
      continue;
    }
    const body = await readFile(file);
    const { error } = await sb.storage.from(BUCKET).upload(it.key, body, {
      contentType: MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      upsert: true,
    });
    if (error) failed.push(`${it.key}：${error.message}`);
    else {
      ok++;
      console.log(`✓ ${it.key}  (${(body.length / 1024).toFixed(0)} KB)`);
    }
  }
  console.log(`\n上傳完成 ${ok}／${items.length}`);
  if (failed.length) {
    console.error('失敗：\n  ' + failed.join('\n  '));
    process.exit(1);
  }
} else {
  const have = await listBucket();
  const haveKeys = new Set(have.map((h) => h.key));
  const want = new Set(manifest.items.map((i) => i.key));
  for (const h of have) console.log(`${want.has(h.key) ? ' ' : '?'} ${h.key}  ${(h.size / 1024).toFixed(0)} KB`);
  const missing = manifest.items.filter((i) => !haveKeys.has(i.key));
  console.log(`\nbucket 內 ${have.length} 個檔案；清單 ${want.size} 項；缺 ${missing.length} 項`);
  for (const m of missing) console.log(`  缺：${m.key}（${m.label}）`);
  console.log('（? 表示 bucket 有、清單沒有的檔案）');
}
