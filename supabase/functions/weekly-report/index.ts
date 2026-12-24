// @ts-nocheck
// 自動產生的檔案：整份複製貼到 Supabase → Edge Functions → weekly-report 的編輯器
import ExcelJS from 'npm:exceljs@4.4.0'

// ---------- constants.js ----------
// 系統共用的選項清單。要增減假別，改這裡就好（資料庫不限制假別名稱）。

/** 假別（常用的排前面） */
const LEAVE_TYPES = [
  '特休', '事假', '病假', '補休', '公假',
  '喪假', '婚假', '產假', '陪產假', '生理假', '家庭照顧假', '公傷病假'
]

/** 工時性質（照公司工時表的定義） */
const WORK_TYPES = ['有效', '無效', '無效中有效']

/** 請假一律算「無效中有效」 */
const LEAVE_WORK_TYPE = '無效中有效'

/** 平日每天至少要填滿的時數 */
const DAILY_MIN_HOURS = 8

/** 專案狀態：[顯示文字, 樣式] */
const PROJECT_STATUS = {
  active: ['在線', 'pill-active'],
  paused: ['暫停', 'pill-paused'],
  done: ['結案', 'pill-done']
}

/** 專案型態：協助幫忙不設預計總時數與交期，只統計投入工時 */
const PROJECT_KINDS = { project: '一般專案', assist: '協助幫忙' }

/** 每天幾點算「今天該填完了」（跟 LINE 提醒同一時間）；之前今天不標未滿 */
const DAILY_CUTOFF = '17:50'

// ---------- timesheet.js ----------
// ============================================================
//  工時表產生器（照公司「工時表」格式）
//
//  這支檔案同時給兩個地方用：
//    1. 網頁的「下載工時表」按鈕（瀏覽器）
//    2. 週五自動寄信的 Edge Function（supabase/functions/weekly-report）
//  所以只能用純 JavaScript，不依賴瀏覽器或 Node 專屬功能。
//  ExcelJS 由呼叫端傳進來。
//
//  report 資料格式（網頁與資料庫產生的一模一樣）：
//  {
//    month: '2026-11',               // 哪個月（日曆月：1 號～月底）
//    as_of: '2026-11-27' | null,     // 統計至哪天（週報用）
//    short_until: '2026-11-26',      // （選填）未滿 8 小時只檢查到這天；沒給就用 as_of
//    holidays: [{ day, name }],
//    people:   [{ id, name, department, username }],
//    logs:     [{ user_id, work_date, hours, entry_type, leave_type,
//                 project_id, code, name, work_type, task_text, content }]
//    （task_text：員工自己打的工作名稱，沒有對應專案時才有）
//  }
// ============================================================


const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
const MIN_ITEM_ROWS = 26          // 原本的表格固定 26 列，不夠時自動加長
const FIRST_DAY_COL = 5           // E 欄開始是日期

const FONT = { name: '新細明體', size: 12 }
const FONT_SMALL = { name: '新細明體', size: 8 }
const FONT_NO = { name: 'Times New Roman', size: 10 }
const FONT_DATE = { name: 'Times New Roman', size: 9 }
const THIN = { style: 'thin', color: { argb: 'FF000000' } }
const BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN }
const OFF_DAY_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEDED' } }
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } }
const HIDE_ZERO = 'General;-General;;@'   // 公式保留，但 0 不顯示

/**
 * 依數值給固定的數字格式。日期欄很窄，用「通用格式」時 Excel 會把 1.5 四捨五入顯示成 2，
 * 所以整數用 0、有小數用 0.0#，再配合「縮小字型以適合欄寬」，小數一定照實顯示。
 */
function numFmtFor(v, hideZero = true) {
  const f = Number.isInteger(Number(v || 0)) ? '0' : '0.0#'
  return hideZero ? `${f};-${f};;@` : f
}

/* ---------------- 小工具 ---------------- */

/** 未滿 8 小時要檢查到哪天 */
const shortLimit = (report) => (report.short_until !== undefined ? report.short_until : report.as_of)

const pad2 = (n) => String(n).padStart(2, '0')

/** 1 → A, 27 → AA */
function colLetter(n) {
  let s = ''
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) }
  return s
}

