export function atlas(en: boolean) {
  return [
    {
      title: en ? 'Speed up Atlas search' : '优化 Atlas 搜索',
      request: en ? 'Speed up search and run the tests. Keep the ranking unchanged.' : '优化搜索速度，保留排序并运行测试。',
      answer: en ? 'Repeated searches are 6× faster' : '重复搜索提速 6 倍',
      detail: en ? 'On 50,000 documents, the same query now takes 8 ms instead of 48 ms.' : '在 5 万篇文档中，重复查询耗时从 48 ms 降至 8 ms。',
      changes: en ? ['Trimmed whitespace and normalized case.', 'Cached the last 256 queries for 60 seconds.'] : ['统一处理大小写和首尾空格。', '缓存最近 256 次查询，60 秒后过期。'],
      tests: en ? 'All 12 tests passed. The top 10 results match the original ranking.' : '12 项测试全部通过。前 10 条结果的顺序与原来一致。',
      files: [
        { name: 'src/search.ts', lines: [
          " import { rank } from './rank'",
          "+import { cache } from './cache'",
          ' ',
          ' export function search(q: string) {',
          '-  return rank(q.toLowerCase())',
          '+  const key = q.trim().toLowerCase()',
          '+  if (!key) return []',
          '+  const hit = cache.get(key)',
          '+  if (hit) return hit',
          '+  const rows = rank(key)',
          '+  cache.set(key, rows)',
          '+  return rows',
          ' }',
        ] },
        { name: 'src/cache.ts', lines: [
          "+import { LRUCache } from 'lru-cache'",
          ' ',
          '-export const cache = new Map()',
          '+export const cache = new LRUCache({',
          '+  max: 256,',
          '+  ttl: 60_000,',
          '+})',
        ] },
        { name: 'tests/search.spec.ts', lines: [
          "+test('normalizes queries', () => {",
          "+  expect(search(' Atlas '))",
          "+    .toEqual(search('atlas'))",
          '+})',
        ] },
      ],
    },
    {
      title: en ? 'Index Markdown pages' : '索引 Markdown 文档',
      request: en ? 'Include Markdown documents in Atlas search.' : '把 Markdown 文档加入 Atlas 搜索。',
      answer: en ? 'The index now includes Markdown' : 'Markdown 已加入索引',
      detail: en ? 'Atlas scans the docs directory and splits each page at its headings.' : 'Atlas 现在会扫描 docs 目录，按标题拆分每一页。',
      changes: en ? ['Included .md and .mdx pages.', 'Excluded unpublished drafts.'] : ['支持 .md 和 .mdx 两种格式。', '排除尚未发布的草稿。'],
      tests: en ? 'Both formats passed the indexing tests.' : '两种格式的索引测试都已通过。',
      files: [{ name: 'src/index.ts', lines: [
        " import { glob } from 'node:fs/promises'",
        "+import { sections } from './markdown'",
        ' ',
        ' export async function index() {',
        "-  const pattern = 'docs/**/*.txt'",
        "+  const pattern = 'docs/**/*.{txt,md,mdx}'",
        '   for await (const path of glob(pattern)) {',
        '     const page = await read(path)',
        '-    add(page)',
        '+    if (page.draft) continue',
        '+    sections(page).forEach(add)',
        '   }',
        ' }',
      ] }],
    },
    {
      title: en ? 'Filter by author' : '按作者筛选',
      request: en ? 'Let readers filter search results by author.' : '给搜索结果加一个按作者筛选的选项。',
      answer: en ? 'Author filtering is ready' : '已支持按作者筛选',
      detail: en ? 'Select a name to narrow the results, or clear the filter to restore the full list.' : '选择作者即可缩小结果范围，清除筛选后恢复完整列表。',
      changes: en ? ['Used exact author IDs.', 'Preserved relevance order.'] : ['按作者 ID 精确匹配。', '保留原有的相关性顺序。'],
      tests: en ? 'Tests passed for empty and matching filters.' : '空筛选和指定作者的测试均已通过。',
      files: [{ name: 'src/filter.ts', lines: [
        " import type { Doc } from './types'",
        ' ',
        ' export function filter(',
        '   rows: Doc[],',
        '+  author?: string,',
        ' ) {',
        '-  return rows',
        '+  if (!author) return rows',
        '+  return rows.filter(',
        '+    row => row.authorId === author,',
        '+  )',
        ' }',
      ] }],
    },
  ]
}

// Same order as the Atlas model picker in scripts/screenshots/app/atlas.ts.
export const models = [
  'DeepSeek V4 Pro', 'DeepSeek V4 Flash', 'Claude Sonnet 4.6', 'GPT-5.4',
  'Gemini 3.1 Pro Preview', 'Kimi K2.5', 'Mistral Large 3',
]

export function reply(en: boolean, index: number, text: string) {
  const scene = atlas(en)[index]
  if (/test|测试|验证/i.test(text)) return scene.tests
  if (/file|diff|文件|改动/i.test(text)) return scene.files.map(file => file.name).join(' · ')
  return en ? 'In this demo, try “run tests” or “list files”.' : '演示中可试试「运行测试」或「列出文件」。'
}

export type AtlasEvent =
  | { kind: 'session'; index: number }
  | { kind: 'model'; index: number; model: number }
  | { kind: 'send'; index: number; text: string }
