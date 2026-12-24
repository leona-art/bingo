// 公開したURLに、モニター役と参加者役で1回つなぎ、終わったら試した部屋を消す。
// 使い方: MONITOR_PASSWORD=... node check.mjs https://party-bingo.<サブドメイン>.workers.dev
const base = (process.argv[2] || '').replace(/\/+$/, ''), pass = process.env.MONITOR_PASSWORD;
if (!/^https?:\/\//.test(base) || !pass) { console.error('公開したURLと、環境変数 MONITOR_PASSWORD が要ります'); process.exit(2); }
const rand = (n, a) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => a[x % a.length]).join('');
const code = '0' + rand(3, '0123456789'), key = rand(32, 'abcdefghjkmnpqrstuvwxyz23456789'), tok = rand(32, '0123456789abcdef'); // 0で始まる合言葉は画面では使わない
const fail = (m) => { console.error('NG: ' + m); process.exit(1); };
setTimeout(() => fail('20秒たっても終わりませんでした'), 20000).unref();
const link = (path, first, headers) => new Promise((ok, ng) => {
  const w = new WebSocket(base.replace(/^http/, 'ws') + path, { headers }), box = [], wait = [];
  w.onmessage = (e) => { const m = JSON.parse(e.data), i = wait.findIndex((x) => x.f(m)); i >= 0 ? wait.splice(i, 1)[0].r(m) : box.push(m); };
  w.onerror = () => ng(new Error(path.replace(/\d+$/, '') + ' に WebSocket でつながりませんでした'));
  const until = (f) => new Promise((r) => { const i = box.findIndex(f); i >= 0 ? r(box.splice(i, 1)[0]) : wait.push({ f, r }); });
  w.onopen = () => { w.send(JSON.stringify(first)); ok({ send: (m) => w.send(JSON.stringify(m)), until }); };
});
try {
  const home = await fetch(base + '/'); const html = await home.text(), ver = (/const VER='([^']+)'/.exec(html) || [])[1]; if (!home.ok || !ver) fail('参加者の画面が開けません (' + home.status + ')');
  const locked = await fetch(base + '/monitor'); if (locked.status !== 401) fail('モニターの画面に認証がかかっていません (' + locked.status + ')');
  const basic = (p) => 'Basic ' + Buffer.from('bingo:' + p).toString('base64');
  const wrong = await fetch(base + '/monitor', { headers: { authorization: basic(pass + 'x') } }); if (wrong.status !== 401) fail('違うパスワードでモニターが開きました');
  const mon = await fetch(base + '/monitor', { headers: { authorization: basic(pass) } }); if (!mon.ok || !(await mon.text()).includes('合言葉')) fail('正しいパスワードでモニターが開けません (' + mon.status + ')');
  const cookie = (mon.headers.get('set-cookie') || '').split(';')[0];
  if (await link('/monitor/ws/' + code, { t: 'host', key }).then(() => true, () => false)) fail('モニターの通信に認証がかかっていません');
  const m = await link('/monitor/ws/' + code, { t: 'host', key, ver }, { cookie }); await m.until((x) => x.t === 'ok');
  const p = await link('/ws/' + code, { t: 'me', tok, ver }); await p.until((x) => x.t === 'ok');
  p.send({ t: 'act', m: { a: 'join', name: 'テスト' } });
  const j = await m.until((x) => x.t === 'act'); if (j.from !== tok || j.m.name !== 'テスト') fail('参加の知らせが違います');
  m.send({ t: 'views', v: { [tok]: { ph: 'setup', name: 'テスト', n: 1 } } }); await p.until((x) => x.t === 'v');
  m.send({ t: 'end' }); await p.until((x) => x.t === 'gone');
  console.log('OK: 参加者の画面、モニターの認証、両方の通信、部屋の削除まで確認しました');
  process.exit(0);
} catch (e) { fail(e.message + (e.cause ? ' / ' + e.cause : '')); }
