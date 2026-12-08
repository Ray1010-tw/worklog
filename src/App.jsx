import { useEffect, useState, useCallback } from 'react'
import { supabase, isConfigured } from './lib/supabase.js'
import AuthPage from './pages/AuthPage.jsx'
import LogPage from './pages/LogPage.jsx'
import ProjectsPage from './pages/ProjectsPage.jsx'
import ProjectDetail from './pages/ProjectDetail.jsx'
import AdminPage from './pages/AdminPage.jsx'

export default function App() {
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [page, setPage] = useState('log')
  const [openProject, setOpenProject] = useState(null)   // 點進專案明細時的 project id

  const loadProfile = useCallback(async (userId) => {
    for (let i = 0; i < 5; i++) {
      const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
      if (data) { setProfile(data); return data }
      await new Promise((r) => setTimeout(r, 400))
    }
    setProfile(null)
    return null
  }, [])

  useEffect(() => {
    if (!isConfigured) { setLoading(false); return }
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      if (data.session) await loadProfile(data.session.user.id)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange(async (_e, s) => {
      setSession(s)
      if (s) await loadProfile(s.user.id)
      else { setProfile(null); setPage('log'); setOpenProject(null) }
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  function go(p) { setPage(p); setOpenProject(null); window.scrollTo({ top: 0 }) }

  if (!isConfigured) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <h2 style={{ marginTop: 0 }}>尚未設定 Supabase</h2>
          <p className="muted">
            請設定環境變數 <code>VITE_SUPABASE_URL</code> 與 <code>VITE_SUPABASE_ANON_KEY</code>
            （Supabase 主控台 → Project Settings → API），本機開發放在 <code>.env</code>，
            部署時填在 Cloudflare Pages 的 Environment variables。
          </p>
        </div>
      </div>
    )
  }

  if (loading) return <div className="spinner" />
  if (!session) return <AuthPage />

  if (!profile) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <h2 style={{ marginTop: 0 }}>帳號資料建立中…</h2>
          <p className="muted">
            若一直停在這裡，代表資料庫的 <code>handle_new_user</code> trigger 沒執行成功，
            請確認 <code>supabase/schema.sql</code> 已完整執行過。
          </p>
          <button className="btn btn-quiet btn-block" onClick={() => supabase.auth.signOut()}>登出</button>
        </div>
      </div>
    )
  }

  const isAdmin = profile.role === 'admin'

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="logo">
            <span className="logo-mark">⏱</span>
            <span>工作回報</span>
          </div>
          <nav className="nav">
            <button className={page === 'log' ? 'active' : ''} onClick={() => go('log')}>回報工時</button>
            <button className={page === 'projects' ? 'active' : ''} onClick={() => go('projects')}>專案列表</button>
            {isAdmin && <button className={page === 'admin' ? 'active' : ''} onClick={() => go('admin')}>管理後台</button>}
          </nav>
          <div className="topbar-user">
            <span className="avatar">{(profile.name || '?').slice(-1)}</span>
            <span className="uname">{profile.name}{isAdmin ? '（管理員）' : ''}</span>
            <button className="link-btn" onClick={() => supabase.auth.signOut()}>登出</button>
          </div>
        </div>
      </header>

      <main className="main">
        {page === 'log' && <LogPage profile={profile} />}
        {page === 'projects' && (
          openProject
            ? <ProjectDetail projectId={openProject} profile={profile} onBack={() => setOpenProject(null)} />
            : <ProjectsPage profile={profile} onOpen={(id) => { setOpenProject(id); window.scrollTo({ top: 0 }) }} />
        )}
        {page === 'admin' && isAdmin && <AdminPage profile={profile} />}
      </main>

      {/* 手機版底部分頁列：主要操作裝置是手機，分頁放在拇指構得到的地方 */}
      <nav className="tabbar">
        <button className={page === 'log' ? 'active' : ''} onClick={() => go('log')}>
          <span className="ic">⏱</span>回報工時
        </button>
        <button className={page === 'projects' ? 'active' : ''} onClick={() => go('projects')}>
          <span className="ic">📊</span>專案列表
        </button>
        {isAdmin && (
          <button className={page === 'admin' ? 'active' : ''} onClick={() => go('admin')}>
            <span className="ic">⚙</span>管理後台
          </button>
        )}
      </nav>
    </div>
  )
}
