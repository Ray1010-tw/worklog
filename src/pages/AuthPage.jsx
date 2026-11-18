import { useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { toAuthEmail, validateId, AUTH_DOMAIN } from '../lib/account.js'

export default function AuthPage() {
  const [mode, setMode] = useState('login')
  const [form, setForm] = useState({ account: '', password: '', name: '', department: '' })
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: toAuthEmail(form.account),
          password: form.password
        })
        if (error) throw error
      } else {
        const idErr = validateId(form.account)
        if (idErr) throw new Error(idErr)
        if (!form.name.trim()) throw new Error('請填寫姓名')

        const { data, error } = await supabase.auth.signUp({
          email: toAuthEmail(form.account),
          password: form.password,
          options: {
            data: {
              username: form.account.trim(),
              name: form.name.trim(),
              department: form.department.trim()
            }
          }
        })
        if (error) throw error
        if (!data.session) { setMsg('註冊成功，請重新登入。'); setMode('login') }
      }
    } catch (e2) {
      setErr(translate(e2.message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-logo">
          <div className="mark">📋</div>
          <h1>部門工作回報系統</h1>
          <p>{mode === 'login' ? '請登入後回報工時' : '建立你的帳號'}</p>
        </div>

        {err && <div className="alert alert-error">{err}</div>}
        {msg && <div className="alert alert-ok">{msg}</div>}

        <form onSubmit={submit}>
          <label className="field">
            <span>帳號 *</span>
            <input
              className="input" value={form.account} onChange={set('account')} placeholder="FSE001" required
              autoCapitalize="none" autoCorrect="off" spellCheck="false" autoComplete="username"
            />
            {mode === 'register' && <small className="field-hint">3～20 個英文或數字，之後就用這組登入，不用打 Email。</small>}
          </label>

          {mode === 'register' && (
            <div className="row">
              <label className="field" style={{ flex: 1 }}>
                <span>姓名 *</span>
                <input className="input" value={form.name} onChange={set('name')} placeholder="謝昌叡" required />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>部門</span>
                <input className="input" value={form.department} onChange={set('department')} placeholder="工程一部" />
              </label>
            </div>
          )}

          <label className="field">
            <span>密碼 *</span>
            <input
              className="input" type="password" value={form.password} onChange={set('password')}
              placeholder="至少 6 碼" required minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </label>

          <button className="btn btn-main btn-block" disabled={busy}>
            {busy ? '處理中…' : mode === 'login' ? '登入' : '註冊'}
          </button>
        </form>

        <div className="auth-switch">
          {mode === 'login' ? '還沒有帳號？' : '已經有帳號了？'}
          <button onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); setMsg('') }}>
            {mode === 'login' ? ' 註冊一個' : ' 前往登入'}
          </button>
        </div>
      </div>
    </div>
  )
}

function translate(m = '') {
  if (/Invalid login credentials/i.test(m)) return '帳號或密碼錯誤'
  if (/User already registered/i.test(m)) return '這個帳號已經有人用了，換一個試試'
  if (/Password should be at least/i.test(m)) return '密碼長度不足（至少 6 碼）'
  if (/Email not confirmed/i.test(m)) return '這個帳號尚未啟用，請聯絡管理員'
  if (/email_address_invalid|Unable to validate email address|invalid format/i.test(m)) {
    return `Supabase 不接受目前的內部網域「${AUTH_DOMAIN}」。請到 src/lib/account.js 把 AUTH_DOMAIN 改成 example.com 後重新部署。`
  }
  return m
}
