# ⏱ 部門工作回報管理系統

管理員建立工程案（案號／名稱／預計總時數），同事下班前回報當天在各案號花的工時與工作內容，系統自動算出每個案子的進度（累計工時 ÷ 預計總時數），點進去可以看到所有人的工作紀錄。

**技術架構**：React + Vite（前端）＋ Supabase（資料庫／帳號）＋ Cloudflare Pages（部署）
**費用**：全部走免費方案。以 30 人、每人每天 3 筆紀錄估算，一年約 3 MB，免費的 500 MB 用十年以上。

---

## 功能

| 角色 | 功能 |
|---|---|
| 管理員 | 建立／編輯工程案（案號、名稱、預計總時數、交期、負責人、客戶、機台型號、狀態）、人員權限管理、看每人本月工時 |
| 同事 | 用自訂帳號登入（不用打 Email）、一次回報多筆工時、查自己本週／本月紀錄、截止前隨時修改刪除 |
| 全部人 | 專案列表看進度與交期倒數、點進專案看所有人的工作紀錄、每人投入佔比、匯出 CSV |

**進度計算**：累計工時 ÷ 預計總時數。未達 80% 綠色、80～100% 琥珀色、超過 100% 紅色（代表工時已吃掉預算）。

---

## 第一次架設（約 20 分鐘，全程瀏覽器，電腦不用裝任何東西）

### 步驟 1・建立 Supabase 專案

1. <https://supabase.com> 註冊後建立新專案，Region 選 **Northeast Asia (Tokyo)**。
2. 左下角 **Project Settings → API**，記下兩個值：
   - **Project URL**（`https://xxxx.supabase.co`）
   - **Publishable key**（`sb_publishable_...` 開頭。這就是以前的 anon key，可以安全放在網頁裡）
   - ⚠ 下面那把 **Secret key** 絕對不要用在前端。

### 步驟 2・建立資料表

左側 **SQL Editor → New query**，把 `supabase/schema.sql` 整份貼上按 **Run**。看到 Success 就完成了，資料表、權限（RLS）、註冊自動建檔都會一次建好。這份 SQL 可以重複執行，不會刪資料。

### 步驟 3・關掉 Email 驗證

左側 **Authentication → Sign In / Providers → Email**，把 **Confirm email** 關掉。
（本系統用自訂帳號登入，不會真的寄信，這步一定要做。）

### 步驟 4・放上 GitHub

1. <https://github.com> 建一個 **Private** repo，例如 `worklog`。
2. 進 repo 按 **uploading an existing file**。
3. 打開解壓縮後的資料夾，**進到資料夾裡面**全選，用滑鼠拖進網頁。
   > ⚠ 一定要用「拖曳」。用 choose your files 按鈕選不到資料夾，`src` 會上傳不上去，建置就會失敗。
4. 上傳完畫面要看得到 `src/main.jsx`、`src/pages/...` 這種帶斜線的路徑，才代表資料夾有進去。按 **Commit changes**。

### 步驟 5・用 Cloudflare Pages 部署

1. <https://dash.cloudflare.com> 註冊 → 左側 **Workers & Pages** → **Create application** → **Pages** 分頁 → **Connect to Git**。
   > 如果畫面跑到新版的 Workers 流程，點小字 **Continue to Pages** 切回來，或直接開 `https://dash.cloudflare.com/<你的帳號ID>/pages/new`。
2. 選那個 repo → **Begin setup**，設定填：

   | 欄位 | 填什麼 |
   |---|---|
   | Project name | `worklog` |
   | Production branch | `main` |
   | Framework preset | **None**（清單裡沒有純 Vite，選 None 自己填下面兩行就好） |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Root directory | 留空 |

3. 展開 **Environment variables**，加兩筆（名字要一字不差）：
   - `VITE_SUPABASE_URL` = 你的 Project URL
   - `VITE_SUPABASE_ANON_KEY` = 你的 Publishable key
