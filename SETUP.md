# 點餐小幫手：自己建一套（新手設定教學）

「點餐小幫手」是一個 LINE 群組的午餐點餐機器人：

- 管理員拍紙本菜單，AI 自動辨識成品項和價格。
- 同事在 LINE 裡打開點餐頁，用自己的 LINE 帳號點餐。
- 自動統計份數、備註、每人金額，追蹤誰付錢了。

這份教學帶你從零建一套**屬於你自己**的點餐小幫手。**不用會寫程式**，全部都是在網頁上點按鈕、複製貼上。全部免費，不用租伺服器。

> 教別人做的人，請先看 [docs/TEACHING.md](docs/TEACHING.md)（教學者指南）。

---

## 開始之前

### 要準備的東西

- **一台電腦**：大部分步驟在電腦的瀏覽器上做比較方便（Chrome 最好）。
- **一支有 LINE 的手機**：最後要用來測試。
- **Google 帳號**：建議用個人帳號（Gmail）。公司帳號常常會擋 Apps Script 對外連線或公開網頁。
- **GitHub 帳號**：步驟 8 會用到，沒有的話到 <https://github.com/signup> 免費註冊（要 email 收驗證碼）。
- **大約 1～1.5 小時**。可以分好幾次做，做到一半關掉沒關係，只要把記事本存好。

### 會用到的服務（全部免費）

| 東西 | 用途 | 費用 |
|---|---|---|
| LINE 官方帳號 + Messaging API | 群組裡的機器人 | 免費（輕用量方案） |
| LINE Login channel + LIFF | 在 LINE 裡開點餐網頁、取得每個人的 LINE 名字 | 免費 |
| Google 試算表 + Apps Script | 後端，存菜單和訂單 | 免費 |
| Google AI Studio（Gemini） | 讀菜單照片 | 免費額度 |
| GitHub Pages | 放點餐網頁 | 免費 |

### 整個流程（共 9 步）

| 步驟 | 在哪裡做 | 做什麼 | 大約時間 |
|---|---|---|---|
| 1 | LINE 官方帳號管理頁、LINE Developers | 建立機器人 | 15 分鐘 |
| 2 | LINE Developers | 建立點餐頁的 LINE 登入（LIFF） | 10 分鐘 |
| 3 | Google AI Studio | 拿 AI 讀菜單用的 key | 3 分鐘 |
| 4 | Google 試算表、Apps Script | 建立試算表，貼上後端程式 | 10 分鐘 |
| 5 | Apps Script | 填入各種密碼和設定 | 10 分鐘 |
| 6 | Apps Script、LINE Developers | 讓後端上線，接上機器人 | 10 分鐘 |
| 7 | 手機 LINE、Apps Script | 把自己設成管理員 | 5 分鐘 |
| 8 | GitHub | 把點餐網頁放上網路 | 15 分鐘 |
| 9 | 手機 LINE | 拉機器人進群組，實際點一次餐 | 10 分鐘 |

### 開一個記事本

做的過程中會拿到很多串英文數字，請開一個記事本（電腦的「記事本」App 或手機備忘錄都可以）記下來，後面會一直用到。可以直接下載 [docs/notes-template.txt](docs/notes-template.txt) 來填，內容如下：

```
Channel secret：
Channel access token：
LIFF ID：
Gemini API key：
Apps Script 網址（/exec 結尾）：
WEBHOOK_KEY：
GitHub 帳號：
點餐網頁網址（GitHub Pages）：
我的 userId：
```

> ⚠️ Channel access token、Channel secret、Gemini API key、WEBHOOK_KEY 都是密碼等級的東西，不要貼到群組、不要放進 GitHub、不要截圖傳給別人（包括教你的人）。

### 名詞小辭典

看不懂的字先看這裡，不用全部記住。

| 名詞 | 白話解釋 |
|---|---|
| 官方帳號 | 機器人在 LINE 上的身分，跟一般 LINE 好友一樣可以加好友、拉進群組 |
| LINE Developers | LINE 給開發者的設定網站，機器人和點餐頁的設定都在這裡 |
| Provider（服務提供者） | LINE Developers 裡的「資料夾」，機器人和點餐頁要放在**同一個** |
| Channel | Provider 裡的一個功能單位。本教學會有兩個：機器人（Messaging API）和登入（LINE Login） |
| LIFF | 在 LINE 裡面打開的網頁，點餐頁就是一個 LIFF |
| Webhook | 群組有人講話時，LINE 會通知後端的「門牌地址」 |
| Apps Script | Google 試算表附帶的程式功能，本系統的後端就放在這裡 |
| 部署 | 讓 Apps Script 的程式上線，拿到一個網址 |
| 指令碼屬性 | Apps Script 裡存密碼和設定的地方，不會被別人看到 |
| GitHub | 放程式的網站，也能免費架網頁（GitHub Pages） |
| repo（repository） | GitHub 上的一個專案資料夾 |
| Fork | 把別人的 repo 複製一份到自己帳號 |
| Commit | 在 GitHub 上「儲存修改」 |
| userId | 每個人在 LINE 的身分證號碼，`U` 開頭的一長串 |

