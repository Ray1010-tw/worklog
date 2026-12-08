import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { fetchAll } from '../lib/reportData.js'
import { hrs, pct, pctLevel, daysLeft, prettyDate, downloadCsv, projectEfficiency, effLevel } from '../lib/utils.js'
import { PROJECT_STATUS as STATUS } from '../lib/constants.js'
import StatusControl, { canEditStatus } from '../components/StatusControl.jsx'

export default function ProjectDetail({ projectId, profile, onBack }) {
  const [project, setProject] = useState(null)
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [who, setWho] = useState('')

  useEffect(() => {
    (async () => {
      setLoading(true)
      const [{ data: p }, l] = await Promise.all([
        supabase.from('projects').select('*, owner:owner_id(name)').eq('id', projectId).maybeSingle(),
        fetchAll(() => supabase.from('work_logs')
          .select('*, profiles(id, name, department)')
          .eq('project_id', projectId)
          .order('work_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id'))
      ])
      setProject(p)
      setLogs(l || [])
      setLoading(false)
    })()
  }, [projectId])

  const used = useMemo(() => logs.reduce((s, r) => s + Number(r.hours), 0), [logs])
  const assist = project?.kind === 'assist'
  const p = project && !assist ? pct(used, project.estimated_hours) : null
  const lvl = pctLevel(p)
  const done = project?.status === 'done'
  const d = project && !assist && !done ? daysLeft(project.due_date) : null
  const firstDate = logs.length ? logs.reduce((m, r) => (r.work_date < m ? r.work_date : m), logs[0].work_date) : null
  const eff = project && done && !assist ? projectEfficiency({ ...project, used_hours: used, first_work_date: firstDate }) : null

  // 每人投入
  const perPerson = useMemo(() => {
    const m = new Map()
    for (const r of logs) {
      const id = r.user_id
      if (!m.has(id)) m.set(id, { name: r.profiles?.name ?? '(未知)', dept: r.profiles?.department ?? '', hours: 0, count: 0 })
      const x = m.get(id)
      x.hours += Number(r.hours)
      x.count += 1
    }
    return Array.from(m.entries())
      .map(([id, v]) => ({ id, ...v, share: used > 0 ? (v.hours / used) * 100 : 0 }))
      .sort((a, b) => b.hours - a.hours)
  }, [logs, used])

  const shownLogs = useMemo(() => (who ? logs.filter((r) => r.user_id === who) : logs), [logs, who])

  function exportCsv() {
    const head = ['日期', '姓名', '部門', '時數', '工作內容']
    const body = shownLogs.map((r) => [r.work_date, r.profiles?.name ?? '', r.profiles?.department ?? '', hrs(r.hours), r.content])
    downloadCsv(`${project.code || project.name}_工作紀錄.csv`, [head, ...body])
  }

  if (loading) return <div className="spinner" />
  if (!project) return <div className="panel pad empty">找不到這個專案</div>

  const remaining = Number(project.estimated_hours) - used

  return (
    <>
      <button className="back-btn" onClick={onBack}>← 回專案列表</button>

      <div className="panel pad" style={{ marginBottom: 16 }}>
        <div className="detail-head">
          <div style={{ flex: 1, minWidth: 220 }}>
            {project.code && <div className="code-cell" style={{ fontSize: 15 }}>{project.code}</div>}
            <h2>{project.name}{assist && <span className="pill pill-assist" style={{ marginLeft: 8, verticalAlign: 'middle' }}>協助幫忙</span>}</h2>
          </div>
          <StatusControl project={project} canEdit={canEditStatus(profile)} onChanged={async () => {
            const { data } = await supabase.from('projects').select('*, owner:owner_id(name)').eq('id', projectId).maybeSingle()
            if (data) setProject(data)
          }} />
        </div>

        <div className="meta-grid">
          <div><span>負責人</span><strong>{project.owner?.name ?? '未指派'}</strong></div>
          <div><span>客戶</span><strong>{project.customer || '—'}</strong></div>
          <div><span>機台型號</span><strong>{project.machine_model || '—'}</strong></div>
          <div>
            <span>交期</span>
            <strong>
              {project.due_date ?? '—'}
              {d != null && (
                <span className={d < 0 ? 'pct over' : d <= 7 ? 'pct warn' : 'muted'} style={{ marginLeft: 6, fontSize: 13 }}>
                  {d < 0 ? `逾期 ${-d} 天` : `剩 ${d} 天`}
                </span>
              )}
            </strong>
          </div>
        </div>

        {project.note && <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>備註：{project.note}</p>}

        {assist ? (
          <p className="assist-note" style={{ marginTop: 16, marginBottom: 0 }}>協助幫忙專案：不設預計總時數與交期，只統計大家投入的工時。</p>
        ) : eff ? (
          <div className="eff-sum" style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
            <div>
              <span className="eyebrow">結案效率</span>
              <b className={`pct ${effLevel(eff.eff)}`}>{eff.eff == null ? '—' : `${eff.eff.toFixed(0)}%`}</b>
              <span className="muted">
                {eff.eff == null ? (Number(project.estimated_hours) > 0 ? '沒有工時紀錄' : '沒有設定預計時數')
                  : `預計 ${hrs(project.estimated_hours)} h ÷ 實際 ${hrs(used)} h，${eff.saved >= 0 ? `省 ${hrs(eff.saved)} h` : `超支 ${hrs(-eff.saved)} h`}`}
              </span>
            </div>
            <div>
              <span className="eyebrow">結案日</span>
              <b style={{ fontSize: 20 }}>{project.closed_at ?? '—'}</b>
              <span className={eff.late == null ? 'muted' : eff.late <= 0 ? 'pct normal' : 'pct over'} style={{ fontSize: 12.5 }}>
                {eff.late == null ? (project.due_date ? '' : '沒有交期') : eff.late === 0 ? '準時' : eff.late < 0 ? `比交期提前 ${-eff.late} 天` : `比交期延遲 ${eff.late} 天`}
              </span>
            </div>
            <div>
              <span className="eyebrow">實際工期</span>
              <b style={{ fontSize: 20 }}>{eff.days == null ? '—' : `${eff.days} 天`}</b>
              <span className="muted">{firstDate ? `${firstDate} 起` : ''}</span>
            </div>
          </div>
        ) : (
        <div style={{ marginTop: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span className="eyebrow">工時進度</span>
            <span className={`pct ${lvl}`} style={{ fontSize: 19 }}>{p == null ? '尚未設定預計時數' : `${p.toFixed(1)}%`}</span>
          </div>
          <div className={`bar bar-lg ${lvl}`}><i style={{ width: `${Math.min(100, p ?? 0)}%` }} /></div>
        </div>
        )}
      </div>

      <div className="kpis">
        {!assist && <div className="kpi"><div className="label">預計總時數</div><div className="value">{hrs(project.estimated_hours)}<small>h</small></div></div>}
        <div className="kpi hi"><div className="label">累計已投入</div><div className="value">{hrs(used)}<small>h</small></div></div>
        {!assist && <div className="kpi">
          <div className="label">{done ? (remaining >= 0 ? '省下工時' : '超支工時') : remaining >= 0 ? '剩餘可用' : '已超支'}</div>
          <div className="value" style={{ color: remaining < 0 ? 'var(--danger)' : undefined }}>
            {hrs(Math.abs(remaining))}<small>h</small>
          </div>
        </div>}
        <div className="kpi"><div className="label">投入人數</div><div className="value">{perPerson.length}</div></div>
        <div className="kpi"><div className="label">紀錄筆數</div><div className="value">{logs.length}</div></div>
      </div>

      <div className="split">
        {/* 每人投入 */}
        <div className="panel pad">
          <div className="eyebrow">人力分佈</div>
          <h3 className="h-sec">每人投入工時</h3>
          {perPerson.length === 0 ? <div className="empty">尚無紀錄</div> : (
            <div>
              {perPerson.map((x) => (
                <div
                  key={x.id}
                  style={{
                    padding: '10px 0', borderBottom: '1px solid var(--line)', cursor: 'pointer',
                    opacity: who && who !== x.id ? .45 : 1
                  }}
                  onClick={() => setWho(who === x.id ? '' : x.id)}
                  title="點一下只看這個人的紀錄"
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <strong>{x.name}</strong>
                    <span className="mono">{hrs(x.hours)} h</span>
                  </div>
                  <div className="bar" style={{ marginTop: 6 }}>
                    <i style={{ width: `${x.share}%`, background: 'var(--accent)' }} />
                  </div>
                  <div className="muted" style={{ marginTop: 3 }}>
                    {x.share.toFixed(0)}%・{x.count} 筆{x.dept ? `・${x.dept}` : ''}
                  </div>
                </div>
              ))}
              {who && (
                <button className="btn btn-quiet btn-sm" style={{ marginTop: 12 }} onClick={() => setWho('')}>
                  清除人員篩選
                </button>
              )}
            </div>
          )}
        </div>

        {/* 工作紀錄 */}
        <div className="panel pad">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <div>
              <div className="eyebrow">Work logs</div>
              <h3 className="h-sec" style={{ marginBottom: 0 }}>
                工作紀錄
                <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                  {who ? `${perPerson.find((x) => x.id === who)?.name} ・` : ''}{shownLogs.length} 筆
                </span>
              </h3>
            </div>
            <button className="btn btn-quiet btn-sm" onClick={exportCsv} disabled={!shownLogs.length}>匯出 CSV</button>
          </div>

          {shownLogs.length === 0 ? (
            <div className="empty"><span className="big">🗒️</span>還沒有人回報這個案子的工時</div>
          ) : (
            <>
              {/* 手機：一筆一列，不橫捲 */}
              <div className="only-sm">
                {shownLogs.map((r) => (
                  <div className="mine-item" key={r.id}>
                    <div className="g">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                          {prettyDate(r.work_date)}
                        </span>
                        <strong style={{ fontWeight: r.user_id === profile.id ? 900 : 700 }}>
                          {r.profiles?.name}
                        </strong>
                      </div>
                      <div className="c">{r.content}</div>
                    </div>
                    <div className="h">{hrs(r.hours)} h</div>
                  </div>
                ))}
              </div>

              {/* 桌機：表格 */}
              <div className="table-scroll hide-sm">
                <table className="grid">
                  <thead>
                    <tr>
                      <th style={{ whiteSpace: 'nowrap' }}>日期</th>
                      <th>姓名</th>
                      <th className="num">時數</th>
                      <th>工作內容</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownLogs.map((r) => (
                      <tr key={r.id}>
                        <td className="mono" style={{ whiteSpace: 'nowrap' }}>{prettyDate(r.work_date)}</td>
                        <td style={{ whiteSpace: 'nowrap', fontWeight: r.user_id === profile.id ? 700 : 400 }}>
                          {r.profiles?.name}
                        </td>
                        <td className="num">{hrs(r.hours)}</td>
                        <td className="wrap-cell">{r.content}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}
