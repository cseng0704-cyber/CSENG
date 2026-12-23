// 지도(index.html)와 현장 상세(site.html)가 함께 쓰는 데이터 처리
(function(){
const LOG = { date: '날짜', no: '현장번호', name: '현장명', place: '작업장', kind: '공종', people: '인원', equip: '장비',
  work: '작업내용', day: '전일굴진(m)', total: '누계굴진(m)', pct: '공정률(%)', issue: '특이사항', state: '이슈상태', writer: '작성자', src: '출처' };

const BI = { round: '회차', from: '시작일', to: '종료일', name: '현장명', no: '현장번호', state: '진행상태', len: '금회추진(m)', work: '작업내용', issue: '특이사항', istate: '이슈상태', writer: '보고자', src: '출처' };

function parseCSV(text){
  const out = []; let row = [], f = '', q = false;
  text = (text || '').replace(/^﻿/, '');
  for(let i=0;i<text.length;i++){
    const c = text[i];
    if(q){ if(c === '"'){ if(text[i+1] === '"'){ f += '"'; i++; } else q = false; } else f += c; }
    else if(c === '"') q = true;
    else if(c === ','){ row.push(f); f=''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && text[i+1] === '\n') i++; row.push(f); f=''; out.push(row); row=[]; }
    else f += c;
  }
  if(f !== '' || row.length){ row.push(f); out.push(row); }
  return out.filter(r => r.some(v => v.trim() !== ''));
}
function toObjects(text){
  const d = parseCSV(text); if(!d.length) return { headers: [], rows: [] };
  const headers = d[0].map(h => h.trim());
  const rows = d.slice(1).map(r => { const o = {}; headers.forEach((h,i) => o[h] = (r[i]||'').trim()); return o; });
  return { headers, rows };
}
// "2026-12-01", "2026. 12. 1", "2026/12/1" → "2026-12-01"
function normDate(s){
  const m = String(s||'').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? m[1] + '-' + m[2].padStart(2,'0') + '-' + m[3].padStart(2,'0') : '';
}
function num(s){ const v = parseFloat(String(s||'').replace(/,/g,'')); return isNaN(v) ? null : v; }
function isIssue(s){ s = (s||'').trim(); return !!s && !/^(없음|-|특이사항\s*없음|이상\s*없음)$/.test(s); }
const keyName = s => String(s||'').replace(/\s+/g,'');

// 일보를 현장별로 묶기: 현장번호가 있으면 번호로, 없으면 현장명(띄어쓰기 무시)으로 연결
function indexLogs(text){
  const { rows } = toObjects(text);
  const byNo = {}, byName = {};
  rows.forEach(r => {
    r._date = normDate(r[LOG.date]); if(!r._date) return;
    const no = (r[LOG.no]||'').trim(), nm = keyName(r[LOG.name]);
    if(no) (byNo[no] = byNo[no] || []).push(r);
    else if(nm) (byName[nm] = byName[nm] || []).push(r);
  });
  const sort = a => a.sort((x,y) => y._date.localeCompare(x._date));
  Object.values(byNo).forEach(sort); Object.values(byName).forEach(sort);
  return { byNo, byName, count: rows.length };
}
function logsFor(idx, no, name){
  if(!idx) return [];
  const a = (no && idx.byNo[String(no).trim()]) || [];
  const b = idx.byName[keyName(name)] || [];
  return a.concat(b).sort((x,y) => y._date.localeCompare(x._date));
}
// 격주보고: 현장별로 모아 최근 회차부터. 같은 현장·회차가 여러 번 있으면 아래쪽(나중에 넣은) 행을 쓴다
function biweeklyFor(text, no, name){
  const seen = {};
  toObjects(text).rows.forEach(r => {
    const mine = (no && (r[BI.no]||'').trim() === String(no).trim()) || keyName(r[BI.name]) === keyName(name);
    if(!mine || !normDate(r[BI.to])) return;
    r._from = normDate(r[BI.from]); r._to = normDate(r[BI.to]);
    seen[r[BI.round] || r._to] = r;
  });
  return Object.values(seen).sort((a,b) => b._to.localeCompare(a._to));
}
// 공정률: 일보의 '공정률(%)' 최신값 우선, 없으면 작업장별 최신 누계굴진 합 ÷ 총연장
function progressOf(logs, totalLen){
  const p = logs.find(r => num(r[LOG.pct]) != null);
  if(p) return { pct: Math.max(0, Math.min(100, num(p[LOG.pct]))), basis: '입력값', date: p._date };
  const latest = {};
  logs.forEach(r => { const v = num(r[LOG.total]); const k = r[LOG.place] || '-'; if(v != null && !(k in latest)) latest[k] = v; });
  const done = Object.values(latest).reduce((s,v) => s+v, 0), tot = num(totalLen);
  if(!Object.keys(latest).length || !tot) return null;
  return { pct: Math.max(0, Math.min(100, done / tot * 100)), basis: '굴진', done, tot };
}
function issuesOf(logs){ return logs.filter(r => isIssue(r[LOG.issue])); }
function openIssues(logs){ return issuesOf(logs).filter(r => !/해결|완료|종결/.test(r[LOG.state]||'')); }

// 데이터 불러오기: Cloudflare(/api/data) 우선, 없으면 예전 방식(공개 CSV)
async function loadSheets(cfg){
  if(cfg.DATA_API !== false) try {
    const r = await fetch(cfg.DATA_API || 'api/data', { cache: 'no-store' });
    if(r.ok && (r.headers.get('content-type')||'').includes('json')){
      const j = await r.json(); if(j.error) throw new Error(j.error);
      return { sites: j.sites, logs: j.logs, biweekly: j.biweekly || '', via: 'api' };
    }
  } catch(e){ if(!cfg.SHEET_CSV_URL) throw e; }
  if(!cfg.SHEET_CSV_URL) throw new Error('데이터 주소가 설정되지 않음');
  const bust = u => u + (u.includes('?') ? '&' : '?') + '_=' + Date.now();
  const sites = await fetch(bust(cfg.SHEET_CSV_URL), { cache: 'no-store' }).then(r => { if(!r.ok) throw new Error(r.status); return r.text(); });
  const logs = cfg.LOGS_CSV_URL ? await fetch(bust(cfg.LOGS_CSV_URL), { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '') : '';
  const biweekly = cfg.BIWEEKLY_CSV_URL ? await fetch(bust(cfg.BIWEEKLY_CSV_URL), { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '') : '';
  return { sites, logs, biweekly, via: 'csv' };
}
window.SiteData = { LOG, BI, biweeklyFor, parseCSV, toObjects, normDate, num, isIssue, indexLogs, logsFor, progressOf, issuesOf, openIssues, loadSheets };
})();
