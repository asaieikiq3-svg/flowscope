# FlowScope — フローサイトメトリー解析アプリ

FCS ファイル（および Attune `.atx` エクスポート）を読み込み、可視化・ゲーティング・
グループ統計・オーバーレイヒストグラムを行い、**Nature 投稿規定準拠**の論文品質グラフを
出力するローカル Web アプリです。

> **ローカル実行前提**: ファイルのアップロード不要。自分の PC で起動し、PC 上の
> ファイルを直接読み込みます。

**使い方の説明書：[MANUAL_ja.md](MANUAL_ja.md)（English: [MANUAL.md](MANUAL.md)）。アプリ内の「❓ 使い方」でも読めます。**

## はじめかた（Windows・新しい画面）

1. 次の2つをインストールします（どちらも初回だけ）。
   - **Python 3.11**: https://www.python.org/downloads/ （インストール時に「Add python.exe to PATH」にチェック）
   - **Node.js（LTS）**: https://nodejs.org/ （画面のビルドに使います）
2. このリポジトリを取得します。Git を使う場合:
   `git clone https://github.com/asaieikiq3-svg/flowscope.git`
   （Git がなければ GitHub の「Code → Download ZIP」で展開しても動きます。その場合 `update_flowscope.bat` は使えません）
3. フォルダの中の **`FlowScope.bat` をダブルクリック**します。
   - 初回は Python パッケージのインストールと画面のビルドで数分かかります。2回目からはすぐ起動します。
   - ブラウザで `http://127.0.0.1:8000` が自動で開きます。
   - 止めるときは、タスクバーの「FlowScope API」ウィンドウを閉じます。
4. 更新するときは `update_flowscope.bat` → `FlowScope.bat` の順にダブルクリックします。

> 開発用には従来どおり `_run_api.bat` + `_run_web.bat`（http://localhost:5173）も使えます。
> 下の Streamlit 版（`start_flowscope.bat`）は旧バージョンです。

## ラボの LAN ディスクで配布する（管理者向け）

利用者は Python も Node.js も不要です。セッションは各自の `%LOCALAPPDATA%\FlowScope` に保存され、
他の人とは共有されません。

1. `VERSION` の番号を上げます（例 `1.0.0` → `1.1.0`）。
2. **`build_exe.bat`** をダブルクリック → `build\exe\FlowScope\FlowScope.exe` ができ、最後に自己テストを行います。
3. **`publish_to_lan.bat`** をダブルクリックし、LAN のフォルダを入力します（初回だけ。以後は記憶。
   `&`・`( )`・空白・日本語を含むパスも可）。LAN に次のものができます。
   ```
   FlowScope_1.1.0\   ← 利用者がこのフォルダを好きな場所にコピーし、中の FlowScope.exe を起動
   README.txt / README_ja.txt
   latest.txt, FlowScope.bat（任意：自動コピー用ランチャー）
   ```
4. 新しい版を置いたら、利用者に「新しいフォルダをコピーしてください」と伝えます。

## 主な機能

- **入力**: FCS 3.0 / 3.1 / 3.2、Attune `.atx`（アーカイブ内の FCS を自動展開）
- **前処理**: スピルオーバー補償、logicle / arcsinh / log / linear 変換
- **可視化**: 1D ヒストグラム、2D ドットプロット / 密度プロット（ヒートマップ）
- **ゲーティング**: 矩形・円（マウスでサイズ変更）、任意多角形（点を置いて作成）、象限ゲート
- **集計**: 各ゲートの細胞数・頻度（%）・MFI（中央値 / 幾何平均）
- **グループ統計**:
  - 2 群: Student t / Welch t / Mann–Whitney U
  - 多群: 一元配置 ANOVA + Tukey HSD / Kruskal–Wallis + Dunn
- **オーバーレイヒストグラム**: 複数サンプル・グループの重ね描き（正規化オプション）
- **出力**: Nature 準拠テーマ（89/183 mm 幅、Arial/Helvetica、0.25–1 pt 線幅）。
  PDF / SVG（ベクター）/ 高解像度 PNG、集計表 CSV。