/** '2026-11' → 該月每一天 */
function monthDays(month, holidays = []) {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const hol = new Map(holidays.map((h) => [String(h.day).slice(0, 10), h.name || '假日']))
  const out = []
  for (let d = 1; d <= last; d++) {
    const iso = `${y}-${pad2(m)}-${pad2(d)}`
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
    out.push({ iso, m, d, wd, weekend: wd === 0 || wd === 6, holiday: hol.get(iso) || null })
  }
  return out
}

const num = (v) => Math.round(Number(v || 0) * 100) / 100
const sumBy = (arr, f) => num(arr.reduce((s, x) => s + Number(f(x) || 0), 0))

/** Excel 工作表名稱不能有 []:*?/\ 、最多 31 字、不能重複 */
function sheetName(name, used) {
  let base = String(name || '未命名').replace(/[\[\]:*?/\\]/g, '_').slice(0, 28) || '未命名'
  let n = base, i = 2
  while (used.has(n)) n = `${base}(${i++})`
  used.add(n)
  return n
}

/**
 * 國定假日自動補成每人一筆 8 小時（項目名稱＝假日名稱）。
 * 只補平日的假日；當月報表補到統計日那一週的週日為止，
 * 所以週五放假、週四提早寄出時，週五的假日也會列進去，但不會提前算到之後幾週的假日。
 */
function withHolidays(report) {
  if (report.holidays_added) return report
  let until = null
  if (report.as_of) {
    const t = new Date(`${report.as_of.slice(0, 10)}T00:00:00Z`)
    t.setUTCDate(t.getUTCDate() + ((7 - t.getUTCDay()) % 7))
    until = t.toISOString().slice(0, 10)
  }
  const days = monthDays(report.month, report.holidays || []).filter((d) => d.holiday && !d.weekend && (!until || d.iso <= until))
  const extra = (report.people || []).flatMap((p) => days.map((d) => ({
    user_id: p.id, work_date: d.iso, hours: DAILY_MIN_HOURS, entry_type: 'holiday', leave_type: d.holiday, project_id: null, content: ''
  })))
  return { ...report, logs: [...(report.logs || []), ...extra], holidays_added: true }
}

/** 把一個人一個月的紀錄整理成表格的「工作事項」列 */
function buildItems(logs) {
  const work = new Map()
  const leave = new Map()
  const holiday = new Map()
  for (const l of logs) {
    const day = String(l.work_date).slice(0, 10)
    if (l.entry_type === 'holiday') {
      const k = l.leave_type
      if (!holiday.has(k)) holiday.set(k, { desc: k, code: '', type: LEAVE_WORK_TYPE, days: {}, first: day })
      holiday.get(k).days[day] = num(l.hours)
    } else if (l.entry_type === 'leave') {
      const k = l.leave_type || '請假'
      if (!leave.has(k)) leave.set(k, { desc: k, code: '', type: LEAVE_WORK_TYPE, days: {}, first: day })
      const it = leave.get(k)
      it.days[day] = num((it.days[day] || 0) + Number(l.hours))
    } else {
      const k = l.project_id || `自填|${(l.task_text || '').trim()}`
      if (!work.has(k)) work.set(k, { desc: l.name || l.task_text || '', code: l.code || '', type: l.work_type || '有效', days: {}, first: day })
      const it = work.get(k)
      it.days[day] = num((it.days[day] || 0) + Number(l.hours))
      if (day < it.first) it.first = day
    }
  }
  const byFirst = (a, b) => a.first.localeCompare(b.first) || String(a.code).localeCompare(String(b.code))
  const leaveOrder = (a, b) => {
    const ia = LEAVE_TYPES.indexOf(a.desc), ib = LEAVE_TYPES.indexOf(b.desc)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  }
  return [...[...work.values()].sort(byFirst), ...[...leave.values()].sort(leaveOrder), ...[...holiday.values()].sort(byFirst)]
}

/** 平日（非假日）總時數未滿 8 小時的日子，只算到 asOf 為止 */
function shortDays(days, logs, asOf) {
  const total = {}
  for (const l of logs) {
    const d = String(l.work_date).slice(0, 10)
    total[d] = (total[d] || 0) + Number(l.hours)
  }
  return days.filter((d) => !d.weekend && !d.holiday && (!asOf || d.iso <= asOf) && (total[d.iso] || 0) < DAILY_MIN_HOURS)
}

