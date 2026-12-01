import { defineConfig } from 'astro/config';

// 建置變體以環境變數控制（見 docs/規格書）
//   PUBLIC_BASE：GitHub Pages 專案站設 /LM_TALM/；本機／dev 用 /
//   PUBLIC_SITE：正式網域
//   PUBLIC_APP_MODE：public（含登入、受保護素材走 Supabase）｜local（無登入、無受保護素材）
const BASE = process.env.PUBLIC_BASE || '/';
const SITE = process.env.PUBLIC_SITE || 'https://chihtengchen.github.io';

export default defineConfig({
  site: SITE,
  base: BASE,
  output: 'static',
  build: { format: 'directory' },
});
