import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { todayStr, weekRange, monthRange, prettyDate, hrs, isOffDay, shortUntil } from '../lib/utils.js'
import { LEAVE_TYPES, DAILY_MIN_HOURS, DAILY_CUTOFF } from '../lib/constants.js'
import { fetchReport, downloadTimesheet, recentMonths } from '../lib/reportData.js'
import ProjectPicker from '../components/ProjectPicker.jsx'

const blank = (kind = 'work') => ({
  key: `n${Date.now()}${Math.random()}`, kind, project_id: '', task_text: '', leave_type: '', hours: '', content: ''
})

/** 這一列有沒有填任何東西 */
const touched = (r) => r.project_id || r.task_text.trim() || r.leave_type || r.hours || r.content.trim()

/** 這一列缺什麼（空陣列＝完整） */
function missing(r) {
  const m = []
  if (r.kind === 'work' && !r.project_id && !r.task_text.trim()) m.push('工作事項')
  if (r.kind === 'leave' && !r.leave_type) m.push('假別')
  if (!(Number(r.hours) > 0)) m.push('時數')
  if (r.kind === 'work' && !r.content.trim()) m.push('工作內容')
  return m
}

export default function LogPage({ profile }) {
  const [projects, setProjects] = useState([])
  const [holidays, setHolidays] = useState(new Map())
  const [date, setDate] = useState(todayStr())
  const [dayExisting, setDayExisting] = useState(0)     // 這一天已經填過的時數
  const [rows, setRows] = useState([blank()])
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  // 我的紀錄
  const [range, setRange] = useState('week')
  const [mine, setMine] = useState([])
  const [loadingMine, setLoadingMine] = useState(true)
  const [editing, setEditing] = useState(null)
  const [editErr, setEditErr] = useState('')

  // 下載
  const months = useMemo(() => recentMonths(6), [])
  const [dlMonth, setDlMonth] = useState(months[0])
  const [dlBusy, setDlBusy] = useState(false)

  useEffect(() => {
    (async () => {
      const [{ data: ps }, { data: hs }] = await Promise.all([
        supabase.from('projects').select('id, code, name, status, kind').in('status', ['active', 'paused']).order('code', { nullsFirst: false }).order('name'),
        supabase.from('holidays').select('day, name')
      ])
      setProjects(ps || [])
      setHolidays(new Map((hs || []).map((h) => [h.day, h.name])))
    })()
  }, [])

  // 換日期時，查這一天已經填了幾小時
  async function loadDayTotal(d = date) {
    const { data } = await supabase.from('work_logs').select('hours').eq('user_id', profile.id).eq('work_date', d)
    setDayExisting((data || []).reduce((s, r) => s + Number(r.hours), 0))
  }
  useEffect(() => { loadDayTotal(date) }, [date]) // eslint-disable-line

  const loadMine = async () => {
    setLoadingMine(true)
    let q = supabase
      .from('work_logs')
      .select('*, projects(code, name, kind)')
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

  // 當天合計（即時顯示）
  const adding = rows.filter(touched).reduce((s, r) => s + (Number(r.hours) || 0), 0)
  const dayTotal = dayExisting + adding
  const offDay = isOffDay(date, holidays)
  const holidayName = holidays.get(date)

  async function submit(e) {
    e.preventDefault()
    setErr(''); setMsg('')

    const used = rows.filter(touched)
    if (used.length === 0) { setErr('請至少填一筆'); return }
    const bad = used.map((r, i) => ({ i, m: missing(r) })).find((x) => x.m.length)
    if (bad) { setErr(`第 ${rows.indexOf(used[bad.i]) + 1} 筆還沒填完：缺${bad.m.join('、')}`); return }

    // 防呆：平日當天合計要滿 8 小時（週末、假日不限）
    if (!offDay && dayTotal < DAILY_MIN_HOURS) {
      const lack = DAILY_MIN_HOURS - dayTotal
      setErr(
        `${prettyDate(date)} 合計 ${hrs(dayTotal)} 小時` +
        (dayExisting ? `（之前已填 ${hrs(dayExisting)}，這次 ${hrs(adding)}）` : '') +
        `，平日要填滿 ${DAILY_MIN_HOURS} 小時，還差 ${hrs(lack)} 小時。沒上班的時數請加一筆「請假」補足。`
      )
      return
    }

    setSaving(true)
    try {
      const payload = used.map((r) => (r.kind === 'leave'
        ? { entry_type: 'leave', leave_type: r.leave_type, project_id: null, task_text: null, user_id: profile.id, work_date: date, hours: Number(r.hours), content: r.content.trim() }
        : { entry_type: 'work', leave_type: null, project_id: r.project_id || null, task_text: r.project_id ? null : r.task_text.trim(), user_id: profile.id, work_date: date, hours: Number(r.hours), content: r.content.trim() }))
      const { error } = await supabase.from('work_logs').insert(payload)
      if (error) throw error
      setRows([blank()])
      setMsg(`已回報 ${payload.length} 筆，${prettyDate(date)} 合計 ${hrs(dayTotal)} 小時 ✓`)
      loadMine(); loadDayTotal()
      setTimeout(() => setMsg(''), 5000)
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setSaving(false)
    }
  }

  async function saveEdit() {
    setEditErr('')
    const e = editing
    if (e.kind === 'work' && ((!e.project_id && !e.task_text.trim()) || !e.content.trim())) { setEditErr('工作紀錄要有工作事項和工作內容'); return }
    if (e.kind === 'leave' && !e.leave_type) { setEditErr('請選假別'); return }
    if (!(Number(e.hours) > 0)) { setEditErr('時數要大於 0'); return }

    // 防呆：改完之後那一天的合計
    if (!isOffDay(e.work_date, holidays)) {
      const { data } = await supabase.from('work_logs').select('id, hours').eq('user_id', profile.id).eq('work_date', e.work_date)
      const others = (data || []).filter((x) => x.id !== e.id).reduce((s, x) => s + Number(x.hours), 0)
      const after = others + Number(e.hours)
      if (after < DAILY_MIN_HOURS) {
        setEditErr(`改完後 ${prettyDate(e.work_date)} 只剩 ${hrs(after)} 小時，平日要滿 ${DAILY_MIN_HOURS} 小時。請先補一筆請假或其他工作再改。`)
        return
      }
    }

    const { error } = await supabase.from('work_logs').update(e.kind === 'leave'
      ? { entry_type: 'leave', leave_type: e.leave_type, project_id: null, task_text: null, work_date: e.work_date, hours: Number(e.hours), content: e.content.trim() }
      : { entry_type: 'work', leave_type: null, project_id: e.project_id || null, task_text: e.project_id ? null : e.task_text.trim(), work_date: e.work_date, hours: Number(e.hours), content: e.content.trim() }
    ).eq('id', e.id)
    if (error) { setEditErr(error.message); return }
    setEditing(null)
    loadMine(); loadDayTotal()
  }

  async function removeLog(r) {
    const what = r.entry_type === 'leave' ? `請假（${r.leave_type}）` : (r.projects?.code || r.projects?.name || r.task_text || '')
    if (!confirm(`確定刪除這筆紀錄？\n${prettyDate(r.work_date)}　${what}　${hrs(r.hours)} 小時`)) return
    const { error } = await supabase.from('work_logs').delete().eq('id', r.id)
    if (error) { setErr(error.message); return }
    loadMine(); loadDayTotal()
  }

  async function downloadMine() {
    setDlBusy(true); setErr('')
    try {
      const report = await fetchReport(dlMonth, dlMonth === todayStr().slice(0, 7)
        ? { userId: profile.id, asOf: todayStr(), shortUntil: shortUntil(DAILY_CUTOFF) }
        : { userId: profile.id })
      await downloadTimesheet(report, { userId: profile.id, personName: profile.name })
    } catch (e2) {
      setErr(`下載失敗：${e2.message}`)
    } finally {
      setDlBusy(false)
    }
  }

  const rangeLabel = { week: '本週', month: '本月', all: '最近 200 筆' }[range]
  const today = todayStr()

  return (
    <>
      {/* ---------- 回報 ---------- */}
      <div className="panel pad" style={{ marginBottom: 18 }}>
        <div className="eyebrow">下班前花一分鐘</div>
        <h3 className="h-sec">回報工時</h3>

        {err && <div className="alert alert-error">{err}</div>}
        {msg && <div className="alert alert-ok">{msg}</div>}

        <form onSubmit={submit}>
          <label className="field" style={{ maxWidth: 220 }}>
            <span>工作日期</span>
            <input className="input" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} />
          </label>

          {projects.length === 0 && (
            <div className="alert alert-info">目前沒有在線的專案，工作事項可以直接打字填寫。</div>
          )}

          {rows.map((r) => (
            <div className={`log-row${r.kind === 'leave' ? ' is-leave' : ''}`} key={r.key}>
              <div className="field f-project" style={{ marginBottom: 0 }}>
                <div className="seg" role="group" aria-label="類別">
                  <button type="button" aria-pressed={r.kind === 'work'} onClick={() => setRow(r.key, { kind: 'work' })}>工作</button>
                  <button type="button" className="leave" aria-pressed={r.kind === 'leave'} onClick={() => setRow(r.key, { kind: 'leave' })}>請假</button>
                </div>
                {r.kind === 'work' ? (
                  <ProjectPicker projects={projects} value={r} onChange={(v) => setRow(r.key, v)} />
                ) : (
                  <select className="select" aria-label="假別" value={r.leave_type} onChange={(e) => setRow(r.key, { leave_type: e.target.value })}>
                    <option value="">— 選擇假別 —</option>
                    {LEAVE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
              </div>

              <label className="field" style={{ marginBottom: 0 }}>
                <span>時數</span>
                <input
                  className="input mono" type="number" min="0.5" max="24" step="0.5" inputMode="decimal"
                  value={r.hours} onChange={(e) => setRow(r.key, { hours: e.target.value })} placeholder="8"
                />
                <div className="quick only-sm">
                  {[2, 4, 8].map((h) => (
                    <button type="button" key={h} onClick={() => setRow(r.key, { hours: String(h) })}>{h}h</button>
                  ))}
                </div>
              </label>

              <label className="field f-content" style={{ marginBottom: 0 }}>
                <span>{r.kind === 'leave' ? '備註（選填）' : '工作內容'}</span>
                <textarea
                  className="textarea" value={r.content} rows={1}
                  onChange={(e) => setRow(r.key, { content: e.target.value })}
                  placeholder={r.kind === 'leave' ? '例：下午看診' : '例：MR-J4 伺服參數調校、QD75 定位測試'}
                />
              </label>

              <div className="field" style={{ marginBottom: 0 }}>
                <span>&nbsp;</span>
                <button type="button" className="x" title="刪除這列"
                        onClick={() => setRows((p) => (p.length === 1 ? [blank()] : p.filter((x) => x.key !== r.key)))}>✕</button>
              </div>
            </div>
          ))}

          {/* 當天合計：一眼看出還差幾小時 */}
          <div className={`day-sum ${offDay ? 'off' : dayTotal >= DAILY_MIN_HOURS ? 'ok' : 'short'}`}>
            <span>
              {prettyDate(date)}
              {dayExisting > 0 && <> 已填 <b className="mono">{hrs(dayExisting)}</b> ＋ 本次 <b className="mono">{hrs(adding)}</b></>}
              {' '}合計 <b className="mono">{hrs(dayTotal)}</b>{!offDay && <> / {DAILY_MIN_HOURS} 小時</>}
            </span>
            <span className="tag">
              {offDay
                ? (holidayName ? `${holidayName}，不需填滿` : '週末，不需填滿')
                : dayTotal >= DAILY_MIN_HOURS ? '已填滿 ✓' : `還差 ${hrs(DAILY_MIN_HOURS - dayTotal)} 小時`}
            </span>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-quiet shrink" onClick={() => setRows((p) => [...p, blank()])}>＋ 工作</button>
            <button type="button" className="btn btn-quiet shrink" onClick={() => setRows((p) => [...p, blank('leave')])}>＋ 請假</button>
            <div style={{ flex: 1 }} />
            <button className="btn btn-main shrink" disabled={saving}>{saving ? '送出中…' : '送出回報'}</button>
          </div>
        </form>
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
            {byDay.map(([day, list]) => {
              const dt = list.reduce((s, r) => s + Number(r.hours), 0)
              const short = !isOffDay(day, holidays) && day <= shortUntil(DAILY_CUTOFF) && dt < DAILY_MIN_HOURS
              return (
                <div key={day}>
                  <div className="mine-day">
                    <span>
                      {prettyDate(day)}
                      {short && <span className="pill pill-over" style={{ marginLeft: 8 }}>未滿 {DAILY_MIN_HOURS} 小時</span>}
                    </span>
                    <span className="mono">{hrs(dt)} h</span>
                  </div>
                  {list.map((r) => (
                    <div className="mine-item" key={r.id}>
                      <div className="g">
                        <div className="t">
                          {r.entry_type === 'leave'
                            ? <><span className="pill pill-leave">請假</span>　{r.leave_type}</>
                            : r.projects
                              ? <>{r.projects.code && <span className="code-cell">{r.projects.code}</span>}{r.projects.code ? '　' : ''}{r.projects.name}{r.projects.kind === 'assist' && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}</>
                              : <><span className="pill pill-free">自填</span>　{r.task_text}</>}
                        </div>
                        {r.content && <div className="c">{r.content}</div>}
                      </div>
                      <div className="h">{hrs(r.hours)} h</div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-quiet btn-sm" onClick={() => {
                          setEditErr('')
                          setEditing({ ...r, kind: r.entry_type === 'leave' ? 'leave' : 'work', project_id: r.project_id || '', task_text: r.task_text || '', leave_type: r.leave_type || '', content: r.content || '' })
                        }}>修改</button>
                        <button className="btn btn-danger btn-sm" onClick={() => removeLog(r)}>刪除</button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        )}

        {/* 下載自己的工時表 */}
        <div className="dl-row">
          <span className="muted">我的工時表（公司格式）</span>
          <select className="select" value={dlMonth} onChange={(e) => setDlMonth(e.target.value)} aria-label="月份">
            {months.map((m) => <option key={m} value={m}>{m.replace('-', ' 年 ')} 月</option>)}
          </select>
          <button className="btn btn-quiet btn-sm" onClick={downloadMine} disabled={dlBusy}>
            {dlBusy ? '產生中…' : '下載 xlsx'}
          </button>
        </div>
      </div>

      {/* ---------- 修改視窗 ---------- */}
      {editing && (
        <div className="auth-wrap" style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(10,14,18,.6)' }}
             onClick={() => setEditing(null)}>
          <div className="auth-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <h3 className="h-sec">修改紀錄</h3>
            {editErr && <div className="alert alert-error">{editErr}</div>}

            <div className="seg" role="group" aria-label="類別" style={{ marginBottom: 12 }}>
              <button type="button" aria-pressed={editing.kind === 'work'} onClick={() => setEditing({ ...editing, kind: 'work' })}>工作</button>
              <button type="button" className="leave" aria-pressed={editing.kind === 'leave'} onClick={() => setEditing({ ...editing, kind: 'leave' })}>請假</button>
            </div>

            <div className="row">
              <label className="field" style={{ flex: 2 }}>
                <span>日期</span>
                <input className="input" type="date" value={editing.work_date} max={today}
                       onChange={(e) => setEditing({ ...editing, work_date: e.target.value })} />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>時數</span>
                <input className="input mono" type="number" min="0.5" max="24" step="0.5" value={editing.hours}
                       onChange={(e) => setEditing({ ...editing, hours: e.target.value })} />
              </label>
            </div>

            {editing.kind === 'work' ? (
              <div className="field">
                <span>工作事項／案號</span>
                <ProjectPicker
                  projects={editing.project_id && editing.projects && !projects.some((p) => p.id === editing.project_id)
                    ? [...projects, { id: editing.project_id, ...editing.projects, status: 'done' }]
                    : projects}
                  value={editing} onChange={(v) => setEditing({ ...editing, ...v })} />
              </div>
            ) : (
              <label className="field">
                <span>假別</span>
                <select className="select" value={editing.leave_type}
                        onChange={(e) => setEditing({ ...editing, leave_type: e.target.value })}>
                  <option value="">— 選擇假別 —</option>
                  {LEAVE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
            )}

            <label className="field">
              <span>{editing.kind === 'leave' ? '備註（選填）' : '工作內容'}</span>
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
