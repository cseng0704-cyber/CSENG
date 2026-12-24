/**
 * 현장 일보 입력 저장 (구글 시트 '현장지도_구글시트용'에 붙여 쓰는 Apps Script)
 *
 * - input.html 이 보낸 일보를 '일보_시험' 탭에 저장합니다. 실제 '일보' 탭은 읽기만 합니다.
 * - 현장 비밀번호는 이 코드나 시트에 적지 않고 '스크립트 속성'(PW_현장코드)에만 보관합니다.
 * - 처음 한 번 setup 을 실행하면 탭과 비밀번호가 만들어지고, 비밀번호는 실행 로그에 나옵니다.
 *
 * @OnlyCurrentDoc
 */
const SAVE_TAB = '일보_시험';
const MAIN_TAB = '일보';
const HEADERS = ['날짜', '현장번호', '현장명', '작업장', '공종', '인원', '장비', '작업내용', '전일굴진(m)', '누계굴진(m)',
  '공정률(%)', '특이사항', '이슈상태', '작성자', '출처'];

const SITES = {
  jeomdong: {
    name: '점동지구 다목적농촌용수개발사업',
    places: [
      { name: '수로터널', kind: '추진', design: 730 },
      { name: '점동야적장', kind: '자재운반' },
    ],
  },
};

const MAX_FAILS = 20;          // 이 횟수만큼 틀리면
const FAIL_WINDOW_SEC = 600;   // 10분 동안 잠금

/** 처음 한 번 실행: 저장 탭과 현장 비밀번호 만들기 */
function setup() {
  saveSheet_();
  const props = PropertiesService.getScriptProperties();
  Object.keys(SITES).forEach(function (code) {
    if (!props.getProperty('PW_' + code)) props.setProperty('PW_' + code, randomPin_());
    console.log(SITES[code].name + ' 비밀번호: ' + props.getProperty('PW_' + code));
  });
}

function doGet() {
  return json_({ ok: true, message: '일보 저장 연결이 켜져 있습니다.' });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const site = Object.prototype.hasOwnProperty.call(SITES, req.site) ? SITES[req.site] : null;
    if (!site) return json_({ ok: false, error: '등록되지 않은 현장입니다.' });
    const denied = checkPassword_(req.site, req.password);
    if (denied) return json_({ ok: false, code: 'auth', error: denied });

    if (req.action === 'login') return json_({ ok: true, name: site.name, places: site.places, logs: siteLogs_(site) });
    if (req.action === 'save') return json_(save_(site, req.report || {}, req.overwrite === true));
    return json_({ ok: false, error: '알 수 없는 요청입니다.' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: '저장 중 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.' });
  }
}

function checkPassword_(code, password) {
  const cache = CacheService.getScriptCache(), key = 'fail_' + code;
  const fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) return '비밀번호를 여러 번 틀려 잠겼습니다. 10분 뒤 다시 시도해 주세요.';
  const saved = PropertiesService.getScriptProperties().getProperty('PW_' + code);
  if (!saved) return '비밀번호가 아직 설정되지 않았습니다.';
  if (String(password || '').trim() === saved) return '';
  cache.put(key, String(fails + 1), FAIL_WINDOW_SEC);
  return '비밀번호가 맞지 않습니다.';
}

function save_(site, r, overwrite) {
  const date = String(r.date || '');
  if (!isDate_(date)) return { ok: false, error: '날짜를 확인해 주세요.' };
  const place = site.places.find(function (p) { return p.name === r.place; });
  if (!place) return { ok: false, error: '작업장을 골라 주세요.' };
  const work = text_(r.work, 1000);
  if (!work) return { ok: false, error: '작업내용을 적어 주세요.' };
  const people = number_(r.people, 0, 500), day = number_(r.day, 0, 200), total = number_(r.total, 0, 100000);
  if (people === false || day === false || total === false) return { ok: false, error: '숫자 칸을 확인해 주세요.' };

  const pct = place.design && total !== '' ? Math.min(100, Math.round(total / place.design * 1000) / 10) : '';
  const row = [date, '', cell_(site.name), cell_(place.name), cell_(place.kind), people, cell_(text_(r.equip, 300)), cell_(work),
    day, total, pct, cell_(text_(r.issue, 500) || '없음'), '', '', '현장입력'];

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: '다른 저장이 진행 중입니다. 다시 눌러 주세요.' };
  try {
    const sheet = saveSheet_();
    const at = findRow_(sheet, date, site.name, place.name);
    if (at && !overwrite) return { ok: false, code: 'exists', error: date + ' ' + place.name + ' 일보가 이미 있습니다.' };
    sheet.getRange(at || sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
    return { ok: true, updated: !!at, logs: siteLogs_(site) };
  } finally {
    lock.releaseLock();
  }
}

/** 이 현장의 날짜·작업장·누계 (누계 자동 계산과 최근 기록 표시에 사용). 같은 날짜·작업장은 시험 탭을 우선 */
function siteLogs_(site) {
  const found = {};
  [MAIN_TAB, SAVE_TAB].forEach(function (tab) {
    readRows_(SpreadsheetApp.getActive().getSheetByName(tab)).forEach(function (r) {
      if (squash_(r['현장명']) !== squash_(site.name) || !r.date) return;
      found[r.date + '|' + r['작업장']] = {
        date: r.date, place: r['작업장'], people: r['인원'], equip: r['장비'], work: r['작업내용'],
        day: r['전일굴진(m)'], total: r['누계굴진(m)'], issue: r['특이사항'], test: tab === SAVE_TAB,
      };
    });
  });
  return Object.keys(found).map(function (k) { return found[k]; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 60);
}

function findRow_(sheet, date, name, place) {
  const hit = readRows_(sheet).find(function (r) {
    return r.date === date && squash_(r['현장명']) === squash_(name) && r['작업장'] === place;
  });
  return hit ? hit.row : 0;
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

function saveSheet_() {
  const book = SpreadsheetApp.getActive();
  let sheet = book.getSheetByName(SAVE_TAB);
  if (!sheet) {
    sheet = book.insertSheet(SAVE_TAB, book.getSheets().length);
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