function style(cell, { font = FONT, align, border = BOX, fill, numFmt } = {}) {
  cell.font = font
  if (border) cell.border = border
  cell.alignment = { vertical: 'middle', ...(align || {}) }
  if (fill) cell.fill = fill
  if (numFmt) cell.numFmt = numFmt
}

/* ---------------- 單人工時表（公司格式） ---------------- */

function addPersonSheet(wb, report, person, logs, days, used) {
  const lastDayCol = FIRST_DAY_COL + days.length - 1
  const totalCol = lastDayCol + 1
  const L = colLetter
  const items = buildItems(logs)
  const nRows = Math.max(MIN_ITEM_ROWS, items.length)
  const firstItemRow = 5
  const lastItemRow = firstItemRow + nRows - 1
  const sumRow = lastItemRow + 1
  const [y, m] = report.month.split('-').map(Number)

  const ws = wb.addWorksheet(sheetName(person.name, used), {
    views: [{ state: 'frozen', xSplit: 4, ySplit: 4, topLeftCell: 'E5', zoomScale: 100 }],
    properties: { defaultRowHeight: 16.5 },
    pageSetup: {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.35, right: 0.32, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }
    }
  })

  // 欄寬（照原本表格）
  ws.getColumn(1).width = 4.625
  ws.getColumn(2).width = 47.75
  ws.getColumn(3).width = 28.875
  ws.getColumn(4).width = 15.125
  for (let c = FIRST_DAY_COL; c <= lastDayCol; c++) ws.getColumn(c).width = 4.375
  ws.getColumn(totalCol).width = 6.5

  // 第 1～2 列：部門、姓名、月份
  const c1 = ws.getCell('B1'); c1.value = `部        門 : ${person.department || ''}`; style(c1, { border: null })
  const c2 = ws.getCell('B2'); c2.value = `員工姓名 : ${person.name}`; style(c2, { border: null })
  const t1 = ws.getCell('C1'); t1.value = `${y} 年 ${m} 月份工時表`; style(t1, { font: { ...FONT, bold: true }, border: null })
  if (report.as_of) {
    const t2 = ws.getCell('C2')
    const a = report.as_of.slice(0, 10).split('-').map(Number)
    t2.value = `統計至 ${a[1]}/${a[2]}`
    style(t2, { font: { ...FONT, size: 10, color: { argb: 'FF666666' } }, border: null })
  }

  // 第 3～4 列：表頭
  ws.getRow(3).height = 26
  ws.mergeCells('A3:A4')
  const no = ws.getCell('A3'); no.value = 'NO.'; style(no, { font: FONT_NO, align: { horizontal: 'center' }, fill: HEAD_FILL })
  const h = (addr, v, opt = {}) => { const c = ws.getCell(addr); c.value = v; style(c, { align: { horizontal: 'center' }, fill: HEAD_FILL, ...opt }) }
  h('B3', '日期'); h('C3', ''); h('D3', '工時性質')
  h('B4', '工作事項說明'); h('C4', '工程案號'); h('D4', '有效/無效/無效中有效', { font: FONT_SMALL })

  days.forEach((d, i) => {
    const c = ws.getCell(3, FIRST_DAY_COL + i)
    c.value = `${d.m}/${d.d}\n(${WEEKDAYS[d.wd]})`
    style(c, {
      font: { ...FONT_DATE, color: { argb: d.holiday || d.weekend ? 'FFC00000' : 'FF000000' } },
      align: { horizontal: 'center', wrapText: true },
      fill: d.weekend || d.holiday ? OFF_DAY_FILL : HEAD_FILL
    })
    if (d.holiday) c.note = d.holiday
  })
  ws.mergeCells(4, FIRST_DAY_COL, 4, lastDayCol)
  style(ws.getCell(4, FIRST_DAY_COL), { fill: HEAD_FILL })
  h(`${L(totalCol)}3`, '合計'); h(`${L(totalCol)}4`, '')

  // 第 5 列起：工作事項
  for (let r = firstItemRow; r <= lastItemRow; r++) {
    const it = items[r - firstItemRow]
    const a = ws.getCell(r, 1); a.value = r - firstItemRow + 1
    style(a, { font: FONT_NO, align: { horizontal: 'center' } })
    const b = ws.getCell(r, 2); b.value = it ? it.desc : null; style(b, { align: { shrinkToFit: true } })
    const c = ws.getCell(r, 3); c.value = it ? it.code : null; style(c)
    const dcell = ws.getCell(r, 4); dcell.value = it ? it.type : null
    style(dcell, { font: FONT_SMALL, align: { horizontal: 'center' } })

    let rowTotal = 0
    days.forEach((d, i) => {
      const cell = ws.getCell(r, FIRST_DAY_COL + i)
      const v = it ? it.days[d.iso] : undefined
      cell.value = v ? v : null
      if (v) rowTotal += v
      style(cell, {
        align: { horizontal: 'center', shrinkToFit: true },
        fill: d.weekend || d.holiday ? OFF_DAY_FILL : undefined,
        numFmt: v ? numFmtFor(v) : undefined
      })
    })
    const tc = ws.getCell(r, totalCol)
    tc.value = { formula: `SUM(${L(FIRST_DAY_COL)}${r}:${L(lastDayCol)}${r})`, result: num(rowTotal) }
    style(tc, { align: { horizontal: 'center', shrinkToFit: true }, numFmt: numFmtFor(rowTotal) })
  }

  // 每日合計
  const lab = ws.getCell(sumRow, 2); lab.value = '每日合計'; style(lab, { align: { horizontal: 'right' }, fill: HEAD_FILL })
  style(ws.getCell(sumRow, 1), { fill: HEAD_FILL }); style(ws.getCell(sumRow, 3), { fill: HEAD_FILL }); style(ws.getCell(sumRow, 4), { fill: HEAD_FILL })
  let grand = 0
  days.forEach((d, i) => {
    const col = FIRST_DAY_COL + i
    const v = sumBy(items, (it) => it.days[d.iso])
    grand += v
    const lim = shortLimit(report)
    const short = !d.weekend && !d.holiday && (!lim || d.iso <= lim) && v < DAILY_MIN_HOURS
    const cell = ws.getCell(sumRow, col)
    cell.value = { formula: `SUM(${L(col)}${firstItemRow}:${L(col)}${lastItemRow})`, result: v }
    style(cell, {
      font: { ...FONT, bold: true, color: { argb: short ? 'FFC00000' : 'FF000000' } },
      align: { horizontal: 'center', shrinkToFit: true },
      fill: d.weekend || d.holiday ? OFF_DAY_FILL : HEAD_FILL,
      numFmt: numFmtFor(v, !short)                // 漏填的平日保留紅色 0，其他的 0 隱藏
    })
  })
  const g = ws.getCell(sumRow, totalCol)
  g.value = { formula: `SUM(${L(FIRST_DAY_COL)}${sumRow}:${L(lastDayCol)}${sumRow})`, result: num(grand) }
  style(g, { font: { ...FONT, bold: true }, align: { horizontal: 'center', shrinkToFit: true }, fill: HEAD_FILL, numFmt: numFmtFor(grand, false) })

  // 註記與簽章（位置對齊原表：主管簽章在 O 欄、員工簽章在 Y 欄）
  const n0 = sumRow + 2
  const note = (r, c, v) => { const x = ws.getCell(r, c); x.value = v; style(x, { border: null }) }
  note(n0, 1, '註')
  note(n0, 2, '1.工作事項請填具工程案號。')
  note(n0, FIRST_DAY_COL + 10, '主管簽章：')
  note(n0, FIRST_DAY_COL + 20, '員工簽章：')
  note(n0 + 1, 2, '2.工時性質說明')
  note(n0 + 2, 2, 'a) 有效工時：執行工程（專案）工作')
  note(n0 + 3, 2, 'b) 無效工時：非屬以上')
  note(n0 + 4, 2, 'c) 無效中有效：請假／會議')
  note(n0 + 5, 2, '3.灰底為週末或假日；每日合計紅字為平日未滿 8 小時。')
  ws.getCell(n0 + 5, 2).font = { ...FONT, size: 10, color: { argb: 'FF666666' } }

  ws.pageSetup.printArea = `A1:${L(totalCol)}${n0 + 5}`
  return ws
}

