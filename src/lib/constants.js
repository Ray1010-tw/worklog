// 系統共用的選項清單。要增減假別，改這裡就好（資料庫不限制假別名稱）。

/** 假別（常用的排前面） */
export const LEAVE_TYPES = [
  '特休', '事假', '病假', '補休', '公假',
  '喪假', '婚假', '產假', '陪產假', '生理假', '家庭照顧假', '公傷病假'
]

/** 工時性質（照公司工時表的定義） */
export const WORK_TYPES = ['有效', '無效', '無效中有效']

/** 請假一律算「無效中有效」 */
export const LEAVE_WORK_TYPE = '無效中有效'

/** 平日每天至少要填滿的時數 */
export const DAILY_MIN_HOURS = 8

/** 專案狀態：[顯示文字, 樣式] */
export const PROJECT_STATUS = {
  active: ['在線', 'pill-active'],
  paused: ['暫停', 'pill-paused'],
  done: ['結案', 'pill-done']
}

/** 專案型態：協助幫忙不設預計總時數與交期，只統計投入工時 */
export const PROJECT_KINDS = { project: '一般專案', assist: '協助幫忙' }

/** 每天幾點算「今天該填完了」（跟 LINE 提醒同一時間）；之前今天不標未滿 */
export const DAILY_CUTOFF = '17:50'
