# Galroon

**NAS のギャルゲーをきちんと整理して、遊びたいときにすぐ見つける。**

[繁體中文](README.md) · [English](README.en.md) · **日本語** · [简体中文](README.zh-CN.md)

[Windows 版をダウンロード](https://github.com/llpgf/galroon/releases/latest) · [はじめに](#はじめに) · [使い方](#使い方) · [AI にインストールを任せる](#ai-エージェントに任せる) · [ユーザーガイド（英語）](docs/user/USER_GUIDE.md)

![ホーム：最近追加した作品、対応待ちの項目、プレイ状況](docs/images/en/home.jpg)

Galroon はフォルダーごとにどの作品かを見分け、本編、特典、サウンドトラック、セーブデータ、パッチをひとつにまとめます。遊びたい作品もすぐに見つかります。ファイルを管理するツールで、ゲームの起動はしません。コレクションのデータは自分の機器にだけ保存されます。

<sub>画面の表示は英語と繁体字中国語のみです。このページでは英語の画面を使い、ボタン名も英語で書いています。画像はデモ用のコレクションで、評価や進み具合は架空のものです。作品情報は [VNDB](https://vndb.org/) から取得しています。ジャケットとキャラクター画像の権利は各権利者にあり、Galroon とは関係ありません。動画では待ち時間を省いています。</sub>

## 機能

### `Ctrl K` ですぐ見つかる

![英語のタイトルを途中まで入力し、日本語の作品を見つけて開く](docs/images/en/search.gif)

覚えているのが一部だけでも大丈夫です。タイトル、ローマ字、翻訳名、ブランド、タグ、キャラクター、声優のどれでも探せて、少しの打ち間違いも許容します。見つけたらフォルダーを開くか、PC にコピーできます。

コレクションにない作品は、`Shift Enter` で VNDB、Bangumi、Steam から探せます。

![ネット検索：VNDB、Bangumi、Steam の結果](docs/images/en/online.jpg)

### フォルダーから作品を見分ける

![To match：フォルダー、候補の作品、その理由](docs/images/en/match.jpg)

フォルダーをスキャンして VNDB と自動で照合し、DLsite、Bangumi、Steam からもジャケット、あらすじ、キャラクター、スタッフを補います。確信がないときは決めつけず、候補と理由を示して選択を待ちます。

### 確かめてから移動、いつでも元に戻せる

![フォルダーを照合し、整理してから元に戻す](docs/images/en/organize.gif)

整理する前に、項目ごとの移動先が表示されます。移動中は内容を確認し、既存のファイルは上書きしません。まとめて元の場所に戻すこともできます。

![To file：作品ごとのファイルと移動先](docs/images/en/file.jpg)

### コレクションを眺めて楽しむ

![絞り込みから作品へ、そして声優のほかの出演作へ](docs/images/en/browse.gif)

| | |
| --- | --- |
| ![コレクションと絞り込み](docs/images/en/library.jpg) | ![作品ページ](docs/images/en/work.jpg) |
| **コレクション**：状態、タグ、ブランド、年、言語で絞り込み | **作品**：ファイル、進み具合、あらすじ、キャラクター、声優、関連作品 |
| ![声優のページ](docs/images/en/voice.jpg) | ![発売カレンダー](docs/images/en/calendar.jpg) |
| **声優**：別名義の役もまとめて表示 | **発売カレンダー**：毎月の発売作品と、持っている作品 |

### タグとリストで整理する

![作品をいくつか選び、まとめてタグを付けて、タグのページを開く](docs/images/en/tags.gif)

ジャケットを右クリックするか、長押しするか、`X` を押すと、複数の作品を選べます。まとめてタグを付けたり、リストに入れたりできます。タグは `Ctrl Z` で元に戻せます。

| | |
| --- | --- |
| ![リスト](docs/images/en/list.jpg) | ![タグのページ](docs/images/en/tag.jpg) |
| **リスト**：いつもサイドバーに表示。行でもジャケットでも見られ、フォルダー分け、カバーの変更、CSV の書き出しもできます | **タグ**：タグごとに専用のページ。作品のほか、キャラクターやブランドにも付けられます |
| ![スマートリストの条件](docs/images/en/smart-list.jpg) | ![お気に入り](docs/images/en/favourites.jpg) |
| **スマートリスト**：条件を決めておけば、合う作品が自動で入ります | **お気に入り**：好きなゲーム、キャラクター、人物、ブランドを一か所に |

### どこまで遊んだかを覚えておく

| | |
| --- | --- |
| ![統計](docs/images/en/stats.jpg) | ![アカウント同期](docs/images/en/sync.jpg) |
| **統計**：クリアした数、好みの傾向、VNDB や Bangumi との評価の違い。グラフをクリックすると絞り込めます | **アカウント同期**：状態は VNDB と Bangumi、評価は VNDB と双方向に同期 |

### 増えても散らからない

| | |
| --- | --- |
| ![Library care](docs/images/en/care.jpg) | ![Preferred sources](docs/images/en/sources.jpg) |
| **Library care**：なくなったファイルの記録を整理し、スキャンで除外されたものを確認。変わるのは記録だけで、ファイルは消えません | **Preferred sources**：タイトル、ジャケット、あらすじごとに優先するサイトを選択。適用前に変更点を確認できます |

### ひとつのコレクションをどの機器からでも

| | |
| --- | --- |
| ![機器とアクセス](docs/images/en/devices.jpg) | ![バックアップと復元](docs/images/en/backup.jpg) |
| **機器**：コレクションを持つ Core は Windows PC か NAS で動きます。ほかの PC やブラウザーはコードでつなぎます | **バックアップ**：作品情報、リスト、評価、画像を定期的に保存。復元前に中身を確認できます |

外出先でも、スマートフォンや PC のブラウザーから NAS のコレクションを開けます。初期状態ではオフです。[外出先で使う](#外出先で使う)をご覧ください。

ほかにも、自分の AI サービスや Ollama による[あらすじの翻訳](#あらすじを翻訳する)、[隔離](#重複ファイルを隔離する)、ZIP・7z・RAR・ISO の展開、照合を提案する [AI アシスタント](#ai-アシスタントに照合を手伝ってもらう)に対応しています。直近 5 件の検索履歴、デスクトップ版の文字サイズの変更、ほかのブラウザーのサインアウトもあります。

## はじめに

### 1. インストール

**Windows 11（x64）** が必要です。Windows 10 は未確認で、先に [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) を入れる必要があります。

1. [Releases](https://github.com/llpgf/galroon/releases/latest) から `Galroon_…_x64-setup.exe` をダウンロードします。
2. 実行します。インストーラーにはコード署名がないため、Windows が確認を求めます。ダウンロードしたファイルは、同じページの `SHA256SUMS.txt` で照合できます。

Core を NAS で常時動かすには、[NAS で動かす](#nas-で動かす)をご覧ください。

### 2. 最初の起動

![最初の起動：コレクションを作り、フォルダーを追加すると作品が並ぶ](docs/images/en/start.gif)

1. **Start a new collection**（新しく始める）を選びます。バックアップがあれば **Restore from backup**（復元）を選びます。
2. **Owner password**（所有者パスワード）を設定すると、あとでブラウザーからも開けます。この PC だけで使うなら **Skip for now** で飛ばせます。
3. ゲームのあるフォルダーを選び、**Add and scan**（追加してスキャン）を押します。

Galroon はこのフォルダーを読むだけです。許可なくファイルを移動、改名、削除することはありません。

### 3. そのあとで

- [ ] **Organize → To match** で、見分けられなかったフォルダーを確認する。
- [ ] **Sources** で **Look for new files automatically** をオンにする。新しいファイルが自動で見つかります。
- [ ] **Settings → Backup & restore** で **Automatic backups** をオンにする。
- [ ] 進み具合を同期するなら、**Settings → Account sync** で VNDB か Bangumi をつなぐ。

## 使い方

### 今月の新作を入れたら

1. いつもどおり、ソースのフォルダーに入れます。
2. **Organize → To match**：左でフォルダーを選び、右の候補を確かめます。合っていれば **This is it**、違えば自分で検索するか、**Later** で後回しにします。
3. **Organize → To file**：移動先を確かめ、動かしたくないものはチェックを外して **File** を押します。
4. やり直したいときは **Undo last batch**。それより前の移動は **Activity → History** から戻せます。

最初の整理では、まとめ先のフォルダーを選びます。コピーではなく移動なので、ソースと同じディスクか共有フォルダーの中にしてください。

### 遊びたくなったら

`Ctrl K` でタイトルを入力し、作品を開いて **Open folder** を押します。NAS にあるゲームは **Copy to this PC** で PC にコピーでき、圧縮ファイルは展開されます。

### たくさんの作品をまとめて整理する

1. **Collection** でジャケットを右クリックするか、長押しするか、`X` を押してから、ほかの作品をクリックします。`Shift` を押しながらだと、間の作品もまとめて選べます。
2. `T` でタグ付け、`L` でリストに追加、`Esc` で終了します。
3. 自動で更新されるリストにしたいときは、絞り込んでから **Save as smart list** を選びます。

### 照合が違う、同じ作品が二つある

- 照合が違う：作品ページのファイルメニューか、**Organize → All files** で変更します。
- 同じ作品が二つある：片方のメニューから **Merge into another work** を選びます。
- 自分で直した項目には印が付き、情報を更新しても上書きされません。

### ソースと記録を整理する

- 間違えて追加したソース：**Sources** のメニューから **Remove source…** を選びます。消える記録と残る記録が先に表示されます。
- ファイルがなくなった、ゲームが表示されない：**Settings → Library care** を開きます。
- 自動照合を止めたい、特定のサイトのタイトルを優先したい：同じページで設定できます。

変わるのは Galroon の記録だけです。ディスク上のファイルは移動も削除もされません。

### 重複ファイルを隔離する

選んだ重複ファイルは **Quarantine**（隔離）に入ります。削除はされず、いつでも戻せます。

### あらすじを翻訳する

**Settings → Translation** で、OpenAI、Gemini、Claude 互換のサービスか Ollama を設定します。設定するまで何も送信されず、原文は必ず残ります。日本語への翻訳先も指定できます。

### NAS で動かす

Core は x86-64 の NAS や Linux サーバーの Docker で動きます。手順は [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#2b-install-core-on-a-nas-or-linux-server)（英語）にあります。自分で進めても、AI に任せてもかまいません。詳しい説明は [NAS ガイド](docs/development/NAS.md)（繁体字中国語）にあります。

そのあと **Settings → Devices & access → Pair a device** でコードを作り、別の PC の Galroon で **Add a Core** からつなぎます。ブラウザーでは `https://NASのアドレス:14830` を開きます。

### 外出先で使う

Core を NAS に置いている場合は、外出先のブラウザー用の入口を開けます。自分の機器だけに限ることも、公開アドレスにすることもできます。サインインには所有者のパスワードと、認証アプリの 6 桁の数字が必要です。外出先では閲覧、検索、編集ができ、ファイルの移動、バックアップ、アカウントの設定は自宅でのみ行えます。[設定手順](docs/user/OUTSIDE.md)（英語）に従ってください。ポートを直接インターネットに公開しないでください。

### AI アシスタントに照合を手伝ってもらう

Galroon には MCP サーバーが付属しています。Claude や Codex などがコレクションを調べ、見分けられなかったフォルダーの候補を提案できます。**Settings → AI assistants (MCP)** でつなぎ、できることを 1 つずつ選べます。最初の権限は **Suggest** で、決めるのは必ずあなたです。設定は [AGENT_INSTALL](docs/user/AGENT_INSTALL.md#5-let-an-assistant-help-optional)（英語）をご覧ください。

### ショートカット

| キー | 動作 |
| --- | --- |
| `Ctrl K` または `/` | 検索を開く |
| `↑` `↓` `Enter` | 選んで開く |
| `Ctrl Enter` | 検索から直接フォルダーを開く |
| `Shift Enter` | 同じ言葉で VNDB、Bangumi、Steam を検索 |
| Collection：`X`、`Shift X` | 作品を選ぶ、間の作品もまとめて選ぶ |
| Collection：`T`、`L` | 選んだ作品にタグを付ける、リストに入れる |
| `Ctrl Z` | 付けたばかりのタグを元に戻す |
| To match：`↑` `↓` | 前・次のフォルダー |
| To match：`Enter`、`L`、`/` | これに決める、後回し、自分で検索 |

## AI エージェントに任せる

Claude Code や Codex など、コマンドを実行できるエージェントに貼り付けてください。

```text
https://raw.githubusercontent.com/llpgf/galroon/master/docs/user/AGENT_INSTALL.md
を読んで、Galroon をインストールしてください。必要なことは先に質問してください。
```

[AGENT_INSTALL](docs/user/AGENT_INSTALL.md) には、Windows と NAS へのインストール、確認、接続、報告の手順があります。パスワードを代わりに入力しないこと、ゲームのファイルに触れないことも、エージェントに指示しています。

## よくある質問

**ゲームのファイルは変更されますか？** スキャンは読み取りだけです。移動の前には必ず確認でき、移動先に同じ名前のファイルがあっても上書きしません。

**外部に送信されるものは？** コレクションは手元に残ります。照合のため、Core はフォルダー名から読み取ったタイトルで VNDB、DLsite、Bangumi、Steam を検索します。統計のために、評価、プレイ時間、タグも VNDB に定期的に問い合わせます。状態と評価が送られるのはアカウントをつないだときだけ、あらすじが送られるのは翻訳サービスを設定したときだけ、入力した言葉がネット検索に使われるのは `Shift Enter` を押したときだけです。

**NAS がオフラインのときは？** 作品とファイルの記録は残ります。つながったら、もう一度スキャンしてください。

**Mac 版はありますか？** ありません。Core を NAS に置き、Chrome か Edge で開いてください。

**ウィンドウを閉じても動いていますか？** はい。Core は残りの作業を続けます。完全に止めるには **Settings → Core → Stop Core** を使います。

詳しくは[ユーザーガイド](docs/user/USER_GUIDE.md)と[対応環境](docs/user/SUPPORT.md)（どちらも英語）をご覧ください。問題の報告は [Issues](https://github.com/llpgf/galroon/issues) へ。エラーログは **Settings → About** にあります。フォルダー名が含まれることがあるので、共有する前に中身を確かめてください。

## 開発

Node.js 22、Rust（MSVC）、Visual Studio C++ Build Tools、Python 3.11 以降が必要です。

```powershell
npm ci
npm run dev            # 画面（ひとつめのターミナル）
npm run desktop        # アプリと Core（ふたつめのターミナル）
npm run desktop:build  # インストーラー（target/release/bundle/nsis）
```

検査の方法や macOS・Linux での開発は [CONTRIBUTING](CONTRIBUTING.md) に、[構成](docs/development/ARCHITECTURE.md)、[画面設計](docs/development/DESIGN.md)、[API](docs/development/API_CONTRACT.md) は[ドキュメント](docs/README.md)にあります。

## ライセンス

[GPL-3.0-only](LICENSE)。プロジェクトの表示は [COPYRIGHT](COPYRIGHT)、同梱しているもののライセンスと入手元は [third-party](third-party/README.md) にあります。