---

## 步驟 1：建立 LINE 官方帳號，開啟 Messaging API

LINE 在 2024 年 9 月改了流程，現在要先建官方帳號，**不能**直接在 LINE Developers 建 Messaging API channel。

1. 打開 <https://manager.line.biz/>，用你的 LINE 帳號登入。
2. 按「建立帳號」，填帳號名稱（例如「午餐點餐小幫手」）、類別隨便選（例如「生活服務」），完成。
3. 進入這個官方帳號，右上角「設定」→ 左邊「Messaging API」→ 按「啟用 Messaging API」。
4. 它會叫你選「服務提供者（Provider）」：新建一個，名稱例如「柏全的工具」。
   **記住這個 Provider，步驟 2 的 LINE Login 一定要建在同一個 Provider 底下**，不然大家的 userId 會對不起來。
5. 隱私權政策、服務條款網址可以先空白，按確定。
6. 同一個「設定」頁面，左邊「帳號設定」→「功能切換」→「加入群組或多人聊天室」改成 **接受邀請**。（沒開的話，機器人會被踢出群組。）
7. 左邊「回應設定」：
   - 「聊天」關閉（或保持，影響不大）
   - **「Webhook」開啟**
   - 「自動回應訊息」**關閉**（不然每句話都會被罐頭訊息回覆）
   - 「加入好友的歡迎訊息」可關可開
8. 打開 <https://developers.line.biz/console/>，用同一個 LINE 帳號登入，點進剛剛的 Provider，會看到一個 Messaging API channel（是自動建好的）。
9. 「Basic settings」分頁最下面找到 **Channel secret**，抄下來。
10. 「Messaging API」分頁最下面 **Channel access token (long-lived)** 按「Issue」，抄下來。
11. 「Messaging API」分頁裡也有 QR code，用手機掃描，把機器人加為好友（步驟 7 查 userId 會用到）。

## 步驟 2：建立 LINE Login channel 和 LIFF app

LIFF 現在只能建在 LINE Login channel 底下。

1. 在 LINE Developers，點進**同一個 Provider** → 「Create a new channel」→ 選 **LINE Login**。
2. 填：
   - Region：Taiwan
   - Channel name：例如「午餐點餐」（大家第一次登入時會看到這個名字）
   - Channel description：隨便寫
   - App types：勾 **Web app**
   - Email：你的 email
   - 勾同意條款 → Create
3. 進到這個 LINE Login channel，上方狀態顯示「**Developing**」→ 按它改成 **Published**。
   **這步很重要**：沒有 Published 的話，只有你自己能登入，同事會打不開。
4. 「LIFF」分頁 →「Add」：
   - LIFF app name：午餐點餐
   - Size：**Full**
   - Endpoint URL：先填 `https://example.com`（步驟 8 架好網頁後再回來改）
   - Scopes：勾 **profile** 和 **openid**
   - Add friend option：選 **On (Normal)**（點餐頁會提示加機器人好友，可選）
   - Scan QR：Off
   - Module mode：Off
   - 按 Add
5. 建好後會看到 **LIFF ID**（長得像 `2001234567-AbCdEfGh`），抄下來。
6. 同一個 LIFF app 的設定裡，把「**shareTargetPicker**」打開（「Share target picker」開關）。這樣管理頁的「用我的 LINE 分享到群組」按鈕才能用，而且**不吃推播額度**。

## 步驟 3：取得 Gemini API key

1. 打開 <https://aistudio.google.com/apikey>，用 Google 帳號登入。
2. 按「Create API key」（建立 API 金鑰），如果問你專案，就讓它自動建一個。
3. 抄下 key（`AIza` 開頭）。

## 步驟 4：建立 Google 試算表，貼上程式

1. 打開 <https://sheets.google.com/>，建立一個空白試算表，命名「午餐點餐」。
2. 上方選單「擴充功能」→「Apps Script」。
3. 會開一個程式編輯器，左邊有 `程式碼.gs`（或 `Code.gs`）。把裡面原本的內容**全部刪掉**（點進編輯區，按 `Ctrl+A` 全選，再按 `Delete`；Mac 是 `⌘+A`）。
4. 另開一個分頁，打開 <https://github.com/lunch-helper/lunch-order/blob/main/apps-script/Code.gs>。
   - 程式碼上方右邊有一個「**兩個方框**」的小圖示（滑鼠移上去會顯示「Copy raw file」），按一下就複製了全部內容。
   - 回到 Apps Script，在 `程式碼.gs` 裡按 `Ctrl+V` 貼上。
   - 程式很長（一千多行），貼上後捲到最下面，確認最後一行不是斷在一半。
5. 左邊「檔案」旁邊的 **＋** →「指令碼」，命名 `Core`（它會自動變成 `Core.gs`）。把裡面預設的內容刪掉，照上一步的方法，貼上 <https://github.com/lunch-helper/lunch-order/blob/main/apps-script/Core.gs> 的全部內容。
6. （選做）左邊齒輪「專案設定」→ 勾「在編輯器中顯示『appsscript.json』資訊清單檔案」，回到編輯器打開 `appsscript.json`，換成 <https://github.com/lunch-helper/lunch-order/blob/main/apps-script/appsscript.json> 的內容。這樣授權時要求的權限會比較少（只碰這個試算表）。不做也能用。
7. 按上方 💾 儲存。

