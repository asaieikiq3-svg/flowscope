# FlowScope — フローサイトメトリー解析アプリ

FCS ファイル（および Attune `.atx` エクスポート）を読み込み、可視化・ゲーティング・
グループ統計・オーバーレイヒストグラムを行い、Nature 投稿規定準拠の論文品質グラフを
出力するローカル Web アプリです。

## セットアップ（自分の PC で）

python -m venv .venv .venv\Scripts\activate pip install -r requirements.txt

## 起動

streamlit run app.py

ブラウザで http://localhost:8501 が開きます。

## テスト

python -m pytest tests/ -q