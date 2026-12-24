/**
 * 현장 일보 입력 저장 (구글 시트 '현장지도_구글시트용'에 붙여 쓰는 Apps Script)
 *
 * - input.html 이 보낸 일보를 저장합니다. 처음에는 '일보_시험' 탭에 저장하고,
 *   시트 메뉴 '일보 입력 → 저장 위치 바꾸기'로 실제 '일보' 탭에 저장하게 바꿀 수 있습니다.
 * - 현장 목록은 '현장위치' 탭의 시공중 현장과, 최근 60일 안에 일보가 있는 현장입니다.
 * - 비밀번호는 모든 현장이 같이 쓰는 하나이며, 이 코드나 시트가 아닌 '스크립트 속성'에만 보관합니다.
 *   시트 메뉴 '일보 입력 → 비밀번호 보기 / 바꾸기'에서 확인하고 바꿉니다.
 *
 * @OnlyCurrentDoc
 */
const SITE_TAB = '현장위치';
const MAIN_TAB = '일보';
const TEST_TAB = '일보_시험';
const RECENT_DAYS = 60;
const HEADERS = ['날짜', '현장번호', '현장명', '작업장', '공종', '인원', '장비', '작업내용', '전일굴진(m)', '누계굴진(m)',
  '공정률(%)', '특이사항', '이슈상태', '작성자', '출처'];

const KINDS = ['추진', '추진(강관)', '추진(세미쉴드)', '가시설(흙막이)', '가시설 해체', '자재운반', '기타'];

const MAX_FAILS = 50;          // 이 횟수만큼 틀리면
const FAIL_WINDOW_SEC = 600;   // 10분 동안 잠금

/** 처음 한 번 실행: 시험 탭과 비밀번호 만들기 */
function setup() {
  tab_(TEST_TAB);
  console.log('일보 입력 비밀번호: ' + password_());
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('일보 입력')
    .addItem('비밀번호 보기', 'showPassword')
    .addItem('비밀번호 바꾸기', 'changePassword')
    .addItem('저장 위치 바꾸기 (시험 ↔ 실제)', 'switchTab')
    .addToUi();
}
function showPassword() {
  SpreadsheetApp.getUi().alert('일보 입력 비밀번호: ' + password_());
}
function changePassword() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('새 비밀번호를 적어 주세요. (6자 이상)', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const pw = a.getResponseText().trim();
  if (pw.length < 6) { ui.alert('6자 이상이어야 합니다. 바꾸지 않았습니다.'); return; }
  props_().setProperty('PASSWORD', pw);
  ui.alert('비밀번호를 바꿨습니다. 현장에 새 비밀번호를 알려 주세요.');
}
function switchTab() {
  const ui = SpreadsheetApp.getUi(), next = isLive_() ? TEST_TAB : MAIN_TAB;
  const a = ui.alert("지금은 '" + saveTab_() + "' 탭에 저장합니다. 앞으로 '" + next + "' 탭에 저장할까요?", ui.ButtonSet.YES_NO);
  if (a !== ui.Button.YES) return;
  props_().setProperty('LIVE', next === MAIN_TAB ? 'yes' : 'no');
  ui.alert("이제 '" + next + "' 탭에 저장합니다.");
}

function props_() { return PropertiesService.getScriptProperties(); }
function isLive_() { return props_().getProperty('LIVE') === 'yes'; }
function saveTab_() { return isLive_() ? MAIN_TAB : TEST_TAB; }
function password_() {
  let pw = props_().getProperty('PASSWORD');
  if (!pw) {
    pw = props_().getProperty('PW_jeomdong') || randomPin_();   // 점동 시험판에서 쓰던 비밀번호를 이어서 사용
    props_().setProperty('PASSWORD', pw);
  }
  return pw;
}

function doGet() {
  return json_({ ok: true, message: '일보 저장 연결이 켜져 있습니다.' });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.action === 'list') return json_({ ok: true, live: isLive_(), sites: siteNames_() });

    const denied = checkPassword_(req.password);
    if (denied) return json_({ ok: false, code: 'auth', error: denied });
    const name = siteNames_().find(function (n) { return squash_(n) === squash_(req.site); });
    if (!name) return json_({ ok: false, error: '등록되지 않은 현장입니다.' });

    if (req.action === 'login') return json_(Object.assign({ ok: true, name: name, live: isLive_(), kinds: KINDS }, history_(name)));
    if (req.action === 'save') return json_(save_(name, req.report || {}, req.overwrite === true));
    return json_({ ok: false, error: '알 수 없는 요청입니다.' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: '저장 중 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.' });
  }
}

function checkPassword_(password) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('fails') || 0);
  if (fails >= MAX_FAILS) return '비밀번호를 여러 번 틀려 잠겼습니다. 10분 뒤 다시 시도해 주세요.';
  if (String(password || '').trim() === password_()) return '';
  cache.put('fails', String(fails + 1), FAIL_WINDOW_SEC);
  return '비밀번호가 맞지 않습니다.';
}

