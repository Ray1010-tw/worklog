import { useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { PROJECT_STATUS as STATUS } from '../lib/constants.js'

/** 能不能改專案狀態：管理員，或被勾選「專案狀態」權限的同仁 */
export const canEditStatus = (profile) => !!profile && (profile.role === 'admin' || (profile.is_active && profile.can_manage_status))

/**
 * 專案狀態：有權限顯示下拉選單（改完呼叫 onChanged），沒權限只顯示標籤
 */
export default function StatusControl({ project, canEdit, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [st, cls] = STATUS[project.status] || ['—', '']
  if (!canEdit) return <span className={`pill ${cls}`}>{st}</span>

  async function change(e) {
    const next = e.target.value
    if (next === project.status) return
    const label = project.code ? `${project.code} ${project.name}` : project.name
    if (!confirm(`把「${label}」改成「${STATUS[next][0]}」？`)) { e.target.value = project.status; return }
    setBusy(true)
    const { error } = await supabase.rpc('set_project_status', { p_project: project.id, p_status: next })
    setBusy(false)
    if (error) {
      alert(/Could not find the function/i.test(error.message)
        ? '資料庫還沒更新：請管理員先執行最新的 SQL。'
        : `修改失敗：${error.message}`)
      e.target.value = project.status
      return
    }
    onChanged?.(next)
  }

  return (
    <select className={`status-select ${cls}`} value={project.status} disabled={busy} aria-label="專案狀態"
            onClick={(e) => e.stopPropagation()} onChange={change}>
      {Object.entries(STATUS).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}
    </select>
  )
}
