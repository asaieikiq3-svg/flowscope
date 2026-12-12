# FlowScope 改善プロジェクト 引き継ぎメモ

このドキュメントは、新しい Kiro セッションに作業を引き継ぐためのものです。
新セッション開始時に GitHub リポジトリ asaieikiq3-svg/flowscope を接続し、
このメモ全文を最初のメッセージとして渡してください。

## 1. プロジェクト概要

FlowScope = フローサイトメトリー解析のローカル Web アプリ。
ユーザー（研究者、GitHub/プログラミング初心者）が自分の Windows PC で動かす。

- 言語/基盤: Python 3.11 + Streamlit
- リポジトリ: https://github.com/asaieikiq3-svg/flowscope （main ブランチに初版済み）
- ユーザーのローカル環境: C:\Lab\flowscope、仮想環境 .venv、依存は requirements.txt 済み
- 入力: FCS 3.0/3.1/3.2（flowio）、Attune .atx（アーカイブ展開で FCS 抽出。読み込み実績あり）
- 出力方針: Nature 投稿規定準拠の論文品質グラフ（89/183mm, Arial/Helvetica, 0.25-1pt,
  ベクター PDF/SVG, matplotlib テーマ flowscope/plotting/theme.py に実装済み）

### 現在のファイル構成（初版、動作確認済み・テスト21件パス）
app.py                        Streamlit UI（5タブ: Load/Plots&Gates/Overlay/Statistics/Export）
flowscope/io/sample.py        Sample/Channel データモデル
flowscope/io/fcs_loader.py    FCS 読み込み
flowscope/io/atx_loader.py    .atx 読み込み（zip/tar/gzip/生バイトから FCS 抽出）
flowscope/analysis/transforms.py      linear/log10/asinh/logicle
flowscope/analysis/compensation.py    スピルオーバー補償（$SPILLOVER 自動解析）
flowscope/analysis/gating.py          Rectangle/Ellipse/Polygon/Quadrant ゲート
flowscope/analysis/statistics.py      MFI/頻度/群間統計（t/Welch/MWU/ANOVA+Tukey/KW+Dunn）
flowscope/plotting/theme.py           Nature テーマ
flowscope/plotting/figures.py         histogram/overlay/dot/density/group_scatter
tests/                        21テスト（全パス）
requirements.txt, README.md, pytest.ini, .gitignore

### 既知の確定仕様
- Attune NxT チャンネル命名: VL1-4(violet 405nm), BL1-3(blue 488nm),
  YL1-4(yellow 561nm), RL1-3(red 637nm) + FSC/SSC。各に -A/-H/-W。最大14蛍光。
  現在アプリは CD45-FITC-A (BL1-A) のように表示している。
- Streamlit アップロード上限はデフォルト200MB（config で変更可能）。
  ローカルはフォルダパス読み込みが主で容量無制限。

## 2. 確定した設計判断（ユーザー合意済み）

- ドラッグ&ドロップのツリーUIは Streamlit では不可 → 検索＋チェック＋一括割り当ての
  ボタン/表方式で実装することで合意。
- ゲートのマウス操作は Plotly ベース（矩形/円を描く、投げ縄で多角形を描く、
  図形の移動/リサイズ）で実装。FlowJo 級の頂点個別ドラッグは不可と説明済み。
  まず Plotly 版を作り、不足なら将来 React 化を検討、という段階方針で合意。
  ※論文品質の最終出力は従来どおり matplotlib で別生成（インタラクティブ用 Plotly と
    出力用 matplotlib の二本立て）。
- 以降の反映フロー: 新セッションの Kiro が直接 GitHub に push → ユーザーは
  git pull で受け取る（この引き継ぎの目的）。

## 3. 修正すべきバグ

1. 同名サンプルの衝突（重要）: サンプルを「名前」だけで dict 管理しているため、
   同じサンプル名で別グループ（別時点の経時測定データ）のファイルが上書きされ区別されない。
   → 各サンプルに一意ID（元フォルダ/パス等を含む）を持たせ、同名でも別物として扱う。
2. Export タブで Overlay の図が勝手に表示される: 「最後に作った図(last_fig)」を出す
   作りのため。Export の仕組みを作り直す（下記 UI 要望参照）。

## 4. パフォーマンス改善要望

