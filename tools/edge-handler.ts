// ============================================================
// Edge Function 主程式：收到資料庫排程送來的資料 → 產生 xlsx → 用 Resend 寄出
// 需要的 Secrets（Edge Functions → Secrets）：
//   RESEND_API_KEY  Resend 後台建立的 API key（re_ 開頭）
//   REPORT_SECRET   執行 automation.sql 最後顯示的那串
//   REPORT_FROM     （選填）寄件人，例如「工時週報 <report@你的網域>」；沒填就用 Resend 測試寄件地址
// ============================================================

function toBase64(bytes) {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fmtH = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1))
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })

function monthTitle(report) {
  const [y, m] = report.month.split('-').map(Number)
  if (!report.as_of) return `${y} 年 ${m} 月（整月）`
  const [, am, ad] = report.as_of.split('-').map(Number)
  return `${y} 年 ${m} 月（統計至 ${am}/${ad}）`
}

function summaryHtml(report) {
  const rows = monthSummary(report).map((s) => `
    <tr>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5">${esc(s.name)}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right"><b>${fmtH(s.total)}</b></td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right;color:#666">${s.leave ? fmtH(s.leave) : '—'}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;color:${s.short.length ? '#c0392b' : '#1a7f4b'}">${s.short.length ? esc(s.short.join('、')) : '都有填滿'}</td>
    </tr>`).join('')
  return `
    <h3 style="margin:22px 0 8px;font-size:16px">${esc(monthTitle(report))}</h3>
    <table style="border-collapse:collapse;font-size:14px;min-width:420px">
      <thead><tr style="background:#f4f4f4">
        <th style="padding:6px 10px;text-align:left">姓名</th>
        <th style="padding:6px 10px;text-align:right">合計 (h)</th>
        <th style="padding:6px 10px;text-align:right">其中請假</th>
        <th style="padding:6px 10px;text-align:left">平日未滿 ${DAILY_MIN_HOURS} 小時</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="4" style="padding:8px 10px;color:#888">這個月沒有人員資料</td></tr>'}</tbody>
    </table>`
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: true, hint: '這個網址給資料庫排程用，請用 POST' })

  const secret = Deno.env.get('REPORT_SECRET')
  if (!secret) return json({ error: 'Edge Function 還沒設定 REPORT_SECRET' }, 500)
  if (req.headers.get('x-report-secret') !== secret) return json({ error: 'REPORT_SECRET 不一致（unauthorized）' }, 401)

  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!apiKey) return json({ error: 'Edge Function 還沒設定 RESEND_API_KEY' }, 500)

  let body
  try { body = await req.json() } catch { return json({ error: '資料格式錯誤' }, 400) }
  const to = (Array.isArray(body.to) ? body.to : []).filter(Boolean).slice(0, 10)
  const reports = Array.isArray(body.reports) ? body.reports : []
  if (!to.length) return json({ error: '沒有收件人' }, 400)
  if (!reports.length) return json({ error: '沒有報表資料' }, 400)

  const attachments = []
  for (const report of reports) {
    const wb = buildTimesheetWorkbook(ExcelJS, report)
    const buf = await wb.xlsx.writeBuffer()
    attachments.push({ filename: timesheetFilename(report), content: toBase64(new Uint8Array(buf)) })
  }

  const latest = reports[reports.length - 1]
  const subject = `${body.test ? '[測試] ' : ''}【工時週報】${monthTitle(latest)}`
  const html = `
    <div style="font-family:-apple-system,'Segoe UI','Microsoft JhengHei',sans-serif;color:#222;line-height:1.6">
      <p>各位好，附件是部門工時表（每人一張，公司格式），以下是摘要：</p>
      ${reports.slice().reverse().map(summaryHtml).join('')}
      <p style="margin-top:22px;color:#888;font-size:12px">此信由部門工作回報系統自動寄出${body.test ? '（管理員手動測試）' : '，每週五 18:30'}。</p>
    </div>`

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('REPORT_FROM') || '工時週報 <onboarding@resend.dev>',
      to,
      subject,
      html,
      attachments
    })
  })
  const text = await res.text()
  return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
})
