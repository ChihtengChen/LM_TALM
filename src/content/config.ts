// 第五篇案例篇：Markdown 由 Book_LM/content/cases 經 scripts/sync_member.py 同步進來。
// 檔名即案例編號（00–08），標題取自 chapters.json，故此處不要求 frontmatter。
import { defineCollection, z } from 'astro:content';

const cases = defineCollection({
  type: 'content',
  schema: z.object({}).passthrough(),
});

export const collections = { cases };
