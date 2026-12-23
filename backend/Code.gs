/**
 * 門市物料異常回報系統 — 後端（Google Apps Script Web App）
 * 功能：案件清單讀取、建立（含附件上傳 Google Drive）、處理結果更新、LINE 推播
 *
 * === 超簡易設定 ===
 * 1) 把本檔整個貼進 Apps Script。
 * 2) （可選）把下面的 API_TOKEN 改成你自己的密碼，要和前端 HTML 的 API_TOKEN 一致。
 * 3) 上方選單先執行一次 setup（會自動建立試算表＋附件資料夾，並跳出授權同意請按允許）。
 * 4) 右上「部署 → 新增部署作業 → 網頁應用程式」，執行身分=我、存取權=所有人 → 複製 /exec 網址。
 * 5) 把 /exec 網址貼到前端 HTML 的 API_URL。
 *
 * 試算表與 Drive 資料夾「會自動建立」，不必手動建檔或填 ID。
 * 之後想知道它們在哪，執行一次 showLinks 即可在記錄看到網址。
 */

// ===== 設定 =====
const CONFIG = {
  API_TOKEN:      'gkt00TlVXvaARtTtBthQ9MUechEw',  // ★必須與前端 HTML 的 API_TOKEN 完全一致
  ADMIN_PASSWORD: '',                              // ★留空＝管理後台不需密碼(admin.html 點進去直接進)；要恢復密碼就填回字串
  SHEET_NAME:     'cases',
  PRODUCTS_SHEET: 'products',           // 品名主檔工作表（可直接在試算表編輯）
  STORES_SHEET:   'stores',             // 門市主檔工作表（可直接在試算表編輯）
  ASSET_NAME:     '門市異常回報系統',    // 自動建立的試算表／資料夾名稱
  // LINE 推播（選填；前台「LINE 通知設定」填了就會用前台的，這裡可留空）
  LINE_TOKEN: '',
  LINE_TO:    '',                      // userId / groupId，多個用逗號分隔；留空 => 改用廣播
  // LINE 通知內容範本（前台「LINE 通知設定」可調整；可用的代入欄位見下）
  // {caseNo} 案件編號 {name} 品名 {qty} 異常數量 {mat} 異常料號 {mfg} 製造日期
  // {exp} 有效日期 {date} 異常日期 {desc} 異常說明 {cls} 異常分類 {store} 門市 {supervisor} 負責督導 {link} 連結
  LINE_TEMPLATE:
    '【門市物料異常通知】\n' +
    '案件編號：{caseNo}\n' +
    '品名：{name}\n' +
    '異常數量：{qty}\n' +
    '異常料號：{mat}\n' +
    '製造日期：{mfg}\n' +
    '有效日期：{exp}\n' +
    '異常日期：{date}\n' +
    '異常說明：{desc}\n' +
    '連結：{link}',
  LINE_LINK: 'https://johney8590-svg.github.io/store-anomaly-report-web/admin.html'  // {link} 代入值＝管理入口，人員點進去可直接登入處理
};

// ⚠ 新欄位一律加在最後（舊資料列不會錯位）
const HEADERS = ['caseNo','date','store','name','mat','mfg','exp','qty','cls','desc',
                 'mediaUrls','handle','method','result','status','createdAt',
                 'supp','history'];
// supp    ＝補件資料 JSON：{items, note, at, token, remindAt, remindCount, by}
// history ＝處理歷程 JSON：[{at, act, note}]
// status  ＝ pend 待處理 / doing 處理中 / supp 待補件 / done 已處理

// ===== 補件設定 =====
const SUPP = {
  SITE_URL: 'https://johney8590-svg.github.io/store-anomaly-report-web/index.html', // 門市補件頁（Script Property: SITE_URL 可覆寫）
  REMIND_DAYS: 3,                // 待補件超過幾天就在 LINE 群組催辦；之後每隔這麼多天再催一次
  AFTER_STATUS: 'doing',         // 門市補件後回到「處理中」
  ITEMS: ['照片', '影片', '製造日期／有效日期', '批號或包裝標示照片', '異常數量', '其他說明']
};
// 督導 Email（預設值；會優先向「修繕進度系統」讀取最新督導信箱，讀不到才用這裡）
const DEFAULT_SUP_EMAILS = {
  '林雨慈 Ivory':  'ivorylin@1992sharetea.com',
  '呂韋興 Robert': 'Robertlu@1992sharetea.com',
  '許瑛琪 Lydia':  'lydiahsu@1992sharetea.com',
  '劉靜蓮 Jill':   'jillianliu@1992sharetea.com',
  '劉邦鑫 Benson': 'bensonliu@1992sharetea.com'
};

// 品名主檔初始資料（料號相同者已去重，保留 UG 版本）。
// 之後可直接在試算表的 products 分頁增刪改，前端下拉會即時同步。
const PRODUCTS_SEED = [
  ['UG 22oz-90打凸A白底雙層杯','M01030193'],
  ['UG 16oz-90打凸A白底雙層杯','M01030195'],
  ['PP-90注塑梅花分體蓋 白色','M01020297'],
  ['水蜜桃醬','F04020086'],
  ['稀釋版西柚糖漿','F04020088'],
  ['朱槿風味普洱紅茶','F01010104'],
  ['牛皮色紙漿二杯架','M01010155'],
  ['UG 牛皮色紙漿四杯架','M01010156'],
  ['蜜燕麥','F04040132'],
  ['茉香綠茶','F01010101'],
  ['桂花烏龍','F01010102'],
  ['鐵觀音','F01010103'],
  ['金絲紅茶','F01010108'],
  ['糯米香風味綠茶','F01010107'],
  ['山茶風味紅烏龍（B)','F01010112'],
  ['UG鮮乳','F07020048'],
  ['櫻島家鮮奶','F07020041'],
  ['歐登堡動物性鮮奶油','F07020042'],
  ['冰伯朗','F07020043'],
  ['紅西柚果粒罐頭','F04030108'],
  ['原味果凍粉','F03010256'],
  ['台糖精製細砂','F04010028'],
  ['靜岡抹茶粉360','F03010296'],
  ['綠哈密瓜風味糖漿','F04020087'],
  ['桂花糖漿','F04010069'],
  ['冷凍檸檬原汁','F04020101'],
  ['UG杯膜','M01020278'],
  ['UG杯膜B','DR12810001'],
  ['單杯魔術貼不織布提袋','M01040042'],
  ['雙杯無紡布保溫袋','M01040043'],
  ['四杯魔術貼不織布保冷袋','M01040057'],
  ['Mosa氣彈8.5g','M05010940'],
  ['電子發票','M08010023']
];

// 門市主檔初始資料。之後可直接在試算表 stores 分頁增刪改，前端下拉會即時同步。
const STORES_SEED = ['三重正義','中和南勢角','中壢中原','中壢新生','中山南西','信義永吉','信義虎林','信義通化','內壢忠孝','南投復興','台中中科','台中勤美','台中北平','台中大甲','台中大里','台中東山','台中東海','台中豐原','台中逢甲','台中黎明','台北大安','台北大巨蛋','台北石牌','台北萬芳','台北西湖','台南東寧','台南民生','台南永康','嘉義文化','基隆廟口','士林捷運','宜蘭礁溪','彰化員林','彰化彰基','忠孝敦化','斗六中山','新店民權','新竹民生','新竹清大','新莊幸福','板橋中正','林口長庚','桃園中正','桃園藝文','楊梅大成','永和永安市場','汐止中興','站前南陽','竹北勝利','竹北博愛','羅東民權','苗栗頭份','蘆洲光華','高雄巨蛋','高雄瑞隆','高雄美麗島'];

// ===== 一次性設定／查詢工具（在編輯器上方選單選擇後按執行）=====
function setup()     { getSpreadsheet_(); getFolder_(); getProductsSheet_(); getStoresSheet_(); showLinks(); }
function showLinks() {
  const p = props_();
  const ssId = p.getProperty('SPREADSHEET_ID');
  const fdId = p.getProperty('DRIVE_FOLDER_ID');
  Logger.log('試算表：' + (ssId ? 'https://docs.google.com/spreadsheets/d/' + ssId : '尚未建立'));
  Logger.log('附件資料夾：' + (fdId ? 'https://drive.google.com/drive/folders/' + fdId : '尚未建立'));
}

// ===== 自動建立／取得 試算表與 Drive 資料夾（ID 存在 Script Properties）=====
function props_() { return PropertiesService.getScriptProperties(); }