/* ---------------- 部門總表 ---------------- */

function addSummarySheet(wb, report, peopleLogs, days, used) {
  const [y, m] = report.month.split('-').map(Number)
  const ws = wb.addWorksheet(sheetName('總表', used), {
    views: [{ state: 'frozen', ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  })
  const widths = [14, 12, 10, 10, 12, 10, 10, 10, 30]
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })

  const t = ws.getCell('A1')
  t.value = `${y} 年 ${m} 月份 部門工時總表` + (report.as_of ? `（統計至 ${Number(report.as_of.slice(5, 7))}/${Number(report.as_of.slice(8, 10))}）` : '')
  t.font = { ...FONT, size: 14, bold: true }
  ws.mergeCells('A1:I1')

  const heads = ['姓名', '部門', '有效工時', '無效工時', '無效中有效', '合計', '其中請假', '其中國定假日', '平日未滿 8 小時的日期']
  heads.forEach((v, i) => {
    const c = ws.getCell(3, i + 1); c.value = v
    style(c, { align: { horizontal: 'center', wrapText: true }, fill: HEAD_FILL, font: { ...FONT, bold: true } })
  })

  let r = 4
  for (const { person, logs } of peopleLogs) {
    const by = (type) => sumBy(logs.filter((l) => (l.entry_type !== 'work' ? LEAVE_WORK_TYPE : (l.work_type || '有效')) === type), (l) => l.hours)
    const leaveH = sumBy(logs.filter((l) => l.entry_type === 'leave'), (l) => l.hours)
    const holH = sumBy(logs.filter((l) => l.entry_type === 'holiday'), (l) => l.hours)
    const short = shortDays(days, logs, shortLimit(report)).map((d) => `${d.m}/${d.d}`)
    const vals = [person.name, person.department || '', by('有效'), by('無效'), by('無效中有效'), sumBy(logs, (l) => l.hours), leaveH, holH, short.join('、') || '—']
    vals.forEach((v, i) => {
      const c = ws.getCell(r, i + 1); c.value = v
      style(c, {
        align: { horizontal: i >= 2 && i <= 7 ? 'center' : 'left', wrapText: i === 8 },
        font: i === 8 && short.length ? { ...FONT, color: { argb: 'FFC00000' } } : FONT
      })
    })
    r++
  }
  return ws
}

