// 公開したURLに、モニター役と参加者役で1回つなぎ、終わったら試した部屋を消す。
// 使い方: node check.mjs https://party-bingo.<サブドメイン>.workers.dev
const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) { console.error('公開したURLを付けてください'); process.exit(2); }
const rand = (n, a) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => a[x % a.length]).join('');
const code = rand(7, 'abcdefghjkmnpqrstuvwxyz23456789'), key = rand(32, 'abcdefghjkmnpqrstuvwxyz23456789'), tok = rand(32, '0123456789abcdef');
const fail = (m) => { console.error('NG: ' + m); process.exit(1); };
setTimeout(() => fail('20秒たっても終わりませんでした'), 20000).unref();
const link = (first) => new Promise((ok, ng) => {
  const w = new WebSocket(base.replace(/^http/, 'ws') + '/ws/' + code), box = [], wait = [];
  w.onmessage = (e) => { const m = JSON.parse(e.data), i = wait.findIndex((x) => x.f(m)); i >= 0 ? wait.splice(i, 1)[0].r(m) : box.push(m); };
  w.onerror = () => ng(new Error('WebSocket でつながりませんでした'));
  const until = (f) => new Promise((r) => { const i = box.findIndex(f); i >= 0 ? r(box.splice(i, 1)[0]) : wait.push({ f, r }); });
  w.onopen = () => { w.send(JSON.stringify(first)); ok({ send: (m) => w.send(JSON.stringify(m)), until }); };
});
try {
  for (const p of ['/', '/r/' + code]) { const r = await fetch(base + p); if (!r.ok || !(await r.text()).includes('人探しビンゴ')) fail(p + ' が開けません (' + r.status + ')'); }
  const m = await link({ t: 'host', key }); await m.until((x) => x.t === 'ok');
  const p = await link({ t: 'me', tok }); await p.until((x) => x.t === 'ok');
  p.send({ t: 'act', m: { a: 'join', name: 'テスト' } });
  const j = await m.until((x) => x.t === 'act'); if (j.from !== tok || j.m.name !== 'テスト') fail('参加の知らせが違います');
  m.send({ t: 'views', v: { [tok]: { ph: 'setup', name: 'テスト', n: 1 } } }); await p.until((x) => x.t === 'v');
  m.send({ t: 'end' }); await p.until((x) => x.t === 'gone');
  console.log('OK: 画面、モニターとスマホの通信、部屋の削除まで確認しました');
  process.exit(0);
} catch (e) { fail(e.message + (e.cause ? ' / ' + e.cause : '')); }
