import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { hrs, todayStr, prettyDate, isOffDay, shortUntil } from '../lib/utils.js'
import { WORK_TYPES, DAILY_MIN_HOURS, PROJECT_KINDS, DAILY_CUTOFF } from '../lib/constants.js'
import { fetchAll, fetchReport, downloadTimesheet, recentMonths, monthBounds } from '../lib/reportData.js'
import { monthSummary, withHolidays } from '../lib/timesheet.js'
import WeeklyReport from './WeeklyReport.jsx'
import ImportProjects from '../components/ImportProjects.jsx'

const TABS = [['projects', '專案管理'], ['people', '人員管理'], ['weekly', '管理週報'], ['reports', '工時報表'], ['settings', '系統設定']]

export default function AdminPage({ profile }) {
  const [tab, setTab] = useState('projects')
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, t]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      {tab === 'projects' && <ProjectsTab profile={profile} />}
      {tab === 'people' && <PeopleTab profile={profile} />}
      {tab === 'weekly' && <WeeklyReport />}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'settings' && <SettingsTab />}
    </>
  )
}

/** RPC 錯誤翻成人話 */
function rpcError(e) {
  if (!e) return ''
  if (e.code === 'PGRST202' || /Could not find the function/i.test(e.message)) {
    return '資料庫還沒有這個功能：請先到 Supabase 的 SQL Editor 執行 supabase/automation.sql。'
  }
  return e.message
}

/** 等 pg_net 拿到對方伺服器（LINE／Edge Function）的回應，最多等約 12 秒 */
async function waitHttpResult(id) {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    const { data, error } = await supabase.rpc('http_request_result', { p_id: id })
    if (error) return { error: rpcError(error) }
    if (data && data.done) return data
  }
  return { timeout: true }
}

/* ============================================================
   專案管理
   ============================================================ */
const emptyForm = {
  kind: 'project', code: '', name: '', estimated_hours: '', due_date: '', owner_id: '',
  customer: '', machine_model: '', status: 'active', work_type: '有效', note: '', closed_at: ''
}

