# -*- coding: utf-8 -*-
"""심의·입찰 보드 데이터 만들기 + 깃허브(Pages)에 올리기

매일 수집(run.py collect / summary)이 끝난 뒤 실행합니다.
  py -3.12 publish_board.py --report-dir "D:\\CSENG\\_새체계\\40_검색·영업\\특허공법입찰보고" --config config.json

- <report-dir>\\_데이터\\*_rows.json, *_summaries.json 을 모두 합쳐 공고별 최신 정보 1건으로 정리
- <report-dir>\\참가목록.json (참가한 공고 목록, 직접 고쳐도 됨)을 함께 넣음
- 결과를 <report-dir>\\_데이터\\board_bids.json 으로 저장하고,
  config 의 github_token, 없으면 이 PC의 gh CLI 로그인(gh auth token)으로 저장소의 data/bids.json 으로 올림 (GitHub Pages 가 자동 배포)
  config 키: github_token(필수, 저장소 Contents 쓰기 권한), github_repo(기본 cseng0704-cyber/CSENG),
            github_branch(기본 main), github_path(기본 data/bids.json)
외부 패키지 없이 표준 라이브러리만 씁니다.
"""
import argparse, base64, glob, json, os, re, subprocess, sys, urllib.error, urllib.request
from datetime import datetime

KEEP = ['공고번호', '판정', '관련도', '발주기관', '공고명', '구분', '심의대상·공종', '대상공법·규모', '사업개요', '추정금액',
        '추정금액(원)', '주요일정', '제출·참여조건', '당사 검토의견', '공고일', '마감일', '상태', '출처', '매칭키워드', '링크', '첫보고', '보고']

DEFAULT_PART = [
    {'공고번호': 'LH-2059', '참가': '2026-12-10', '결과': '진행중', '메모': '시흥하중 지구외 관로 비개착. 1차(경제성) 평가 12월 중, 2차 일정 미정'},
    {'공고번호': '대구광역시도시건설본부 공고 제2026-1802호', '참가': '2026-12-18', '결과': '진행중', '메모': '서부하수처리구역 금호강 횡단 추진. 신기술활용심의회 2027년 1월 중'},
]


def load(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def report_date(path):
    m = re.search(r'_(\d{8})_', os.path.basename(path))
    return m.group(1) if m else ''


def build(report_dir):
    data_dir = os.path.join(report_dir, '_데이터')
    bids, up = {}, {}
    rows_files = sorted(glob.glob(os.path.join(data_dir, '*_rows.json')), key=report_date)
    for f in rows_files:
        d, r = report_date(f), load(f)
        for x in r.get('rows', []):
            k = x.get('공고번호') or x.get('공고명')
            b = bids.setdefault(k, {'첫보고': d})
            b.update({kk: v for kk, v in x.items() if v not in (None, '')})
            b['보고'] = d
        for u in r.get('upstream') or []:
            k = u.get('공고번호') or u.get('사업명')
            up.setdefault(k, {'첫보고': d}).update(u)
    for f in sorted(glob.glob(os.path.join(data_dir, '*_summaries.json')), key=report_date):
        d = report_date(f)
        for it in load(f).get('items', []):
            b = bids.setdefault(it.get('공고번호') or it.get('공고명'), {'첫보고': d})
            b.update({kk: v for kk, v in it.items() if v not in (None, '')})
    for b in bids.values():
        b['링크'] = b.get('원문') or b.get('링크') or ''
        b.setdefault('판정', '미판정')
    bl = [{k: b[k] for k in KEEP if k in b} for b in bids.values()]
    bl.sort(key=lambda b: b.get('마감일', ''), reverse=True)
    ul = sorted(up.values(), key=lambda u: u.get('공고일', ''), reverse=True)

    part_path = os.path.join(report_dir, '참가목록.json')
    if not os.path.exists(part_path):
        with open(part_path, 'w', encoding='utf-8') as f:
            json.dump(DEFAULT_PART, f, ensure_ascii=False, indent=1)
    part = load(part_path)

    updated = ''
    if rows_files:
        updated = datetime.fromtimestamp(os.path.getmtime(rows_files[-1])).strftime('%Y-%m-%d %H:%M')
    return {'updated': updated, 'bids': bl, 'upstream': ul, 'participation': part}


def gh_token():
    """config 에 토큰이 없으면 이 PC의 gh CLI 로그인을 씀 (gh auth token)."""
    try:
        r = subprocess.run(['gh', 'auth', 'token'], capture_output=True, text=True, timeout=20)
        return r.stdout.strip() if r.returncode == 0 else ''
    except Exception:
        return ''


def upload(body, cfg):
    tok = cfg.get('github_token') or gh_token()
    if not tok:
        print('깃허브 토큰이 없어 업로드를 건너뜀 (config 의 github_token 또는 gh auth login 필요)')
        return False
    repo = cfg.get('github_repo', 'cseng0704-cyber/CSENG')
    branch = cfg.get('github_branch', 'main')
    path = cfg.get('github_path', 'data/bids.json')
    url = f'https://api.github.com/repos/{repo}/contents/{path}'
    hdr = {'Authorization': 'Bearer ' + tok, 'Accept': 'application/vnd.github+json', 'User-Agent': 'publish-board'}

    def call(method, u, data=None):
        req = urllib.request.Request(u, data=data, method=method, headers=hdr)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read().decode('utf-8') or '{}')
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode('utf-8') or '{}')

    st, cur = call('GET', url + '?ref=' + branch)
    sha = cur.get('sha') if st == 200 else None
    if sha and base64.b64decode(cur.get('content', '')) == body:
        print('보드 데이터 변경 없음 (업로드 생략)')
        return True
    msg = {'message': '보드 데이터 갱신 ' + datetime.now().strftime('%Y-%m-%d %H:%M'),
           'content': base64.b64encode(body).decode('ascii'), 'branch': branch}
    if sha:
        msg['sha'] = sha
    st, res = call('PUT', url, json.dumps(msg).encode('utf-8'))
    if st not in (200, 201):
        raise RuntimeError(f'깃허브 업로드 실패 ({st}): ' + str(res.get('message')))
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--report-dir', required=True)
    ap.add_argument('--config', help='github_token 이 들어 있는 설정 json (보통 스킬의 config.json)')
    ap.add_argument('--no-upload', action='store_true')
    a = ap.parse_args()
    data = build(a.report_dir)
    body = json.dumps(data, ensure_ascii=False, indent=0).encode('utf-8')
    out = os.path.join(a.report_dir, '_데이터', 'board_bids.json')
    with open(out, 'wb') as f:
        f.write(body)
    print(f"보드 데이터: 공고 {len(data['bids'])}건, 선행 {len(data['upstream'])}건, 참가 {len(data['participation'])}건 → {out}")
    if not a.no_upload and a.config:
        if upload(body, load(a.config)):
            print('깃허브 업로드 완료 → 몇 분 뒤 보드에 반영')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('오류:', e)
        sys.exit(1)
