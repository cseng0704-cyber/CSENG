// Cloudflare Pages Function: /api/bids  (심의·입찰 보드 데이터)
// PC의 매일 수집(patent-bid-report)이 끝나면 publish_board.py 가 Cloudflare API로
// KV 네임스페이스에 'bids.json' 을 올립니다. 이 함수는 그 값을 그대로 돌려줍니다.
//   Pages 설정 > Functions > KV 네임스페이스 바인딩:  변수 이름 BIDS
// 사이트 전체가 Cloudflare Access(로그인) 뒤에 있으므로 로그인한 사람만 볼 수 있습니다.
// 공고 데이터와 검토의견은 저장소(공개)에 넣지 않습니다.
export async function onRequestGet({ env }) {
  const json = (body, status = 200) => new Response(body, {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
  if (!env.BIDS) return json(JSON.stringify({ error: 'KV 바인딩(BIDS)이 설정되지 않음' }), 500);
  const v = await env.BIDS.get('bids.json');
  if (!v) return json(JSON.stringify({ error: '아직 올라온 보드 데이터가 없음' }), 404);
  return json(v);
}
