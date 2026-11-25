// 產生 supabase/functions/weekly-report/index.ts（把網頁用的工時表產生器整份帶進去，兩邊格式永遠一致）
// 用法：node tools/build-edge.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const strip = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
const out = [
  '// @ts-nocheck',
  '// 自動產生的檔案：整份複製貼到 Supabase → Edge Functions → weekly-report 的編輯器',
  "import ExcelJS from 'npm:exceljs@4.4.0'",
  '',
  '// ---------- constants.js ----------',
  strip('../src/lib/constants.js'),
  '// ---------- timesheet.js ----------',
  strip('../src/lib/timesheet.js'),
  strip('./edge-handler.ts')
].join('\n')
writeFileSync(new URL('../supabase/functions/weekly-report/index.ts', import.meta.url), out)
console.log('ok', out.length, 'chars')
