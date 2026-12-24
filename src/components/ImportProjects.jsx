import { useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { readProjectFile, prepareRows, codeKey } from '../lib/importProjects.js'

/** 系統裡已經有的案號（結案的也算） */
async function loadCodes() {
  const { data, error } = await supabase.from('projects').select('code')
  if (error) throw error
  return new Set((data || []).map((p) => codeKey(p.code)).filter(Boolean))
}

/** 上傳工程案清單 Excel → 預覽勾選 → 一次建立專案（管理員用） */
export default function ImportProjects({ profile, people, onDone }) {
  const input = useRef(null)
  const [rows, setRows] = useState(null)
  const [file, setFile] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [showAll, setShowAll] = useState(false)

  async function choose(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(''); setBusy('read')
    try {
      const parsed = await readProjectFile(f)
      const list = prepareRows(parsed, await loadCodes(), people)
      setRows(list); setFile(f.name)
      setShowAll(!list.some((r) => r.checked))
    } catch (e2) { setErr(`讀取失敗：${e2.message}`) }
    setBusy('')
  }

  const set = (row, patch) => setRows((p) => p.map((r) => (r.row === row ? { ...r, ...patch } : r)))
  const picked = useMemo(() => (rows || []).filter((r) => r.checked), [rows])
  const count = (f) => (rows || []).filter(f).length
  const first = useMemo(() => new Set((rows || []).filter((r) => r.checked || r.isNew).map((r) => r.row)), [file]) // eslint-disable-line
  const shown = (rows || []).filter((r) => showAll || first.has(r.row) || r.checked)

  async function create() {
    setErr(''); setBusy('save')
    // 預覽期間可能有別人先建了同案號，送出前再比對一次，已存在的跳過
    let todo
    try {
      const codes = await loadCodes()
      todo = picked.filter((r) => !codes.has(codeKey(r.code)) && Number(r.hours) > 0)
    } catch (e2) { setErr(`比對失敗：${e2.message}`); setBusy(''); return }
    if (!todo.length) { setErr('勾選的專案不是系統裡已經有，就是沒有預估時數，沒有建立新的。'); setBusy(''); return }
    const { error } = await supabase.from('projects').insert(todo.map((r) => ({
      code: r.code, name: r.name, customer: r.customer || null, machine_model: r.machine_model || null,
      due_date: r.due_date, owner_id: r.owner_id || null, estimated_hours: Number(r.hours) || 0,
      note: r.note || null, status: 'active', work_type: '有效', kind: 'project', created_by: profile.id
    })))
    setBusy('')
    if (error) { setErr(`建立失敗，全部都沒有建立：${error.message}`); return }
    const n = todo.length
    setRows(null)
    onDone(n)
  }

  return (
    <>
      <input ref={input} type="file" accept=".xls,.xlsx" hidden onChange={choose} />
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => input.current.click()} disabled={!!busy}>
        {busy === 'read' ? '讀取中…' : '上傳 Excel 建立'}
      </button>
      {err && !rows && <div className="alert alert-error" style={{ flexBasis: '100%' }}>{err}</div>}

      {rows && (
        <div className="modal-wrap">
          <div className="modal-card imp-card" role="dialog" aria-label="上傳 Excel 建立專案">
            <div className="modal-head">
              <div>
                <div className="eyebrow">{file}</div>
                <h3 className="h-sec" style={{ marginBottom: 0 }}>確認要建立的專案</h3>
              </div>
              <button className="btn btn-quiet btn-sm" onClick={() => setRows(null)} disabled={busy === 'save'}>取消</button>
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              檔案裡共 {rows.length} 個案號：標「新增」{count((r) => r.isNew)} 個、系統裡已有 {count((r) => r.state === 'exists')} 個、沒有預估時數 {count((r) => r.state === 'nohours')} 個，這兩種都會跳過。
              負責人和時數可以在這裡直接改。
            </p>
            <label className="imp-all">
              <input type="checkbox" checked={showAll} onChange={() => setShowAll(!showAll)} />
              顯示檔案裡的全部專案
            </label>
            {err && <div className="alert alert-error">{err}</div>}

            <div className="imp-list">
              {shown.map((r) => (
                <div className={`imp-row${r.state !== 'ok' ? ' off' : ''}`} key={r.row}>
                  <input type="checkbox" checked={r.checked} disabled={r.state !== 'ok'} aria-label={`建立 ${r.code}`}
                         onChange={() => set(r.row, { checked: !r.checked })} />
                  <div className="imp-main">
                    <span className="code-cell">{r.code}</span>
                    {r.state === 'exists' && <span className="pill pill-free">已存在</span>}
                    {r.state === 'dup' && <span className="pill pill-over">檔案內重複</span>}
                    {r.state === 'nohours' && <span className="pill pill-warn">沒有預估時數</span>}
                    <div className="imp-name">{r.name}</div>
                    <div className="muted">{r.due_date ? `交期 ${r.due_date}` : '無交期'}</div>
                  </div>
                  {r.state === 'ok' && (
                    <div className="imp-edit">
                      <select className="select" value={r.owner_id} aria-label={`${r.code} 負責人`} onChange={(e) => set(r.row, { owner_id: e.target.value })}>
                        <option value="">未指派{r.owner_hint ? `（${r.owner_hint}）` : ''}</option>
                        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <label><input className="input mono" type="number" min="0" value={r.hours || ''} placeholder="0" aria-label={`${r.code} 預估時數`}
                                    onChange={(e) => set(r.row, { hours: e.target.value })} /> h</label>
                    </div>
                  )}
                </div>
              ))}
              {shown.length === 0 && <div className="empty">沒有新的專案可以建立</div>}
            </div>

            <div className="imp-foot">
              <span className="muted">
                {picked.filter((r) => !r.owner_id).length > 0 && `${picked.filter((r) => !r.owner_id).length} 個未指派負責人　`}
                {picked.filter((r) => !Number(r.hours)).length > 0 && `${picked.filter((r) => !Number(r.hours)).length} 個沒有預估時數，會跳過`}
              </span>
              <button className="btn btn-main" onClick={create} disabled={!picked.length || !!busy}>
                {busy === 'save' ? '建立中…' : `建立 ${picked.length} 個專案`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