/* ---------------- 工作明細 ---------------- */

function addDetailSheet(wb, report, peopleLogs, used) {
  const ws = wb.addWorksheet(sheetName('工作明細', used), {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  })
  const cols = [['日期', 12], ['星期', 6], ['姓名', 10], ['類別', 10], ['工程案號', 14], ['工作事項', 30], ['工時性質', 11], ['時數', 7], ['工作內容', 60]]
  cols.forEach(([v, w], i) => {
    ws.getColumn(i + 1).width = w
    const c = ws.getCell(1, i + 1); c.value = v
    style(c, { align: { horizontal: 'center' }, fill: HEAD_FILL, font: { ...FONT, bold: true } })
  })

  const rows = []
  for (const { person, logs } of peopleLogs) for (const l of logs) rows.push({ person, l })
  rows.sort((a, b) => String(a.l.work_date).localeCompare(String(b.l.work_date)) || a.person.name.localeCompare(b.person.name))

  let r = 2
  for (const { person, l } of rows) {
    const d = String(l.work_date).slice(0, 10)
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay()
    const leave = l.entry_type !== 'work'
    const vals = [d, WEEKDAYS[wd], person.name, l.entry_type === 'holiday' ? '國定假日' : leave ? '請假' : '工作', leave ? '' : (l.code || ''),
      leave ? l.leave_type : (l.name || l.task_text || ''), leave ? LEAVE_WORK_TYPE : (l.work_type || '有效'), num(l.hours), l.content || '']
    vals.forEach((v, i) => {
      const c = ws.getCell(r, i + 1); c.value = v
      style(c, { align: { horizontal: [1, 3, 6, 7].includes(i) ? 'center' : 'left', wrapText: i === 8 } })
    })
    r++
  }
  if (rows.length) ws.autoFilter = { from: 'A1', to: `I${r - 1}` }
  return ws
}

