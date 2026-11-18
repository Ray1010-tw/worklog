import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { hrs, todayStr } from '../lib/utils.js'

export default function AdminPage({ profile }) {
  const [tab, setTab] = useState('projects')
  return (
    <>
      <div className="tabs">
        <button className={tab === 'projects' ? 'active' : ''} onClick={() => setTab('projects')}>專案管理</button>
        <button className={tab === 'people' ? 'active' : ''} onClick={() => setTab('people')}>人員管理</button>
      </div>
      {tab === 'projects' && <ProjectsTab profile={profile} />}
      {tab === 'people' && <PeopleTab profile={profile} />}
    </>
  )
}

/* ============================================================
   專案管理
   ============================================================ */
const emptyForm = {
  code: '', name: '', estimated_hours: '', due_date: '',
  owner_id: '', customer: '', machine_model: '', status: 'active', note: ''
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

  async function submit(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      if (!form.code.trim()) throw new Error('請填工程案號')
      if (!form.name.trim()) throw new Error('請填專案名稱')

      const payload = {
        code: form.code.trim(),
        name: form.name.trim(),
        estimated_hours: Number(form.estimated_hours || 0),
        due_date: form.due_date || null,
        owner_id: form.owner_id || null,
        customer: form.customer.trim() || null,
        machine_model: form.machine_model.trim() || null,
        status: form.status,
        note: form.note.trim() || null
      }

      if (editId) {
        const { error } = await supabase.from('projects').update(payload).eq('id', editId)
        if (error) throw error
        setMsg(`「${payload.code}」已更新 ✓`)
      } else {
        const { error } = await supabase.from('projects').insert({ ...payload, created_by: profile.id })
        if (error) throw error
        setMsg(`「${payload.code}」已建立 ✓`)
      }
      setForm(emptyForm); setEditId(null); load()
      setTimeout(() => setMsg(''), 3500)
    } catch (e2) {
      setErr(/duplicate key|idx_projects_code/i.test(e2.message) ? '這個案號已經存在了' : e2.message)
    } finally {
      setBusy(false)
    }
  }

  function startEdit(p) {
    setEditId(p.id)
    setForm({
      code: p.code, name: p.name, estimated_hours: String(p.estimated_hours ?? ''),
      due_date: p.due_date ?? '', owner_id: p.owner_id ?? '', customer: p.customer ?? '',
      machine_model: p.machine_model ?? '', status: p.status, note: p.note ?? ''
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function remove(p) {
    if (p.log_count > 0) {
      if (!confirm(`「${p.code}」已經有 ${p.log_count} 筆工時紀錄，刪除專案會把那些紀錄一起刪掉。\n\n建議改成把狀態設為「結案」保留歷史。確定要刪除嗎？`)) return
    } else if (!confirm(`確定刪除「${p.code} ${p.name}」？`)) return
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

  return (
    <div className="split">
      <div className="panel pad">
        <div className="eyebrow">{editId ? '修改中' : '新增'}</div>
        <h3 className="h-sec">{editId ? `編輯 ${form.code}` : '建立工程案'}</h3>

        {err && <div className="alert alert-error">{err}</div>}
        {msg && <div className="alert alert-ok">{msg}</div>}

        <form onSubmit={submit}>
          <label className="field">
            <span>工程案號 *</span>
            <input className="input mono" value={form.code} onChange={set('code')} placeholder="FU26-0106" />
          </label>
          <label className="field">
            <span>專案名稱 *</span>
            <input className="input" value={form.name} onChange={set('name')} placeholder="SPUTTER 介面改版" />
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>預計完成總時數</span>
              <input className="input mono" type="number" min="0" step="1" value={form.estimated_hours}
                     onChange={set('estimated_hours')} placeholder="320" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>交期</span>
              <input className="input" type="date" value={form.due_date} onChange={set('due_date')} />
            </label>
          </div>
          <label className="field">
            <span>負責人</span>
            <select className="select" value={form.owner_id} onChange={set('owner_id')}>
              <option value="">未指派</option>
              {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>客戶</span>
              <input className="input" value={form.customer} onChange={set('customer')} placeholder="台積電" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>機台型號</span>
              <input className="input" value={form.machine_model} onChange={set('machine_model')} placeholder="iRP-S" />
            </label>
          </div>
          <label className="field">
            <span>狀態</span>
            <select className="select" value={form.status} onChange={set('status')}>
              <option value="active">在建</option>
              <option value="paused">暫停</option>
              <option value="done">結案</option>
            </select>
          </label>
          <label className="field">
            <span>備註</span>
            <textarea className="textarea" value={form.note} onChange={set('note')} />
          </label>

          <div className="row">
            {editId && (
              <button type="button" className="btn btn-quiet" onClick={() => { setEditId(null); setForm(emptyForm); setErr('') }}>
                取消編輯
              </button>
            )}
            <button className="btn btn-main" disabled={busy}>
              {busy ? '處理中…' : editId ? '儲存變更' : '建立專案'}
            </button>
          </div>
        </form>
      </div>

      <div className="panel pad">
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <div className="eyebrow">目前共 {shown.length} 案</div>
            <h3 className="h-sec" style={{ marginBottom: 0 }}>專案清單</h3>
          </div>
          <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={showDone} onChange={() => setShowDone(!showDone)} />
            顯示已結案
          </label>
        </div>

        {shown.length === 0 ? (
          <div className="empty"><span className="big">📁</span>還沒有建立任何工程案</div>
        ) : (
          <>
          {/* 手機：卡片 */}
          <div className="cards only-sm">
            {shown.map((p) => (
              <article className="card" key={p.id}>
                <div className="card-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="code-cell">{p.code}</div>
                    <div className="card-title">{p.name}</div>
                    {(p.customer || p.machine_model) && (
                      <div className="card-sub">{[p.customer, p.machine_model].filter(Boolean).join('・')}</div>
                    )}
                  </div>
                  <select className="select" style={{ width: 'auto', padding: '6px 8px', fontSize: 13 }}
                          value={p.status} onChange={(e) => quickStatus(p, e.target.value)}>
                    <option value="active">在建</option>
                    <option value="paused">暫停</option>
                    <option value="done">結案</option>
                  </select>
                </div>
                <div className="card-foot">
                  <span className="mono"><strong>{hrs(p.used_hours)}</strong><span className="muted"> / {hrs(p.estimated_hours)} h</span></span>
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

          {/* 桌機：表格 */}
          <div className="table-scroll hide-sm">
            <table className="grid">
              <thead>
                <tr>
                  <th>案號 / 名稱</th><th>負責人</th>
                  <th className="num">累計 / 預計</th><th className="num">交期</th><th>狀態</th><th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="code-cell">{p.code}</div>
                      <div style={{ fontWeight: 700 }}>{p.name}</div>
                      {(p.customer || p.machine_model) && (
                        <div className="muted">{[p.customer, p.machine_model].filter(Boolean).join('・')}</div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{p.owner?.name ?? <span className="muted">—</span>}</td>
                    <td className="num"><strong>{hrs(p.used_hours)}</strong><span className="muted"> / {hrs(p.estimated_hours)}</span></td>
                    <td className="num mono" style={{ whiteSpace: 'nowrap' }}>{p.due_date ?? '—'}</td>
                    <td>
                      <select className="select" style={{ padding: '4px 7px', fontSize: 13 }}
                              value={p.status} onChange={(e) => quickStatus(p, e.target.value)}>
                        <option value="active">在建</option>
                        <option value="paused">暫停</option>
                        <option value="done">結案</option>
                      </select>
                    </td>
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
          案子做完建議改成「結案」而不是刪除 —— 刪除會連同該案的所有工時紀錄一起消失，結案只是從主列表收起來，歷史工時都還在。
        </p>
      </div>
    </div>
  )
}

/* ============================================================
   人員管理
   ============================================================ */
function PeopleTab({ profile }) {
  const [people, setPeople] = useState([])
  const [stats, setStats] = useState({})
  const [err, setErr] = useState('')

  async function load() {
    const { data, error } = await supabase.from('profiles').select('*').order('created_at')
    if (error) setErr(error.message)
    setPeople(data || [])

    // 本月每人工時
    const first = `${todayStr().slice(0, 7)}-01`
    const { data: logs } = await supabase.from('work_logs').select('user_id, hours').gte('work_date', first)
    const m = {}
    for (const l of logs || []) m[l.user_id] = (m[l.user_id] || 0) + Number(l.hours)
    setStats(m)
  }
  useEffect(() => { load() }, [])

  async function update(p, patch) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', p.id)
    if (error) setErr(error.message)
    load()
  }

  return (
    <div className="panel pad">
      <div className="eyebrow">註冊後自動出現在這裡</div>
      <h3 className="h-sec">人員 <span className="muted" style={{ fontWeight: 400 }}>{people.length} 人</span></h3>
      {err && <div className="alert alert-error">{err}</div>}

      {/* 手機：卡片 */}
      <div className="cards only-sm">
        {people.map((p) => (
          <article className="card" key={p.id}>
            <div className="card-top">
              <div>
                <div className="card-title">{p.name}</div>
                <div className="card-sub mono">{p.username || '—'}</div>
              </div>
              <span className="mono" style={{ fontWeight: 600 }}>{hrs(stats[p.id] || 0)} h</span>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <label className="field" style={{ marginBottom: 0 }}>
                <span>部門</span>
                <input className="input" defaultValue={p.department || ''}
                       onBlur={(e) => e.target.value !== (p.department || '') && update(p, { department: e.target.value })} />
              </label>
              <label className="field" style={{ marginBottom: 0 }}>
                <span>權限</span>
                <select className="select" value={p.role} disabled={p.id === profile.id}
                        onChange={(e) => update(p, { role: e.target.value })}>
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
            <tr><th>姓名</th><th>登入帳號</th><th>部門</th><th className="num">本月工時</th><th>權限</th><th>狀態</th></tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 700 }}>{p.name}</td>
                <td className="mono" style={{ fontSize: 13 }}>{p.username || '—'}</td>
                <td style={{ width: 150 }}>
                  <input className="input" style={{ padding: '5px 8px' }} defaultValue={p.department || ''}
                         onBlur={(e) => e.target.value !== (p.department || '') && update(p, { department: e.target.value })} />
                </td>
                <td className="num"><strong>{hrs(stats[p.id] || 0)}</strong><span className="muted"> h</span></td>
                <td style={{ width: 130 }}>
                  <select className="select" style={{ padding: '5px 8px' }} value={p.role} disabled={p.id === profile.id}
                          onChange={(e) => update(p, { role: e.target.value })}>
                    <option value="user">一般同事</option>
                    <option value="admin">管理員</option>
                  </select>
                </td>
                <td style={{ width: 110 }}>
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
        <code>update auth.users set encrypted_password = crypt('新密碼', gen_salt('bf')) where email = '帳號@fse.local';</code>
      </p>
    </div>
  )
}