function getSpreadsheet_() {
  const p = props_();
  const id = p.getProperty('SPREADSHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* 被刪了就重建 */ } }
  const ss = SpreadsheetApp.create(CONFIG.ASSET_NAME);
  p.setProperty('SPREADSHEET_ID', ss.getId());
  return ss;
}

function getFolder_() {
  const p = props_();
  const id = p.getProperty('DRIVE_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 被刪了就重建 */ } }
  const folder = DriveApp.createFolder(CONFIG.ASSET_NAME + ' 附件');
  p.setProperty('DRIVE_FOLDER_ID', folder.getId());
  return folder;
}

// ===== 品名主檔（products 分頁，可直接在試算表編輯）=====
function getProductsSheet_() {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(CONFIG.PRODUCTS_SHEET);
  if (!sh) sh = ss.insertSheet(CONFIG.PRODUCTS_SHEET);
  if (sh.getLastRow() === 0) {
    sh.appendRow(['name', 'mat']);
    PRODUCTS_SEED.forEach(p => sh.appendRow(p));   // 首次自動帶入去重後的初始清單
  }
  return sh;
}
function listProducts_() {
  const sh = getProductsSheet_();
  const v = sh.getDataRange().getValues();
  if (v.length <= 1) return [];
  return v.slice(1)
    .filter(r => String(r[0] || '').trim() !== '')
    .map(r => ({ name: String(r[0]), mat: String(r[1] == null ? '' : r[1]) }));
}
// 管理端批次覆寫主檔（body.products = [{name,mat}, ...]）
function saveProducts_(body) {
  const list = (body.products || []).filter(p => p && String(p.name || '').trim() !== '');
  const sh = getProductsSheet_();
  sh.clearContents();
  sh.appendRow(['name', 'mat']);
  list.forEach(p => sh.appendRow([String(p.name), String(p.mat || '')]));
  return { saved: true, count: list.length };
}

// ===== 門市主檔（stores 分頁：name／supervisor 兩欄，可直接在試算表編輯）=====
function getStoresSheet_() {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(CONFIG.STORES_SHEET);
  if (!sh) sh = ss.insertSheet(CONFIG.STORES_SHEET);
  if (sh.getLastRow() === 0) {
    sh.appendRow(['name', 'supervisor', 'region']);
    STORES_SEED.forEach(n => sh.appendRow([n, '', '']));   // 首次自動帶入初始門市清單
  } else {
    if (sh.getLastColumn() < 2) sh.getRange(1, 2).setValue('supervisor');   // 舊資料只有一欄 → 補督導欄
    if (sh.getLastColumn() < 3) sh.getRange(1, 3).setValue('region');       // 再補區域欄
  }
  return sh;
}
// 門市名稱清單（維持舊格式，給既有前端用）
function listStores_() {
  return listStoreDir_().map(r => r.name);
}
// 門市＋督導＋區域 [{name, sup, region}]
function listStoreDir_() {
  const sh = getStoresSheet_();
  const v = sh.getDataRange().getValues();
  if (v.length <= 1) return [];
  return v.slice(1)
    .map(r => ({ name: String(r[0] || '').trim(), sup: String(r[1] || '').trim(), region: String(r[2] || '').trim() }))
    .filter(r => r.name !== '');
}
// 區域顯示順序（依門市清單出現順序）
function regionOrder_() {
  const seen = {}, out = [];
  listStoreDir_().forEach(r => { if (r.region && !seen[r.region]) { seen[r.region] = 1; out.push(r.region); } });
  return out;
}
// 某門市的負責督導（找不到回空字串；比對忽略「店」字尾）
function supOf_(store) {
  const list = listStoreDir_(), key = normStore_(store);
  const hit = list.filter(r => r.name === store)[0] || list.filter(r => normStore_(r.name) === key)[0];
  return hit ? hit.sup : '';
}
// 管理端批次覆寫門市主檔
// body.stores 可為 ['門市A', ...]、[['門市A','督導','區域'], ...] 或 [{name,sup,region}, ...]
function saveStores_(body) {
  const seen = {}, list = [];
  (body.stores || []).forEach(row => {
    let name = '', sup = '', region = '';
    if (Array.isArray(row)) {
      name = String(row[0] || '').trim(); sup = String(row[1] || '').trim(); region = String(row[2] || '').trim();
    } else if (row && typeof row === 'object') {
      name = String(row.name || '').trim();
      sup = String(row.sup || row.supervisor || '').trim();
      region = String(row.region || '').trim();
    } else { name = String(row || '').trim(); }
    if (!name || seen[name]) return;
    seen[name] = true;
    list.push([name, sup, region]);
  });
  const sh = getStoresSheet_();
  sh.clearContents();
  sh.appendRow(['name', 'supervisor', 'region']);
  list.forEach(r => sh.appendRow(r));
  return { saved: true, count: list.length };
}

// ===== 門市／督導主檔＝Google 試算表「門店資料表_UG」（三套系統共用）=====
// 文宣申請／修繕進度／本系統都同步自這份試算表；本系統仍可在「資料維護」手動增修，
// 同步時**只新增與更新，永不刪除**手動加的門市。
const MASTER_SHEET = {
  ID:  '1MMsKbGNR1gEnI04TLBpv3SR47bqh5CYrd1RSVwohdT4',   // Script Property: MASTER_SHEET_ID 可覆寫
  GID: 1076844819                                        // 門市資料分頁（MASTER_SHEET_GID 可覆寫）
};
const PEER_SYSTEMS = [
  { name: '文宣申請系統',
    url:  'https://script.google.com/macros/s/AKfycbwn-hiS6mPpxw3BmZCqTmH211g0AwI7KW7xiBMzWyYXdymk5eBYCeL3eRZq6kz1u9yrRw/exec',
    auth: { token: 'pr_kQ7mZ2xV9tLpA4nBwR8sYcEf' } },
  { name: '修繕進度系統',
    url:  'https://script.google.com/macros/s/AKfycbwF7YapsErRssEKCC_NkcxdlztXaJ_NKLi6LjJ2EvFCxn2U_FmW1I4oCrQ23uqhjcLh5g/exec',
    auth: { adminKey: 'UGfix-7Q2x9' } }
];
function normStore_(s) { return String(s == null ? '' : s).trim().replace(/店$/, ''); }
function masterSheet_() {
  const p = props_();
  const id  = p.getProperty('MASTER_SHEET_ID')  || MASTER_SHEET.ID;
  const gid = Number(p.getProperty('MASTER_SHEET_GID') || MASTER_SHEET.GID);
  const ss = SpreadsheetApp.openById(id);
  const hit = ss.getSheets().filter(sh => sh.getSheetId() === gid)[0];
  return hit || ss.getSheets()[0];
}
// 讀主檔 → [{name, sup, region}]（同門市直營／加盟兩列只取一筆；標題列自動偵測）
function masterStores_() {
  const values = masterSheet_().getDataRange().getValues();
  let hr = -1, cStore = -1, cSup = -1, cRegion = -1;
  for (let i = 0; i < Math.min(values.length, 12); i++) {
    const row = values[i].map(x => String(x == null ? '' : x).replace(/\s/g, ''));
    const si = row.indexOf('門市');
    const pi = row.map(x => x.indexOf('督導') >= 0).indexOf(true);
    if (si >= 0 && pi >= 0) { hr = i; cStore = si; cSup = pi; cRegion = row.indexOf('區域'); break; }
  }
  if (hr < 0) throw new Error('門店資料表找不到「門市」與「督導」欄位（請確認分頁 gid）');
  const out = [], idx = {};
  for (let i = hr + 1; i < values.length; i++) {
    const name = String(values[i][cStore] == null ? '' : values[i][cStore]).replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const sup = String(values[i][cSup] == null ? '' : values[i][cSup]).replace(/\s+/g, ' ').trim();
    const region = cRegion >= 0 ? String(values[i][cRegion] == null ? '' : values[i][cRegion]).replace(/\s+/g, ' ').trim() : '';
    const key = normStore_(name);
    if (idx[key]) { if (sup && !idx[key].sup) idx[key].sup = sup; continue; }
    const rec = { name: name, sup: sup, region: region };
    idx[key] = rec; out.push(rec);
  }
  if (!out.length) throw new Error('門店資料表沒有讀到任何門市');
  return out;
}
function syncStoresFromMaster_(body) {
  const master = masterStores_();
  const cur = listStoreDir_();
  const idx = {};                                   // 正規化門市名 → 目前這裡的名稱
  cur.forEach(r => { idx[normStore_(r.name)] = r; });
  // 新門市要不要帶「店」字尾：跟著本系統既有清單的多數寫法走（避免同一份清單兩種命名）
  const useSuffix = cur.length ? (cur.filter(r => /店$/.test(r.name)).length * 2 >= cur.length) : true;
  const added = [], changed = [], moved = [], seen = {};
  master.forEach(rec => {
    const key = normStore_(rec.name);
    if (!key) return;
    seen[key] = 1;
    let row = idx[key];
    if (!row) {                                     // 主檔有、這裡沒有 → 新增
      row = { name: useSuffix ? rec.name : key, sup: '', region: '' };
      idx[key] = row; cur.push(row); added.push(row.name);
    }
    if (rec.sup && row.sup !== rec.sup) { row.sup = rec.sup; changed.push(row.name + '→' + rec.sup); }
    if (rec.region) {
      if (row.region && row.region !== rec.region) moved.push(row.name + '：' + row.region + '→' + rec.region);
      row.region = rec.region;
    }
  });
  const onlyHere = cur.filter(r => !seen[normStore_(r.name)]).map(r => r.name);
  saveStores_({ stores: cur.map(r => [r.name, r.sup, r.region || '']) });
  props_().setProperty('STORE_SYNC_AT', new Date().toISOString());
  const res = {
    stores: cur.length, added: added, supervisorChanged: changed, regionMoved: moved,
    onlyHere: onlyHere, at: props_().getProperty('STORE_SYNC_AT')
  };
  if (!(body && body.noFanout)) res.peers = fanoutSync_();
  return res;
}
// 同步後通知另外兩套系統也各自去主檔同步一次（失敗不影響本系統）
function fanoutSync_() {
  return PEER_SYSTEMS.map(p => {
    try {
      const res = UrlFetchApp.fetch(p.url, {
        method: 'post', contentType: 'application/json',
        payload: JSON.stringify(Object.assign({ action: 'syncStores', noFanout: true }, p.auth)),
        muteHttpExceptions: true
      });
      const j = JSON.parse(res.getContentText());
      const d = j.data || j;
      return { system: p.name, ok: !!j.ok, stores: d.stores || 0,
               added: (d.added || []).length, changed: (d.supervisorChanged || []).length, error: j.error || '' };
    } catch (e) { return { system: p.name, ok: false, error: String((e && e.message) || e) }; }
  });
}
// 編輯器工具：確認主檔讀得到
function checkMasterSheet() {
  const list = masterStores_();
  Logger.log('主檔門市數：' + list.length);
  Logger.log(JSON.stringify(list.slice(0, 3)));
  return list.length;
}
// 每日自動同步：編輯器左側「觸發條件」新增 → 函式 dailySyncStores、時間驅動、每日
function dailySyncStores() {
  try { Logger.log('門市同步完成：' + JSON.stringify(syncStoresFromMaster_({ noFanout: true }))); }
  catch (e) { Logger.log('門市同步失敗：' + e); }
}

// ===== 入口 =====
function doGet() {
  return json_({ ok: true, data: { service: 'store-anomaly', time: new Date().toISOString() } });
}

// ===== 防重複送出 =====
function submitCid_(v) { return String(v || '').replace(/[^\w-]/g, '').slice(0, 64); }
function md5_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(s), Utilities.Charset.UTF_8)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}
function rememberSubmit_(cache, cid, dupKey, val) {
  const v = JSON.stringify(val);
  try { if (cid) cache.put('idem_' + cid, v, 21600); } catch (e) {}   // 同一次送出：6 小時內重送都認得
  try { cache.put(dupKey, v, 600); } catch (e) {}                      // 內容完全相同：10 分鐘內視為重複
}
function priorSubmit_(cache, cid, dupKey) {
  let v = null;
  try { v = JSON.parse((cid && cache.get('idem_' + cid)) || cache.get(dupKey) || 'null'); } catch (e) { v = null; }
  if (!v || !v.case) return null;
  return Object.assign({}, v.case, { mail: v.mail || null, line: v.line || null, duplicate: true, pending: !v.done });
}
// 門市端送出後連線中斷時，用 cid 查「這一筆到底有沒有成立」
function submitStatus_(body) {
  const cid = submitCid_(body.cid);
  let v = null;
  try { v = JSON.parse((cid && CacheService.getScriptCache().get('idem_' + cid)) || 'null'); } catch (e) { v = null; }
  if (!v || !v.case) return { found: false };
  return Object.assign({ found: true }, v.case, { mail: v.mail || null, line: v.line || null, pending: !v.done });
}
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    // LINE webhook 呼叫：帶 events 陣列、沒有我們的 token。擷取 groupId/userId 並回覆到聊天室。
    if (Array.isArray(body.events)) { handleWebhook_(body.events); return json_({ ok: true }); }
    if (body.token !== CONFIG.API_TOKEN) return json_({ ok: false, error: '未授權' });
    // 管理權限動作：需要正確的管理密碼（門市夥伴只能 create / 讀品名主檔）
    const adminActions = ['thumbs', 'requestSupp', 'cancelSupp', 'list', 'update', 'batchLine', 'delete', 'pushTest', 'saveLine', 'saveProducts', 'saveStores', 'diagLine', 'capturedIds', 'repairCaseNos', 'setCapture'];
    if (adminActions.indexOf(body.action) >= 0 && body.adminPass !== CONFIG.ADMIN_PASSWORD) {
      return json_({ ok: false, error: '管理密碼錯誤' });
    }
    switch (body.action) {
      case 'list':         return json_({ ok: true, data: listCases_() });
      case 'create':       return json_({ ok: true, data: createCase_(body) });
      case 'submitStatus': return json_({ ok: true, data: submitStatus_(body) });
      case 'listMine':     return json_({ ok: true, data: listMine_(body) });        // 門市：查自己門市的案件
      case 'update':       return json_({ ok: true, data: updateCase_(body) });
      case 'batchLine':    return json_({ ok: true, data: batchLine_(body) });         // 批次更新結束：把這一批的異動合併成一則 LINE
      case 'delete':       return json_({ ok: true, data: deleteCase_(body) });        // 刪除案件
      case 'pushTest':     return json_({ ok: true, data: pushTest_(body) });
      case 'saveLine':     return json_({ ok: true, data: saveLine_(body) });
      case 'products':     return json_({ ok: true, data: listProducts_() });       // 門市端載入下拉用
      case 'saveProducts': return json_({ ok: true, data: saveProducts_(body) });    // 管理端批次覆寫主檔
      case 'stores':       return json_({ ok: true, data: listStores_() });          // 門市端載入門市下拉用（純名稱，相容舊前端）
      case 'storeDir':     return json_({ ok: true, data: { list: listStoreDir_(), regionOrder: regionOrder_(), syncAt: props_().getProperty('STORE_SYNC_AT') || '' } });  // 門市＋督導＋區域
      case 'saveStores':   return json_({ ok: true, data: saveStores_(body) });      // 管理端批次覆寫門市主檔
      case 'syncStores':   return json_({ ok: true, data: syncStoresFromMaster_(body) });  // 從門店資料表同步門市／督導
      case 'diagLine':     return json_({ ok: true, data: diagLine_() });             // 診斷：檢查後端 LINE 設定與目標推播結果
      case 'capturedIds':  return json_({ ok: true, data: getCapturedIds_() });        // 查詢 webhook 擷取到的 group/user ID
      case 'repairCaseNos':return json_({ ok: true, data: repairCaseNos_() });          // 一鍵修復歷史重複案號
      case 'setCapture':   return json_({ ok: true, data: setCapture_(body) });          // 開/關 webhook 擷取 ID 模式
      case 'thumbs':       return json_({ ok: true, data: thumbs_(body) });        // 管理：匯出 Excel 用的附件縮圖
      // ── 補件 ──
      case 'requestSupp':  return json_({ ok: true, data: requestSupp_(body) });   // 管理：要求門市補件（寄 Email）
      case 'cancelSupp':   return json_({ ok: true, data: cancelSupp_(body) });    // 管理：取消補件要求
      case 'suppPending':  return json_({ ok: true, data: suppPending_(body) });   // 門市：本店待補件清單
      case 'suppGet':      return json_({ ok: true, data: suppGet_(body) });       // 門市：用連結代碼讀取補件內容
      case 'suppSubmit':   return json_({ ok: true, data: suppSubmit_(body) });    // 門市：送出補件
      default:             return json_({ ok: false, error: '未知 action：' + body.action });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ===== LINE webhook：擷取群組/使用者 ID =====
// 把 /exec 設為 LINE 的 Webhook URL 後，群組訊息或加入事件會打到這裡。
// 我們取出 groupId/roomId/userId：存進 Script Properties（保留最近 20 筆），並回覆到聊天室方便直接複製。
function handleWebhook_(events) {
  const p = props_();
  // 擷取模式預設關閉：不回覆、不擷取，避免 bot 在群組裡一直回 groupId。
  // 需要抓新群組/個人 ID 時，用 setCapture 動作打開(on)，抓完再關。
  if (p.getProperty('CAPTURE_ON') !== '1') return;
  const token = lineCfg_().token;
  let captured = [];
  try { captured = JSON.parse(p.getProperty('CAPTURED_IDS') || '[]'); } catch (e) { captured = []; }

  (events || []).forEach(ev => {
    const src = ev.source || {};
    const id = src.groupId || src.roomId || src.userId || '';
    if (!id) return;
    const kind = src.groupId ? 'group' : (src.roomId ? 'room' : 'user');
    captured.unshift({ kind: kind, id: id, event: ev.type || '', at: new Date().toISOString() });

    // 回覆 ID 到聊天室（需要有 token 與 replyToken；reply 不需目標 ID）
    if (token && ev.replyToken) {
      const label = kind === 'group' ? '群組 groupId' : (kind === 'room' ? '多人聊天 roomId' : '個人 userId');
      const text = '✅ 本' + (kind === 'group' ? '群組' : (kind === 'room' ? '聊天室' : '對話')) +
        '的推播目標 ID（' + label + '）：\n' + id +
        '\n\n請把這串貼到系統「LINE 通知設定 → 推播目標 ID」並按「儲存設定」。';
      try {
        UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
          method: 'post', contentType: 'application/json',
          headers: { Authorization: 'Bearer ' + token },
          payload: JSON.stringify({ replyToken: ev.replyToken, messages: [{ type: 'text', text: text }] }),
          muteHttpExceptions: true
        });
      } catch (e) { /* 回覆失敗不影響擷取 */ }
    }
  });

  p.setProperty('CAPTURED_IDS', JSON.stringify(captured.slice(0, 20)));
}
function getCapturedIds_() {
  try { return JSON.parse(props_().getProperty('CAPTURED_IDS') || '[]'); } catch (e) { return []; }
}
// 開/關擷取模式（body.on = true/false）。關閉時 webhook 不回覆、不擷取。
function setCapture_(body) {
  props_().setProperty('CAPTURE_ON', body.on ? '1' : '0');
  return { captureOn: !!body.on };
}