4. **Save and Deploy**，一兩分鐘後拿到 `worklog.pages.dev`。

> 建置失敗且訊息提到 Node 版本 → 多加一個環境變數 `NODE_VERSION` = `20`，重跑一次。

### 步驟 6・設定自己為管理員

1. 回 Supabase → **Authentication → URL Configuration** → **Site URL** 改成你的 `https://worklog.pages.dev`。
2. 打開網站 → 「註冊一個」→ 填帳號（例如 `FSE001`）、姓名、部門、密碼。
3. 回 Supabase 的 **SQL Editor** 執行（帳號換成你的）：

```sql
update public.profiles set role = 'admin' where lower(username) = lower('FSE001');
```

4. 回網站 F5，上方就會出現「管理後台」。

---

## 每天怎麼用

1. **管理員**：後台 →「專案管理」→ 建立工程案，填案號、名稱、預計完成總時數（交期、負責人、客戶、機台型號可選填）。
2. **同事**：下班前打開網站 →「回報工時」→ 選日期（預設今天）→ 選案號、填時數、寫工作內容 → 一天做了三個案子就按「＋ 再加一筆」→「送出回報」。
3. **看進度**：「專案列表」→ 進度條一眼看出哪個案子工時快爆了、哪個交期快到了。點任一列進去看該案所有人的紀錄和每人投入佔比。

---

## 資料表結構

| 資料表 | 用途 |
|---|---|
| `profiles` | 人員（登入帳號、姓名、部門、權限） |
| `projects` | 工程案（案號、名稱、預計總時數、交期、負責人、客戶、機台型號、狀態） |
| `work_logs` | 工作紀錄，一列 = 某人某天在某案號花的工時與工作內容 |
| `project_progress` | 彙總檢視表，列表頁直接讀它拿累計工時，不用把全部紀錄撈到前端算 |

權限用 Supabase 的 RLS 控管：登入者都看得到專案與所有人的紀錄（部門要互相看得到進度），但**只有管理員能建立或修改專案**，一般同事**只能新增修改刪除自己的工作紀錄**，而且是在資料庫層擋的，不是只靠前端。

---

## 常見問題

**Q：註冊後一直停在「帳號資料建立中」**
A：`schema.sql` 的 `handle_new_user` trigger 沒建成功，回 SQL Editor 把整份重跑一次。

**Q：登入帳號怎麼運作的？**
A：同事只輸入帳號（例如 `FSE001`），程式內部自動補成 `fse001@fse.local` 跟 Supabase 對帳，同事看不到也不用打 Email。網域寫在 `src/lib/account.js` 的 `AUTH_DOMAIN`。註冊時若跳出 email 格式錯誤，把它改成 `example.com` 再重新部署。

**Q：同事忘記密碼？**
A：沒有真實信箱寄不了重設信，由管理員在 Supabase 的 SQL Editor 直接設定：

```sql
update auth.users
set encrypted_password = crypt('新密碼123', gen_salt('bf'))
where email = 'fse001@fse.local';
```

**Q：專案做完了要刪掉嗎？**
A：**不要刪，改成「結案」**。刪除專案會連同該案所有工時紀錄一起消失；結案只是從主列表收起來，歷史工時都保留。

**Q：進度超過 100% 怎麼辦？**
A：這是正常現象，代表實際花的工時超過當初估的預算。系統不會擋，只會把進度條轉成紅色提醒你。列表上方的「工時超支」數字會統計有幾個案子超了。

**Q：Supabase 免費版會不會被暫停？**
A：連續 7 天完全沒有連線會自動暫停（按一下 Restore 就回來，資料不會掉）。天天有人回報工時就不會發生，但連假超過一週要留意。

**Q：免費版沒有自動備份，資料安全嗎？**
A：免費方案確實沒有每日備份。這套系統存的是團隊工時，建議每月用專案列表的「匯出 CSV」存一份到公司檔案伺服器；或是升級 Pro（$25/月）取得每日自動備份與不會被暫停。