function ProjectsTab({ profile }) {
  const [list, setList] = useState([])
  const [people, setPeople] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [editId, setEditId] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [showDone, setShowDone] = useState(false)

  async function load() {
    const [{ data: ps }, { data: pr }, { data: pe }] = await Promise.all([
      supabase.from('projects').select('*, owner:owner_id(name)').order('created_at', { ascending: false }),
      supabase.from('project_progress').select('*'),
      supabase.from('profiles').select('id, name').eq('is_active', true).order('name')
    ])
    const map = new Map((pr || []).map((x) => [x.project_id, x]))
    setList((ps || []).map((x) => ({ ...x, used_hours: map.get(x.id)?.used_hours ?? 0, log_count: map.get(x.id)?.log_count ?? 0 })))
    setPeople(pe || [])
  }
  useEffect(() => { load() }, [])

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const label = (p) => (p.code ? `${p.code} ${p.name}` : p.name)

  // 同案號已有幾個工作事項（提示用，不擋）
  const sameCode = useMemo(() => {
    const c = form.code.trim().toUpperCase()
    if (!c) return 0
    return list.filter((p) => p.id !== editId && (p.code || '').toUpperCase() === c).length
  }, [form.code, list, editId])

  async function submit(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      if (!form.name.trim()) throw new Error('請填工作事項名稱')
      const assist = form.kind === 'assist'
      const payload = {
        kind: form.kind,
        code: form.code.trim() || null,
        name: form.name.trim(),
        estimated_hours: assist ? 0 : Number(form.estimated_hours || 0),
        due_date: assist ? null : form.due_date || null,
        owner_id: form.owner_id || null,
        customer: form.customer.trim() || null,
        machine_model: form.machine_model.trim() || null,
        status: form.status,
        work_type: form.work_type,
        note: form.note.trim() || null,
        closed_at: form.status === 'done' ? form.closed_at || null : null
      }
      if (editId) {
        const { error } = await supabase.from('projects').update(payload).eq('id', editId)
        if (error) throw error
        setMsg(`「${label(payload)}」已更新 ✓`)
      } else {
        const { error } = await supabase.from('projects').insert({ ...payload, created_by: profile.id })
        if (error) throw error
        setMsg(`「${label(payload)}」已建立 ✓`)
      }
      setForm(emptyForm); setEditId(null); load()
      setTimeout(() => setMsg(''), 3500)
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setBusy(false)
    }
  }

  function startEdit(p) {
    setEditId(p.id)
    setForm({
      kind: p.kind || 'project', code: p.code ?? '', name: p.name, estimated_hours: String(p.estimated_hours ?? ''),
      due_date: p.due_date ?? '', owner_id: p.owner_id ?? '', customer: p.customer ?? '',
      machine_model: p.machine_model ?? '', status: p.status, work_type: p.work_type || '有效', note: p.note ?? '', closed_at: p.closed_at ?? ''
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function remove(p) {
    if (p.log_count > 0) {
      if (!confirm(`「${label(p)}」已經有 ${p.log_count} 筆工時紀錄，刪除會把那些紀錄一起刪掉。\n\n建議改成把狀態設為「結案」保留歷史。確定要刪除嗎？`)) return
    } else if (!confirm(`確定刪除「${label(p)}」？`)) return
    const { error } = await supabase.from('projects').delete().eq('id', p.id)
    if (error) { setErr(error.message); return }
    if (editId === p.id) { setEditId(null); setForm(emptyForm) }
    load()
  }

  async function quickStatus(p, status) {
    await supabase.from('projects').update({ status }).eq('id', p.id)
    load()
  }

  const shown = showDone ? list : list.filter((p) => p.status !== 'done')
  const statusSelect = (p, small) => (
    <select className="select" style={{ width: 'auto', padding: small ? '4px 7px' : '6px 8px', fontSize: 13 }}
            value={p.status} onChange={(e) => quickStatus(p, e.target.value)} aria-label="狀態">
      <option value="active">在線</option>
      <option value="paused">暫停</option>
      <option value="done">結案</option>
    </select>
  )

  return (
    <div className="split">
      <div className="panel pad">
        <div className="eyebrow">{editId ? '修改中' : '新增'}</div>
        <h3 className="h-sec">{editId ? `編輯 ${label(form)}` : '建立工作事項'}</h3>

        {err && <div className="alert alert-error">{err}</div>}
        {msg && <div className="alert alert-ok">{msg}</div>}

        <form onSubmit={submit}>
          <div className="field">
            <span>專案型態</span>
            <div className="seg" role="group" aria-label="專案型態">
              {Object.entries(PROJECT_KINDS).map(([k, t]) => (
                <button type="button" key={k} aria-pressed={form.kind === k} onClick={() => setForm({ ...form, kind: k })}>{t}</button>
              ))}
            </div>
            {form.kind === 'assist' && <small className="field-hint">協助幫忙：不用設定預計總時數和交期，只統計大家投入的工時。</small>}
          </div>
          <label className="field">
            <span>工程案號</span>
            <input className="input mono" value={form.code} onChange={set('code')} placeholder="FU26-0316（內部工作可留空）" />
            {sameCode > 0 && <small className="field-hint">這個案號底下已有 {sameCode} 個工作事項，可以再加。</small>}
          </label>
          <label className="field">
            <span>工作事項名稱 *</span>
            <input className="input" value={form.name} onChange={set('name')} placeholder="美國源杰 UL 文件製作" />
          </label>
          {form.kind !== 'assist' && <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>預計完成總時數</span>
              <input className="input mono" type="number" min="0" step="1" value={form.estimated_hours}
                     onChange={set('estimated_hours')} placeholder="320" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>交期</span>
              <input className="input" type="date" value={form.due_date} onChange={set('due_date')} />
            </label>
          </div>}
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>負責人</span>
              <select className="select" value={form.owner_id} onChange={set('owner_id')}>
                <option value="">未指派</option>
                {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>工時性質</span>
              <select className="select" value={form.work_type} onChange={set('work_type')}>
                {WORK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>客戶</span>
              <input className="input" value={form.customer} onChange={set('customer')} placeholder="源杰" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>機台型號</span>
              <input className="input" value={form.machine_model} onChange={set('machine_model')} placeholder="iRP-S" />
            </label>
          </div>
          <label className="field">
            <span>狀態</span>
            <select className="select" value={form.status} onChange={set('status')}>
              <option value="active">在線</option>
              <option value="paused">暫停</option>
              <option value="done">結案</option>
            </select>
          </label>
          {form.status === 'done' && (
            <label className="field">
              <span>結案日期</span>
              <input className="input" type="date" value={form.closed_at} onChange={set('closed_at')} />
              <small className="field-hint">留空會自動記成今天。用來計算結案效率與交期達成。</small>
            </label>
          )}
          <label className="field">
            <span>備註</span>
            <textarea className="textarea" value={form.note} onChange={set('note')} />
          </label>
          <p className="muted" style={{ marginTop: -4 }}>
            工時性質：有效＝執行工程（專案）工作；無效中有效＝會議等；無效＝非屬以上。會印在工時表的 D 欄。
          </p>

          <div className="row">
            {editId && (
              <button type="button" className="btn btn-quiet" onClick={() => { setEditId(null); setForm(emptyForm); setErr('') }}>取消編輯</button>
            )}
            <button className="btn btn-main" disabled={busy}>{busy ? '處理中…' : editId ? '儲存變更' : '建立'}</button>
          </div>
        </form>
      </div>

      <div className="panel pad">
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <div className="eyebrow">目前共 {shown.length} 項</div>
            <h3 className="h-sec" style={{ marginBottom: 0 }}>工作事項清單</h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={showDone} onChange={() => setShowDone(!showDone)} />
            顯示已結案
          </label>
            <ImportProjects profile={profile} people={people} onDone={(n) => {
              setMsg(`已建立 ${n} 個專案 ✓`); load(); window.scrollTo({ top: 0, behavior: 'smooth' })
              setTimeout(() => setMsg(''), 5000)
            }} />
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="empty"><span className="big">📁</span>還沒有建立任何工作事項</div>
        ) : (
          <>
            <div className="cards only-sm">
              {shown.map((p) => (
                <article className="card" key={p.id}>
                  <div className="card-top">
                    <div style={{ minWidth: 0 }}>
                      {p.code && <div className="code-cell">{p.code}</div>}
                      <div className="card-title">{p.name}{p.kind === 'assist' && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}</div>
                      <div className="card-sub">{[p.work_type, p.customer, p.machine_model].filter(Boolean).join('・')}</div>
                    </div>
                    {statusSelect(p)}
                  </div>
                  <div className="card-foot">
                    <span className="mono"><strong>{hrs(p.used_hours)}</strong><span className="muted">{p.kind === 'assist' ? ' h' : ` / ${hrs(p.estimated_hours)} h`}</span></span>
                    <span className="muted">{p.owner?.name ?? '未指派'}</span>
                    <span className="muted mono">{p.due_date ?? '無交期'}</span>
                  </div>
                  <div className="card-actions">
                    <button className="btn btn-quiet btn-sm" onClick={() => startEdit(p)}>編輯</button>
                    <button className="btn btn-danger btn-sm" onClick={() => remove(p)}>刪除</button>
                  </div>
                </article>
              ))}
            </div>

            <div className="table-scroll hide-sm">
              <table className="grid">
                <thead>
                  <tr>
                    <th>案號 / 工作事項</th><th>性質</th><th>負責人</th>
                    <th className="num">累計 / 預計</th><th className="num">交期</th><th>狀態</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.code && <div className="code-cell">{p.code}</div>}
                        <div style={{ fontWeight: 700 }}>{p.name}{p.kind === 'assist' && <span className="pill pill-assist" style={{ marginLeft: 6 }}>協助</span>}</div>
                        {(p.customer || p.machine_model) && <div className="muted">{[p.customer, p.machine_model].filter(Boolean).join('・')}</div>}
                      </td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>{p.work_type}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.owner?.name ?? <span className="muted">—</span>}</td>
                      <td className="num"><strong>{hrs(p.used_hours)}</strong><span className="muted">{p.kind === 'assist' ? '' : ` / ${hrs(p.estimated_hours)}`}</span></td>
                      <td className="num mono" style={{ whiteSpace: 'nowrap' }}>{p.due_date ?? '—'}</td>
                      <td>{statusSelect(p, true)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-quiet btn-sm" onClick={() => startEdit(p)}>編輯</button>{' '}
                        <button className="btn btn-danger btn-sm" onClick={() => remove(p)}>刪除</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="muted" style={{ marginTop: 12 }}>
          做完的請改成「結案」而不是刪除：刪除會連同所有工時紀錄一起消失，結案只是從清單收起來。
          同一個案號可以建多個工作事項（例如 FU26-0316 底下分「鍍膜測試」「UL 文件製作」），工時表上會各佔一列。
        </p>
      </div>
    </div>
  )
}

/* ============================================================
   人員管理（含下班提醒勾選）
   ============================================================ */
function PeopleTab({ profile }) {
  const [people, setPeople] = useState([])
  const [stats, setStats] = useState({})
  const [err, setErr] = useState('')

  async function load() {
    const { data, error } = await supabase.from('profiles').select('*').order('username')
    if (error) setErr(error.message)
    setPeople(data || [])

    const { from, to } = monthBounds(todayStr().slice(0, 7))
    try {
      const logs = await fetchAll(() => supabase.from('work_logs').select('user_id, hours, entry_type').gte('work_date', from).lte('work_date', to))
      const m = {}
      for (const l of logs) {
        const x = (m[l.user_id] ||= { work: 0, leave: 0 })
        x[l.entry_type === 'leave' ? 'leave' : 'work'] += Number(l.hours)
      }
      setStats(m)
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])

  async function update(p, patch) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', p.id)
    if (error) setErr(error.message)
    load()
  }

  const remindOn = people.filter((p) => p.is_active && p.remind).length
  const attachOn = people.filter((p) => p.is_active && p.report_attach !== false).length

  return (
    <div className="panel pad">
      <div className="eyebrow">註冊後自動出現在這裡</div>
      <h3 className="h-sec">人員 <span className="muted" style={{ fontWeight: 400 }}>{people.length} 人・{remindOn} 人列入下班提醒・{attachOn} 人附週報工時表</span></h3>
      {err && <div className="alert alert-error">{err}</div>}
      <p className="muted" style={{ marginTop: -6 }}>
        勾選「下班提醒」的人，平日 17:50 若當天還沒填滿 {DAILY_MIN_HOURS} 小時，名字會出現在 LINE 群組的提醒訊息裡。
        不需要提醒的人（例如外勤、主管）取消勾選即可。
        「週報附件」有勾的人，寄週報時才會附上他的個人工時表（總表仍列全部人）。
        「改專案狀態」有勾的人，可以在專案列表把專案改成在線／暫停／結案，其他專案資料仍只有管理員能改。
      </p>

      <div className="cards only-sm">
        {people.map((p) => (
          <article className="card" key={p.id}>
            <div className="card-top">
              <div>
                <div className="card-title">{p.name}{!p.is_active && <span className="muted">（停用）</span>}</div>
                <div className="card-sub mono">{p.username || '—'}</div>
              </div>
              <span className="mono" style={{ fontWeight: 600, textAlign: 'right' }}>
                {hrs(stats[p.id]?.work || 0)} h
                {stats[p.id]?.leave ? <div className="muted" style={{ fontWeight: 400 }}>請假 {hrs(stats[p.id].leave)} h</div> : null}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
              <label className="switch-row">
                <input type="checkbox" checked={p.remind} disabled={!p.is_active} onChange={() => update(p, { remind: !p.remind })} />
                <span>下班提醒</span>
              </label>
              <label className="switch-row">
                <input type="checkbox" checked={p.report_attach !== false} disabled={!p.is_active} onChange={() => update(p, { report_attach: p.report_attach === false })} />
                <span>週報附件</span>
              </label>
              <label className="switch-row">
                <input type="checkbox" checked={p.role === 'admin' || !!p.can_manage_status} disabled={!p.is_active || p.role === 'admin'}
                       onChange={() => update(p, { can_manage_status: !p.can_manage_status })} />
                <span>改專案狀態</span>
              </label>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="field" style={{ marginBottom: 0 }}>
                <span>部門</span>
                <input className="input" defaultValue={p.department || ''}
                       onBlur={(e) => e.target.value !== (p.department || '') && update(p, { department: e.target.value })} />
              </label>
              <label className="field" style={{ marginBottom: 0 }}>
                <span>權限</span>
                <select className="select" value={p.role} disabled={p.id === profile.id} onChange={(e) => update(p, { role: e.target.value })}>
                  <option value="user">一般同事</option>
                  <option value="admin">管理員</option>
                </select>
              </label>
            </div>
          </article>
        ))}
      </div>

      <div className="table-scroll hide-sm">
        <table className="grid">
          <thead>
            <tr>
              <th>姓名</th><th>登入帳號</th><th>部門</th>
              <th className="num">本月工作</th><th className="num">本月請假</th>
              <th>下班提醒</th><th>週報附件</th><th>改專案狀態</th><th>權限</th><th>狀態</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 700 }}>{p.name}</td>
                <td className="mono" style={{ fontSize: 13 }}>{p.username || '—'}</td>
                <td style={{ width: 140 }}>
                  <input className="input" style={{ padding: '5px 8px' }} defaultValue={p.department || ''}
                         onBlur={(e) => e.target.value !== (p.department || '') && update(p, { department: e.target.value })} />
                </td>
                <td className="num"><strong>{hrs(stats[p.id]?.work || 0)}</strong><span className="muted"> h</span></td>
                <td className="num">{stats[p.id]?.leave ? <>{hrs(stats[p.id].leave)}<span className="muted"> h</span></> : <span className="muted">—</span>}</td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={p.remind} disabled={!p.is_active} onChange={() => update(p, { remind: !p.remind })} />
                    {p.remind ? '提醒' : '不提醒'}
                  </label>
                </td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={p.report_attach !== false} disabled={!p.is_active}
                           onChange={() => update(p, { report_attach: p.report_attach === false })} />
                    {p.report_attach !== false ? '附上' : '不附'}
                  </label>
                </td>
                <td>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}
                         title={p.role === 'admin' ? '管理員本來就可以改' : ''}>
                    <input type="checkbox" checked={p.role === 'admin' || !!p.can_manage_status} disabled={!p.is_active || p.role === 'admin'}
                           onChange={() => update(p, { can_manage_status: !p.can_manage_status })} />
                    {p.role === 'admin' ? '管理員' : p.can_manage_status ? '可以' : '不行'}
                  </label>
                </td>
                <td style={{ width: 120 }}>
                  <select className="select" style={{ padding: '5px 8px' }} value={p.role} disabled={p.id === profile.id}
                          onChange={(e) => update(p, { role: e.target.value })}>
                    <option value="user">一般同事</option>
                    <option value="admin">管理員</option>
                  </select>
                </td>
                <td style={{ width: 90 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={p.is_active} disabled={p.id === profile.id}
                           onChange={() => update(p, { is_active: !p.is_active })} />
                    {p.is_active ? '啟用' : '停用'}
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ marginTop: 14 }}>
        同事忘記密碼時，到 Supabase 的 SQL Editor 執行：<br />
        <code>update auth.users set encrypted_password = crypt('新密碼', gen_salt('bf')) where email = '帳號小寫@fse.local';</code>
      </p>
    </div>
  )
}