/* ---------------- 對外介面 ---------------- */

/**
 * 產生工時表活頁簿
 * @param ExcelJS  ExcelJS 模組
 * @param report   見檔案開頭說明
 * @param options  { userId: 只產生某一人（個人下載用）, summary: 是否加總表, persons: 是否加每人工時表, detail: 是否加明細 }
 */
function buildTimesheetWorkbook(ExcelJS, rawReport, { userId = null, summary = true, persons = true, detail = true } = {}) {
  const report = withHolidays(rawReport)
  const wb = new ExcelJS.Workbook()
  wb.creator = '部門工作回報系統'
  wb.created = new Date()

  const days = monthDays(report.month, report.holidays || [])
  const people = (report.people || [])
    .filter((p) => !userId || p.id === userId)
    .slice()
    .sort((a, b) => String(a.username || a.name).localeCompare(String(b.username || b.name)))
  const peopleLogs = people.map((person) => ({
    person,
    logs: (report.logs || []).filter((l) => l.user_id === person.id)
  }))

  const used = new Set()
  if (summary && !userId) addSummarySheet(wb, report, peopleLogs, days, used)
  if (persons) for (const { person, logs } of peopleLogs) addPersonSheet(wb, report, person, logs, days, used)
  if (detail) addDetailSheet(wb, report, peopleLogs, used)
  return wb
}

/** 檔名：工時表_2026年11月.xlsx ／ 工時表_2026年11月_謝昌叡.xlsx */
function timesheetFilename(report, personName = '') {
  const [y, m] = report.month.split('-').map(Number)
  return `工時表_${y}年${m}月${personName ? `_${personName}` : ''}.xlsx`
}

/** 檔名：工時總表_2026年11月.xlsx（只有總表＋明細） */
function summaryFilename(report) {
  const [y, m] = report.month.split('-').map(Number)
  return `工時總表_${y}年${m}月.xlsx`
}

/** 一個月的總覽數字（給 Email 內文與後台預覽） */
function monthSummary(rawReport) {
  const report = withHolidays(rawReport)
  const days = monthDays(report.month, report.holidays || [])
  return (report.people || []).map((person) => {
    const logs = (report.logs || []).filter((l) => l.user_id === person.id)
    return {
      id: person.id,
      name: person.name,
      total: sumBy(logs, (l) => l.hours),
      leave: sumBy(logs.filter((l) => l.entry_type === 'leave'), (l) => l.hours),
      holiday: sumBy(logs.filter((l) => l.entry_type === 'holiday'), (l) => l.hours),
      short: shortDays(days, logs, shortLimit(report)).map((d) => `${d.m}/${d.d}`)
    }
  })
}

// ============================================================
// Edge Function 主程式：收到資料庫排程送來的資料 → 產生 xlsx → 用 Resend 寄出
// 需要的 Secrets（Edge Functions → Secrets）：
//   REPORT_SECRET   執行 automation.sql 最後顯示的那串（必填）
//   寄信方式二選一：
//   MAIL_RELAY_URL  Gmail 寄信用的 Apps Script 網頁應用程式網址（推薦，可寄給任何人）
//   RESEND_API_KEY  Resend 的 API key（沒驗證網域時只能寄給自己）
//   REPORT_FROM     （選填，Resend 用）寄件人，例如「工時週報 <report@你的網域>」
// ============================================================

function toBase64(bytes) {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fmtH = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1))
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

function monthTitle(report) {
  const [y, m] = report.month.split('-').map(Number)
  if (!report.as_of) return `${y} 年 ${m} 月（整月）`
  const [, am, ad] = report.as_of.split('-').map(Number)
  return `${y} 年 ${m} 月（統計至 ${am}/${ad}）`
}