> 只會用到 `Code.gs`、`Core.gs`（和選做的 `appsscript.json`）這幾個檔案。repo 裡其他檔案是點餐網頁和測試用的，步驟 8 會用另一種方式處理，不用自己複製。

## 步驟 5：設定指令碼屬性（密碼都放這裡）

1. Apps Script 左邊齒輪「專案設定」→ 拉到最下面「指令碼屬性」→「新增指令碼屬性」。
2. 一個一個加：

| 屬性 | 值 |
|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | 步驟 1 的 Channel access token |
| `LINE_CHANNEL_SECRET` | 步驟 1 的 Channel secret |
| `LIFF_ID` | 步驟 2 的 LIFF ID |
| `GEMINI_API_KEY` | 步驟 3 的 key |
| `ADMIN_USER_IDS` | 先留空或隨便填，步驟 7 再改成你的 userId |

選填：

| 屬性 | 說明 |
|---|---|
| `GEMINI_MODEL` | 主要模型，預設 **`gemini-3.5-flash-lite`**（免費額度比較多）。想要辨識更準可以改成 `gemini-flash-latest`，但免費版每天只有約 20 次（見下面「Gemini 免費版」） |
| `GEMINI_FALLBACK_MODEL` | 備援模型，預設 `gemini-3.5-flash-lite`。主要模型遇到 429（額度）或 503（忙碌）時自動改用它；跟主要模型相同時就沒有備援。填 `off` 可關閉 |
| `BOT_DESTINATION` | 機器人自己的 userId。全部設定好後執行 `checkConfig`，記錄裡「Bot userId」那一串就是。設了會多一層檢查，不設也沒關係 |

3. 按「儲存指令碼屬性」。
4. 回到編輯器，上方函式下拉選單選 **`generateWebhookKey`** → 按「執行」。
   - 第一次會跳出「需要授權」→ 審查權限 → 選你的 Google 帳號 → 出現「Google 尚未驗證這個應用程式」→ 按「進階」→「前往『未命名專案』（不安全）」→ 允許。這是因為程式是你自己寫的，沒有送 Google 審核，正常。
   - 下方「執行記錄」會顯示 `WEBHOOK_KEY 已設定`，它已經自動存進指令碼屬性了。到「專案設定」→「指令碼屬性」可以看到 `WEBHOOK_KEY` 的值，抄下來。
5. 函式選 **`setupSheets`** → 執行。試算表會多出 `Menus`、`Orders`、`Groups` 三個工作表。

## 步驟 6：部署成網頁應用程式，設定 Webhook

1. Apps Script 右上「部署」→「新增部署作業」。
2. 左邊齒輪「選取類型」→ **網頁應用程式**。
3. 設定：
   - 說明：v1
   - 執行身分：**我**
   - 誰可以存取：**所有人**（不是「擁有 Google 帳戶的所有使用者」）
4. 按「部署」，複製「網頁應用程式網址」（`https://script.google.com/macros/s/.../exec`）。
5. 用瀏覽器打開這個網址，應該看到 `{"ok":true,"app":"line-lunch-bot",...}`，表示後端活著。
6. 回到 LINE Developers → Messaging API channel →「Messaging API」分頁 → Webhook URL → Edit，填：

   ```
   https://script.google.com/macros/s/.../exec?key=你的WEBHOOK_KEY
   ```

   按 Update，然後打開 **Use webhook**。
7. 按「Verify」應該顯示 Success。
   - 如果顯示 `302 Found`：通常還是能用。到 Apps Script 左邊「執行數」看有沒有新增一筆 `doPost`，有就代表有收到。
   - 如果顯示 `404`：網址貼錯了。

> **以後改程式碼要注意：** 存檔不會自動生效。要「部署」→「管理部署作業」→ 鉛筆圖示 → 版本選「**新版本**」→ 部署。這樣網址不會變。
> 千萬不要按「新增部署作業」，那會產生**新網址**，LINE 和點餐頁都要跟著改。

## 步驟 7：查自己的 userId，設成管理員

1. 用手機在 LINE 跟機器人（步驟 1 加的好友）一對一聊天，傳「**我的ID**」。
2. 機器人會回你一串 `U` 開頭的 userId。
3. 回 Apps Script「專案設定」→「指令碼屬性」，把 `ADMIN_USER_IDS` 改成這串。
   多個管理員用逗號隔開：`Uaaaa...,Ubbbb...`
4. 儲存。（指令碼屬性改完立即生效，不用重新部署。）

> 另一個查法：LINE Developers → Messaging API channel →「Basic settings」最下面的 **Your user ID**，就是你在這個 Provider 的 userId，跟「我的ID」查到的一樣。

> 機器人沒回？檢查：步驟 1-7 的 Webhook 有開、自動回應關掉、步驟 6 的網址有 `?key=`、Apps Script「執行數」有沒有錯誤。

## 步驟 8：把點餐網頁放上 GitHub Pages

