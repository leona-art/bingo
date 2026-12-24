// 人探しビンゴ: 画面を配り、モニターとスマホの間を中継するだけの Worker。
// ルールと進行はモニターのブラウザで動く。部屋1つが Durable Object 1つ。
import { DurableObject } from 'cloudflare:workers';
import monitor from './monitor.html';
import phone from './phone.html';

const VERSION = 'f705d94cdd'; // src/build.py が画面の中身から作る

const page = (html) => new Response(html, { headers: {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
  'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
} });

// 参加者は /、モニターは /monitor。モニターの画面と通信は Basic認証(ユーザー名 bingo)で守る。
const USER = 'bingo', DAY = 86400e3, enc = new TextEncoder();
const hmac = async (key, text) => {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(text)))].map((x) => x.toString(16).padStart(2, '0')).join('');
};
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < b.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function basicOk(req, pass) {
  const [kind, value] = (req.headers.get('authorization') || '').split(' ');
  if (!/^basic$/i.test(kind) || !value) return false;
  let text; try { text = new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0))); } catch { return false; }
  return same(await hmac(pass, 'login ' + text), await hmac(pass, 'login ' + USER + ':' + pass));
}
// WebSocket に Basic認証を付けないブラウザがあるので、認証済みの画面を配るときに期限つきのクッキーも渡す
async function cookieOk(req, pass) {
  const m = /(?:^|;\s*)monitor=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.get('cookie') || '');
  return !!m && +m[1] > Date.now() && same(m[2], await hmac(pass, 'cookie ' + m[1]));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname.replace(/(.)\/$/, '$1');
    const room = /^\/(monitor\/)?ws\/(\d{4})$/.exec(path), socket = room && req.headers.get('upgrade') === 'websocket';
    if (path === '/') return page(phone);
    if (path === '/monitor' || (socket && room[1])) {
      const pass = env.MONITOR_PASSWORD;
      if (!pass) return new Response('MONITOR_PASSWORD が設定されていません', { status: 503 });
      const ok = await basicOk(req, pass) || (socket && await cookieOk(req, pass));
      if (!ok) return new Response('ユーザー名とパスワードが必要です', { status: 401, headers: { 'www-authenticate': 'Basic realm="bingo monitor", charset="UTF-8"', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } });
      if (!socket) {
        const until = Date.now() + DAY, res = page(monitor);
        res.headers.set('set-cookie', `monitor=${until}.${await hmac(pass, 'cookie ' + until)}; Path=/monitor; Max-Age=86400; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`);
        return res;
      }
    }
    if (socket) {
      const from = req.headers.get('origin');
      if (from && new URL(from).host !== url.host) return new Response('forbidden', { status: 403 });
      return env.ROOM.get(env.ROOM.idFromName(room[2])).fetch(new Request(room[1] ? 'https://room/monitor' : 'https://room/phone', { headers: { upgrade: 'websocket' } }));
    }
    return new Response('ページが見つかりません', { status: 404 });
  },
};

const LIFE = 12 * 3600e3; // 最後の操作から12時間で、部屋を自動で消す

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(req) {
    if (this.ctx.getWebSockets().length >= 40) return new Response('busy', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ can: new URL(req.url).pathname === '/monitor' });
    return new Response(null, { status: 101, webSocket: client });
  }
  who(ws) { return ws.deserializeAttachment() || {}; }
  put(ws, m) { try { ws.send(JSON.stringify(m)); } catch {} }
  host(not) { return this.ctx.getWebSockets().find((w) => w !== not && w.readyState === 1 && this.who(w).host); }
  phones(not) { return this.ctx.getWebSockets().filter((w) => w !== not && w.readyState === 1 && this.who(w).tok); }
  presence(not) {
    const h = this.host(not);
    if (h) this.put(h, { t: 'on', on: [...new Set(this.phones(not).map((w) => this.who(w).tok))] });
  }
  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 100000) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const me = this.who(ws), db = this.ctx.storage;
    if (m.t === 'host' && typeof m.key === 'string' && m.key.length >= 20 && me.can) {
      if (!m.ver) { this.put(ws, { t: 'deny' }); return ws.close(4005, 'old'); } // 古い版のモニターには、開き直してもらう
      const key = await db.get('key');
      if (key && key !== m.key) { this.put(ws, { t: 'deny' }); return ws.close(4003, 'deny'); }
      if (!key) await db.put('key', m.key);
      await db.setAlarm(Date.now() + LIFE);
      for (const w of this.ctx.getWebSockets()) if (w !== ws && this.who(w).host) { w.serializeAttachment({}); this.put(w, { t: 'replaced' }); w.close(4000, 'replaced'); }
      ws.serializeAttachment({ can: true, host: true });
      this.put(ws, { t: 'ok', ver: VERSION });
      this.presence();
      for (const w of this.phones()) this.put(w, { t: 'host', up: true });
      return;
    }
    if (m.t === 'me' && /^[0-9a-f]{32}$/.test(m.tok) && !me.can) {
      if (!(await db.get('key'))) { this.put(ws, { t: 'gone' }); return ws.close(4004, 'gone'); }
      if (!m.ver) { // 古い版の画面には、開き直すように出す
        this.put(ws, { t: 'ok', host: true });
        return this.put(ws, { t: 'v', v: { ph: 'result', k: '', round: '', topic: 'ページを開き直してください', name: '↻', c: '#c4433a', b: Array(16).fill(0), news: [], bingo: [] } });
      }
      ws.serializeAttachment({ tok: m.tok });
      this.put(ws, { t: 'ok', ver: VERSION, host: !!this.host(), v: await db.get('v:' + m.tok) });
      return this.presence();
    }
    if (me.tok && m.t === 'act' && raw.length < 500) {
      const h = this.host();
      return h ? this.put(h, { t: 'act', from: me.tok, m: m.m }) : this.put(ws, { t: 'host', up: false });
    }
    if (!me.host) return;
    if (m.t === 'views') {
      const all = this.phones();
      for (const [tok, v] of Object.entries(m.v || {}).slice(0, 20)) {
        if (!/^[0-9a-f]{32}$/.test(tok)) continue;
        db.put('v:' + tok, v);
        for (const w of all) if (this.who(w).tok === tok) this.put(w, { t: 'v', v });
      }
    }
    if (m.t === 'end') await this.wipe();
  }
  async wipe() {
    for (const w of this.ctx.getWebSockets()) { this.put(w, { t: 'gone' }); try { w.close(4004, 'gone'); } catch {} }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  async alarm() { await this.wipe(); }
  async webSocketClose(ws) { this.left(ws); }
  async webSocketError(ws) { this.left(ws); }
  left(ws) {
    const was = this.who(ws);
    ws.serializeAttachment({});
    this.presence(ws);
    if (was.host && !this.host(ws)) for (const w of this.phones(ws)) this.put(w, { t: 'host', up: false });
  }
}
