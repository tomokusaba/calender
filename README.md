# calender — 公開予定カレンダー

Google カレンダーから公開可能な予定だけを抽出し、GitHub Pages で配信する依存関係ゼロの静的サイトです。表示は日本標準時（JST）、未来3か月と、過去に公開済みのアーカイブに分かれます。

公開URL: `https://tomokusaba.github.io/calender/`

## 公開データの契約

`docs/data/events.json` の各イベントは、次のフィールドだけを持ちます。

- `title`
- `start`
- `end`
- `allDay`
- `location`
- `calendarName`
- `eventUrl`

説明文、参加者、添付、会議URL、元の Google/iCalendar フィードURL、資格情報は保存しません。場所にオンライン会議URLが入っていても空にします。

## プライバシー

`config/privacy.json` は既定で **除外** です。現在は所有者の確認により、`PUBLIC_CALENDAR_FEEDS` に明示登録されたカレンダーを公開対象に再分類しています。イベント名や場所による予定除外は行いません。

フィード指定自体が公開allowlistです。既存の除外ルールは将来の再分類用にレビュー可能な形で保持し、会議URL、iCalフィードURL、資格情報、説明、参加者、添付の除去は常に適用します。

既定の除外対象:

- 自宅、住所、帰宅、移動、通勤
- 医療、病院、診察、歯科
- ホテル、旅館、宿泊
- 社内、内部、機密、非公開、案件・顧客予定

公開候補:

- 公開用途と明示されたカレンダー名
- PyCon、Frontend Conference、BuriKaigi、`.NETラボ` などの公開技術イベント
- 日本の祝日、月相

公開・非公開を変更する場合は `reclassifications` をレビューし、ルールへ `id` と `reason` を付けます。タイトルだけで再分類せず、必要なら専用の公開フィードを作り、カレンダー名を明示する方法を優先してください。

## Google カレンダーの接続

1. Google カレンダーで **設定 → 対象カレンダー → カレンダーの統合** を開きます。
2. **iCal形式の非公開URL（秘密のアドレス）**、または公開用途なら **iCal形式の公開URL** をコピーします。URLの末尾は `/basic.ics` です。カレンダー画面のURL、`?cid=...` の共有URL、埋め込みURLは使えません。
3. そのiCal URLは **Repository secrets** にだけ保存し、リポジトリのファイルへ書きません。
4. GitHub の **Settings → Secrets and variables → Actions → New repository secret** で `PUBLIC_CALENDAR_FEEDS` を作成します。既にある場合はそのsecretを更新します。
5. 値を `{name,url}` の配列として JSON で保存します。

```json
[
  {
    "name": "公開コミュニティ",
    "url": "https://calendar.google.com/calendar/ical/.../public/basic.ics"
  },
  {
    "name": "日本の祝日",
    "url": "https://calendar.google.com/calendar/ical/.../public/basic.ics"
  }
]
```

値がない、壊れたJSON、配列以外、非HTTPS URL、資格情報付きURLの場合は更新処理が停止し、既存の公開データは変更されません。エラーにはフィードURLを出力しません。

`.github/workflows/sync-calendar.yml` は毎日JST 00:15に実行され、必要な場合だけ `docs/data/events.json` をコミットします。Actions の **Run workflow** から手動実行もできます。

## ローカル検証

Node.js 20以上で、追加パッケージのインストールは不要です。

```bash
npm test
npm run validate
```

実フィードから更新する場合だけ、ローカル環境変数へ `PUBLIC_CALENDAR_FEEDS` を設定してから実行します。

```bash
npm run sync
```

入力データのある場合だけファイルを書き換えます。2026年10月1日以降の公開カレンダー予定は過去分も取得してアーカイブへ残し、一度公開済みになった過去予定は削除しません。未来3か月は取得結果で更新されます。開始日を変える場合はローカルまたはActions環境変数 `PUBLIC_ARCHIVE_START` にJSTを含む日付を指定できます。

ローカル表示:

```bash
npx --yes serve docs
```

## GitHub Pages

`.github/workflows/pages.yml` が `docs/` を Pages artifact として配信します。Settings → Pages の Source が **GitHub Actions** になっていることを確認してください。`master` の `docs/**` 変更、公開カレンダー同期の正常完了、または手動実行で更新されます。

## Copilot Canvas プレビュー

`.github/extensions/public-calendar-preview` はプロジェクトスコープの dormant extension です。Google や WorkIQ へ直接アクセスせず、コミット済みの `docs/data/events.json` だけを読みます。

1. 拡張機能を再読み込みします。
2. `公開カレンダー` Canvas を開きます。
3. `list_event_counts` で総件数・未来枠・アーカイブ件数を確認できます。
4. `refresh_preview` で公開データを再検証して、ループバック上の静的プレビューを再描画できます。

拡張機能のHTTPサーバーは `127.0.0.1` の一時ポートだけにバインドされ、閉じると停止します。初期シードは公開情報から確認できた安全なイベントと祝日で構成しています。実際の個人カレンダー予定へ置き換えるには、上記の秘密設定と初回のActions実行が必要です。

## 実装メモ

- iCalendar の折り返し、エスケープ、UTC、TZID、RRULE/RDATE/EXDATE を処理
- DAILY/WEEKLY/MONTHLY/YEARLY の繰り返しと `COUNT`/`UNTIL` に対応
- 予定URLはHTTPS、説明・参加者・添付・会議URLは保持しない
- 同一日時・タイトルの重複は画面で統合/全件表示を切り替え可能
- 終日イベント、空状態、読み込み失敗、キーボード操作、狭い画面に対応
