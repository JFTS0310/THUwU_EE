# THUwU | 東海大學選課模擬器

https://jfts0310.github.io/THUwU_EE/

排課、避開衝堂、算學分，不用登入就能用。改自 [NCTUwU](https://github.com/splitline/NCTUwU)，東海版由 JF0310 維護。

## 可以做什麼

- 第一次打開先選班級，一次加入班上的必修課
- 用課名、老師、課號、教室找課，同名的課收成一組；也可以只看某個系所、年級或類別，系所打簡稱就找得到
- 點課表上的空格（可以點好幾格）或星期幾，找那個時段排得進去的課
- 加入之前先在課表上預覽，會衝堂就用紅框標出來
- 換班別：點課表上的課，看同一門課的其他班，一鍵換過去；也可以兩班都加
- 衝堂的課並排顯示，在「已選」裡可以直接換班或移除；停開的課會提醒
- 看評分方式，留下自己的評分、標籤和筆記
- 下載課表圖片、用連結分享課表
- 每個學期的課表分開存；用 Google 登入可以在不同裝置同步

## 課程資料

資料來自[東海大學課程資訊網](https://course.thu.edu.tw)，放在 `course-data/`：

| 檔案 | 內容 |
|---|---|
| `index.json` | 有哪些學期 |
| `1151.json` | 115-1 的課程，一門課一行 |
| `1151.grading.json` | 115-1 的評分方式 |
| `teacher-notes.json` | 通識老師的「AI 簡單整理」，手動維護，爬蟲不會動它 |

GitHub Actions 每天早上抓一次最新學期。學校公布新學期、課程超過 500 門之後，網站的學期選單就會自動多一個，不用改程式。

新學期的課會先出現在學校的[開課明細查詢](https://fsis.thu.edu.tw/wwwstud/frontend/CourseList.php)，比課程資訊網早。爬蟲會先用那邊的資料上架（檔案裡標 `"early":true`，還沒有教室、人數和英文課名；評分方式從[授課大綱](https://desc.ithu.tw)另外抓），等課程資訊網公布後自動換成正式資料。

想馬上更新，可以到 GitHub 的 Actions 頁面執行「更新課程資料」，或在自己的電腦執行：

```
python course-data/crawler.py          # 最新學期，加上已經先公布的下一學期
python course-data/crawler.py 114-2    # 指定學期
```

爬蟲只用 Python 標準函式庫，不用裝套件。如果 repo 連續 60 天沒有任何更新，GitHub 會停掉排程，到 Actions 頁面重新啟用即可。

## 開發

沒有建置步驟。在專案資料夾執行 `python -m http.server`，打開 http://localhost:8000 。

| 檔案 | 內容 |
|---|---|
| `js/main.js` | 畫面與操作 |
| `js/schedule.js` | 上課時間解析、衝堂、排版計算 |
| `js/data.js` | 載入課程、搜尋、班級必修 |
| `js/store.js`、`js/cloud.js` | 本機儲存、Google 登入同步 |
| `js/timetable.js`、`js/export.js` | 課表畫面、匯出圖片 |

測試：`python tests/test_crawler.py`，以及打開 http://localhost:8000/tests/ 。
