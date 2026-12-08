import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { hrs, pct, pctLevel, daysLeft, downloadCsv, projectEfficiency, effLevel } from '../lib/utils.js'
import { PROJECT_STATUS as STATUS } from '../lib/constants.js'
import StatusControl, { canEditStatus } from '../components/StatusControl.jsx'

export default function ProjectsPage({ onOpen, profile }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('active')
  const [owner, setOwner] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('due')
  const [showFilters, setShowFilters] = useState(false)

  async function load(spinner = true) {
    {
      if (spinner) setLoading(true)
      const [{ data: projects }, { data: prog }] = await Promise.all([
        supabase.from('projects').select('*, owner:owner_id(id, name)').order('code'),
        supabase.from('project_progress').select('*')
      ])
      const map = new Map((prog || []).map((p) => [p.project_id, p]))
      setRows((projects || []).map((p) => ({ ...p, ...(map.get(p.id) || { used_hours: 0, people_count: 0, log_count: 0 }) })))
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  const canStatus = canEditStatus(profile)

  const owners = useMemo(() => {
    const m = new Map()
    rows.forEach((r) => { if (r.owner) m.set(r.owner.id, r.owner.name) })
    return Array.from(m.entries())
  }, [rows])

  const shown = useMemo(() => {
    let list = rows
    if (status !== 'all') list = list.filter((r) => r.status === status)
    if (owner) list = list.filter((r) => r.owner?.id === owner)
    if (q.trim()) {
      const k = q.trim().toLowerCase()
      list = list.filter((r) =>
        [r.code, r.name, r.customer, r.machine_model].filter(Boolean).join(' ').toLowerCase().includes(k))
    }
    const withPct = list.map((r) => {
      const e = r.status === 'done' ? projectEfficiency(r) : null
      return r.kind === 'assist'
        ? { ...r, p: null, d: null, e }
        : { ...r, p: pct(r.used_hours, r.estimated_hours), d: r.status === 'done' ? null : daysLeft(r.due_date), e }
    })
    const s = {
      due: (a, b) => (a.d ?? 99999) - (b.d ?? 99999),
      pct: (a, b) => (b.p ?? -1) - (a.p ?? -1),
      code: (a, b) => String(a.code || '\uffff').localeCompare(String(b.code || '\uffff')),
      hours: (a, b) => Number(b.used_hours) - Number(a.used_hours),
      eff: (a, b) => (b.e?.eff ?? -1) - (a.e?.eff ?? -1)
    }[sort]
    return withPct.sort(s)
  }, [rows, status, owner, q, sort])

  const sum = useMemo(() => ({
    count: shown.length,
    est: shown.reduce((s, r) => s + Number(r.estimated_hours || 0), 0),
    used: shown.reduce((s, r) => s + Number(r.used_hours || 0), 0),
    over: shown.filter((r) => r.p != null && r.p > 100).length,
    late: shown.filter((r) => r.d != null && r.d < 0 && r.status === 'active').length
  }), [shown])

  // 結案專案的整體效率
  const doneSum = useMemo(() => {
    const done = shown.filter((r) => r.status === 'done' && r.kind !== 'assist')
    const withEff = done.filter((r) => r.e?.eff != null)
    const est = withEff.reduce((s, r) => s + Number(r.estimated_hours), 0)
    const used = withEff.reduce((s, r) => s + Number(r.used_hours), 0)
    const withDue = done.filter((r) => r.e?.late != null)
    return {
      count: done.length, effCount: withEff.length, est, used,
      eff: used > 0 ? (est / used) * 100 : null,
      onTime: withDue.filter((r) => r.e.late <= 0).length, dueCount: withDue.length
    }
  }, [shown])

  // 非預設的篩選條件數量，給手機版的「篩選」鈕顯示
  const activeFilters = (status !== 'active' ? 1 : 0) + (owner ? 1 : 0) + (sort !== 'due' ? 1 : 0)

  function exportCsv() {
    const head = ['案號', '專案名稱', '型態', '負責人', '客戶', '機台型號', '預計時數', '累計工時', '進度%', '交期', '剩餘天數', '狀態', '結案日', '工時效率%', '交期差（天，負＝提前）']
    const body = shown.map((r) => [
      r.code ?? '', r.name, r.kind === 'assist' ? '協助幫忙' : '一般專案', r.owner?.name ?? '', r.customer ?? '', r.machine_model ?? '',
      hrs(r.estimated_hours), hrs(r.used_hours),
      r.p == null ? '' : r.p.toFixed(1), r.due_date ?? '', r.d ?? '', STATUS[r.status][0],
      r.closed_at ?? '', r.e?.eff == null ? '' : r.e.eff.toFixed(1), r.e?.late ?? ''
    ])
    downloadCsv(`專案進度_${new Date().toISOString().slice(0, 10)}.csv`, [head, ...body])
  }

  function lateText(r) {
    const l = r.e?.late
    if (l == null) return null
    if (l === 0) return <span className="pct normal">準時</span>
    return <span className={l < 0 ? 'pct normal' : 'pct over'}>{l < 0 ? `提前 ${-l} 天` : `延遲 ${l} 天`}</span>
  }

  function effBlock(r, size = 15) {
    const e = r.e
    const lvl = effLevel(e?.eff)
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>結案效率</span>
          <span className={`pct ${lvl}`} style={{ fontSize: size }}>{e?.eff == null ? '—' : `${e.eff.toFixed(0)}%`}</span>
          {e?.saved != null && Number(r.used_hours) > 0 && (
            <span className={e.saved >= 0 ? 'pct normal' : 'pct over'} style={{ fontSize: 12 }}>
              {e.saved >= 0 ? `省 ${hrs(e.saved)} h` : `超支 ${hrs(-e.saved)} h`}
            </span>
          )}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
          {e?.eff == null ? (Number(r.estimated_hours) > 0 ? '沒有工時紀錄' : '沒有設定預計時數') : `預計 ${hrs(r.estimated_hours)} h ÷ 實際 ${hrs(r.used_hours)} h`}
          {e?.days != null && `・工期 ${e.days} 天`}
        </div>
      </div>
    )
  }

  function dueText(r) {
    if (!r.due_date) return null
    const cls = r.d < 0 ? 'pct over' : r.d <= 7 ? 'pct warn' : 'muted'
    return <span className={cls}>{r.d < 0 ? `逾期 ${-r.d} 天` : `剩 ${r.d} 天`}</span>
  }

  if (loading) return <div className="spinner" />

  const filterFields = (
    <div className="row">
      <label className="field" style={{ flex: 1, marginBottom: 0, minWidth: 130 }}>
        <span>狀態</span>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">在線</option>
          <option value="paused">暫停</option>
          <option value="done">結案</option>
          <option value="all">全部</option>
        </select>
      </label>
      <label className="field" style={{ flex: 1, marginBottom: 0, minWidth: 130 }}>
        <span>負責人</span>
        <select className="select" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">全部</option>
          {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label className="field" style={{ flex: 1, marginBottom: 0, minWidth: 130 }}>
        <span>排序</span>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="due">交期最近</option>
          <option value="pct">進度最高</option>
          <option value="hours">投入工時最多</option>
          <option value="code">案號</option>
          <option value="eff">結案效率最高</option>
        </select>
      </label>
    </div>
  )

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Projects</div>
          <h2 className="h-sec" style={{ fontSize: 20, marginBottom: 0 }}>專案列表</h2>
        </div>
        <button className="btn btn-quiet btn-sm hide-sm" onClick={exportCsv} disabled={!shown.length}>匯出 CSV</button>
      </div>

      {/* 手機：一條摘要；桌機：五張卡 */}
      <div className="kpi-strip">
        <div><b>{sum.count}</b><span>專案</span></div>
        <div><b>{hrs(sum.used)}</b><span>已投入 h</span></div>
        <div><b className={sum.over ? 'alert' : ''}>{sum.over}</b><span>超支</span></div>
        <div><b className={sum.late ? 'alert' : ''}>{sum.late}</b><span>逾期</span></div>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="label">專案數</div><div className="value">{sum.count}</div></div>
        <div className="kpi"><div className="label">預計總時數</div><div className="value">{hrs(sum.est)}<small>h</small></div></div>
        <div className="kpi hi"><div className="label">累計已投入</div><div className="value">{hrs(sum.used)}<small>h</small></div></div>
        <div className="kpi"><div className="label">工時超支</div>
          <div className="value" style={{ color: sum.over ? 'var(--danger)' : undefined }}>{sum.over}</div></div>
        <div className="kpi"><div className="label">已逾交期</div>
          <div className="value" style={{ color: sum.late ? 'var(--danger)' : undefined }}>{sum.late}</div></div>
      </div>

      {/* 搜尋永遠看得到；其他條件在手機收起來 */}
      <div className="panel pad" style={{ marginBottom: 14 }}>
        <label className="field" style={{ marginBottom: 0 }}>
          <span>搜尋</span>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="案號、名稱、客戶、機台型號" />
        </label>

        <div className="only-sm" style={{ marginTop: 10 }}>
          <button className="filter-toggle" onClick={() => setShowFilters(!showFilters)}>
            <span>篩選與排序{activeFilters > 0 && <span className="n">{activeFilters}</span>}</span>
            <span>{showFilters ? '▲' : '▼'}</span>
          </button>
          {showFilters && <div style={{ marginTop: 12 }}>{filterFields}</div>}
        </div>

        <div className="hide-sm" style={{ marginTop: 12 }}>{filterFields}</div>
      </div>

      {doneSum.count > 0 && (
        <div className="panel pad eff-sum" style={{ marginBottom: 14 }}>
          <div>
            <span className="eyebrow">結案專案整體工時效率</span>
            <b className={`pct ${effLevel(doneSum.eff)}`}>{doneSum.eff == null ? '—' : `${doneSum.eff.toFixed(0)}%`}</b>
            <span className="muted">預計 {hrs(doneSum.est)} h ÷ 實際 {hrs(doneSum.used)} h（{doneSum.effCount} 案）</span>
          </div>
          <div>
            <span className="eyebrow">準時結案</span>
            <b>{doneSum.onTime}<small className="muted"> / {doneSum.dueCount}</small></b>
            <span className="muted">結案日 ≤ 交期</span>
          </div>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="panel"><div className="empty"><span className="big">📁</span>沒有符合條件的專案</div></div>
      ) : (
        <>
          {/* 手機：卡片 */}
          <div className="cards only-sm">
            {shown.map((r) => {
              const lvl = pctLevel(r.p)
              return (
                <article key={r.id} className="card tap" onClick={() => onOpen(r.id)}>
                  <div className="card-top">
                    <div style={{ minWidth: 0 }}>
                      {r.code && <div className="code-cell">{r.code}</div>}
                      <div className="card-title">{r.name}{r.kind === 'assist' && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}</div>
                      {(r.customer || r.machine_model) && (
                        <div className="card-sub">{[r.customer, r.machine_model].filter(Boolean).join('・')}</div>
                      )}
                    </div>
                    <StatusControl project={r} canEdit={canStatus} onChanged={() => load(false)} />
                  </div>

                  {r.kind === 'assist' ? (
                    <div className="assist-note" style={{ marginTop: 10 }}>協助幫忙・不設預計時數，只統計投入工時</div>
                  ) : r.status === 'done' ? (
                    <div style={{ marginTop: 10 }}>{effBlock(r)}</div>
                  ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
                    <div className={`bar ${lvl}`} style={{ flex: 1 }}>
                      <i style={{ width: `${Math.min(100, r.p ?? 0)}%` }} />
                    </div>
                    <span className={`pct ${lvl}`} style={{ fontSize: 15 }}>
                      {r.p == null ? '—' : `${r.p.toFixed(0)}%`}
                    </span>
                  </div>
                  )}

                  <div className="card-foot">
                    <span className="mono">
                      <strong>{hrs(r.used_hours)}</strong>
                      <span className="muted">{r.kind === 'assist' ? ' h' : ` / ${hrs(r.estimated_hours)} h`}</span>
                    </span>
                    <span className="muted">{r.owner?.name ?? '未指派'}</span>
                    {r.status === 'done'
                      ? r.closed_at && <span>結案 {r.closed_at.slice(5)}　{lateText(r)}</span>
                      : r.due_date && <span>{r.due_date.slice(5)}　{dueText(r)}</span>}
                  </div>
                </article>
              )
            })}
            <button className="btn btn-quiet" onClick={exportCsv}>匯出 CSV</button>
          </div>

          {/* 桌機：表格 */}
          <div className="panel hide-sm">
            <div className="table-scroll">
              <table className="grid">
                <thead>
                  <tr>
                    <th>案號 / 專案名稱</th>
                    <th>負責人</th>
                    <th style={{ minWidth: 190 }}>進度（工時）</th>
                    <th className="num">累計 / 預計</th>
                    <th className="num">交期</th>
                    <th>狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const lvl = pctLevel(r.p)
                    return (
                      <tr key={r.id} className="clickable" onClick={() => onOpen(r.id)}>
                        <td>
                          {r.code && <div className="code-cell">{r.code}</div>}
                          <div style={{ fontWeight: 700 }}>{r.name}{r.kind === 'assist' && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}</div>
                          {(r.customer || r.machine_model) && (
                            <div className="muted">{[r.customer, r.machine_model].filter(Boolean).join('・')}</div>
                          )}
                        </td>
                        <td>{r.owner?.name ?? <span className="muted">未指派</span>}</td>
                        <td>
                          {r.kind === 'assist' ? <div className="assist-note">協助幫忙（不計進度）</div> : r.status === 'done' ? effBlock(r, 14) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                            <div className={`bar ${lvl}`} style={{ flex: 1 }}>
                              <i style={{ width: `${Math.min(100, r.p ?? 0)}%` }} />
                            </div>
                            <span className={`pct ${lvl}`} style={{ width: 54, textAlign: 'right' }}>
                              {r.p == null ? '—' : `${r.p.toFixed(0)}%`}
                            </span>
                          </div>
                          )}
                          <div className="muted" style={{ marginTop: 3 }}>
                            {r.people_count > 0 ? `${r.people_count} 人投入・${r.log_count} 筆紀錄` : '尚無紀錄'}
                          </div>
                        </td>
                        <td className="num">
                          <strong>{hrs(r.used_hours)}</strong>
                          <span className="muted">{r.kind === 'assist' ? ' h' : ` / ${hrs(r.estimated_hours)} h`}</span>
                        </td>
                        <td className="num">
                          {r.status === 'done' && r.closed_at
                            ? <><div>結案 {r.closed_at.slice(5)}</div><div>{lateText(r) || <span className="muted">{r.due_date ? '' : '無交期'}</span>}</div></>
                            : r.due_date
                              ? <><div>{r.due_date.slice(5)}</div><div>{dueText(r)}</div></>
                              : <span className="muted">—</span>}
                        </td>
                        <td><StatusControl project={r} canEdit={canStatus} onChanged={() => load(false)} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <p className="muted" style={{ marginTop: 12 }}>
        進度 ＝ 累計工時 ÷ 預計總時數。達 80% 轉琥珀色、超過 100% 轉紅色，代表工時已吃掉預算。點任一筆可看該案所有人的工作紀錄。
      </p>
    </>
  )
}