點餐網頁的程式已經放在 GitHub 的 `lunch-helper/lunch-order`。你不用下載、上傳檔案，只要「複製一份到自己帳號」（Fork）、改兩個設定值、打開發布功能就好，全部在 GitHub 網頁上操作。

### 8-1 Fork（複製一份到自己帳號）

1. 登入 <https://github.com/>（沒有帳號就先免費註冊）。
2. 打開 <https://github.com/lunch-helper/lunch-order>，按右上的「**Fork**」。
3. Owner 選你自己的帳號，Repository name 保持 `lunch-order`，按「**Create fork**」。
4. 完成後網址會變成 `https://github.com/你的帳號/lunch-order`，這就是你自己的一份。

### 8-2 改 `liff/config.js` 的兩個值

1. 在你的 repo 點進 `liff` 資料夾 → `config.js` → 右上的鉛筆圖示（Edit this file）。
2. 把這兩行改成你自己的值（引號要留著）：

   ```js
   LIFF_ID: '2001234567-AbCdEfGh',
   API_URL: 'https://script.google.com/macros/s/.../exec',
   ```

   - `LIFF_ID`：步驟 2 的 LIFF ID。
   - `API_URL`：步驟 6 的 Apps Script 網址（`/exec` 結尾），**不要**加 `?key=`。
   - 這兩個值不是密碼，放在公開網頁沒關係，因為後端每個請求都會跟 LINE 確認身分。
   - Fork 來的 `config.js` 裡原本填的是原作者的值，**一定要改成你自己的**，不然你的點餐頁會連到別人的後端，打不開。
3. 按右上「**Commit changes...**」→ 再按一次「**Commit changes**」。

### 8-3 打開 GitHub Pages、執行發布

1. repo 上方「**Settings**」→ 左邊「**Pages**」→「Build and deployment」的 Source 選「**GitHub Actions**」（選了就生效，不用按儲存）。
2. repo 上方「**Actions**」分頁。Fork 來的 repo 預設不會自動執行，會看到一段說明，按綠色的「**I understand my workflows, go ahead and enable them**」。
3. 左邊點「**測試並發布點餐頁**」→ 右邊「**Run workflow**」→ 再按綠色的「**Run workflow**」。
4. 等 1～2 分鐘，出現**綠色勾勾**就是發布成功。（紅色叉叉的話，點進去看哪一步失敗。）
5. 網址是 `https://你的帳號.github.io/lunch-order/`（Settings → Pages 上方也會顯示）。
6. 先用電腦打開 `https://你的帳號.github.io/lunch-order/?mock=1`，看到模擬模式的點餐畫面，就代表網頁正常。

### 8-4 把 LIFF 的 Endpoint URL 改成你的網址

回到 LINE Developers → LINE Login channel →「LIFF」分頁 → 你的 LIFF app → Endpoint URL 旁的「**Edit**」→ 改成 `https://你的帳號.github.io/lunch-order/`（結尾要有 `/`）→「**Update**」。

### 8-5（選做）不想讓網址露出個人帳號

網址裡會有你的 GitHub 帳號名稱。如果不想讓同事看到，可以建一個免費的 GitHub 組織，把 repo 移過去：

1. GitHub 右上頭像 →「Your organizations」→「**New organization**」→ 選 **Free** 方案，取一個名字（例如 `我們公司-lunch`），這個名字會出現在網址裡。
2. 回到你的 repo →「Settings」→ 最下面「Danger Zone」→「**Transfer**」→ 選剛建的組織 → 照畫面輸入確認文字 → 確定。
3. 移過去後網址變成 `https://組織名.github.io/lunch-order/`。到新位置的「Actions」分頁，再按一次「Run workflow」，確認綠勾。
4. 回 LINE Developers，把 LIFF 的 Endpoint URL 改成新網址（同 8-4）。

### 以後怎麼更新網頁

- **自己改設定或程式**：在 GitHub 網頁上點檔案 → 鉛筆 → 改完按「Commit changes」。GitHub 會自動跑測試並重新發布，約 1～2 分鐘，Actions 分頁出現綠勾就是好了。手機上的 LINE 可能有快取，關掉點餐頁重開就好。
- **原作者出了新版**：到你的 repo 首頁，按檔案列表上方的「**Sync fork**」→「**Update branch**」。更新後一樣會自動發布。
  - 如果出現**衝突**（Conflicts，通常是原作者也改了 `config.js`），**不要**直接按「**Discard commits**」：那會把你自己的修改（包括 `config.js` 裡你的 `LIFF_ID`、`API_URL`）全部丟掉，換回原作者的設定，點餐頁就會壞掉。
  - 萬一已經按了，照 8-2 再改一次 `config.js` 就會恢復。
  - 新版如果也改了後端（`apps-script/`），還要把新的 `Code.gs`、`Core.gs` 貼到 Apps Script 並部署新版本（見下面「以後怎麼更新」）。

## 步驟 9：拉機器人進群組，試一次

