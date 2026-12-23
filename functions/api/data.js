// Cloudflare Pages Function: /api/data
// 구글 시트 '웹에 게시' CSV 주소는 페이지 소스에 넣지 않고 Cloudflare 환경변수(비밀값)로만 보관합니다.
//   SITES_CSV_URL : 현장 목록 탭 CSV 주소
//   LOGS_CSV_URL  : 일보 탭 CSV 주소
//   BIWEEKLY_CSV_URL : 격주보고 탭 CSV 주소
// 사이트 전체가 Cloudflare Access(로그인) 뒤에 있으므로 이 주소도 로그인한 사람만 호출할 수 있습니다.
export async function onRequestGet({ env }) {
  const get = async (u) => {
    if (!u) return '';
    const r = await fetch(u + (u.includes('?') ? '&' : '?') + '_=' + Date.now(), { cf: { cacheTtl: 30 } });
    if (!r.ok) throw new Error('sheet ' + r.status);
    return r.text();
  };
  try {
    const [sites, logs, biweekly] = await Promise.all([get(env.SITES_CSV_URL), get(env.LOGS_CSV_URL), get(env.BIWEEKLY_CSV_URL)]);
    return new Response(JSON.stringify({ sites, logs, biweekly, at: new Date().toISOString() }), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e.message || e) }), {
      status: 502, headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
}