// ===== 資料表 =====
function getSheet_() {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) sh = ss.insertSheet(CONFIG.SHEET_NAME);
  if (sh.getLastRow() === 0) sh.appendRow(HEADERS);
  else if (sh.getLastColumn() < HEADERS.length) {   // 舊表補上新欄位標題（supp / history）
    const cur = sh.getLastColumn();
    sh.getRange(1, cur + 1, 1, HEADERS.length - cur).setValues([HEADERS.slice(cur)]);
  }
  // 把日期欄(date/mfg/exp)設為純文字，避免被試算表自動轉成 Date(時區位移/篩選問題)。只需做一次。
  if (props_().getProperty('DATE_COLS_TEXT') !== '1') {
    ['date', 'mfg', 'exp'].forEach(function (f) {
      sh.getRange(1, HEADERS.indexOf(f) + 1, sh.getMaxRows(), 1).setNumberFormat('@');
    });
    props_().setProperty('DATE_COLS_TEXT', '1');
  }
  return sh;
}

function rowToObj_(row) {
  const o = {};
  HEADERS.forEach((h, i) => { o[h] = row[i] !== undefined ? row[i] : ''; });
  ['date', 'mfg', 'exp'].forEach(function (f) { o[f] = ymdStr_(o[f]); });   // 統一輸出 yyyy-MM-dd
  try { o.media = o.mediaUrls ? JSON.parse(o.mediaUrls) : []; } catch (e) { o.media = []; }
  delete o.mediaUrls;
  try { o.supp = o.supp ? JSON.parse(o.supp) : null; } catch (e) { o.supp = null; }
  try { o.history = o.history ? JSON.parse(o.history) : []; } catch (e) { o.history = []; }
  if (o.createdAt && Object.prototype.toString.call(o.createdAt) === '[object Date]') o.createdAt = o.createdAt.toISOString();
  return o;
}

// 把任何形式的日期值統一成 yyyy-MM-dd 字串(Date 物件→格式化；字串→取前10碼；空→空)
function ymdStr_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, getTz_(), 'yyyy-MM-dd');
  }
  const s = String(v);
  const m = s.match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : s;
}
let TZ_;
function getTz_() {
  if (!TZ_) { try { TZ_ = getSpreadsheet_().getSpreadsheetTimeZone(); } catch (e) { TZ_ = 'Asia/Taipei'; } }
  return TZ_ || 'Asia/Taipei';
}

function listCases_() {
  const sh = getSheet_();
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];
  return values.slice(1)
    .map(rowToObj_)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)); // 新到舊
}

function pad3_(n) { return String(n).padStart(3, '0'); }

function genCaseNo_(sh, store, date) {
  const base = String(date).replace(/-/g, '');
  const prefix = store + base;
  const rows = sh.getDataRange().getValues().slice(1);
  let seq = 0;
  // 用「案件編號」欄(文字)的前綴計數；日期欄會被試算表轉成 Date 物件，直接比對日期會失敗導致每筆都算 001
  rows.forEach(r => { if (String(r[0]).indexOf(prefix) === 0) seq++; });
  return prefix + pad3_(seq + 1);
}

// 一鍵修復歷史重複案號：依列順序(=建立順序)，把同前綴(門市+日期)的案號重編為 001、002…
function repairCaseNos_() {
  const sh = getSheet_();
  const values = sh.getDataRange().getValues();
  const caseCol = HEADERS.indexOf('caseNo');
  const counter = {};
  const changes = [];
  for (let i = 1; i < values.length; i++) {
    const caseNo = String(values[i][caseCol] || '');
    if (!caseNo) continue;
    const prefix = caseNo.replace(/\d{1,3}$/, '');   // 去掉尾端 3 碼序號，留下 門市+日期
    counter[prefix] = (counter[prefix] || 0) + 1;
    const newNo = prefix + pad3_(counter[prefix]);
    if (newNo !== caseNo) {
      sh.getRange(i + 1, caseCol + 1).setValue(newNo);
      changes.push({ row: i + 1, from: caseNo, to: newNo });
    }
  }
  return { fixed: changes.length, changes: changes };
}

// ===== 附件上傳 Drive =====
function uploadMedia_(media) {
  if (!media || !media.length) return [];
  const folder = getFolder_();
  return media.map(m => {
    let b64 = m.data || '';
    let mime = m.type === 'video' ? 'video/mp4' : 'image/jpeg';
    const match = /^data:([^;]+);base64,(.*)$/.exec(b64);
    if (match) { mime = match[1]; b64 = match[2]; }
    const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, m.name || ('media_' + Date.now()));
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const id = file.getId();
    return {
      type:  m.type || (mime.indexOf('video') === 0 ? 'video' : 'image'),
      name:  m.name || file.getName(),
      id:    id,                                                  // 前端用它組縮圖/預覽網址
      url:   'https://drive.google.com/thumbnail?id=' + id + '&sz=w1600', // 縮圖端點較穩定可內嵌
      view:  'https://drive.google.com/file/d/' + id + '/view'    // 點開檢視
    };
  });
}