1. 在午餐群組 → 右上選單 → 邀請 → 搜尋機器人名稱（或先加好友再邀請）。機器人加入後會打招呼。
2. 在群組隨便講一句話，例如「說明」。（這讓機器人記住這個群組，發布時才能選它推播。）
3. 用手機打開 `https://liff.line.me/你的LIFF_ID`（可以先傳給自己再點）。
   - 第一次會要求同意授權，按「許可」。
   - 你是管理員，上面會有「點餐」和「管理」兩個分頁。
4. 「管理」→「發布菜單」→ 拍菜單 → AI 辨識 → 核對 → 填店名、截止時間 → 發布。
5. 發布後按「**用我的 LINE 分享到群組**」，或在群組輸入「**今日菜單**」。同事點按鈕就能點餐。
6. 截止後到「管理」→「統計收錢」看結果，按「複製文字」，打電話給店家照念就好。收到錢就按「確認收款」。
7. （建議）到「管理」→「收款方式」設定 LINE Pay 轉帳按鈕或銀行帳號，同事送出訂單後就會看到怎麼付錢（見下面「收款與付款追蹤」）。

### 群組指令

| 輸入 | 作用 | 誰可以用 |
|---|---|---|
| `今日菜單`（或 `點餐`、`菜單`） | 機器人回覆點餐按鈕（同時開好幾份菜單時，回一則可以左右滑的卡片，每份一張） | 所有人 |
| `我的ID` | 顯示自己的 userId（群組裡也會顯示 groupId） | 所有人 |
| `統計` | 回覆今天每份菜單的統計和每人明細（一份一則） | 只有管理員 |
| `說明` | 顯示指令 | 所有人 |

其他訊息機器人都不會回，不會吵到群組。

---

## 完成檢查表

全部打勾就代表建好了：

- [ ] 用瀏覽器打開 Apps Script 網址（`/exec` 結尾），看到 `{"ok":true,...}`
- [ ] LINE Developers 的 Webhook「Verify」成功（或 Apps Script「執行數」有 `doPost`）
- [ ] 跟機器人一對一傳「我的ID」，它會回覆
- [ ] 電腦打開 `https://你的帳號.github.io/lunch-order/?mock=1` 看得到模擬畫面
- [ ] 手機打開 `https://liff.line.me/你的LIFF_ID`，看得到「點餐」和「管理」兩個分頁
- [ ] 拍一張菜單，AI 辨識得出品項
- [ ] 發布後在群組輸入「今日菜單」，機器人回覆點餐按鈕
- [ ] 請一位同事用他的手機點一次餐，統計頁看得到他的訂單

哪一項卡住，先看最下面的「常見問題」。

## 以後怎麼更新

原作者修好問題或加了新功能時，你這樣更新：

1. **網頁**：到你的 GitHub repo 首頁按「**Sync fork**」→「**Update branch**」。1～2 分鐘後自動上線（詳見步驟 8「以後怎麼更新網頁」）。
2. **後端**（新版說明有提到改了 `Code.gs` 或 `Core.gs` 時才要做）：
   1. 打開**你自己 repo** 裡的 `apps-script/Code.gs`（Sync fork 之後就是新版），按「Copy raw file」複製。
   2. 到 Apps Script，在 `Code.gs` 裡全選、刪掉、貼上，`Core.gs` 也一樣。
   3. 按 💾 儲存 →「部署」→「管理部署作業」→ 鉛筆 → 版本選「**新版本**」→ 部署。
   4. **不要**按「新增部署作業」，那會產生新網址，LINE 和點餐頁都要跟著改。
3. 手機上的 LINE 可能有快取，關掉點餐頁重開。點餐頁最下方的「版本」號碼變了，就是新版。

> 網頁和後端分開更新沒關係：新網頁配舊後端、舊網頁配新後端都能用，只是新功能要兩邊都更新才會出現。

---

# 功能說明

## 收款與付款追蹤

LINE Pay 官方的收款 API 需要登記的商家帳號，個人用不了，所以本系統做的是「**付款追蹤**」：

1. **管理員設定收款方式（一次就好）**：點餐頁 →「管理」→「收款方式」→「＋ 新增」。填名稱（LINE Pay、街口、銀行轉帳…），可以打開 LINE Pay 轉帳按鈕（見下一節）、選收款 QR code 的截圖（手機會自動縮小成小圖），也可以在備註填銀行帳號。可放多個，之後每次點餐都顯示。
2. **同事**送出訂單後，會看到「你要付 $xxx」和收款碼，轉完帳按「✅ 我付了」→ 狀態「自稱已付」（可取消）。「我的訂單」也看得到。
3. **管理員**在「統計收錢」看每人狀態：⬜未付／🟡自稱已付／✅已確認，按「確認收款」確認（可取消確認），頂端顯示已確認收款、自稱已付、未付三個金額。「分享未付名單」會用你本人的 LINE 傳到群組（免費，不耗推播額度），也可複製。
4. **確認收款後又改訂單**：系統會記住你已確認收到多少錢。
   - **加點**（例如已付 $400，又加 $140）：同事那邊顯示「還要補 $140」，你的統計頁顯示「已付 $400，差 $140」，按「確認收到 $140」就好。
   - **改少**（例如 $400 改成 $300）：同事那邊顯示「多付了 $100，請找管理員退款」，統計頁顯示「要退 $100」。退完錢按「已退款」。
   - **整筆取消**：沒付過錢就直接刪掉；付過錢的會留一筆「（已取消訂單）要退 $400」，退完錢按「已退款」才會消失。
   - 金額沒變，付款狀態照舊。管理員已確認的款項，同事不能自己取消。

