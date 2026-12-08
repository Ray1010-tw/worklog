import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { hrs, addDays, weekRange, prettyDate, pct, pctLevel } from '../lib/utils.js'
import { fetchAll } from '../lib/reportData.js'

/* 管理週報：這一週大家做了什麼、各專案投入多少（後台頁面） */

const itemKey = (l) => (l.entry_type === 'leave' ? `leave|${l.leave_type}` : l.project_id || `free|${(l.task_text || '').trim()}`)

function ItemLabel({ item }) {
  if (item.kind === 'leave') return <><span className="pill pill-leave">請假</span>　{item.label}</>
  if (item.kind === 'free') return <><span className="pill pill-free">自填</span>　{item.label}</>
  return (
    <>
      {item.code && <span className="code-cell">{item.code}</span>}{item.code ? '　' : ''}{item.label}
      {item.assist && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}
    </>
  )
}

/** 一筆紀錄 → 歸到哪個「工作事項」 */
function toItem(l) {
  if (l.entry_type === 'leave') return { kind: 'leave', label: l.leave_type || '請假' }
  if (l.project_id) {
    return {
      kind: 'project', code: l.projects?.code || '', label: l.projects?.name || '', assist: l.projects?.kind === 'assist',
      project_id: l.project_id, estimated: Number(l.projects?.estimated_hours || 0)
    }
  }
  return { kind: 'free', label: (l.task_text || '').trim() || '（未命名）' }
}