// ===== 建立案件 =====
function createCase_(body) {
  // 蜜罐：機器人若填了隱藏欄位 hp → 直接忽略(不儲存、不推播)
  if (body.hp) return { caseNo: '', ignored: true };
  const c = body.case || {};
  const store = String(c.store || '');
  // 同門市 10 秒內僅能送一筆，避免重複點送/洗版
  const cache = CacheService.getScriptCache();
  const rlKey = 'rl_' + store;
  // 防重複：同一次送出（cid）或 10 分鐘內內容完全相同 → 直接回傳已成立的那一筆，不再新增
  const cid = submitCid_(body.cid);
  const dupKey = 'dup_' + md5_([c.store, c.date, c.name, c.mat, c.qty, c.cls, c.desc].join('|'));
  const prior = priorSubmit_(cache, cid, dupKey);
  if (prior) return prior;
  if (store && cache.get(rlKey)) throw new Error('送太快了，請 10 秒後再送出');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // 序列化，避免跨門市同時送出時案號重複
  try {
    const prior2 = priorSubmit_(cache, cid, dupKey);   // 等鎖期間，前一次送出可能剛完成
    if (prior2) return prior2;
    const sh = getSheet_();
    const uploaded = uploadMedia_(body.media);
    const caseNo = genCaseNo_(sh, c.store, c.date);
    const obj = {
      caseNo: caseNo, date: c.date || '', store: c.store || '', name: c.name || '',
      mat: c.mat || '', mfg: c.mfg || '', exp: c.exp || '', qty: c.qty || '',
      cls: c.cls || '', desc: c.desc || '',
      mediaUrls: JSON.stringify(uploaded),
      handle: '', method: '', result: '', status: 'pend',
      createdAt: new Date().toISOString()
    };
    sh.appendRow(HEADERS.map(h => (obj[h] !== undefined ? obj[h] : '')));
    if (store) cache.put(rlKey, '1', 10);   // 成功後設 10 秒冷卻
    const saved = rowToObj_(HEADERS.map(h => obj[h]));
    rememberSubmit_(cache, cid, dupKey, { case: saved });   // 案件已成立 → 先記下來，之後任何重送都回傳這一筆
    // 以下通知失敗都不影響「案件已成立」：一律回傳成功，並把通知結果帶回前端
    let line = { ok: false, reason: '' };
    try {
      const pr = pushLine_(obj, uploaded, lineCfg_());   // 用後端儲存的 LINE 設定，任何門市裝置送出都會通知
      const rs = (pr && pr.results) || [];
      line.ok = rs.length > 0 && rs.every(r => r.code === 200);
      if (!line.ok) line.reason = rs.length ? 'LINE 回應 ' + rs.map(r => r.code).join(',') : '未設定 LINE 通知';
    } catch (e) { line.reason = String(e && e.message || e); }
    // 新案 → 受理信只寄門市（督導與總部人員看 LINE）；結果回傳給前端顯示「信寄到哪裡」
    const mail = statusMail_(obj, '');
    rememberSubmit_(cache, cid, dupKey, { case: saved, mail: mail, line: line, done: true });
    return Object.assign({}, saved, { mail: mail, line: line });
  } finally {
    lock.releaseLock();
  }
}

// ===== 更新處理結果 =====
function updateCase_(body) {
  const sh = getSheet_();
  const values = sh.getDataRange().getValues();
  const col = HEADERS.indexOf('caseNo');
  // 審核人員可調整的欄位：品名/料號/數量/分類/製造/有效 ＋ 處理三欄與狀態。只更新「有帶到」的欄位。
  const editable = ['name', 'mat', 'qty', 'cls', 'mfg', 'exp', 'handle', 'method', 'result', 'status'];
  for (let i = 1; i < values.length; i++) {
    if (values[i][col] === body.caseNo) {
      const row = i + 1;
      const old = rowToObj_(values[i]);
      // 待補件中的案件：只要這次有填／改「異常品處理、處理方式、處理結果」任一欄 → 視為不再需要補件，
      //   狀態依三欄內容改為處理中／已處理，補件要求自動取消（門市手上的補件連結失效）。
      //   沒動到這三欄（只改品名、數量等）→ 維持待補件。狀態由後端判斷，不採用前端帶來的值。
      let suppAuto = false;
      if (old.status === 'supp' && !body.forceStatus) {
        const proc = ['handle', 'method', 'result'];
        const touched = proc.some(f => body[f] !== undefined && String(body[f] || '') !== String(old[f] || ''));
        const val = f => String(body[f] !== undefined ? (body[f] || '') : (old[f] || '')).trim();
        const filled = proc.filter(f => val(f)).length;
        if (touched && filled) {
          body.status = filled === 3 ? 'done' : 'doing';
          suppAuto = true;
          if (old.supp) sh.getRange(row, HEADERS.indexOf('supp') + 1).setValue(JSON.stringify(Object.assign({}, old.supp, { token: '', closedAt: new Date().toISOString(), closedBy: '已填處理欄位' })));
        } else if (body.status !== undefined) body.status = 'supp';
      }
      editable.forEach(f => {
        if (body[f] !== undefined) sh.getRange(row, HEADERS.indexOf(f) + 1).setValue(body[f]);
      });
      const now = rowToObj_(sh.getRange(row, 1, 1, HEADERS.length).getValues()[0]);
      // 處理方式有變更（例：廠商原說換貨，後來沒貨改折讓）→ 也要通知門市與督導
      const oldMethod = String(old.method || '').trim(), newMethod = String(now.method || '').trim();
      const methodChanged = body.method !== undefined && newMethod && newMethod !== oldMethod;
      // 本次儲存實際改動了哪些欄位 → 信件最上方「本次更新」框＋明細表黃底粗體
      const LBL = { name: '品名', qty: '異常數量', handle: '異常品處理', method: '處理方式', result: '處理結果' };
      const chgList = [];
      if (now.status !== old.status) chgList.push(['狀態', statusName_(old.status) + ' → ' + statusName_(now.status)]);
      ['handle', 'method', 'result', 'name', 'qty'].forEach(f => {
        const a = String(old[f] || '').trim(), b = String(now[f] || '').trim();
        if (body[f] !== undefined && a !== b) chgList.push([LBL[f], f === 'result' ? (b || '（已清除）') : ((a || '（未填）') + ' → ' + (b || '（已清除）'))]);
      });
      const mOpt = { changes: chgList };
      if (methodChanged) mOpt.methodFrom = oldMethod;
      if (methodChanged && !(body.status !== undefined && body.status !== old.status)) {
        // 狀態沒變、只有處理方式變 → 單獨寄一封「處理方式變更」通知
        const mail = statusMail_(now, now.status, Object.assign({ tag: '處理方式變更',
          lead: '貴門市回報的物料異常案件，處理方式' + (oldMethod ? '已由「' + oldMethod + '」變更為「' + newMethod + '」' : '已確定為「' + newMethod + '」') + '，請看下方黃色標示的「本次更新」：' }, mOpt));
        mail.kind = 'method';
        lineOrDefer_(body, '🔁 處理方式變更', now, chgList, mail);
        addHistory_(sh, row, old.history, '處理方式 ' + (oldMethod || '（未填）') + ' → ' + newMethod, mail.note);
        return Object.assign(rowToObj_(sh.getRange(row, 1, 1, HEADERS.length).getValues()[0]), { mail: mail });
      }
      if (body.status !== undefined && body.status !== old.status) {
        // 狀態變更 → Email 通知門市（副本督導）；寄信結果寫進處理歷程，寄信失敗不影響儲存
        const mail = statusMail_(now, old.status, Object.assign({}, mOpt, suppAuto ? { lead: '貴門市回報的物料異常案件，總部已開始處理，狀態更新為「' + statusName_(body.status) + '」，不需要再補件：' } : null));
        lineOrDefer_(body, LINE_HEAD_[now.status] || '🔔 狀態更新', now, chgList, mail);
        addHistory_(sh, row, old.history, '狀態 ' + statusName_(old.status) + ' → ' + statusName_(body.status),
          (suppAuto ? '已填處理欄位，補件要求自動取消｜' : '') + (methodChanged && oldMethod ? '處理方式 ' + oldMethod + ' → ' + newMethod + '｜' : '') + mail.note);
        return Object.assign(rowToObj_(sh.getRange(row, 1, 1, HEADERS.length).getValues()[0]), { mail: mail });
      }
      return now;
    }
  }
  throw new Error('找不到案件：' + body.caseNo);
}

// ===== 刪除案件 =====
function deleteCase_(body) {
  const sh = getSheet_();
  const values = sh.getDataRange().getValues();
  const col = HEADERS.indexOf('caseNo');
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][col]) === String(body.caseNo)) {
      sh.deleteRow(i + 1);   // 刪除整列（Drive 附件保留在資料夾，不一併刪除）
      return { deleted: true, caseNo: body.caseNo };
    }
  }
  return { deleted: false, caseNo: body.caseNo };
}

// ===== LINE 設定（存在 Script Properties，全門市共用）=====
function lineCfg_() {
  const p = props_();
  return {
    token:    p.getProperty('LINE_TOKEN')    || CONFIG.LINE_TOKEN,
    to:       p.getProperty('LINE_TO')       || CONFIG.LINE_TO,
    template: p.getProperty('LINE_TEMPLATE') || CONFIG.LINE_TEMPLATE,
    link:     p.getProperty('LINE_LINK')     || CONFIG.LINE_LINK
  };
}
function saveLine_(body) {
  const p = props_();
  const line = body.line || {};
  // 只更新「有帶到」的欄位，避免部分更新時誤清掉 token / 目標 ID
  if (line.token    !== undefined) p.setProperty('LINE_TOKEN',    String(line.token || '').trim());
  if (line.to       !== undefined) p.setProperty('LINE_TO',       String(line.to    || '').trim());
  if (line.template !== undefined) p.setProperty('LINE_TEMPLATE', String(line.template || ''));
  if (line.link     !== undefined) p.setProperty('LINE_LINK',     String(line.link || '').trim());
  return { saved: true };
}

// 依範本組訊息：把 {caseNo} 等代入欄位換成案件值。空值會代成空字串（製造/有效日期沒填即留空）。
function buildLineMsg_(obj, line) {
  const tpl  = (line && line.template) || CONFIG.LINE_TEMPLATE;
  const link = caseLink_(obj);   // {link} 固定＝管理入口(admin.html)並直接打開該案件，不受前台儲存值覆蓋
  const map = {
    '{caseNo}': obj.caseNo || '', '{name}': obj.name || '', '{qty}': obj.qty || '',
    '{mat}':    obj.mat    || '', '{mfg}':  obj.mfg  || '', '{exp}': obj.exp || '',
    '{date}':   obj.date   || '', '{desc}': obj.desc || '', '{cls}': obj.cls || '',
    '{store}':  obj.store  || '', '{link}': link     || '',
    '{supervisor}': obj.supervisor || supOf_(obj.store) || ''
  };
  let s = String(tpl);
  Object.keys(map).forEach(k => { s = s.split(k).join(map[k]); });
  return s;
}