**技術備註**：收款圖片存在試算表自動建立的「Payments」工作表（不用 Google 雲端硬碟，不需要新的授權）。「Orders」工作表最後一欄 `paidAmount` 是已確認收到的錢，會自動補上，不用手動改。


## LINE Pay 轉帳按鈕

同事用手機點餐，沒辦法用同一支手機掃畫面上的 QR code。LINE Pay 的轉帳 QR code 也可能幾分鐘就過期，截圖不一定能用。所以收款方式可以改用「**💚 用 LINE Pay 轉帳**」按鈕：

1. 管理員：「管理」→「收款方式」→ 新增或編輯 → 勾「**💚 顯示 LINE Pay 轉帳按鈕**」→ 在「**同事要搜尋的名字**」填你在 LINE 上的名字 → 儲存。打開這個按鈕的話，圖片和備註可以都不填。
2. 同事：送出訂單後，在付款區按「用 LINE Pay 轉帳」，會打開 LINE Pay 的轉帳好友清單。照畫面提示搜尋你的名字、輸入金額，就能轉帳，轉完回點餐頁按「我付了」。
3. LINE 沒有公開「指定收款人、帶入金額」的方法，所以同事還是要自己搜尋名字、輸入金額。



## 飲料的甜度／冰塊、餐點的備註

- **餐點**：點品項後只有「備註（選填）」可以自己輸入（例如少飯、不要香菜），**沒有**快速備註按鈕。`config.js` 裡的 `QUICK_NOTES` 已經不再使用，留著不影響運作。
- **飲料**：除了備註，還會出現兩組單選按鈕：
  - 甜度：無糖、微糖（3分）、半糖、少糖（7分）、全糖
  - 冰塊／溫度：去冰、微冰、少冰、正常冰、溫、熱（菜單上只寫「冰」的飲料，就不會出現溫、熱；只寫「熱」的只有熱）
  - **兩個都要選**才能加入訂單（沒選會提醒）。
  - 選好的甜度冰塊會顯示在訂單、我的訂單、管理員統計、打電話給店家的文字和群組統計裡，例如「珍珠奶茶 半糖 少冰」。不同甜度冰塊的同一種飲料會分開統計。

**怎麼判斷是不是飲料**（依序）：
1. 管理員在「發布菜單」或「常用店家」的品項編輯裡勾選／取消「🥤 飲料」。勾過的以勾選為準。
2. AI 辨識菜單時會判斷每個品項是不是飲料。
3. 都沒有的舊菜單、舊常用店家，用品名和分類的關鍵字自動判斷（茶、奶茶、咖啡、拿鐵、果汁、可樂、豆漿、分類「飲料」…），並排除茶葉蛋、奶油、烏龍麵、冬瓜排骨這類食物。判斷錯了，管理員勾選即可修正。


## 套餐、附餐飲料（早餐店常見）

菜單上寫「套餐均附中杯紅茶，飲料升級需補差價」這種：

- **AI 辨識**時會自動填兩個欄位（在「② 核對品項」可以改）：
  - **說明**：例如「全麥吐司＋薯餅，附中杯紅茶，飲料升級需補差價」，點餐時顯示在品名下面。
  - **套餐附飲料**：例如「錫蘭紅茶 25」，代表附的是錫蘭紅茶、中杯價 $25。
- **同事點套餐**時一定要選套餐飲料的「冰／溫／熱」，也可以：
  - 換成飲料區的其他飲料，例如鮮奶茶（$35）→ 補 $10；
  - 換大杯，例如錫蘭紅茶大杯（$30）→ 補 $5；鮮奶茶大杯（$45）→ 補 $20。
  - 差價 = 換的那杯價格 − 「套餐附飲料」填的價格，自動算進金額。
- 統計和打給店家的文字會寫成「特製總匯 ＋鮮奶茶（大） 熱 ×1」。
- 飲料可以選哪些溫度，在核對品項時勾「可選：冰 溫 熱」。
- 店家實際收的差價可能跟菜單價差不同，第一次用時跟店家確認一下。

## 同時開好幾份菜單（例如便當＋飲料）

- 發布新菜單**不會**關掉之前的菜單。今天開放中的菜單（和今天剛截止的）都會列在點餐頁最上方，點一下就切換；只有一份時畫面跟以前一樣。
- 每份菜單的訂單、「我的訂單」、付款卡、統計、打電話文字、未付名單都是**分開的**。切換列上會顯示「✓ 已點 $xxx」。手機會記住上次選的菜單。
- 管理員在「統計收錢」上方的下拉選單選菜單，「現在結單」「重新開放」只影響選到的那一份。
- 分享連結、推播卡片會直接打開那一份菜單（網址後面多了 `?menu=…`）；一般連結 `https://liff.line.me/你的LIFF_ID` 則顯示全部，讓大家自己切換。