/* ============================================================
   工時報表：下載部門工時表、立即寄送
   ============================================================ */
function ReportsTab() {
  const months = useMemo(() => recentMonths(12), [])
  const [month, setMonth] = useState(months[0])
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    (async () => {
      setLoading(true); setErr('')
      try {
        const isCurrent = month === todayStr().slice(0, 7)
        setReport(await fetchReport(month, isCurrent ? { asOf: todayStr(), shortUntil: shortUntil(DAILY_CUTOFF) } : {}))
      } catch (e) { setErr(e.message) }
      setLoading(false)
    })()
  }, [month])

  const summary = useMemo(() => (report ? monthSummary(report) : []), [report])
  const [who, setWho] = useState(null)

  async function download() {
    setBusy('dl'); setErr('')
    try { await downloadTimesheet(report) } catch (e) { setErr(`下載失敗：${e.message}`) }
    setBusy('')
  }

  async function sendNow() {
    setBusy('mail'); setErr(''); setMsg('')
    const { data, error } = await supabase.rpc('send_weekly_report', { p_test: true })
    if (error) { setErr(rpcError(error)); setBusy(''); return }
    if (!data?.sent) { setErr(`沒有寄出：${data?.reason}`); setBusy(''); return }
    setMsg(`已送出寄信請求（收件：${data.recipients}），等待寄信服務回應…`)
    const r = await waitHttpResult(data.request_id)
    if (r.error || !(r.timeout || (r.status_code >= 200 && r.status_code < 300))) setMsg('')
    if (r.error) setErr(r.error)
    else if (r.timeout) setMsg('寄信服務還在處理，請 1～2 分鐘後檢查信箱。沒收到的話到 Supabase → Edge Functions → weekly-report → Logs 查看。')
    else if (r.status_code >= 200 && r.status_code < 300) setMsg(`寄出成功 ✓ 請到 ${data.recipients} 收信。`)
    else setErr(`寄信失敗（HTTP ${r.status_code ?? '—'}）：${r.content || r.error_msg || '沒有回應內容'}`)
    setBusy('')
  }

  return (
    <div className="panel pad">
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div>
          <div className="eyebrow">公司格式・一人一個工作表</div>
          <h3 className="h-sec" style={{ marginBottom: 0 }}>工時報表</h3>
        </div>
        <div className="row" style={{ flex: '0 1 auto' }}>
          <select className="select shrink" style={{ width: 'auto' }} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="月份">
            {months.map((m) => <option key={m} value={m}>{m.replace('-', ' 年 ')} 月</option>)}
          </select>
          <button className="btn btn-main shrink" onClick={download} disabled={loading || !!busy || !report}>
            {busy === 'dl' ? '產生中…' : '下載部門工時表'}
          </button>
        </div>
      </div>

      {err && <div className="alert alert-error">{err}</div>}
      {msg && <div className="alert alert-ok">{msg}</div>}

      <p className="muted" style={{ marginTop: 0 }}>
        這裡下載的是一個檔：總表（每人合計與平日未滿 {DAILY_MIN_HOURS} 小時的日期）、每人一張公司格式工時表、全部的工作明細。
        日期欄依月份自動產生（1 號到月底），週末與假日灰底。
      </p>

      {loading ? <div className="spinner" /> : (
        <>
          <div className="cards only-sm">
            {summary.map((s) => (
              <article className="card tap" key={s.id} onClick={() => setWho(s.id)}>
                <div className="card-top">
                  <div className="card-title">{s.name}</div>
                  <span className="mono" style={{ fontWeight: 600 }}>{hrs(s.total)} h</span>
                </div>
                <div className="card-foot">
                  <span className="muted">請假 {hrs(s.leave)} h{s.holiday ? `・國定假日 ${hrs(s.holiday)} h` : ''}</span>
                  <span className={s.short.length ? 'pct over' : 'muted'}>{s.short.length ? `未滿 ${DAILY_MIN_HOURS}h：${s.short.join('、')}` : '平日都有填滿'}</span>
                </div>
              </article>
            ))}
          </div>
          <div className="table-scroll hide-sm">
            <table className="grid">
              <thead><tr><th>姓名</th><th className="num">合計</th><th className="num">其中請假</th><th className="num">其中國定假日</th><th>平日未滿 {DAILY_MIN_HOURS} 小時的日期</th></tr></thead>
              <tbody>
                {summary.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => setWho(s.id)} title="點一下看工作紀錄">
                    <td style={{ fontWeight: 700 }}>{s.name}</td>
                    <td className="num"><strong>{hrs(s.total)}</strong></td>
                    <td className="num">{s.leave ? hrs(s.leave) : <span className="muted">—</span>}</td>
                    <td className="num">{s.holiday ? hrs(s.holiday) : <span className="muted">—</span>}</td>
                    <td className={s.short.length ? 'pct over' : 'muted'} style={{ fontFamily: 'inherit' }}>
                      {s.short.length ? s.short.join('、') : '都有填滿'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!loading && summary.length > 0 && <p className="muted" style={{ marginTop: 8 }}>點人名可以看他這個月寫的每一筆工作紀錄。</p>}
      {who && report && <PersonLogs report={report} personId={who} onClose={() => setWho(null)} />}

      <div className="dl-row">
        <span className="muted">每週五 17:50 自動寄出（週五放假就提早到前一個工作天）：總表一個檔、每人各一個檔（本月累計至當天）；每月第一次寄出時會再附上個月的完整版。</span>
        <button className="btn btn-quiet btn-sm" onClick={sendNow} disabled={!!busy}>
          {busy === 'mail' ? '寄送中…' : '立即寄一份測試'}
        </button>
      </div>
    </div>
  )
}

/* 某個人某個月的工作紀錄（工時報表點人名時打開） */
function PersonLogs({ report, personId, onClose }) {
  const person = report.people.find((p) => p.id === personId)
  const today = todayStr()
  const lim = report.short_until !== undefined ? report.short_until : report.as_of
  const hol = useMemo(() => new Map((report.holidays || []).map((h) => [String(h.day).slice(0, 10), h.name])), [report])
  const logs = useMemo(() => withHolidays(report).logs.filter((l) => l.user_id === personId), [report, personId])
  const byDay = useMemo(() => {
    const m = new Map()
    for (const l of logs) {
      const d = String(l.work_date).slice(0, 10)
      if (!m.has(d)) m.set(d, [])
      m.get(d).push(l)
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [logs])
  const s = useMemo(() => monthSummary({ ...report, people: [person] })[0], [report, person])
  const [y, mo] = report.month.split('-').map(Number)

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', esc); document.body.style.overflow = '' }
  }, [onClose])

  return (
    <div className="modal-wrap" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="eyebrow">{y} 年 {mo} 月・{logs.filter((l) => l.entry_type !== 'holiday').length} 筆紀錄</div>
            <h3 className="h-sec" style={{ marginBottom: 0 }}>
              {person?.name}
              <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                合計 <strong className="mono" style={{ color: 'var(--accent)' }}>{hrs(s.total)}</strong> h
                {s.leave ? `・請假 ${hrs(s.leave)} h` : ''}{s.holiday ? `・國定假日 ${hrs(s.holiday)} h` : ''}
              </span>
            </h3>
          </div>
          <button className="btn btn-quiet btn-sm" onClick={onClose}>關閉</button>
        </div>

        {s.short.length > 0 && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>平日未滿 {DAILY_MIN_HOURS} 小時：{s.short.join('、')}</div>
        )}

        {byDay.length === 0 ? <div className="empty"><span className="big">🗒️</span>這個月還沒有紀錄</div> : (
          <div className="mine">
            {byDay.map(([day, list]) => {
              const dt = list.reduce((a, l) => a + Number(l.hours), 0)
              const short = !isOffDay(day, hol) && (!lim || day <= lim) && dt < DAILY_MIN_HOURS
              return (
                <div key={day}>
                  <div className="mine-day">
                    <span>
                      {prettyDate(day)}{hol.get(day) ? `　${hol.get(day)}` : ''}
                      {short && <span className="pill pill-over" style={{ marginLeft: 8 }}>未滿 {DAILY_MIN_HOURS} 小時</span>}
                    </span>
                    <span className="mono">{hrs(dt)} h</span>
                  </div>
                  {list.map((l, i) => (
                    <div className="mine-item" key={i}>
                      <div className="g">
                        <div className="t">
                          {l.entry_type === 'holiday'
                            ? <><span className="pill pill-free">國定假日</span>　{l.leave_type}</>
                            : l.entry_type === 'leave'
                            ? <><span className="pill pill-leave">請假</span>　{l.leave_type}</>
                            : l.project_id
                              ? <>{l.code && <span className="code-cell">{l.code}</span>}{l.code ? '　' : ''}{l.name}</>
                              : <><span className="pill pill-free">自填</span>　{l.task_text}</>}
                        </div>
                        {l.content && <div className="c">{l.content}</div>}
                      </div>
                      <div className="h">{hrs(l.hours)} h</div>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================
   系統設定：LINE 提醒、Email 週報、假日
   ============================================================ */
function SettingsTab() {
  const [s, setS] = useState(null)
  const [status, setStatus] = useState(null)
  const [statusErr, setStatusErr] = useState('')
  const [missingToday, setMissingToday] = useState(null)
  const [holidays, setHolidays] = useState([])
  const [newHol, setNewHol] = useState({ day: '', name: '' })
  const [lineToken, setLineToken] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')

  const defaultFn = `${import.meta.env.VITE_SUPABASE_URL || 'https://你的專案.supabase.co'}/functions/v1/weekly-report`

  async function load() {
    const [{ data: st, error }, { data: hs }] = await Promise.all([
      supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('holidays').select('*').order('day')
    ])
    if (error) setErr(error.message)
    setS(st ? {
      ...st,
      site_url: st.site_url || window.location.origin,
      report_function_url: st.report_function_url || defaultFn
    } : null)
    setHolidays(hs || [])

    const r = await supabase.rpc('automation_status')
    if (r.error) { setStatus(null); setStatusErr(rpcError(r.error)) } else { setStatus(r.data); setStatusErr('') }

    // 今天還沒填滿的人（預覽 17:50 會發出的名單）
    const today = todayStr()
    const [{ data: ppl }, { data: logs }] = await Promise.all([
      supabase.from('profiles').select('id, name, is_active, remind'),
      supabase.from('work_logs').select('user_id, hours').eq('work_date', today)
    ])
    const sum = {}
    for (const l of logs || []) sum[l.user_id] = (sum[l.user_id] || 0) + Number(l.hours)
    setMissingToday((ppl || []).filter((p) => p.is_active && p.remind && (sum[p.id] || 0) < DAILY_MIN_HOURS).map((p) => `${p.name}（已填 ${hrs(sum[p.id] || 0)}h，還差 ${hrs(DAILY_MIN_HOURS - (sum[p.id] || 0))}h）`))
  }
  useEffect(() => { load() }, []) // eslint-disable-line

  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  async function save() {
    setErr(''); setMsg(''); setBusy('save')
    const emails = (s.report_emails || '').split(/[,，;\s]+/).filter(Boolean)
    const bad = emails.find((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
    if (bad) { setErr(`這個信箱格式不對：${bad}`); setBusy(''); return false }
    if (s.line_group_id && !/^[CR][0-9a-f]{32}$/.test(s.line_group_id.trim())) {
      setErr('LINE 群組 ID 應該是 C 開頭、後面 32 個英數字（例如 C1234…）。請再確認一次。'); setBusy(''); return false
    }
    const { error } = await supabase.from('app_settings').update({
      site_url: (s.site_url || '').trim() || null,
      remind_enabled: !!s.remind_enabled,
      line_group_id: (s.line_group_id || '').trim() || null,
      report_enabled: !!s.report_enabled,
      report_emails: emails.join(', ') || null,
      report_function_url: (s.report_function_url || '').trim() || null,
      updated_at: new Date().toISOString()
    }).eq('id', 1)
    setBusy('')
    if (error) { setErr(error.message); return false }
    setMsg('設定已儲存 ✓')
    setTimeout(() => setMsg(''), 3000)
    return true
  }

  async function testLine() {
    setErr(''); setMsg(''); setBusy('line')
    if (!(await save())) return
    setBusy('line')
    const { data, error } = await supabase.rpc('send_daily_reminder', { p_test: true })
    if (error) { setErr(rpcError(error)); setBusy(''); return }
    if (!data?.sent) { setErr(`沒有送出：${data?.reason}`); setBusy(''); return }
    setMsg('已送出，等待 LINE 回應…')
    const r = await waitHttpResult(data.request_id)
    if (r.error || !(r.timeout || r.status_code === 200)) setMsg('')
    if (r.error) setErr(r.error)
    else if (r.timeout) setMsg('LINE 還沒回應，請看一下群組有沒有收到。')
    else if (r.status_code === 200) setMsg('LINE 群組應該已經收到測試訊息 ✓')
    else setErr(`LINE 回覆錯誤（HTTP ${r.status_code ?? '—'}）：${r.content || r.error_msg}。401＝Token 錯、400＝群組 ID 錯或 Bot 不在群組裡、429＝本月免費則數用完。`)
    setBusy('')
  }

  async function saveToken() {
    setErr(''); setMsg(''); setBusy('token')
    const { error } = await supabase.rpc('set_line_token', { p_token: lineToken })
    setBusy('')
    if (error) { setErr(rpcError(error)); return }
    setLineToken('')
    setMsg('LINE Token 已安全存進 Vault ✓')
    load()
  }

  async function addHoliday(e) {
    e.preventDefault()
    if (!newHol.day) return
    const { error } = await supabase.from('holidays').upsert({ day: newHol.day, name: newHol.name.trim() || '假日' })
    if (error) { setErr(error.message); return }
    setNewHol({ day: '', name: '' })
    load()
  }
  async function delHoliday(h) {
    const { error } = await supabase.from('holidays').delete().eq('day', h.day)
    if (error) { setErr(error.message); return }
    load()
  }

  if (!s) return err ? <div className="alert alert-error">{err}</div> : <div className="spinner" />

  const Check = ({ ok, children }) => <li className={ok ? 'ok' : 'todo'}><span>{ok ? '✓' : '○'}</span>{children}</li>
  const job = (name) => status?.jobs?.find((j) => j.name === name)
  const today = todayStr()

  return (
    <div className="settings">
      {err && <div className="alert alert-error">{err}</div>}
      {msg && <div className="alert alert-ok">{msg}</div>}

      {/* 自動化設定檢查 */}
      <div className="panel pad">
        <div className="eyebrow">自動化設定進度</div>
        <h3 className="h-sec">檢查清單</h3>
        {statusErr ? <div className="alert alert-info">{statusErr}</div> : status && (
          <ul className="checklist">
            <Check ok={status.pg_cron && status.pg_net}>排程擴充功能 pg_cron、pg_net 已啟用</Check>
            <Check ok={status.line_token}>LINE Channel access token 已存入 Vault</Check>
            <Check ok={status.report_secret}>週報密鑰已建立（Edge Function 的 REPORT_SECRET 要填同一串）</Check>
            <Check ok={!!job('worklog-daily-reminder')}>每日提醒排程：平日 17:50 {job('worklog-daily-reminder') && <span className="muted">（{job('worklog-daily-reminder').schedule} UTC）</span>}</Check>
            <Check ok={!!job('worklog-weekly-report')}>週報排程：每週最後一個工作天 17:50 {job('worklog-weekly-report') && <span className="muted">（{job('worklog-weekly-report').schedule} UTC）</span>}</Check>
          </ul>
        )}
      </div>

      {/* LINE 提醒 */}
      <div className="panel pad">
        <div className="eyebrow">平日 17:50</div>
        <h3 className="h-sec">LINE 群組下班提醒</h3>
        <label className="switch-row">
          <input type="checkbox" checked={!!s.remind_enabled} onChange={set('remind_enabled')} />
          <span>啟用每日提醒</span>
        </label>
        <label className="field">
          <span>LINE Channel access token {status?.line_token && <span className="pct normal">（已設定 ✓）</span>}</span>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input className="input mono" type="password" autoComplete="off" value={lineToken}
                   onChange={(e) => setLineToken(e.target.value)}
                   placeholder={status?.line_token ? '要換新的才需要再貼' : '貼上天才小助手的 Channel access token'} />
            <button type="button" className="btn btn-quiet shrink" onClick={saveToken} disabled={!lineToken.trim() || !!busy}>
              {busy === 'token' ? '存入中…' : '存入'}
            </button>
          </div>
          <small className="field-hint">LINE Developers → 你的 Channel → Messaging API → 最下面的 Channel access token。存進資料庫的加密保險箱，網頁上讀不回來。</small>
        </label>
        <label className="field">
          <span>LINE 群組 ID</span>
          <input className="input mono" value={s.line_group_id || ''} onChange={set('line_group_id')} placeholder="C 開頭的 33 碼" />
          <small className="field-hint">在群組裡對天才小助手傳「群組ID」取得（要先在 Apps Script 加上那段程式，見說明文件）。</small>
        </label>
        <label className="field">
          <span>系統網址（附在提醒訊息裡）</span>
          <input className="input" value={s.site_url || ''} onChange={set('site_url')} />
        </label>
        <div className="preview-box">
          <div className="muted">今天（{prettyDate(today)}）目前還沒填滿的人：</div>
          <div style={{ marginTop: 4 }}>
            {isOffDay(today, new Map(holidays.map((h) => [h.day, h.name])))
              ? <span className="muted">今天是週末／假日，不會發提醒。</span>
              : missingToday === null ? '…' : missingToday.length ? missingToday.join('、') : <span className="pct normal">大家都填滿了，17:50 不會發訊息</span>}
          </div>
        </div>
        <p className="muted">
          有人沒填滿時才會發；全部填滿就不發。LINE 推播到群組是「每位成員各算一則」，
          所以群組越小越省免費額度。
        </p>
        <div className="row">
          <button className="btn btn-quiet shrink" onClick={testLine} disabled={!!busy}>{busy === 'line' ? '發送中…' : '發一則測試訊息到群組'}</button>
        </div>
      </div>

      {/* Email 週報 */}
      <div className="panel pad">
        <div className="eyebrow">每週最後一個工作天 17:50</div>
        <h3 className="h-sec">Email 週報</h3>
        <label className="switch-row">
          <input type="checkbox" checked={!!s.report_enabled} onChange={set('report_enabled')} />
          <span>啟用每週自動寄送</span>
        </label>
        <label className="field">
          <span>收件信箱（多個用逗號分隔）</span>
          <input className="input" value={s.report_emails || ''} onChange={set('report_emails')} placeholder="you@gmail.com" />
          <small className="field-hint">用 Gmail（Apps Script）寄送，每天上限約 100 位收件人。</small>
        </label>
        <label className="field">
          <span>Edge Function 網址</span>
          <input className="input mono" value={s.report_function_url || ''} onChange={set('report_function_url')} />
        </label>
        <p className="muted">寄信測試請到「工時報表」分頁按「立即寄一份測試」。</p>
      </div>

      <div className="row">
        <div style={{ flex: 1 }} />
        <button className="btn btn-main shrink" onClick={save} disabled={!!busy}>{busy === 'save' ? '儲存中…' : '儲存設定'}</button>
      </div>

      {/* 假日 */}
      <div className="panel pad">
        <div className="eyebrow">國定假日、公司休假</div>
        <h3 className="h-sec">假日清單</h3>
        <p className="muted" style={{ marginTop: -6 }}>
          列在這裡的日子：不用填滿 {DAILY_MIN_HOURS} 小時、17:50 不發提醒、工時表上灰底。週報會自動列出假日名稱和 8 小時。週六日本來就自動排除，不用加。
        </p>
        <form className="row" onSubmit={addHoliday} style={{ marginBottom: 12 }}>
          <label className="field" style={{ marginBottom: 0, flex: 1, minWidth: 150 }}>
            <span>日期</span>
            <input className="input" type="date" value={newHol.day} onChange={(e) => setNewHol({ ...newHol, day: e.target.value })} />
          </label>
          <label className="field" style={{ marginBottom: 0, flex: 2, minWidth: 150 }}>
            <span>名稱</span>
            <input className="input" value={newHol.name} onChange={(e) => setNewHol({ ...newHol, name: e.target.value })} placeholder="行憲紀念日" />
          </label>
          <button className="btn btn-quiet shrink" disabled={!newHol.day}>加入</button>
        </form>
        {holidays.length === 0 ? <div className="muted">還沒有設定假日。</div> : (
          <div className="hol-list">
            {holidays.map((h) => (
              <div key={h.day} className={`hol${h.day < today ? ' past' : ''}`}>
                <span className="mono">{h.day}</span>
                <span className="grow">{prettyDate(h.day).replace(/^\d+\/\d+/, '')} {h.name}</span>
                <button className="btn btn-danger btn-sm" onClick={() => delHoliday(h)}>刪除</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