// ===== LINE 推播 =====
// 訊息內容依「LINE 通知設定」的範本組成。
// 有填目標 ID => push 給指定對象；沒填 ID => 改用 broadcast 廣播，確保至少會通知到（修正先前沒收到通知的問題）。
function pushLine_(obj, media, line) {
  const token = (line && line.token) || CONFIG.LINE_TOKEN;
  const toRaw = (line && line.to)    || CONFIG.LINE_TO;
  if (!token) return { targets: 0, results: [] };
  const tplText = buildLineMsg_(obj, line);
  const targets = String(toRaw || '').split(',').map(s => s.trim()).filter(Boolean);
  // 新案卡片：欄位固定如下；「LINE 通知設定」的範本文字保留作為手機通知預覽，以及卡片被拒收時的備援內容
  let newFlex = null;
  try {
    newFlex = flexMsg_(tplText, flexCard_({ head: '🆕 門市物料異常通知', title: (obj.store || '-') + '｜' + (obj.name || '-'), sub: '督導：' + (supOf_(obj.store) || '-'),
      changes: [['異常說明', obj.desc || '-'], ['異常數量', obj.qty || '-']], chgTitle: '異常內容',
      info: [['案件編號', obj.caseNo], ['異常分類', obj.cls || '-'], ['異常料號', obj.mat || '-'], ['製造日期', obj.mfg || '-'], ['有效日期', obj.exp || '-'],
             ['異常日期', obj.date || '-'], ['督導', supOf_(obj.store) || '-'], ['附件', ((media || []).length) + ' 個']],
      link: caseLink_(obj), linkLabel: '查看案件' }));
  } catch (e) { newFlex = null; }
  if (newFlex) {
    const one = (url, payload) => UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token }, payload: JSON.stringify(payload), muteHttpExceptions: true });
    const sendAll = msgs => !targets.length ? [one('https://api.line.me/v2/bot/message/broadcast', { messages: msgs })]
                                            : targets.map(id => one('https://api.line.me/v2/bot/message/push', { to: id, messages: msgs }));
    let at = null; try { at = targets.length ? mentionMsg_([supOf_(obj.store)], '🆕 新物料異常｜' + (obj.store || '') + '｜' + (obj.name || '')) : null; } catch (e) { at = null; }
    let fr = [];
    if (at) { try { fr = sendAll([at, newFlex]); } catch (e) { fr = []; } }
    if (!(fr.length && fr.some(r => r.getResponseCode() === 200))) {   // 沒有 @，或 @ 版本全部被拒收 → 送不含 @ 的卡片
      try { fr = sendAll([newFlex]); } catch (e) { fr = []; }
    }
    if (fr.length && fr.every(r => r.getResponseCode() === 200))
      return { targets: targets.length, broadcast: !targets.length, flex: true, results: fr.map((r, i) => ({ to: targets[i] || '', code: 200, detail: '' })) };
    if (fr.some(r => r.getResponseCode() === 200)) // 部分對象已收到卡片 → 不再整批重送文字，回報實際結果
      return { targets: targets.length, flex: true, results: fr.map((r, i) => ({ to: targets[i] || '', code: r.getResponseCode(), detail: r.getContentText() })) };
  }
  const messages = [{ type: 'text', text: tplText }];

  if (!targets.length) {
    const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/broadcast', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ messages: messages }),
      muteHttpExceptions: true
    });
    return { targets: 0, broadcast: true, results: [{ code: res.getResponseCode(), detail: res.getContentText() }] };
  }

  const results = targets.map(id => {
    const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ to: id, messages: messages }),
      muteHttpExceptions: true
    });
    return { to: id, code: res.getResponseCode(), detail: res.getContentText() };
  });
  return { targets: targets.length, results: results };
}

// 診斷：回報後端是否已存 LINE token／目標 ID，並對每個目標實際 push 一則，回傳 LINE 的 HTTP 碼與訊息。
// 不回傳 token 內容；目標 ID 以遮罩呈現，保護隱私。
function diagLine_() {
  const cfg = lineCfg_();
  const token = cfg.token || '';
  const targets = String(cfg.to || '').split(',').map(s => s.trim()).filter(Boolean);
  const out = {
    hasToken: !!token,
    tokenLen: token.length,
    targetCount: targets.length,
    templateLen: (cfg.template || '').length,
    link: cfg.link || '',
    results: []
  };
  if (token && targets.length) {
    const msg = '【診斷】門市異常回報系統 推播測試 ' +
      Utilities.formatDate(new Date(), 'Asia/Taipei', 'HH:mm:ss');
    out.results = targets.map(id => {
      const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
        method: 'post', contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify({ to: id, messages: [{ type: 'text', text: msg }] }),
        muteHttpExceptions: true
      });
      return {
        toMasked: id.length > 7 ? (id.slice(0, 4) + '...' + id.slice(-3)) : (id.slice(0, 2) + '...'),
        code: res.getResponseCode(),
        detail: res.getContentText()
      };
    });
  }
  return out;
}

// 測試訊息：用「廣播」發送，不需任何目標 ID（會送給所有加過此官方帳號好友的人＝測試時就是你自己）
function pushTest_(body) {
  const token = (body.line && body.line.token) || lineCfg_().token;
  if (!token) return { code: 0, detail: '缺少 LINE Channel access token' };
  const msg = '【測試訊息】門市物料異常回報系統\n收到這則代表 LINE 串接成功 ✅\n時間：' +
    Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm');
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/broadcast', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ messages: [{ type: 'text', text: msg }] }),
    muteHttpExceptions: true
  });
  return { code: res.getResponseCode(), detail: res.getContentText() };
}

// ===================================================================
// ===== 補件（管理端要求 → Email 通知門市 → 門市用連結補件 → 回到處理中）=====
// ===================================================================
function statusName_(s) { return ({ pend: '待處理', doing: '處理中', supp: '待補件', done: '已處理' })[s] || s || '-'; }
function addHistory_(sh, row, hist, act, note) {
  const h = Array.isArray(hist) ? hist.slice() : [];
  h.push({ at: new Date().toISOString(), act: act, note: note || '' });
  sh.getRange(row, HEADERS.indexOf('history') + 1).setValue(JSON.stringify(h.slice(-50)));
  return h;
}
function findCase_(sh, caseNo) {
  const values = sh.getDataRange().getValues();
  const col = HEADERS.indexOf('caseNo');
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][col]) === String(caseNo)) return { row: i + 1, obj: rowToObj_(values[i]) };
  }
  throw new Error('找不到案件：' + caseNo);
}
function setField_(sh, row, f, v) { sh.getRange(row, HEADERS.indexOf(f) + 1).setValue(v); }
// 管理端深連結：LINE 卡片／通知點了直接打開該案件（admin.html?case=案號）
function caseLink_(c) {
  const base = CONFIG.LINE_LINK, no = c && c.caseNo;
  return no ? base + (base.indexOf('?') >= 0 ? '&' : '?') + 'case=' + encodeURIComponent(no) : base;
}
// 門市端「我的案件」深連結：打開就選好門市、帶入案號（門市前台，不含任何管理入口）
function mineLink_(c) {
  return siteUrl_() + '?tab=mine&store=' + encodeURIComponent(c.store || '') + '&no=' + encodeURIComponent(c.caseNo || '');
}
// 門市端「我的案件」：只回傳該門市的案件，且只給門市可看的欄位（不含處理歷程、附件、補件代碼）
function listMine_(body) {
  const store = String(body.store || '').trim();
  if (!store) return [];
  const key = normStore_(store);
  return listCases_().filter(c => c.store === store || normStore_(c.store) === key).slice(0, 300).map(c => ({
    caseNo: c.caseNo, date: c.date, store: c.store, name: c.name, mat: c.mat, qty: c.qty, cls: c.cls, desc: c.desc,
    handle: c.handle, method: c.method, result: c.result, status: c.status, createdAt: c.createdAt,
    photos: (c.media || []).length, suppItems: (c.status === 'supp' && c.supp) ? (c.supp.items || []) : [],
    suppToken: (c.status === 'supp' && c.supp && c.supp.token) ? c.supp.token : ''   // 門市可直接從「我的案件」進補件頁
  }));
}
function siteUrl_() { return props_().getProperty('SITE_URL') || SUPP.SITE_URL; }
function suppLink_(c, token) { return siteUrl_() + '?supp=' + encodeURIComponent(c.caseNo) + '&t=' + encodeURIComponent(token); }

// 門市 Email：讀「門店資料表_UG」的「門市Email」欄（直營、加盟都有）
function storeEmail_(store) {
  const cache = CacheService.getScriptCache();
  let map = null;
  try { map = JSON.parse(cache.get('STORE_EMAILS') || 'null'); } catch (e) { map = null; }
  if (!map) {
    map = {};
    const values = masterSheet_().getDataRange().getValues();
    let hr = -1, cStore = -1, cMail = -1;
    for (let i = 0; i < Math.min(values.length, 12); i++) {
      const row = values[i].map(x => String(x == null ? '' : x).replace(/\s/g, ''));
      if (row.indexOf('門市') >= 0) {
        hr = i; cStore = row.indexOf('門市');
        cMail = row.indexOf('門市Email');
        if (cMail < 0) cMail = row.map(x => /mail|信箱/i.test(x)).indexOf(true);
        break;
      }
    }
    if (hr >= 0 && cMail >= 0) {
      for (let i = hr + 1; i < values.length; i++) {
        const n = normStore_(values[i][cStore]); const m = String(values[i][cMail] || '').trim();
        if (n && m.indexOf('@') > 0) map[n] = m;        // 同店兩列（直營→加盟）以後面的為準
      }
    }
    try { cache.put('STORE_EMAILS', JSON.stringify(map), 21600); } catch (e) {}
  }
  return map[normStore_(store)] || '';
}
// 督導 Email：優先向修繕進度系統讀（同一份設定），失敗才用預設
function supEmails_() {
  const cache = CacheService.getScriptCache();
  try { const c = cache.get('SUP_EMAILS'); if (c) return JSON.parse(c); } catch (e) {}
  let map = Object.assign({}, DEFAULT_SUP_EMAILS);
  try {
    const repair = PEER_SYSTEMS.filter(p => p.name === '修繕進度系統')[0];
    if (repair) {
      const res = UrlFetchApp.fetch(repair.url, { method: 'post', contentType: 'application/json',
        payload: JSON.stringify(Object.assign({ action: 'getEmails' }, repair.auth)), muteHttpExceptions: true });
      const j = JSON.parse(res.getContentText());
      if (j.ok && j.emails) map = Object.assign(map, j.emails);
    }
  } catch (e) {}
  try { cache.put('SUP_EMAILS', JSON.stringify(map), 3600); } catch (e) {}   // 1 小時更新一次
  return map;
}
function supEmailOf_(sup) {
  const map = supEmails_(), s = String(sup || '').trim();
  if (!s) return '';
  if (map[s]) return map[s];
  const first = s.split(/\s+/)[0];
  const k = Object.keys(map).filter(k => k.indexOf(s) >= 0 || s.indexOf(k) >= 0 || k.split(/\s+/)[0] === first)[0];
  return k ? map[k] : '';
}
function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'); }

