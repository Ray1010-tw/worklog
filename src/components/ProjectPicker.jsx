import { useMemo, useRef, useState } from 'react'
import { projectLabel } from '../lib/utils.js'

/**
 * 工作事項輸入框：打字即時搜尋案號／名稱，點選帶入專案；
 * 找不到時直接把打的字當成「自填工作」送出。
 *
 * value:    { project_id, task_text }
 * onChange: ({ project_id, task_text }) => void
 */
export default function ProjectPicker({ projects, value, onChange, placeholder = '打案號或名稱搜尋，也可以直接輸入' }) {
  const [open, setOpen] = useState(false)
  const inputRef = useRef(null)
  const picked = value.project_id ? projects.find((p) => p.id === value.project_id) : null
  const text = picked ? projectLabel(picked) : value.task_text || ''

  const matches = useMemo(() => {
    const k = picked ? '' : (value.task_text || '').trim().toLowerCase()
    const list = k
      ? projects.filter((p) => `${p.code || ''} ${p.name}`.toLowerCase().includes(k))
      : projects
    return list.slice(0, 50)
  }, [projects, value.task_text, picked])

  function type(v) {
    onChange({ project_id: '', task_text: v })
    setOpen(true)
  }

  function pick(p) {
    onChange({ project_id: p.id, task_text: '' })
    setOpen(false)
    inputRef.current?.blur()
  }

  // 離開輸入框時：打的字剛好等於某個案號（只有一個）或完整名稱，就自動帶入
  function blur() {
    setTimeout(() => setOpen(false), 120)
    if (picked) return
    const k = (value.task_text || '').trim().toLowerCase()
    if (!k) return
    const exact = projects.filter((p) => (p.code || '').toLowerCase() === k || p.name.toLowerCase() === k || projectLabel(p).toLowerCase() === k)
    if (exact.length === 1) onChange({ project_id: exact[0].id, task_text: '' })
  }

  const free = !picked && (value.task_text || '').trim()

  return (
    <div className="picker">
      <div className="picker-box">
        <input
          ref={inputRef}
          className={`input${picked ? ' picked' : ''}`}
          value={text}
          placeholder={placeholder}
          aria-label="工作事項"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onBlur={blur}
          onChange={(e) => type(e.target.value)}
        />
        {(picked || value.task_text) && (
          <button type="button" className="picker-clear" aria-label="清除"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => { onChange({ project_id: '', task_text: '' }); inputRef.current?.focus() }}>✕</button>
        )}
      </div>

      {open && (matches.length > 0 || free) && (
        <ul className="picker-list" onPointerDown={(e) => e.preventDefault()}>
          {matches.map((p) => (
            <li key={p.id} onClick={() => pick(p)} className={p.id === value.project_id ? 'on' : ''}>
              {p.code && <span className="code-cell">{p.code}</span>}
              <span className="nm">{p.name}</span>
              {p.kind === 'assist' && <span className="pill pill-assist">協助</span>}
              {p.status === 'paused' && <span className="muted">暫停中</span>}
            </li>
          ))}
          {free && (
            <li className="free" onClick={() => { setOpen(false); inputRef.current?.blur() }}>
              直接使用「{free}」（不屬於任何專案）
            </li>
          )}
        </ul>
      )}

      {free && !open && <small className="field-hint">自填工作：不計入專案進度，工時表上會自成一列。</small>}
    </div>
  )
}
