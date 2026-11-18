import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { todayStr, weekRange, monthRange, prettyDate, hrs } from '../lib/utils.js'

const blank = () => ({ key: `n${Date.now()}${Math.random()}`, project_id: '', hours: '', content: '' })

export default function LogPage({ profile }) {
  const [projects, setProjects] = useState([])
  const [date, setDate] = useState(todayStr())
  const [rows, setRows] = useState([blank()])
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  // 我的紀錄
  const [range, setRange] = useState('week')     // week | month | all
  const [mine, setMine] = useState([])
  const [loadingMine, setLoadingMine] = useState(true)
  const [editing, setEditing] = useState(null)   // 正在編輯的紀錄

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('projects').select('id, code, name, status')
        .in('status', ['active', 'paused'])
        .order('code')
      setProjects(data || [])
    })()
  }, [])

  const loadMine = async () => {
    setLoadingMine(true)
    let q = supabase
      .from('work_logs')
      .select('*, projects(code, name)')
      .eq('user_id', profile.id)
      .order('work_date', { ascending: false })
      .order('created_at', { ascending: false })

    if (range === 'week') { const r = weekRange(); q = q.gte('work_date', r.from).lte('work_date', r.to) }
    if (range === 'month') { const r = monthRange(); q = q.gte('work_date', r.from).lte('work_date', r.to) }
    if (range === 'all') q = q.limit(200)

    const { data, error } = await q
    if (error) setErr(error.message)
    setMine(data || [])
    setLoadingMine(false)
  }
  useEffect(() => { loadMine() }, [range]) // eslint-disable-line

  const total = useMemo(() => mine.reduce((s, r) => s + Number(r.hours), 0), [mine])

  // 依日期分組
  const byDay = useMemo(() => {
    const m = new Map()
    for (const r of mine) {
      if (!m.has(r.work_date)) m.set(r.work_date, [])
      m.get(r.work_date).push(r)
    }
    return Array.from(m.entries())
  }, [mine])

  function setRow(key, patch) {
    setRows((p) => p.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  async function submit(e) {
    e.preventDefault()
    setErr(''); setMsg('')
    const valid = rows.filter((r) => r.project_id && Number(r.hours) > 0 && r.content.trim())
    if (valid.length === 0) { setErr('請至少填寫一筆完整的紀錄（案號、時數、工作內容都要填）'); return }

    setSaving(true)
    try {
      const payload = valid.map((r) => ({
        project_id: r.project_id,
        user_id: profile.id,
        work_date: date,
        hours: Number(r.hours),
        content: r.content.trim()
      }))
      const { error } = await supabase.from('work_logs').insert(payload)
      if (error) throw error
      setRows([blank()])
      setMsg(`已回報 ${valid.length} 筆，共 ${hrs(payload.reduce((s, r) => s + r.hours, 0))} 小時 ✓`)
      loadMine()
      setTimeout(() => setMsg(''), 4000)
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setSaving(false)
    }
  }

  async function saveEdit() {
    const { error } = await supabase.from('work_logs').update({
      work_date: editing.work_date,
      project_id: editing.project_id,
      hours: Number(editing.hours),
      content: editing.content.trim()
    }).eq('id', editing.id)
    if (error) { setErr(error.message); return }
    setEditing(null)
    loadMine()
  }

  async function removeLog(r) {
    if (!confirm(`確定刪除這筆紀錄？\n${prettyDate(r.work_date)}　${r.projects?.code}　${hrs(r.hours)} 小時`)) return
    const { error } = await supabase.from('work_logs').delete().eq('id', r.id)
    if (error) { setErr(error.message); return }
    loadMine()
  }

  const rangeLabel = { week: '本週', month: '本月', all: '最近 200 筆' }[range]

  return (
    <>
      {/* ---------- 回報 ---------- */}
      <div className="panel pad" style={{ marginBottom: 18 }}>
        <div className="eyebrow">下班前花一分鐘</div>
        <h3 className="h-sec">回報工時</h3>

        {err && <div className="alert alert-error">{err}</div>}
        {msg && <div className="alert alert-ok">{msg}</div>}

        {projects.length === 0 ? (
          <div className="empty">
            <span className="big">📁</span>
            目前沒有在建的專案<br />
            <span className="muted">請管理員先到「管理後台」建立工程案</span>
          </div>
        ) : (
          <form onSubmit={submit}>
            <label className="field" style={{ maxWidth: 220 }}>
              <span>工作日期</span>
              <input className="input" type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} />
            </label>

            {rows.map((r, i) => (
              <div className="log-row" key={r.key}>
                <label className="field f-project" style={{ marginBottom: 0 }}>
                  {i === 0 && <span>工程案號</span>}
                  <select className="select" value={r.project_id} onChange={(e) => setRow(r.key, { project_id: e.target.value })}>
                    <option value="">— 選擇案號 —</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code}　{p.name}{p.status === 'paused' ? '（暫停中）' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field" style={{ marginBottom: 0 }}>
                  {i === 0 && <span>時數</span>}
                  <input
                    className="input mono" type="number" min="0.5" max="24" step="0.5"
                    inputMode="decimal"
                    value={r.hours} onChange={(e) => setRow(r.key, { hours: e.target.value })} placeholder="8"
                  />
                  {/* 手機上少打字：常用時數一鍵帶入 */}
                  <div className="quick only-sm">
                    {[2, 4, 8].map((h) => (
                      <button type="button" key={h} onClick={() => setRow(r.key, { hours: String(h) })}>{h}h</button>
                    ))}
                  </div>
                </label>

                <label className="field f-content" style={{ marginBottom: 0 }}>
                  {i === 0 && <span>工作內容</span>}
                  <textarea
                    className="textarea" value={r.content} rows={1}
                    onChange={(e) => setRow(r.key, { content: e.target.value })}
                    placeholder="例：MR-J4 伺服參數調校、QD75 定位測試"
                  />
                </label>

                <div className="field" style={{ marginBottom: 0 }}>
                  {i === 0 && <span>&nbsp;</span>}
                  <button
                    type="button" className="x" title="刪除這列"
                    onClick={() => setRows((p) => (p.length === 1 ? [blank()] : p.filter((x) => x.key !== r.key)))}
                  >✕</button>
                </div>
              </div>
            ))}

            <div className="row" style={{ marginTop: 14 }}>
              <button type="button" className="btn btn-quiet shrink" onClick={() => setRows((p) => [...p, blank()])}>
                ＋ 再加一筆
              </button>
              <div style={{ flex: 1 }} />
              <button className="btn btn-main shrink" disabled={saving}>
                {saving ? '送出中…' : '送出回報'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* ---------- 我的紀錄 ---------- */}
      <div className="panel pad">
        <div className="page-head" style={{ marginBottom: 12 }}>
          <div>
            <div className="eyebrow">查詢與修改</div>
            <h3 className="h-sec" style={{ marginBottom: 0 }}>
              我的紀錄
              <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                {rangeLabel}共 {mine.length} 筆・<strong className="mono" style={{ color: 'var(--accent)' }}>{hrs(total)}</strong> 小時
              </span>
            </h3>
          </div>
          <div className="chips">
            {[['week', '本週'], ['month', '本月'], ['all', '全部']].map(([v, t]) => (
              <button key={v} aria-pressed={range === v} onClick={() => setRange(v)}>{t}</button>
            ))}
          </div>
        </div>

        {loadingMine ? <div className="spinner" /> : mine.length === 0 ? (
          <div className="empty"><span className="big">🗒️</span>{rangeLabel}還沒有紀錄</div>
        ) : (
          <div className="mine">
            {byDay.map(([day, list]) => (
              <div key={day}>
                <div className="mine-day">
                  <span>{prettyDate(day)}</span>
                  <span className="mono">{hrs(list.reduce((s, r) => s + Number(r.hours), 0))} h</span>
                </div>
                {list.map((r) => (
                  <div className="mine-item" key={r.id}>
                    <div className="g">
                      <div className="t">
                        <span className="code-cell">{r.projects?.code}</span>　{r.projects?.name}
                      </div>
                      <div className="c">{r.content}</div>
                    </div>
                    <div className="h">{hrs(r.hours)} h</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-quiet btn-sm" onClick={() => setEditing({ ...r })}>修改</button>
                      <button className="btn btn-danger btn-sm" onClick={() => removeLog(r)}>刪除</button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ---------- 修改視窗 ---------- */}
      {editing && (
        <div className="auth-wrap" style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(10,14,18,.6)' }}
             onClick={() => setEditing(null)}>
          <div className="auth-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <h3 className="h-sec">修改紀錄</h3>
            <div className="row">
              <label className="field" style={{ flex: 2 }}>
                <span>日期</span>
                <input className="input" type="date" value={editing.work_date}
                       onChange={(e) => setEditing({ ...editing, work_date: e.target.value })} />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>時數</span>
                <input className="input mono" type="number" min="0.5" max="24" step="0.5" value={editing.hours}
                       onChange={(e) => setEditing({ ...editing, hours: e.target.value })} />
              </label>
            </div>
            <label className="field">
              <span>工程案號</span>
              <select className="select" value={editing.project_id}
                      onChange={(e) => setEditing({ ...editing, project_id: e.target.value })}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code}　{p.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>工作內容</span>
              <textarea className="textarea" value={editing.content}
                        onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
            </label>
            <div className="row">
              <button className="btn btn-quiet" onClick={() => setEditing(null)}>取消</button>
              <button className="btn btn-main" onClick={saveEdit}>儲存</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