// 補件通知信（首次／催辦共用）
function sendSuppMail_(c, supp, isRemind) {
  const to = storeEmail_(c.store);
  if (!to) return { emailed: false, reason: '門店資料表找不到「' + c.store + '」的門市Email' };
  const cc = supEmailOf_(supOf_(c.store));   // 補件：寄門市、副本該門市督導（方便督導追蹤）
  const link = suppLink_(c, supp.token);
  const subject = (isRemind ? '【催辦｜請盡速補件】' : '【需補件】') + c.store + '｜' + c.name + '（' + c.caseNo + '）';
  const items = (supp.items || []).join('、') || '-';
  const rows = [['案件編號', c.caseNo], ['門市', c.store], ['品名', c.name], ['異常日期', c.date],
                ['異常數量', c.qty], ['狀況描述', c.desc], ['需補資料', items], ['總部說明', supp.note || '-']];
  let h = '<div style="font-family:sans-serif;font-size:14px;line-height:1.7;color:#2c2c2c">';
  h += '<p>' + esc_(c.store) + ' 夥伴您好：</p>';
  h += isRemind
    ? '<p>以下物料異常案件<b style="color:#c0392b">仍待補件</b>（已於 ' + esc_(fmtTw_(supp.at)) + ' 通知），補齊後總部才能繼續向廠商處理，請盡速完成：</p>'
    : '<p>總部在處理以下物料異常案件時，<b>需要門市補充資料</b>，請點下方按鈕上傳：</p>';
  h += '<table style="border-collapse:collapse">';
  rows.forEach(r => { h += '<tr><td style="padding:2px 12px 2px 0;color:#6b6b6b;white-space:nowrap;vertical-align:top">' + esc_(r[0]) + '</td><td style="padding:2px 0' + (r[0] === '需補資料' || r[0] === '總部說明' ? ';font-weight:700;color:#9a3412' : '') + '">' + esc_(r[1]) + '</td></tr>'; });
  h += '</table>';
  h += '<p style="margin-top:18px"><a href="' + link + '" style="display:inline-block;background:#2c6e49;color:#fff;padding:11px 22px;border-radius:8px;text-decoration:none;font-weight:700">👉 前往補件</a></p>';
  h += '<p style="font-size:12px;color:#888">按鈕無法點擊時，請複製此網址到瀏覽器開啟：<br>' + esc_(link) + '</p>';
  h += '<p style="color:#999;font-size:12px;margin-top:16px">（本信由 UG 門市物料異常回報系統自動發送，請勿直接回覆）</p></div>';
  const text = c.store + ' 夥伴您好：\n\n' + (isRemind ? '以下案件仍待補件，請盡速完成。' : '總部需要門市補充以下案件資料。') + '\n\n' +
    rows.map(r => r[0] + '：' + r[1]).join('\n') + '\n\n前往補件：' + link;
  const opt = { to: to, subject: subject, body: text, htmlBody: h, name: 'UG 物料異常回報系統' };
  if (cc && cc.toLowerCase() !== to.toLowerCase()) opt.cc = cc;
  MailApp.sendEmail(opt);
  return { emailed: true, to: to, cc: opt.cc || '' };
}
// ===== 狀態變更通知信（只寄門市）=====
// 收件：門店資料表「門市Email」。2026-12-17 起不副本督導（督導與總部人員看 LINE 群組）。
// 內容只放門市可看的欄位（狀態、異常品處理、處理方式、處理結果），不含管理端連結。
// ===== 信件「本次更新」標示：置頂黃底框＋粗體；明細表中有變動的列也用黃底粗體 =====
function updBoxHtml_(chg) {
  if (!chg || !chg.length) return '';
  let h = '<div style="background:#FFF4CC;border-left:5px solid #E0A100;padding:10px 14px;margin:12px 0;border-radius:4px">';
  h += '<div style="font-weight:700;color:#8A5A00;margin-bottom:4px">★ 本次更新</div>';
  chg.forEach(r => { h += '<div style="font-size:15px"><b>' + esc_(r[0]) + '：</b><b style="color:#B21F2D">' + esc_(r[1]) + '</b></div>'; });
  return h + '</div>';
}
function updBoxText_(chg) {
  if (!chg || !chg.length) return '';
  return '★★ 本次更新 ★★\n' + chg.map(r => '▶ 【' + r[0] + '】' + r[1]).join('\n') + '\n\n';
}
// opt：{ lead: 自訂開場句, tag: 自訂主旨標籤, changes: [[欄位, 變更內容]] 本次更新清單 }
function sendStatusMail_(c, oldStatus, opt0) {
  opt0 = opt0 || {};
  const to = storeEmail_(c.store);
  if (!to) return { emailed: false, reason: '門店資料表找不到「' + c.store + '」的門市Email' };
  const isNew = !oldStatus;   // 沒有舊狀態＝門市剛送出的新案（受理信）
  const from = statusName_(oldStatus), cur = statusName_(c.status);
  const lead = opt0.lead || (isNew ? '已收到貴門市回報的物料異常案件，總部將儘速處理：' : '貴門市回報的物料異常案件，狀態已更新為「' + cur + '」：');
  const subject = '【物料異常｜' + (opt0.tag || (isNew ? '已受理' : cur)) + '】' + c.store + '｜' + c.name + '（' + c.caseNo + '）';
  const rows = [['案件編號', c.caseNo], ['門市', c.store], ['品名', c.name], ['異常日期', c.date], ['異常數量', c.qty],
                ['狀態', (isNew || from === cur) ? cur : from + ' → ' + cur], ['異常品處理', c.handle || '-'],
                ['處理方式', (opt0.methodFrom ? opt0.methodFrom + ' → ' : '') + (c.method || '-')], ['處理結果', c.result || '-']];
  let h = '<div style="font-family:sans-serif;font-size:14px;line-height:1.7;color:#2c2c2c">';
  const chg = opt0.changes || [];
  const hot = {}; chg.forEach(r => { hot[r[0]] = 1; });   // 有變動的欄位 → 明細表該列黃底粗體
  h += '<p>' + esc_(c.store) + ' 夥伴您好：</p><p>' + esc_(lead) + '</p>' + updBoxHtml_(chg);
  h += '<table style="border-collapse:collapse">';
  rows.forEach(r => {
    const on = hot[r[0]];
    h += '<tr' + (on ? ' style="background:#FFF4CC"' : '') + '><td style="padding:2px 12px 2px ' + (on ? '6px' : '0') + ';color:#6b6b6b;white-space:nowrap;vertical-align:top">' + esc_(r[0]) + '</td><td style="padding:2px ' + (on ? '6px' : '0') + ' 2px 0' + (on ? ';font-weight:700' : '') + '">' + esc_(r[1]) + '</td></tr>';
  });
  const link = mineLink_(c);   // 門市端「我的案件」頁（不是管理後台）
  h += '</table><p style="margin-top:18px"><a href="' + link + '" style="display:inline-block;background:#2c6e49;color:#fff;padding:11px 22px;border-radius:8px;text-decoration:none;font-weight:700">查看案件進度（我的案件）</a></p>';
  h += '<p style="font-size:12px;color:#888">按鈕無法點擊時，請複製此網址到瀏覽器開啟：<br>' + esc_(link) + '</p>';
  h += '<p style="color:#999;font-size:12px;margin-top:16px">（本信由 UG 門市物料異常回報系統自動發送，請勿直接回覆）</p></div>';
  const text = c.store + ' 夥伴您好：\n\n' + lead + '\n\n' + updBoxText_(chg) +
    rows.map(r => r[0] + '：' + r[1]).join('\n') + '\n\n查看案件進度（我的案件）：' + link;
  const opt = { to: to, subject: subject, body: text, htmlBody: h, name: 'UG 物料異常回報系統' };
  // 目前沒有信件使用 ccSup（補件完成只寄門市）；保留參數以便日後需要副本督導時啟用
  const supCc = opt0.ccSup ? supEmailOf_(supOf_(c.store)) : '';
  if (supCc && supCc.toLowerCase() !== to.toLowerCase()) opt.cc = supCc;
  MailApp.sendEmail(opt);
  return { emailed: true, to: to, cc: opt.cc || '' };
}
// 寄信並回傳結果 { emailed, to, cc, reason, note }；note 寫進處理歷程，其餘給前端顯示
function statusMail_(c, oldStatus, opt0) {
  let r;
  try { r = sendStatusMail_(c, oldStatus, opt0); }
  catch (e) { r = { emailed: false, reason: '寄送失敗：' + String(e && e.message || e) }; }
  r.note = !r.emailed ? '未寄出通知信：' + r.reason
    : '已 Email 通知門市：' + r.to + (r.cc ? '（副本督導 ' + r.cc + '）' : '');
  return r;
}
function fmtTw_(iso) { try { return Utilities.formatDate(new Date(iso), 'Asia/Taipei', 'MM/dd HH:mm'); } catch (e) { return String(iso || ''); } }

