// 讀取「工程案清單」Excel（.xls／.xlsx），整理成可以建立的專案。
// 欄位用表頭文字找，順序調動也讀得到；預估時數沒有表頭時，取表格最後一欄。

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const none = (v) => ['', '(無)', '（無）', '無', '無須', '無需'].includes(v)
const pad2 = (n) => String(n).padStart(2, '0')

/** Excel 日期序號或文字日期 → YYYY-MM-DD（看不懂就回 null） */
export function toDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Math.round((Math.floor(v) - 25569) * 86400000)).toISOString().slice(0, 10)
  }
  const m = clean(v).match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/)
  return m ? `${m[1]}-${pad2(m[2])}-${pad2(m[3])}` : null
}

/** 比對案號用：去掉空白、全形轉半形、不分大小寫 */
export const codeKey = (c) => String(c ?? '').normalize('NFKC').replace(/\s+/g, '').toUpperCase()

const NOTE_COLS = ['營業', '設計', '電控箱', 'HT 儀器箱', 'RH 儀器箱', '加熱燈', '軟體', '腔體尺寸']

/**
 * grid：二維陣列（一個工作表的所有儲存格原始值）
 * 回傳 [{ row, isNew, code, name, customer, machine_model, due_date, owner_hint, hours, note }]
 */
export function parseProjectGrid(grid) {
  const h = grid.findIndex((r) => r.some((c) => clean(c) === '案號') && r.some((c) => clean(c) === '工程案'))
  if (h < 0) return null
  const head = grid[h].map(clean)
  const col = (name) => head.indexOf(name)
  const code = col('案號'), cust = col('工程案'), due = col('交期'), own = col('電控'), model = col('設備型式')

  let hoursCol = head.findIndex((x) => /工時|時數/.test(x))
  if (hoursCol < 0) {
    // 沒有表頭：找最右邊、有數字、而且表頭是空白的那一欄
    const width = Math.max(...grid.map((r) => r.length))
    for (let c = width - 1; c > code; c--) {
      if (!head[c] && grid.slice(h + 1).some((r) => typeof r[c] === 'number')) { hoursCol = c; break }
    }
  }

  const out = []
  for (let i = h + 1; i < grid.length; i++) {
    const r = grid[i]
    const c = clean(r[code]), customer = clean(r[cust])
    if (none(c) || !customer) continue
    const machine = clean(r[model])
    const hint = clean(r[own])
    const hours = hoursCol < 0 ? 0 : Number(r[hoursCol])
    out.push({
      row: i + 1,
      isNew: r.slice(0, cust).some((x) => clean(x) === '新增'),
      code: c, customer, machine_model: machine,
      name: `${customer} ${machine}`.trim(),
      due_date: due < 0 ? null : toDate(r[due]),
      owner_hint: none(hint) ? '' : hint,
      hours: Number.isFinite(hours) && hours > 0 ? hours : 0,
      note: NOTE_COLS.map((n) => [n, col(n) < 0 ? '' : clean(r[col(n)])]).filter(([, v]) => !none(v)).map(([n, v]) => `${n}：${v}`).join('／')
    })
  }
  return out
}

/** 用「電控」欄的名字找人：「聖涵」→ 陳聖涵；對到兩個人以上就不猜 */
export function matchOwner(hint, people) {
  if (!hint) return ''
  const hit = people.filter((p) => p.name === hint || p.name.endsWith(hint))
  return hit.length === 1 ? hit[0].id : ''
}

/** 標示每一列能不能建立、預設要不要勾 */
export function prepareRows(rows, existingCodes, people) {
  const seen = new Set()
  const marked = rows.some((r) => r.isNew)
  return rows.map((r) => {
    const k = codeKey(r.code)
    const state = existingCodes.has(k) ? 'exists' : seen.has(k) ? 'dup' : !r.hours ? 'nohours' : 'ok'
    seen.add(k)
    return { ...r, state, checked: state === 'ok' && (r.isNew || !marked), owner_id: matchOwner(r.owner_hint, people) }
  })
}

/** 讀檔（解析程式很大，選了檔案才載入） */
export async function readProjectFile(file) {
  const XLSX = await import('@e965/xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  for (const n of wb.SheetNames) {
    // blankrows 保留空白列，列號才會跟 Excel 一樣
    const ws = wb.Sheets[n]
    if (!ws['!ref']) continue
    const range = XLSX.utils.decode_range(ws['!ref']); range.s = { r: 0, c: 0 }
    const rows = parseProjectGrid(XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true, range }))
    if (rows && rows.length) return rows
  }
  throw new Error('找不到專案資料。表格第一列要有「工程案」和「案號」這兩個欄位名稱。')
}