export default function WeeklyReport() {
  const [from, setFrom] = useState(weekRange().from)       // 週一
  const to = addDays(from, 6)                                // 週日
  const [logs, setLogs] = useState([])
  const [people, setPeople] = useState([])
  const [progress, setProgress] = useState(new Map())
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [view, setView] = useState('people')
  const [open, setOpen] = useState(() => new Set())

  useEffect(() => {
    (async () => {
      setLoading(true); setErr('')
      try {
        const [l, { data: ppl, error: e1 }, { data: prog }] = await Promise.all([
          fetchAll(() => supabase.from('work_logs')
            .select('id, user_id, work_date, hours, entry_type, leave_type, project_id, task_text, content, created_at, projects(code, name, kind, estimated_hours)')
            .gte('work_date', from).lte('work_date', to)
            .order('work_date').order('created_at').order('id')),
          supabase.from('profiles').select('id, name, username, is_active').order('username'),
          supabase.from('project_progress').select('project_id, used_hours')
        ])
        if (e1) throw e1
        setLogs(l)
        setPeople(ppl || [])
        setProgress(new Map((prog || []).map((p) => [p.project_id, Number(p.used_hours)])))
      } catch (e) { setErr(e.message) }
      setLoading(false)
    })()
  }, [from, to])

  // ---- 依人整理 ----
  const byPerson = useMemo(() => {
    const shown = people.filter((p) => p.is_active || logs.some((l) => l.user_id === p.id))
    return shown.map((p) => {
      const mine = logs.filter((l) => l.user_id === p.id)
      const items = new Map()
      for (const l of mine) {
        const k = itemKey(l)
        if (!items.has(k)) items.set(k, { ...toItem(l), hours: 0, entries: [] })
        const it = items.get(k)
        it.hours += Number(l.hours)
        it.entries.push(l)
      }
      const list = [...items.values()].sort((a, b) => (a.kind === 'leave') - (b.kind === 'leave') || b.hours - a.hours)
      const total = mine.reduce((s, l) => s + Number(l.hours), 0)
      const leave = mine.filter((l) => l.entry_type === 'leave').reduce((s, l) => s + Number(l.hours), 0)
      return { person: p, items: list, total, leave, count: mine.length }
    })
  }, [people, logs])

  // ---- 依專案整理（不含請假） ----
  const byProject = useMemo(() => {
    const m = new Map()
    for (const l of logs) {
      if (l.entry_type === 'leave') continue
      const k = itemKey(l)
      if (!m.has(k)) m.set(k, { ...toItem(l), hours: 0, who: new Map(), entries: [] })
      const it = m.get(k)
      it.hours += Number(l.hours)
      it.entries.push(l)
      const name = people.find((p) => p.id === l.user_id)?.name || '（未知）'
      it.who.set(name, (it.who.get(name) || 0) + Number(l.hours))
    }
    return [...m.values()].sort((a, b) => b.hours - a.hours)
  }, [logs, people])

  const kpi = useMemo(() => {
    const sum = (f) => logs.filter(f).reduce((s, l) => s + Number(l.hours), 0)
    return {
      total: sum(() => true),
      project: sum((l) => l.entry_type !== 'leave' && l.project_id),
      free: sum((l) => l.entry_type !== 'leave' && !l.project_id),
      leave: sum((l) => l.entry_type === 'leave'),
      people: new Set(logs.map((l) => l.user_id)).size,
      projects: byProject.filter((x) => x.kind === 'project').length
    }
  }, [logs, byProject])

  const nameOf = (id) => people.find((p) => p.id === id)?.name || ''
  const toggle = (k) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })
  const thisWeek = weekRange().from
  const short = (d) => prettyDate(d).replace(/（.）$/, '')

  return (
    <div className="weekly">
      <div className="panel pad" style={{ marginBottom: 14 }}>
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <div className="eyebrow">管理週報</div>
            <h3 className="h-sec" style={{ marginBottom: 0 }}>{prettyDate(from)} ～ {prettyDate(to)}</h3>
          </div>
          <div className="row" style={{ flex: '0 1 auto', flexWrap: 'nowrap' }}>
            <button className="btn btn-quiet btn-sm" onClick={() => setFrom(addDays(from, -7))}>‹ 上週</button>
            <button className="btn btn-quiet btn-sm" onClick={() => setFrom(thisWeek)} disabled={from === thisWeek}>本週</button>
            <button className="btn btn-quiet btn-sm" onClick={() => setFrom(addDays(from, 7))} disabled={from >= thisWeek}>下週 ›</button>
          </div>
        </div>

        <div className="wk-kpis">
          <div><b>{hrs(kpi.total)}</b><span>總時數</span></div>
          <div><b>{hrs(kpi.project)}</b><span>專案工時</span></div>
          <div><b>{hrs(kpi.free)}</b><span>自填工作</span></div>
          <div><b>{hrs(kpi.leave)}</b><span>請假</span></div>
        </div>
        <p className="muted" style={{ margin: '10px 0 0' }}>
          {kpi.people} 人有填紀錄・投入 {kpi.projects} 個專案。跨月的週也會完整列出（例如週一是上個月）。
        </p>
      </div>

      {err && <div className="alert alert-error">{err}</div>}

      <div className="chips" style={{ marginBottom: 12 }}>
        <button aria-pressed={view === 'people'} onClick={() => setView('people')}>每人本週做了什麼</button>
        <button aria-pressed={view === 'projects'} onClick={() => setView('projects')}>各專案本週投入</button>
      </div>

      {loading ? <div className="spinner" /> : view === 'people' ? (
        <div className="wk-list">
          {byPerson.map(({ person, items, total, leave, count }) => (
            <div className="panel pad wk-card" key={person.id}>
              <div className="wk-head">
                <div>
                  <b>{person.name}</b>
                  <span className="muted">　{count} 筆{leave ? `・請假 ${hrs(leave)} h` : ''}</span>
                </div>
                <span className="mono wk-total">{hrs(total)} h</span>
              </div>
              {items.length === 0 ? <div className="muted">本週沒有紀錄</div> : items.map((it, i) => {
                const k = `${person.id}|${i}`
                return (
                  <div className="wk-item" key={k}>
                    <button className="wk-row" onClick={() => toggle(k)} aria-expanded={open.has(k)}>
                      <span className="wk-label"><ItemLabel item={it} /></span>
                      <span className="mono">{hrs(it.hours)} h</span>
                      <span className="wk-caret">{open.has(k) ? '▲' : '▼'}</span>
                    </button>
                    {it.kind !== 'leave' && !open.has(k) && (
                      <div className="wk-brief">{[...new Set(it.entries.map((e) => e.content).filter(Boolean))].join('；')}</div>
                    )}
                    {open.has(k) && (
                      <ul className="wk-entries">
                        {it.entries.map((e) => (
                          <li key={e.id}>
                            <span className="mono">{short(e.work_date)}</span>
                            <span className="grow">{e.content || <span className="muted">—</span>}</span>
                            <span className="mono">{hrs(e.hours)} h</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      ) : (
        <div className="wk-list">
          {byProject.length === 0 && <div className="panel"><div className="empty">本週還沒有工作紀錄</div></div>}
          {byProject.map((it, i) => {
            const k = `p|${i}`
            const used = it.project_id ? progress.get(it.project_id) : null
            const p = it.project_id && !it.assist ? pct(used, it.estimated) : null
            return (
              <div className="panel pad wk-card" key={k}>
                <div className="wk-head">
                  <div className="wk-label"><ItemLabel item={it} /></div>
                  <span className="mono wk-total">{hrs(it.hours)} h</span>
                </div>
                <div className="wk-who">
                  {[...it.who.entries()].sort((a, b) => b[1] - a[1]).map(([n, h]) => <span key={n}>{n} <b className="mono">{hrs(h)}</b></span>)}
                </div>
                {it.kind === 'project' && (
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                    {it.assist ? `協助幫忙・累計 ${hrs(used)} h`
                      : <>累計 {hrs(used)}{it.estimated > 0 ? ` / ${hrs(it.estimated)}` : ''} h　<span className={`pct ${pctLevel(p)}`}>{p == null ? '' : `${p.toFixed(0)}%`}</span></>}
                  </div>
                )}
                <button className="link-btn" style={{ marginTop: 6 }} onClick={() => toggle(k)}>{open.has(k) ? '收起明細' : `看明細（${it.entries.length} 筆）`}</button>
                {open.has(k) && (
                  <ul className="wk-entries">
                    {it.entries.map((e) => (
                      <li key={e.id}>
                        <span className="mono">{short(e.work_date)}</span>
                        <span className="wk-name">{nameOf(e.user_id)}</span>
                        <span className="grow">{e.content || <span className="muted">—</span>}</span>
                        <span className="mono">{hrs(e.hours)} h</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
