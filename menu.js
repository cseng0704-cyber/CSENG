// 모든 화면이 함께 쓰는 위쪽 메뉴. <nav id="menu"> 가 있는 자리에 그린다
(function(){
const ITEMS = [['index.html', './', '현장지도'], ['input.html', 'input.html', '일보 입력'], ['bids.html', 'bids.html', '심의·입찰 보드']];
const here = location.pathname.split('/').pop() || 'index.html';
const css = document.createElement('style');
css.textContent = `
#menu{display:flex;gap:4px;margin-left:auto}
#menu a{font-size:14px;line-height:1.3;color:var(--sub);background:none;text-decoration:none;white-space:nowrap;border:1px solid transparent;border-radius:8px;padding:8px 12px}
#menu a:hover{background:var(--chip);color:var(--ink)}
#menu a[aria-current]{background:var(--ink);color:var(--panel);font-weight:600}
#menu a:focus-visible{outline:2px solid #0090FF;outline-offset:1px}
@media (max-width:820px){
  #menu{order:9;flex:1 0 100%;margin-left:0}
  #menu a{flex:1 1 auto;text-align:center;padding:10px 6px}
}`;
document.head.append(css);
const nav = document.getElementById('menu');
nav.setAttribute('aria-label', '메뉴');
ITEMS.forEach(([file, href, label]) => {
  const a = document.createElement('a');
  a.href = href; a.textContent = label; a.dataset.page = file;
  if(file === here || file === here + '.html') a.setAttribute('aria-current', 'page');
  nav.append(a);
});
})();