## セットアップ（自分の PC で）

```bash
# 推奨: 仮想環境
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate

pip install -r requirements.txt
```

## 起動（Windows：いちばん簡単）

**`start_flowscope.bat` をダブルクリック**するだけで、仮想環境の有効化とアプリ起動を
自動で行います。ブラウザで `http://localhost:8501` が開きます。
止めるときはその黒いウィンドウを閉じるか `Ctrl+C`。

> 初回だけ、上の「セットアップ」（`python -m venv .venv` と `pip install`）が必要です。
> GitHub で更新をマージしたら、`update_flowscope.bat` をダブルクリックすると
> 最新コードの取得と依存関係の更新をまとめて行えます。

## 起動（コマンドで）

```bash
streamlit run app.py
```

ブラウザで `http://localhost:8501` が開きます。

## ディレクトリ構成

```
flowscope/
  __init__.py
  io/
    __init__.py
    fcs_loader.py       # FCS 読み込み（flowio ベース）
    atx_loader.py       # Attune .atx 読み込み（アーカイブ展開 → FCS）
    sample.py           # Sample データモデル
  analysis/
    __init__.py
    transforms.py       # logicle / arcsinh / log 変換
    compensation.py     # スピルオーバー補償
    gating.py           # 矩形 / 円 / 多角形 / 象限ゲート判定
    statistics.py       # MFI・頻度計算、群間統計
  plotting/
    __init__.py
    theme.py            # Nature 準拠 matplotlib テーマ
    figures.py          # ヒストグラム・ドットプロット・オーバーレイ描画
app.py                  # Streamlit エントリーポイント
requirements.txt
tests/                  # 解析ロジックの単体テスト
```

## テスト

```bash
python -m pytest tests/ -q
```

---

## 新UI（React + Python API）— 開発中

「最強の FlowJo」を目指した新しいインタラクティブUI。既存の Streamlit 版
(`app.py`) はそのまま残しており、新UIは別構成で並行開発しています。

- `backend/` : FastAPI。既存の `flowscope` パッケージを API 化（FCS/ATX 読み込み・
  変換・ゲート・統計をローカルの Python が担当）。
- `frontend/` : React + TypeScript + Vite。インタラクティブな描画・操作を担当。

### 起動（Windows）

初回だけ Node.js のインストールが必要です（https://nodejs.org の LTS）。

**`start_webapp.bat` をダブルクリック**すると、Python API とフロントエンドが
**それぞれ別のウィンドウ**（"FlowScope API" と "FlowScope Web"）で起動し、
ブラウザで `http://localhost:5173` が開きます。初回は依存関係のインストールで
少し時間がかかります。

- 2 つのウィンドウは**開いたまま**にしてください（キー操作、特に Ctrl+C を
  押さないこと。押すとサーバーが止まります）。
- 起動を始めたランチャーのウィンドウは役目を終えたら閉じて構いません。
- アプリを止めるときは、その 2 つのウィンドウを閉じるだけです。

#### もっと確実な起動（推奨・2 クリック）

`start_webapp.bat` が環境で不安定な場合は、エクスプローラーで
`C:\Lab\flowscope` を開き、次の 2 つを順にダブルクリックしてください:

1. **`_run_api.bat`** — バックエンド API（"FlowScope API" 窓が開く）
2. **`_run_web.bat`** — フロントエンド（"FlowScope Web" 窓が開く）

その後ブラウザで `http://localhost:5173` を開きます。どちらの窓も開いたまま
（触らず）にしておきます。止めるときは 2 窓を閉じるだけ。

### 構成（M1 時点）

- Load: ローカルパスを指定して FCS/ATX を読み込み
- Samples: 読み込み元（📁）→ グループ の折りたたみツリーで一覧表示、グループ編集

以降、インタラクティブ描画（M2）、マウスゲーティング（M3）、オーバーレイ・統計・
エクスポート（M4）と段階的に拡張予定です。
