import { supabase } from './supabase.js'
import { buildTimesheetWorkbook, timesheetFilename } from './timesheet.js'

/**
 * Supabase 一次最多回 1000 筆，資料多的時候要分頁撈。
 * build 是一個「每次呼叫都回傳新查詢」的函式。
 */
export async function fetchAll(build, pageSize = 1000) {
  let from = 0
  let all = []
  for (;;) {
    const { data, error } = await build().range(from, from + pageSize - 1)
    if (error) throw error
    all = all.concat(data || [])
    if (!data || data.length < pageSize) return all
    from += pageSize
  }
}

/** 'YYYY-MM' 的第一天與最後一天 */
export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

/** 最近 n 個月（含本月），給下拉選單用 */
export function recentMonths(n = 6, ref = new Date()) {
  const out = []
  for (let i = 0; i < n; i++) {
    const d = new Date(ref.getFullYear(), ref.getMonth() - i, 1)
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

/**
 * 撈一個月的工時資料，整理成工時表產生器要的格式
 * （跟資料庫排程送給 Edge Function 的格式一模一樣）
 */
export async function fetchReport(month, { asOf = null, userId = null, shortUntil } = {}) {
  const { from, to } = monthBounds(month)

  const [logs, peopleRes, holRes] = await Promise.all([
    fetchAll(() => {
      let q = supabase
        .from('work_logs')
        .select('user_id, work_date, hours, entry_type, leave_type, project_id, task_text, content, created_at, projects(code, name, work_type)')
        .gte('work_date', from).lte('work_date', to)
        .order('work_date').order('created_at')
      if (userId) q = q.eq('user_id', userId)
      return q
    }),
    supabase.from('profiles').select('id, name, department, username, is_active'),
    supabase.from('holidays').select('day, name').gte('day', from).lte('day', to)
  ])
  if (peopleRes.error) throw peopleRes.error

  const flat = logs.map((l) => ({
    user_id: l.user_id,
    work_date: l.work_date,
    hours: Number(l.hours),
    entry_type: l.entry_type || 'work',
    leave_type: l.leave_type,
    project_id: l.project_id,
    task_text: l.task_text || null,
    content: l.content || '',
    code: l.projects?.code ?? null,
    name: l.projects?.name ?? null,
    work_type: l.projects?.work_type ?? null
  }))

  // 在職的人＋這個月有紀錄的人（月中離職的也要出現在報表裡）
  const people = (peopleRes.data || [])
    .filter((p) => p.is_active || flat.some((l) => l.user_id === p.id))
    .filter((p) => !userId || p.id === userId)
    .map(({ id, name, department, username }) => ({ id, name, department, username }))
    .sort((a, b) => String(a.username || a.name).localeCompare(String(b.username || b.name)))

  return { month, as_of: asOf, ...(shortUntil !== undefined ? { short_until: shortUntil } : {}), holidays: holRes.data || [], people, logs: flat }
}

/** 在瀏覽器產生 xlsx 並下載。ExcelJS 很大，按下去才載入，不拖慢平常開網頁的速度。 */
export async function downloadTimesheet(report, { userId = null, personName = '' } = {}) {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = buildTimesheetWorkbook(ExcelJS, report, { userId })
  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = timesheetFilename(report, personName)
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
