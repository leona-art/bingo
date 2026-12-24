# 人探しビンゴ

中央のモニターに全員の盤、各自のスマホに自分の盤だけを出すパーティー用ビンゴです。Cloudflare Workers と Durable Object(SQLite版)1つで動きます。

## 公開する

1. リポジトリの Settings > Secrets and variables > Actions に、`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`MONITOR_PASSWORD`(モニター画面を開くパスワード)を登録します。
2. Actions > 「公開する」 > Run workflow を押します。
3. 終わると、実行結果の Summary に、モニター用と参加者用のURLが出ます。通信の確認も自動で1回行います。

手元から公開するときは、Cloudflareの2つを環境変数に入れて `npm ci && npx wrangler deploy` のあと、`npx wrangler secret put MONITOR_PASSWORD` です(Node.js 22 以上)。

## つまずいたら

- **認証エラー:** APIトークンに「Workers Scripts: 編集」の権限があるか、アカウントIDが合っているかを確かめます。
- **workers.dev のサブドメインがないと言われた:** Cloudflareの管理画面で Workers & Pages を一度開くと決められます。

## 遊び方

1. 中央のモニターで `/monitor` を開きます。ユーザー名は `bingo`、パスワードは `MONITOR_PASSWORD` の値です。合言葉とQRコードが出ます。
2. 参加者はスマホでQRコードを読み取り、名前と合言葉を入れます。入るたびに、モニターに家が増えます。
3. 全員入ったら、モニターで「この6人で始める」を押します。

- モニターのブラウザが進行役です。遊んでいる間は閉じないでください。再読み込みしても続きから戻ります。
- スマホが切れても、同じスマホで開き直せば戻ります。別のスマホなら、同じ名前と合言葉を入れると戻ります。
- 終わったら「終了して消す」で、呼び名と盤が消えます。消し忘れても、モニターが最後につながってから12時間で消えます。

## ファイル

- `worker.js`: 画面を配り、モニターとスマホの通信を中継します。
- `monitor.html`: モニターの画面とルール。お題の初期一覧もここにあります。
- `phone.html`: スマホの画面。
- `check.mjs`: 公開後の確認。
