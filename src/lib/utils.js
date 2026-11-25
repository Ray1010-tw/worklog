// 共用小工具

/** 本地時區的 YYYY-MM-DD（不要用 toISOString，那會變 UTC 日期） */
export function todayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 加減天數後的 YYYY-MM-DD */
export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() + days)
  return todayStr(d)
}

/** 本週一 ~ 本週日 */
export function weekRange(ref = new Date()) {
  const day = ref.getDay() === 0 ? 7 : ref.getDay()   // 週日算第 7 天
  const base = todayStr(ref)
  return { from: addDays(base, 1 - day), to: addDays(base, 7 - day) }
}

/** 這個月的第一天 ~ 最後一天 */
export function monthRange(ref = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  const y = ref.getFullYear(), m = ref.getMonth()
  const last = new Date(y, m + 1, 0).getDate()
  return { from: `${y}-${p(m + 1)}-01`, to: `${y}-${p(m + 1)}-${p(last)}` }
}

/** 2026-11-18 → 11/18（三） */
const WD = ['日', '一', '二', '三', '四', '五', '六']
export function prettyDate(dateStr) {
  if (!dateStr) return ''
  const d = new Date(`${dateStr}T00:00:00`)
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`
}

/** 時數顯示：8 → "8"，7.5 → "7.5" */
export function hrs(n) {
  const v = Number(n || 0)
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

/** 距離交期還有幾天（負數＝已逾期）；沒交期回傳 null */
export function daysLeft(dueDate) {
  if (!dueDate) return null
  const due = new Date(`${dueDate}T00:00:00`).getTime()
  const now = new Date(`${todayStr()}T00:00:00`).getTime()
  return Math.round((due - now) / 86400000)
}

/** 進度百分比（可超過 100） */
export function pct(used, estimated) {
  const e = Number(estimated || 0)
  if (e <= 0) return null
  return (Number(used || 0) / e) * 100
}

/** 進度對應的狀態色：normal / warn / over */
export function pctLevel(p) {
  if (p == null) return 'none'
  if (p > 100) return 'over'
  if (p >= 80) return 'warn'
  return 'normal'
}

/** 下載 CSV（含 BOM，Excel 開中文才不會亂碼） */
export function downloadCsv(filename, rows) {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** 週六日 */
export function isWeekend(dateStr) {
  const wd = new Date(`${dateStr}T00:00:00`).getDay()
  return wd === 0 || wd === 6
}

/** 週末或假日（不用填滿 8 小時） */
export function isOffDay(dateStr, holidayMap) {
  return isWeekend(dateStr) || Boolean(holidayMap && holidayMap.has(dateStr))
}

/** 顯示用案號：沒有案號的內部工作顯示「—」 */
export function codeOf(project) {
  return project?.code || '—'
}

/** 下拉選單用的專案名稱：「FU26-0316　鍍膜測試」或只有名稱 */
export function projectLabel(p) {
  return p.code ? `${p.code}　${p.name}` : p.name
}