// 管理：要求補件
function requestSupp_(body) {
  const items = (body.items || []).map(String).filter(Boolean);
  const note = String(body.note || '').trim();
  if (!items.length && !note) throw new Error('請勾選需補的資料或填寫說明');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = getSheet_();
    const f = findCase_(sh, body.caseNo), c = f.obj;
    const supp = { items: items, note: note, at: new Date().toISOString(), by: String(body.by || '管理'),
                   token: Utilities.getUuid().replace(/-/g, '').slice(0, 20), remindAt: '', remindCount: 0,
                   prevStatus: c.status === 'supp' ? ((c.supp && c.supp.prevStatus) || 'pend') : c.status };
    setField_(sh, f.row, 'supp', JSON.stringify(supp));
    setField_(sh, f.row, 'status', 'supp');
    addHistory_(sh, f.row, c.history, '要求補件', (items.join('、') + (note ? '｜' + note : '')));
    let mail;
    try { mail = sendSuppMail_(c, supp, false); } catch (e) { mail = { emailed: false, reason: String(e.message || e) }; }
    mail.line = lineUpdPush_('📎 要求門市補件', c,
      [['狀態', statusName_(c.status) + ' → 待補件'], ['需補資料', items.join('、') || '-']].concat(note ? [['總部說明', note]] : []), mail);
    return Object.assign({ caseNo: c.caseNo, status: 'supp' }, mail,
      { case: rowToObj_(sh.getRange(f.row, 1, 1, HEADERS.length).getValues()[0]) });
  } finally { lock.releaseLock(); }
}
// 管理：取消補件（回到要求前的狀態）
function cancelSupp_(body) {
  const sh = getSheet_();
  const f = findCase_(sh, body.caseNo), c = f.obj;
  if (c.status !== 'supp') return { caseNo: c.caseNo, status: c.status };
  const back = (c.supp && c.supp.prevStatus) || 'pend';
  const supp = Object.assign({}, c.supp || {}, { token: '', cancelledAt: new Date().toISOString() });
  setField_(sh, f.row, 'supp', JSON.stringify(supp));
  setField_(sh, f.row, 'status', back);
  const after = rowToObj_(sh.getRange(f.row, 1, 1, HEADERS.length).getValues()[0]);
  // 2026-12-17：取消補件不寄 Email，只推播 LINE 群組
  const mail = { emailed: false, skip: true, note: '' };
  mail.line = lineUpdPush_('↩️ 取消補件要求', after, [['狀態', '待補件 → ' + statusName_(back) + '（不需要再補件）']], null);
  mail.note = mail.line && mail.line.ok ? '已推播 LINE 群組（不寄信）' : '不寄信；LINE 未推播成功';
  addHistory_(sh, f.row, c.history, '取消補件要求', mail.note);
  return { caseNo: c.caseNo, status: back, mail: mail, case: rowToObj_(sh.getRange(f.row, 1, 1, HEADERS.length).getValues()[0]) };
}
// 給門市看的精簡案件資料（不含處理結果等內部欄位）
function suppView_(c) {
  return { caseNo: c.caseNo, store: c.store, date: c.date, name: c.name, mat: c.mat, mfg: c.mfg, exp: c.exp,
           qty: c.qty, cls: c.cls, desc: c.desc, mediaCount: (c.media || []).length,
           items: (c.supp && c.supp.items) || [], note: (c.supp && c.supp.note) || '', at: (c.supp && c.supp.at) || '',
           token: (c.supp && c.supp.token) || '' };
}
// 門市：本店待補件
function suppPending_(body) {
  const key = normStore_(body.store);
  if (!key) return [];
  return listCases_().filter(c => c.status === 'supp' && normStore_(c.store) === key && c.supp && c.supp.token).map(suppView_);
}
// 門市：用連結讀取
function suppGet_(body) {
  const c = findCase_(getSheet_(), body.caseNo).obj;
  if (c.status !== 'supp' || !c.supp || !c.supp.token) return { done: true, caseNo: c.caseNo, status: c.status };
  if (String(body.t || '') !== String(c.supp.token)) throw new Error('補件連結無效或已過期');
  return suppView_(c);
}
// 門市：送出補件
function suppSubmit_(body) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = getSheet_();
    const f = findCase_(sh, body.caseNo), c = f.obj;
    if (c.status !== 'supp' || !c.supp || !c.supp.token) throw new Error('此案件目前不需要補件（可能已補過或已取消）');
    if (String(body.t || '') !== String(c.supp.token)) throw new Error('補件連結無效或已過期');
    const items = c.supp.items || [];
    const fx = body.fields || {};
    const media = body.media || [];
    const reply = String(body.reply || '').trim();
    // 必補項目檢查
    if ((items.indexOf('照片') >= 0 || items.indexOf('批號或包裝標示照片') >= 0) && !media.some(m => m.type !== 'video')) throw new Error('請上傳照片');
    if (items.indexOf('影片') >= 0 && !media.some(m => m.type === 'video')) throw new Error('請上傳影片');
    if (items.indexOf('製造日期／有效日期') >= 0 && !(fx.mfg || fx.exp)) throw new Error('請填寫製造日期或有效日期');
    if (items.indexOf('異常數量') >= 0 && !String(fx.qty || '').trim()) throw new Error('請填寫異常數量');
    if (!media.length && !reply && !fx.mfg && !fx.exp && !fx.qty) throw new Error('請至少上傳附件或填寫補充說明');

    const changed = [];
    if (media.length) {
      const up = uploadMedia_(media);
      setField_(sh, f.row, 'mediaUrls', JSON.stringify((c.media || []).concat(up)));
      changed.push('附件 +' + up.length);
    }
    ['mfg', 'exp', 'qty'].forEach(k => {
      const v = String(fx[k] || '').trim();
      if (v && v !== String(c[k] || '')) { setField_(sh, f.row, k, v); changed.push(({ mfg: '製造日期', exp: '有效日期', qty: '數量' })[k] + '：' + v); }
    });
    if (reply) {
      setField_(sh, f.row, 'desc', (c.desc ? c.desc + '\n' : '') + '【門市補件 ' + fmtTw_(new Date().toISOString()) + '】' + reply);
      changed.push('說明：' + reply);
    }
    const supp = Object.assign({}, c.supp, { token: '', doneAt: new Date().toISOString(), reply: reply });
    setField_(sh, f.row, 'supp', JSON.stringify(supp));
    setField_(sh, f.row, 'status', SUPP.AFTER_STATUS);
    addHistory_(sh, f.row, c.history, '門市已補件', changed.join('；'));
    // Email 只寄門市（留有補件完成的紀錄）；督導與總部人員看 LINE 群組
    const after = rowToObj_(sh.getRange(f.row, 1, 1, HEADERS.length).getValues()[0]);
    const suppChg = [['門市補件內容', changed.join('；') || '-'], ['狀態', '待補件 → ' + statusName_(SUPP.AFTER_STATUS)]];
    const mail = statusMail_(after, 'supp', { tag: '已收到補件', lead: '已收到貴門市的補件資料，總部將繼續處理：', changes: suppChg });
    mail.line = lineUpdPush_('📎 門市已補件', after, suppChg, mail);
    return { ok: true, caseNo: c.caseNo, status: SUPP.AFTER_STATUS, mail: mail };
  } finally { lock.releaseLock(); }
}
// 純文字推播到既有 LINE 目標（同新案通知的對象）
// ===== LINE Flex Message（卡片式訊息）=====
// 卡片結構：彩色標題列（事件＋門市／品項）→ 黃底「本次更新」區塊（粗體紅字）→ 背景資訊 → 寄信結果 → 按鈕。
// Flex 格式若被 LINE 拒收（非 200），發送端會自動改用純文字重送，所以不會漏通知。
function flexStr_(s, n) { s = String(s == null ? '' : s).replace(/\s+$/, ''); if (!s) s = '-'; return s.length > n ? s.slice(0, n) + '…' : s; }
function flexColor_(head) {
  head = String(head || '');
  if (head.indexOf('催辦') >= 0) return '#D84315';                                        // 補件催辦：橘紅（逾期要追）
  if (head.indexOf('補件') >= 0) return '#B26A00';                                        // 補件相關：琥珀
  if (head.indexOf('待討論') >= 0 || head.indexOf('無法') >= 0) return '#AD1457';         // 卡關需決策：桃紅
  if (head.indexOf('已結案') >= 0 || head.indexOf('已處理') >= 0) return '#2E7D32';       // 完成：綠（只有完成用綠）
  if (head.indexOf('更換負責單位') >= 0 || head.indexOf('處理方式變更') >= 0) return '#6A1B9A';   // 處理方向改變：紫
  if (head.indexOf('🆕') >= 0 || head.indexOf('新修繕') >= 0) return '#1565C0';           // 新登記／新案件：藍
  return '#455A64';                                                                       // 例行狀態／進度更新：灰藍
}
// opt：{ head, title, changes:[[欄位,內容]], info:[[欄位,內容]], note:{ok,text}, link, linkLabel, chgTitle }
function flexCard_(opt) {
  var body = [];
  if (opt.changes && opt.changes.length) {
    var box = [{ type: 'text', text: opt.chgTitle || '★ 本次更新', size: 'xs', weight: 'bold', color: '#8A5A00' }];
    opt.changes.slice(0, 8).forEach(function (r) {
      box.push({ type: 'box', layout: 'vertical', margin: 'sm', contents: [
        { type: 'text', text: flexStr_(r[0], 40), size: 'xs', color: '#8A5A00' },
        { type: 'text', text: flexStr_(r[1], 500), size: 'md', weight: 'bold', color: '#B21F2D', wrap: true }
      ] });
    });
    body.push({ type: 'box', layout: 'vertical', backgroundColor: '#FFF4CC', cornerRadius: 'md', paddingAll: 'md', contents: box });
  }
  (opt.blocks || []).forEach(function (b, i) {
    if (i || body.length) body.push({ type: 'separator', margin: 'md' });
    body.push({ type: 'box', layout: 'vertical', margin: 'md', contents: [
      { type: 'text', text: flexStr_(b.title, 80), size: 'sm', weight: 'bold', color: '#2C2C2C', wrap: true },
      { type: 'text', text: flexStr_(b.main, 200), size: 'sm', weight: 'bold', color: '#B21F2D', wrap: true },
      { type: 'text', text: flexStr_(b.sub, 200), size: 'xs', color: '#888888', wrap: true }
    ] });
  });
  if (opt.info && opt.info.length) {
    if (body.length) body.push({ type: 'separator', margin: 'md' });
    opt.info.forEach(function (r, i) {
      body.push({ type: 'box', layout: 'baseline', spacing: 'sm', margin: i ? 'sm' : 'md', contents: [
        { type: 'text', text: flexStr_(r[0], 20), size: 'sm', color: '#888888', flex: 2 },
        { type: 'text', text: flexStr_(r[1], 300), size: 'sm', color: '#2C2C2C', wrap: true, flex: 5 }
      ] });
    });
  }
  if (opt.note && opt.note.text) body.push({ type: 'text', text: flexStr_(opt.note.text, 200), size: 'sm', margin: 'md', wrap: true, weight: 'bold', color: opt.note.ok ? '#2D5016' : '#B21F2D' });
  if (!body.length) body.push({ type: 'text', text: '-', size: 'sm' });
  var bubble = { type: 'bubble',
    header: { type: 'box', layout: 'vertical', backgroundColor: flexColor_(opt.head), paddingAll: 'lg', contents: [
      { type: 'text', text: flexStr_(opt.head, 60), size: 'sm', weight: 'bold', color: '#FFFFFF', wrap: true },
      { type: 'text', text: flexStr_(opt.title, 120), size: 'lg', weight: 'bold', color: '#FFFFFF', wrap: true, margin: 'xs' }
    ] },
    body: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: body } };
  if (opt.sub) bubble.header.contents.push({ type: 'text', text: flexStr_(opt.sub, 60), size: 'xs', color: '#FFFFFF', margin: 'sm' });   // 標題列第三行：督導
  if (opt.link && /^https:\/\/\S+$/.test(String(opt.link)) && String(opt.link).length <= 1000)
    bubble.footer = { type: 'box', layout: 'vertical', contents: [
      { type: 'button', style: 'primary', height: 'sm', color: '#2D5016', action: { type: 'uri', label: flexStr_(opt.linkLabel || '查看案件', 20), uri: String(opt.link) } } ] };
  return bubble;
}
function flexMsg_(alt, bubble) { return { type: 'flex', altText: flexStr_(alt, 380), contents: bubble }; }
// ── LINE 異動通知（聚焦版）──
// 第 1 行＝事件｜門市（手機通知預覽就看得到）；分隔線中間只放「本次更新」；下方才是少量背景資訊。
const LINE_HEAD_ = { done: '✅ 已處理', doing: '🔧 處理中', pend: '🔔 狀態更新', supp: '📎 待補件' };
const LINE_BAR_ = '━━━━━━━━━━';
function lineUpdText_(head, c, chg, mail) {
  const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
  const L = [head + '｜' + c.store, c.name + '（' + c.caseNo + '）', LINE_BAR_];
  (chg || []).forEach(r => L.push('▶ ' + r[0] + '：' + cut(r[1], 400)));
  L.push(LINE_BAR_);
  L.push('異常數量：' + (c.qty || '-') + '｜督導：' + (supOf_(c.store) || '-'));
  if (mail) L.push(mail.emailed ? '✉️ 已 Email 通知門市' + (mail.cc ? '（副本督導）' : '') : '⚠️ 門市通知信未寄出：' + cut(mail.reason || '原因不明', 80));
  L.push('查看案件：' + caseLink_(c));
  return L.join('\n');
}
// ── 批次更新：LINE 合併成一則 ──
// 管理端批次更新時每件帶同一個 batchId；這裡先不推播，把該件的異動暫存（快取 10 分鐘），
// 等前端呼叫 batchLine 時整批合併成一則訊息（訊息則數依「發送次數」計算，合併可以省額度）。
function batchKey_(id) { return 'bl_' + String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); }
function lineOrDefer_(body, head, c, chg, mail) {
  const id = body && body.batchId ? batchKey_(body.batchId) : '';
  if (!id || id === 'bl_') { mail.line = lineUpdPush_(head, c, chg, mail); return; }
  try {
    const cache = CacheService.getScriptCache();
    let list = []; try { list = JSON.parse(cache.get(id) || '[]'); } catch (e) { list = []; }
    list.push({ head: head, store: c.store, name: c.name, caseNo: c.caseNo, qty: c.qty, chg: chg, emailed: !!mail.emailed });
    cache.put(id, JSON.stringify(list), 600);
    mail.lineDeferred = true;
  } catch (e) { mail.line = lineUpdPush_(head, c, chg, mail); }   // 暫存失敗 → 照舊單件推播，不漏通知
}
function batchLine_(body) {
  const id = batchKey_(body.batchId), cache = CacheService.getScriptCache();
  let list = []; try { list = JSON.parse(cache.get(id) || '[]'); } catch (e) { list = []; }
  try { cache.put(id, '[]', 60); cache.remove(id); } catch (e) {}   // 先清空再移除，避免重複呼叫時再推一次
  if (!list.length) return { count: 0, line: null };
  if (list.length === 1) {   // 只有一件 → 用一般的單件卡片
    const x = list[0];
    return { count: 1, line: lineUpdPush_(x.head, x, x.chg, { emailed: x.emailed, reason: '請見案件處理歷程' }) };
  }
  const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
  const sumOf = x => (x.chg || []).map(r => r[0] + '：' + r[1]).join('；');
  const noMail = list.filter(x => !x.emailed).length;
  const mailLine = noMail ? '⚠️ ' + noMail + ' 件門市通知信未寄出，請看各案件處理歷程' : '✉️ 已 Email 通知各門市';
  const L = ['📦 批次更新｜' + list.length + ' 件案件', LINE_BAR_];
  list.forEach(x => { L.push('▶ ' + x.store + '｜' + x.name + '（' + x.caseNo + '）'); L.push('　' + cut(sumOf(x), 200) + '｜督導：' + (supOf_(x.store) || '-')); });
  L.push(LINE_BAR_); L.push(mailLine); L.push('管理：' + CONFIG.LINE_LINK);
  const flex = flexCard_({ head: '📦 批次更新', title: list.length + ' 件案件已更新',
    blocks: list.slice(0, 12).map(x => ({ title: x.store + '｜' + x.name, main: cut(sumOf(x), 200),
      sub: x.caseNo + '｜督導：' + (supOf_(x.store) || '-') + (x.emailed ? '' : '｜門市信未寄出') })),
    note: { ok: !noMail, text: (list.length > 12 ? '（另有 ' + (list.length - 12) + ' 件未列出）' : '') + mailLine },
    link: CONFIG.LINE_LINK, linkLabel: '開啟管理後台' });
  let line; try { line = pushText_(cut(L.join('\n'), 4500), flex, list.map(x => supOf_(x.store))); } catch (e) { line = { ok: false, reason: String(e && e.message || e) }; }
  return { count: list.length, line: line };
}
// 推播並回傳 { ok, reason }；任何錯誤都不影響案件儲存
function lineUpdPush_(head, c, chg, mail) {
  try {
    const flex = flexCard_({ head: head, title: c.store + '｜' + c.name, sub: '督導：' + (supOf_(c.store) || '-'), changes: chg || [],
      info: [['案件編號', c.caseNo], ['異常數量', c.qty || '-'], ['督導', supOf_(c.store) || '-']],
      note: mail ? { ok: !!mail.emailed, text: mail.emailed ? '✉️ 已 Email 通知門市' + (mail.cc ? '（副本督導）' : '') : '⚠️ 門市通知信未寄出：' + (mail.reason || '原因不明') } : null,
      link: caseLink_(c), linkLabel: '查看案件' });
    return pushText_(lineUpdText_(head, c, chg, mail), flex, [supOf_(c.store)]);
  }
  catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
}
// 有 flex 就先送卡片；LINE 回非 200（格式被拒收）時自動改送純文字，確保不漏通知
// sups＝要 @ 的督導姓名陣列（已在營運工作台綁定 LINE 的才會被 @）
function pushText_(text, flex, sups) {
  let at = null; try { at = mentionMsg_(sups, text); } catch (e) { at = null; }
  const tm = { type: 'text', text: text }, variants = [];
  if (flex) { const fm = flexMsg_(text, flex); if (at) variants.push([at, fm]); variants.push([fm]); }
  if (at) variants.push([at, tm]);
  for (let i = 0; i < variants.length; i++) {
    let r; try { r = pushMsgs_(variants[i]); } catch (e) { r = { ok: false }; }
    if (r && r.ok) return r;
  }
  return pushMsgs_([tm]);
}
// ── 督導 LINE 對照：在營運工作台綁定、同步到修繕系統；這裡每 10 分鐘向修繕系統讀一次 ──
function repairPeer_() { return PEER_SYSTEMS.filter(p => p.name === '修繕進度系統')[0]; }
function supLineIds_() {
  const cache = CacheService.getScriptCache();
  try { const c = cache.get('SUP_LINE_IDS'); if (c) return JSON.parse(c); } catch (e) {}
  let ids = {};
  try {
    const repair = repairPeer_();
    if (repair) {
      const res = UrlFetchApp.fetch(repair.url, { method: 'post', contentType: 'application/json',
        payload: JSON.stringify(Object.assign({ action: 'supLineIds' }, repair.auth)), muteHttpExceptions: true });
      const j = JSON.parse(res.getContentText());
      if (j.ok && j.ids) ids = j.ids;
    }
  } catch (e) {}
  try { cache.put('SUP_LINE_IDS', JSON.stringify(ids), 600); } catch (e) {}
  return ids;
}
function mentionMsg_(sups, headline) {
  const ids = supLineIds_(), sub = {}, tags = [], seen = {};
  (sups || []).forEach(s => {
    const id = ids[s];
    if (!id || seen[id] || tags.length >= 10) return;
    seen[id] = 1; const k = 's' + tags.length;
    sub[k] = { type: 'mention', mentionee: { type: 'user', userId: id } };
    tags.push('{' + k + '}');
  });
  if (!tags.length) return null;
  return { type: 'textV2', text: tags.join(' ') + ' ' + String(headline || '').split('\n')[0].replace(/[{}]/g, '').slice(0, 120), substitution: sub };
}