## 飲料加料（珍珠、蘆薈、仙草…）

- 菜單上「加料／配料／加購」區的品項不再單獨列出，而是變成**飲料的選項**：點飲料時，甜度、冰塊下面會出現加料按鈕（可複選，顯示 +價格）。加料的錢加在那一杯上，例如「珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草」$75。
- 每杯可以加不同的料；加料不同的同一種飲料會分開成不同行、分開統計。
- 菜單上有飲料時，只有飲料能加料；**沒有飲料**的店（例如豆花店），每個品項都能加料。
- 怎麼判斷是不是加料：管理員在品項編輯勾選「🧋 加料」為準；AI 辨識時會自動判斷；舊資料看分類名稱（加料、配料、加購、加）。

## 開啟速度

- 第二次之後打開點餐頁，會先顯示手機裡上次的資料（上方顯示「更新中…」），同時向後端拿最新資料，拿到後自動更新。
- 開頁面時只呼叫後端一次（以前要 2～5 次）。後端會把 LINE 登入驗證、菜單、常用店家、群組名稱暫存在 Apps Script 的快取裡（幾分鐘），讀試算表時只讀需要的列。
- 「存成常用店家」按下去馬上顯示成功，背景再存；萬一失敗會復原並顯示原因。
- 收款方式的圖片不再每次開頁都下載：開頁只拿名稱和備註，圖片下載一次後存在手機裡，管理員換了圖片才會重新下載。


## 複製之前的菜單

- 「發布菜單」頁的「📋 複製之前的菜單」列出最近發布過的菜單（同一家店只列最近那份），點一下就帶入店名、電話、備註、品項和價格，設定新的截止時間就能再開一次。
- 「統計收錢」頁也有「📋 複製這份菜單再開一次」。
- 跟「⭐ 常用店家」的差別：常用店家要先存起來、可以改價格；複製菜單不用先存，直接拿某一天發布過的那份。舊的菜單和訂單不受影響。

---

# 其他資訊

## 免費額度要注意

### LINE：推播每月 200 則（輕用量方案）

- **推播（push）要算錢**：推播到群組時，**群組有幾個人就算幾則**。20 人的群組推播一次＝20 則，一個月推 10 次就用完了。用完當月就不能再推播（輕用量不能加購）。
- **回覆（reply）免費**：同事在群組輸入「今日菜單」，機器人回覆的按鈕不算額度。
- **用你自己的 LINE 分享也免費**：管理頁的「用我的 LINE 分享到群組」是用你本人的帳號傳訊息，不算機器人的額度。

所以這個系統**預設不推播**。建議每天：發布 → 按「分享到群組」，或在群組打「今日菜單」。
想看本月用了多少，在 Apps Script 執行 `checkConfig`，記錄裡會顯示。

### Gemini 免費版

- 免費版的每分鐘 / 每天次數上限 Google 沒有公開固定數字，會依帳號顯示在 AI Studio 的「Rate limits」頁面，而且可能變動。每天辨識幾張菜單通常遠低於上限。
- 超過上限時，點餐頁照片下方會顯示原因，例如「每分鐘的次數上限到了，請 N 秒後再試」或「今日免費額度用完了…台灣時間下午 4 點」（每日額度在太平洋時間午夜重置；台灣冬令時間是下午 4 點、夏令時間是下午 3 點）。也可以先手動輸入品項。
- 第三方整理的免費版數字（Google 官方頁面沒有列出每個模型的數字，以 AI Studio 的 Rate limits 頁為準）：Flash 系列大約每分鐘 5 次、每天 20 次；Flash-Lite 大約每分鐘 10～15 次、每天 500 次。`gemini-flash-latest` 這個別名目前指向較新的 Flash 模型，所以每天只能辨識不多張。
- 一次「AI 辨識」正常只呼叫 1 次；AI 回傳格式看不懂時最多再試 1 次；遇到 503 會等 1.5 秒再試 1 次，然後改用備援模型。429 不會在同一個模型重試。

**診斷 Gemini（看 Google 真正回了什麼）**：用瀏覽器打開
`你的 Apps Script 部署網址?diag=gemini&key=指令碼屬性 WEBHOOK_KEY 的值`
會對「主要模型」和「備援模型」各做一次很小的純文字呼叫，顯示 HTTP 狀態、Google 的 status 和訊息、quotaId（可以看出是每分鐘還是每天）、retryDelay。API key 不會顯示出來（只顯示末 4 碼）。key 不對會拒絕。每次診斷會用掉每個模型 1 次額度。
- 免費版上傳的內容 Google 可能拿去改善產品。菜單照片沒關係，但**不要**拍到含個資或公司資料的東西。
- AI 會看錯字或價格，發布前一定要核對。

### Google Apps Script

- 個人帳號每天對外連線（UrlFetch）上限約 2 萬次，一般辦公室點餐用不完。
- 點餐頁每次操作大約要 1～3 秒，這是 Apps Script 本身的速度。

---

## 安全說明（給好奇的你）