function summaryHtml(report) {
  const rows = monthSummary(report).map((s) => `
    <tr>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5">${esc(s.name)}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right"><b>${fmtH(s.total)}</b></td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right;color:#666">${s.leave ? fmtH(s.leave) : '—'}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right;color:#666">${s.holiday ? fmtH(s.holiday) : '—'}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;color:${s.short.length ? '#c0392b' : '#1a7f4b'}">${s.short.length ? esc(s.short.join('、')) : '都有填滿'}</td>
    </tr>`).join('')
  return `
    <h3 style="margin:22px 0 8px;font-size:16px">${esc(monthTitle(report))}</h3>
    <table style="border-collapse:collapse;font-size:14px;min-width:420px">
      <thead><tr style="background:#f4f4f4">
        <th style="padding:6px 10px;text-align:left">姓名</th>
        <th style="padding:6px 10px;text-align:right">合計 (h)</th>
        <th style="padding:6px 10px;text-align:right">其中請假</th>
        <th style="padding:6px 10px;text-align:right">其中國定假日</th>
        <th style="padding:6px 10px;text-align:left">平日未滿 ${DAILY_MIN_HOURS} 小時</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="5" style="padding:8px 10px;color:#888">這個月沒有人員資料</td></tr>'}</tbody>
    </table>`
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true, hint: '這個網址給資料庫排程用，請用 POST' })

  const secret = Deno.env.get('REPORT_SECRET')
  if (!secret) return json({ error: 'Edge Function 還沒設定 REPORT_SECRET' }, 500)
  if (req.headers.get('x-report-secret') !== secret) return json({ error: 'REPORT_SECRET 不一致（unauthorized）' }, 401)

  const relayUrl = Deno.env.get('MAIL_RELAY_URL')
  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!relayUrl && !apiKey) return json({ error: 'Edge Function 還沒設定 MAIL_RELAY_URL（或 RESEND_API_KEY）' }, 500)

  let body
  try { body = await req.json() } catch { return json({ error: '資料格式錯誤' }, 400) }
  const to = (Array.isArray(body.to) ? body.to : []).filter(Boolean).slice(0, 10)
  const reports = Array.isArray(body.reports) ? body.reports : []
  if (!to.length) return json({ error: '沒有收件人' }, 400)
  if (!reports.length) return json({ error: '沒有報表資料' }, 400)

  // 每個月份：一個總表檔（總表＋全部明細）＋ 每人各一個檔（個人工時表＋個人明細）
  const attachments = []
  const addFile = async (wb, filename) => {
    const buf = await wb.xlsx.writeBuffer()
    attachments.push({ filename, content: toBase64(new Uint8Array(buf)) })
  }
  for (const report of reports) {
    await addFile(buildTimesheetWorkbook(ExcelJS, report, { persons: false }), summaryFilename(report))
    const people = (report.people || []).filter((p) => p.report_attach !== false)
      .sort((a, b) => String(a.username || a.name).localeCompare(String(b.username || b.name)))
    for (const person of people) {
      await addFile(buildTimesheetWorkbook(ExcelJS, report, { userId: person.id }), timesheetFilename(report, person.name))
    }
  }

  const latest = reports[reports.length - 1]
  const subject = `${body.test ? '[測試] ' : ''}【工時週報】${monthTitle(latest)}`
  const html = `
    <div style="font-family:-apple-system,'Segoe UI','Microsoft JhengHei',sans-serif;color:#222;line-height:1.6">
      <p>各位好，附件是部門工時表：一個總表檔，以及同仁各自的工時表檔（公司格式）。以下是摘要：</p>
      ${reports.slice().reverse().map(summaryHtml).join('')}
      <p style="margin-top:22px;color:#888;font-size:12px">此信由部門工作回報系統自動寄出${body.test ? '（管理員手動測試）' : '，每週最後一個工作天 17:50'}。</p>
    </div>`

  // Gmail（Apps Script）寄信
  if (relayUrl) {
    const r = await fetch(relayUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, to, subject, html, attachments }),
      redirect: 'follow'
    })
    const t = await r.text()
    let j = null
    try { j = JSON.parse(t) } catch { /* Apps Script 出錯時會回 HTML */ }
    if (j && j.ok) return json({ ok: true, via: 'gmail', remaining: j.remaining })
    return json({ error: (j && j.error) || `Apps Script 回應異常（HTTP ${r.status}）：${t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}` }, 502)
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('REPORT_FROM') || '工時週報 <onboarding@resend.dev>',
      to,
      subject,
      html,
      attachments
    })
  })
  const text = await res.text()
  return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
})
