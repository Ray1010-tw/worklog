// ============================================================
//  帳號設定
//  同事在畫面上只輸入「帳號」（例如 FSE001），
//  程式內部自動補成 FSE001@AUTH_DOMAIN 去跟 Supabase 對帳。
//  同事從頭到尾不會看到、也不用打 Email。
// ============================================================

/**
 * 內部使用的網域。同事看不到，只存在資料庫裡。
 * ⚠ 若註冊時出現「Email 格式不正確 / email_address_invalid」，
 *   把這一行改成 'example.com' 再重新部署即可。
 */
export const AUTH_DOMAIN = 'fse.local'

/** 帳號規則：英文、數字、底線、點、減號，3～20 個字 */
export const ID_PATTERN = /^[A-Za-z0-9._-]{3,20}$/

/** 使用者輸入 → Supabase 需要的 email。含 @ 時原樣使用（相容舊的 Email 帳號） */
export function toAuthEmail(input) {
  const v = String(input || '').trim().toLowerCase()
  if (!v) return ''
  return v.includes('@') ? v : `${v}@${AUTH_DOMAIN}`
}

/** 檢查註冊時的帳號，合法回傳 null，否則回傳錯誤訊息 */
export function validateId(id) {
  const v = String(id || '').trim()
  if (!v) return '請輸入帳號'
  if (v.includes('@')) return '帳號不用打 Email，直接取一個英文或數字的代號就好'
  if (!ID_PATTERN.test(v)) return '帳號請用 3～20 個英文、數字、底線或點（例如 FSE001）'
  return null
}