読み込み・描画が全体的に遅い。対策:
- 読み込み済みサンプルを st.cache_data/st.cache_resource でキャッシュ
- プロットは表示用にサブサンプリング（統計計算は全イベントで実施）
- ヒストグラム等の計算結果もキャッシュ
- アップロード上限を引き上げ（例2GB）: .streamlit/config.toml に
  [server] maxUploadSize = 2048

## 5. UI 改善要望（タブ別）

### Load タブ
- 読み込んだファイルをスムーズに表示。
- グループ化をエクスプローラー風の操作感に（合意済みの範囲で）:
  フォルダのようにグループを作成し、そこにサンプルを割り当てる。
  ドラッグ&ドロップは不可なので「検索で絞り込み → 表示中を選択 → グループへ一括割当」で代替。
- ワード検索欄: 特定文字列を含むサンプルのみ表示。
- 表示中サンプルを全てまとめてグループ化するボタン。
- 同名・別グループを正しく扱う（バグ1と連動）。

### Plots & Gates タブ
- サンプル選択UIの刷新: 縦長ボックスで表示/非表示を簡単切替え、一度に大量表示。
  グループ化時はグループごとにプルダウン（折りたたみ）して展開するとサンプルが出る形。
- 複数プロット同時表示: グリッドで複数並べて見比べ。別サンプル同士の比較可。
  同じゲート基準を複数サンプルに一括適用 / 各プロット個別のゲート適用、を柔軟に切替え。
- 軸範囲を任意の値に手動設定（x/y の min/max 入力）。
- Channel 選択の2段化: 「蛍光検出器（例 BL1 / FITC）」を選ぶと A/H/W をプルダウン選択。
  Attune 命名(VL/BL/YL/RL + 番号 + A/H/W)をパースする。
- 分子名（マーカー名, 例 CD45）を後から編集可能に（表示名の上書き・保存）。
- ゲーティングをマウス操作で（Plotly）: dot/density で選んだ shape をマウスでサイズ変更、
  マウスで点をつないで任意多角形を作成。作った多角形はサイズ変更可、
  別サンプルに使い回せる記憶/保存機能。

### Overlay タブ
- Channel 選択は Plots&Gates と同様に2段化。
- サンプル選択UIも Plots&Gates と同様（縦長ボックス/グループ折りたたみ/検索）。
- 複数 Overlay を同時表示。プロット表示が大きすぎるので調整。
- 凡例(legend)の表示位置をユーザーが選べる。
- 色を後から自由に設定（カラーパレットのテンプレート保存機能があるとベスト）。
- 凡例に出すサンプル名を後から変更可能（表示ラベルの上書き）。

### Statistics タブ
- グループ化が使えるようになる前提で整備。
- Control 補正機能:
  対Control比（fold change: 各値 / Control）
  Control 補正後の群間比較（例 GroupA/Control vs GroupB/Control）
  どのサンプルをどの Control で補正するかをユーザーが選べる。
  補正方法は fold change を既定にしつつ、上記の補正後比較も可能に。
  サンプル選択の手間を減らすためグループ化機能と文字検索を活用。

### Export タブ / 出力
- 独立 Export タブで Overlay が勝手に出る挙動をやめる。
- 各プロット画面（Plots&Gates / Overlay）にその場で Export ボタンを設置。
- 出力時、軸ラベル / Density の Count / 凡例などの表示・非表示をチェックボックスで選択可能に。
- 出力は Nature 準拠の matplotlib でベクター(PDF/SVG)＋高解像度 PNG/TIFF。

## 6. テンプレート/保存機能（横断要望）
- ゲート、カラーパレット、凡例ラベル等をプロジェクトファイル(JSON)で保存/読込し再現。

## 7. 進め方の推奨
- 大規模改修のため段階的に。推奨順:
  (1)バグ修正(同名衝突)＋パフォーマンス＋アップロード上限
  (2)Load タブのグループ/検索UI
  (3)Channel 2段化＋マーカー名編集
  (4)Plots&Gates の複数プロット＋軸範囲＋Plotly ゲート
  (5)Overlay 複数表示＋凡例/色
  (6)Statistics の Control 補正
  (7)Export 再設計
  (8)保存/読込(JSON)
- 各段階で実装＆テスト → GitHub に push → ユーザーが git pull → 動作確認。
- ユーザーはプログラミング初心者。コマンドは逐一コピペできる形で丁寧に案内。
- Nature 品質の出力テーマと、既存テスト(21件)を壊さないこと。