function pushMsgs_(msgs) {
  const line = lineCfg_();
  if (!line.token) return { ok: false, reason: '未設定 LINE 通知' };
  const targets = String(line.to || '').split(',').map(x => x.trim()).filter(Boolean);
  const call = (url, payload) => UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + line.token }, payload: JSON.stringify(payload), muteHttpExceptions: true });
  const codes = !targets.length ? [call('https://api.line.me/v2/bot/message/broadcast', { messages: msgs }).getResponseCode()]
    : targets.map(id => call('https://api.line.me/v2/bot/message/push', { to: id, messages: msgs }).getResponseCode());
  const ok = codes.every(x => x === 200);
  return { ok: ok, reason: ok ? '' : 'LINE 回應 ' + codes.join(',') };
}

// ===== 每日催辦（觸發條件：執行一次 installSuppTrigger 即自動每天早上 9 點跑）=====
function dailySuppReminder() {
  // 2026-12-17：催辦只推播 LINE 群組（不寄 Email）。待補件超過 REMIND_DAYS 天未補 → 催一次；
  //   之後每 REMIND_DAYS 天再催，直到門市補件完成或總部取消補件。當天到期的案件合併成一則訊息。
  const sh = getSheet_();
  const values = sh.getDataRange().getValues();
  const DAY = 24 * 3600 * 1000, now = Date.now(), gap = SUPP.REMIND_DAYS * DAY - 3 * 3600 * 1000;   // 容許 3 小時誤差（每日排程實際執行時間會前後浮動）
  const due = [];
  for (let i = 1; i < values.length; i++) {
    const c = rowToObj_(values[i]);
    if (c.status !== 'supp' || !c.supp || !c.supp.token) continue;
    const last = new Date(c.supp.remindAt || c.supp.at).getTime();
    if (!(now - last >= gap)) continue;
    due.push({ row: i + 1, c: c, n: (c.supp.remindCount || 0) + 1, days: Math.max(SUPP.REMIND_DAYS, Math.round((now - new Date(c.supp.at).getTime()) / DAY)) });
  }
  if (!due.length) { Logger.log('催辦：沒有到期的待補件案件'); return 0; }
  const L = ['⏰ 補件催辦｜' + due.length + ' 件超過 ' + SUPP.REMIND_DAYS + ' 天未補', LINE_BAR_];
  due.forEach(d => {
    L.push('▶ ' + d.c.store + '｜' + d.c.name + '（' + d.c.caseNo + '）');
    L.push('　需補：' + ((d.c.supp.items || []).join('、') || '見總部說明') + '｜已等 ' + d.days + ' 天｜第 ' + d.n + ' 次催辦｜督導：' + (supOf_(d.c.store) || '-'));
  });
  L.push(LINE_BAR_);
  L.push('請督導協助提醒門市補件（門市可從「我的案件」按「前往補件」上傳）。');
  L.push('管理：' + CONFIG.LINE_LINK);
  const rFlex = flexCard_({ head: '⏰ 補件催辦', title: due.length + ' 件超過 ' + SUPP.REMIND_DAYS + ' 天未補',
    blocks: due.slice(0, 12).map(d => ({ title: d.c.store + '｜' + d.c.name,
      main: '需補：' + ((d.c.supp.items || []).join('、') || '見總部說明'), sub: '已等 ' + d.days + ' 天｜第 ' + d.n + ' 次催辦｜督導：' + (supOf_(d.c.store) || '-') + '｜' + d.c.caseNo })),
    note: { ok: false, text: (due.length > 12 ? '（另有 ' + (due.length - 12) + ' 件未列出）' : '') + '請督導協助提醒門市補件' }, link: CONFIG.LINE_LINK, linkLabel: '開啟管理後台' });
  let pr; try { pr = pushText_(L.join('\n'), rFlex, due.map(d => supOf_(d.c.store))); } catch (e) { pr = { ok: false, reason: String(e && e.message || e) }; }
  if (!pr || !pr.ok) { Logger.log('催辦 LINE 推播失敗：' + (pr && pr.reason)); return 0; }   // 沒推成功就不記錄，隔天會再試
  due.forEach(d => {
    setField_(sh, d.row, 'supp', JSON.stringify(Object.assign({}, d.c.supp, { remindAt: new Date().toISOString(), remindCount: d.n })));
    addHistory_(sh, d.row, d.c.history, '催辦補件（第 ' + d.n + ' 次）', '已推播 LINE 群組');
  });
  Logger.log('催辦完成：LINE 推播 ' + due.length + ' 件');
  return due.length;
}
function installSuppTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailySuppReminder').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailySuppReminder').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Taipei').create();
  Logger.log('已設定每日 09:00 自動催辦');
}
// 首次授權寄信（在編輯器執行一次，會寄一封測試信給你自己）
function forceAuthMail() {
  const me = DEFAULT_SUP_EMAILS['呂韋興 Robert'];   // 測試信收件人（可改成自己的信箱）
  MailApp.sendEmail(me, 'UG 物料異常回報系統｜Email 授權測試', '收到這封信代表補件 Email 功能已授權完成。');
  Logger.log('test mail sent to ' + me);
}

// ===== 匯出 Excel 用：批次取得附件縮圖（base64，最長邊約 200px）=====
// body.ids = [Drive 檔案 id, ...]（一次最多 30 個）；回傳 { id: 'data:image/jpeg;base64,...' }，失敗的 id 不回傳
function thumbs_(body) {
  const ids = (body.ids || []).map(String).filter(x => /^[\w-]{10,}$/.test(x)).slice(0, 30);
  if (!ids.length) return {};
  const size = Math.min(Math.max(Number(body.size) || 200, 80), 400);
  const reqs = ids.map(id => ({ url: 'https://drive.google.com/thumbnail?id=' + id + '&sz=s' + size,
                               headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
                               muteHttpExceptions: true, followRedirects: true }));
  const out = {};
  let res = [];
  try { res = UrlFetchApp.fetchAll(reqs); } catch (e) { res = []; }
  res.forEach((r, i) => {
    try {
      if (r.getResponseCode() !== 200) return;
      const blob = r.getBlob(), type = String(blob.getContentType() || '');
      if (type.indexOf('image/') !== 0) return;
      out[ids[i]] = 'data:' + type + ';base64,' + Utilities.base64Encode(blob.getBytes());
    } catch (e) {}
  });
  return out;
}