- **不能冒充別人點餐**：點餐頁每次呼叫後端都會帶 LINE 給的 access token，後端會拿去 LINE 驗證（確認是這個 LIFF 發的、還沒過期），再跟 LINE 取得本人的 userId 和名字。前端傳的名字和金額都不採用，金額由後端照菜單重算。
- **管理功能**：只有 `ADMIN_USER_IDS` 裡的人可以用，是在後端檢查的，不是只把按鈕藏起來。
- **Webhook 沒辦法驗證 LINE 的簽章**：Apps Script 讀不到 HTTP header，所以無法檢查 `x-line-signature`。替代做法：
  1. Webhook 網址加上只有你和 LINE 知道的 `?key=`，key 不對就不處理。
  2. 機器人只用「回覆」回應訊息。就算有人拿到 key 偽造事件，他也拿不到有效的回覆 token，看不到任何資料。
  3. 可選：設定 `BOT_DESTINATION` 多一層檢查。
  - 所以 `WEBHOOK_KEY` 不要外流。萬一外流了，重新執行 `generateWebhookKey`，再把新網址填回 LINE。
- **試算表就是資料庫**：可以直接打開看 `Menus`、`Orders`，但不要手動改欄位順序。

## 常見問題

**Q：點餐頁顯示「後端回應不是 JSON」**
A：`config.js` 的 `API_URL` 要是 `/exec` 結尾，部署時「誰可以存取」要選「所有人」。

**Q：同事打開點餐頁顯示錯誤或一直跳登入**
A：步驟 2-3 的 LINE Login channel 要改成 **Published**。

**Q：顯示「登入來源不對」**
A：`LIFF_ID` 指令碼屬性和 `config.js` 的 LIFF_ID 不一致。

**Q：管理員看不到「管理」分頁**
A：`ADMIN_USER_IDS` 填的 userId 要是機器人回覆「我的ID」的那串。LINE Login 和 Messaging API 要在**同一個 Provider**，userId 才會一樣。點餐頁最下方也有「複製我的 LINE userId」可以對照。

**Q：改了程式沒效果**
A：Apps Script 要「管理部署作業」→「新版本」；網頁要在 GitHub 上 Commit（或 Sync fork），等 Actions 出現綠勾，手機再關掉點餐頁重開。

**Q：更新後手機上還是舊畫面**
A：LINE 可能會把網頁快取最多約 10 分鐘，過一段時間再關掉點餐頁重開。看點餐頁最下方的「版本」標籤，確認是不是新版的號碼。

**Q：iPhone 拍的照片讀不到，或要選第二次才出現預覽**
A：先確認網頁是最新版（點餐頁最下方的版本號碼）。讀照片時會顯示「讀取照片中…」，失敗會顯示原因。如果還是不行，從「照片圖庫」選 JPG，或把 iPhone 相機設定改為「最相容」。

**Q：AI 辨識出現 400（Bad Request）**
A：400 是「我們送出的設定這個模型不接受」，不是額度問題。常見原因是思考等級：程式預設送 `MINIMAL`，但 Gemini 4 全系列和 Gemini 3.7／3.8 Flash **不支援 MINIMAL**，會回 400。新版會依模型自動改用 `LOW`；如果還是 400，會依 Google 的錯誤內容拿掉有問題的參數（thinking、mediaResolution、schema…）再試，成功的調整會記住 6 小時。錯誤訊息最後一行「Google 原始回應」是 Google 真正回的內容。

**Q：AI 辨識出現 429（額度用完）或 503（暫時無法使用）**
A：看照片下方的錯誤訊息，最後一行「Google 原始回應」是 Google 真正回的內容。429 要看 quotaId：有 `PerDay` 是今日額度，有 `PerMinute` 是每分鐘上限。503 是 Google 那邊忙，稍後再試。也可以用上面的「診斷 Gemini」網址確認。免費額度比較多的是 Flash-Lite：把 `GEMINI_MODEL` 設成 `gemini-3.5-flash-lite`。

**Q：Apps Script 貼上程式後執行，出現「語法錯誤」或「找不到函式」**
A：通常是複製時少了一段。把 `Code.gs`、`Core.gs` 全部刪掉，用 GitHub 的「Copy raw file」按鈕重新複製貼上，確認檔案名稱是 `Code` 和 `Core`。

**Q：GitHub Actions 出現紅色叉叉**
A：點進去看是哪一步失敗。如果「test」是綠的、只有「deploy」失敗，通常是 GitHub 暫時出問題：到 Actions 分頁按「Run workflow」重新跑一次就好（不要按「Re-run failed jobs」，那常常會一直失敗）。如果是「test」失敗，表示程式有問題，把畫面截圖給原作者。

**Q：點餐頁打開是原作者的畫面或一直出錯**
A：檢查你 repo 裡的 `liff/config.js`，`LIFF_ID` 和 `API_URL` 是不是你自己的（步驟 8-2）。Sync fork 時如果按了「Discard commits」，這兩個值會被換回原作者的，要再改一次。

**Q：截止時間到了會怎樣？**
A：到時間後就不能再點或修改（後端檢查）。管理員可以在統計頁「重新開放點餐」設定新的截止時間，或提早按「現在結單」。