/** 시공중이거나 최근에 일보가 올라온 현장 (현장위치 탭 순서대로) */
function siteNames_() {
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString().slice(0, 10), recent = {};
  rowsOf_(MAIN_TAB).forEach(function (r) { if (r.date >= since) recent[squash_(r['현장명'])] = true; });
  return rowsOf_(SITE_TAB)
    .filter(function (r) { return r['현장명'] && (r['구분'] === '시공중' || recent[squash_(r['현장명'])]); })
    .map(function (r) { return r['현장명']; });
}

function save_(name, r, overwrite) {
  const date = String(r.date || '');
  if (!isDate_(date)) return { ok: false, error: '날짜를 확인해 주세요.' };
  const placeName = text_(r.place, 40);
  if (!placeName) return { ok: false, error: '작업장을 적어 주세요.' };
  const known = history_(name).places.find(function (p) { return squash_(p.name) === squash_(placeName); });
  const place = known || { name: placeName, kind: KINDS.indexOf(r.kind) >= 0 ? r.kind : '' };
  if (!known && !place.kind) return { ok: false, error: '공종을 골라 주세요.' };
  const work = text_(r.work, 1000);
  if (!work) return { ok: false, error: '작업내용을 적어 주세요.' };
  const people = number_(r.people, 0, 500), day = number_(r.day, 0, 200), total = number_(r.total, 0, 100000);
  if (people === false || day === false || total === false) return { ok: false, error: '숫자 칸을 확인해 주세요.' };

  // 공정률은 지금까지 일보에 공정률을 적어 온 작업장만 채운다 (나머지는 지도가 누계 ÷ 총연장으로 계산)
  const pct = place.usesPct && place.design && total !== '' ? Math.min(100, Math.round(total / place.design * 1000) / 10) : '';
  const row = [date, '', cell_(name), cell_(place.name), cell_(place.kind), people, cell_(text_(r.equip, 300)), cell_(work),
    day, total, pct, cell_(text_(r.issue, 500) || '없음'), '', '', '현장입력'];

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: '다른 저장이 진행 중입니다. 다시 눌러 주세요.' };
  try {
    const sheet = tab_(saveTab_());
    const same = readRows_(sheet).find(function (x) {
      return x.date === date && squash_(x['현장명']) === squash_(name) && squash_(x['작업장']) === squash_(place.name);
    });
    if (same && !overwrite) return { ok: false, code: 'exists', error: date + ' ' + place.name + ' 일보가 이미 있습니다.' };
    sheet.getRange(same ? same.row : sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
    return Object.assign({ ok: true, updated: !!same }, history_(name));
  } finally {
    lock.releaseLock();
  }
}

/** 이 현장의 최근 일보와 작업장 목록. 시험 중에는 시험 탭의 기록을 우선해서 함께 본다 */
function history_(name) {
  const found = {};
  (isLive_() ? [MAIN_TAB] : [MAIN_TAB, TEST_TAB]).forEach(function (tab) {
    rowsOf_(tab).forEach(function (r) {
      if (!r.date || !r['작업장'] || squash_(r['현장명']) !== squash_(name)) return;
      found[r.date + '|' + squash_(r['작업장'])] = {
        date: r.date, place: r['작업장'], kind: r['공종'], people: r['인원'], equip: r['장비'], work: r['작업내용'],
        day: r['전일굴진(m)'], total: r['누계굴진(m)'], pct: r['공정률(%)'], issue: r['특이사항'], test: tab === TEST_TAB,
      };
    });
  });
  const logs = Object.keys(found).map(function (k) { return found[k]; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); });
  const places = [];
  logs.forEach(function (l) {
    if (l.place === '공통') return;
    let p = places.find(function (x) { return squash_(x.name) === squash_(l.place); });
    if (!p) places.push(p = { name: l.place, kind: l.kind, dig: /^추진/.test(l.kind), usesPct: false, design: null });
    if (l.total !== '') p.dig = true;
    if (l.pct !== '') p.usesPct = true;
    const m = (l.place + ' ' + l.work).match(/설계\s*([\d.]+)\s*m/);
    if (m && !p.design) p.design = Number(m[1]);
  });
  return { places: places, logs: logs.slice(0, 100) };
}

function readRows_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const all = sheet.getDataRange().getDisplayValues(), head = all[0].map(function (h) { return h.trim(); });
  return all.slice(1).map(function (v, i) {
    const o = { row: i + 2 };
    head.forEach(function (h, c) { o[h] = String(v[c]).trim(); });
    o.date = normDate_(o['날짜']);
    return o;
  });
}

function rowsOf_(tab) { return readRows_(SpreadsheetApp.getActive().getSheetByName(tab)); }

function tab_(name) {
  const book = SpreadsheetApp.getActive();
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name, book.getSheets().length);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function normDate_(s) {
  const m = String(s || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}
function isDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
function text_(s, max) { return String(s == null ? '' : s).trim().slice(0, max); }
function number_(s, min, max) {
  if (s == null || String(s).trim() === '') return '';
  const n = Number(s);
  return isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : false;
}
/** 글자 칸은 항상 글자로 저장 (수식이나 날짜로 바뀌지 않게) */
function cell_(s) { return s ? "'" + s : ''; }
function squash_(s) { return String(s || '').replace(/\s+/g, ''); }
function randomPin_() {
  return String(parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 900000 + 100000);
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
