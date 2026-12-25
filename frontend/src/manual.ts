// User manual shown by ❓ Help (and copied to MANUAL_ja.md / MANUAL.md in the
// repo). Sections: [title, paragraphs / bullet lines]. Lines starting with
// "- " are bullets.

export type ManualSection = [string, string[]];

export const MANUAL_JA: ManualSection[] = [
  ["1. 起動と終了", [
    "FlowScope.exe（ラボ版）または FlowScope.bat をダブルクリックすると、ブラウザで画面が開きます。",
    "終了するときは黒い「FlowScope」の窓を閉じます。ブラウザのタブを閉じただけでは終了しません。",
    "作業は自動保存されます。次に開いたとき上部に「復元」が出るので、押すと前回の状態に戻ります。",
  ]],
  ["2. データの読み込み", [
    "- .fcs / .atx ファイルやフォルダを画面にドラッグ＆ドロップ（フォルダは中まで読み込み）",
    "- 「📂 フォルダを選ぶ」で複数のフォルダにチェックを入れて一度に読み込み",
    "- パス欄にフォルダのパスを入力して Load",
    "読み込んだフォルダ名が、最初のグループ名になります。",
  ]],
  ["3. サンプル管理（⚙ サンプル管理）", [
    "- グループ／サブグループ：表で直接編集、チェックしたサンプルにまとめて設定",
    "- 名前から自動設定：サンプル名の一部（区切り文字・キーワード・正規表現）からグループやサブグループを作成",
    "- グループ名の変更：1つずつ、または検索・置換で一括変更",
    "- 実験（Rep）：同じ日の別フォルダを同じ Rep にまとめる。Control 補正・反復の平均・混合モデルに使われます",
    "- マーカー名：検出器ごとの分子名（フォルダごとに別パネルにも対応）",
  ]],
  ["4. プロットとゲート", [
    "「➕ 密度プロット」「➕ ヒストグラム」で追加します。左のサンプル一覧でサンプルをクリックすると、全プロットがそのサンプルに切り替わります（▲▼・矢印キーで順送り）。",
    "- 軸の名前をクリック：チャンネルを変更",
    "- 目盛りの数字をクリック：表示範囲を入力（log10 ヒストグラムは 10¹〜10⁶ が初期値）",
    "- ドラッグで移動、ダブルクリックで範囲を元に戻す",
    "- ✏️ でゲートを描く（⬠ 多角形 ▭ 四角 ◯ 楕円 ✚ 象限、ヒストグラムは範囲）。描いた後は辺や点をドラッグで調整",
    "- ヒストグラムの範囲ゲートは、端を枠の外まで引くと「端を開放」になり、画面外（0 付近など）のイベントも含みます",
    "- 「↳ 子プロット」で、そのゲートの中だけを表示する次のプロットを開きます",
  ]],
  ["5. ゲートの適用範囲（サンプルごとの調整）", [
    "ツールバーの「ゲート編集の対象」で、ゲートを動かしたときにどのサンプルが変わるかを選びます。",
    "- 全サンプル（共通）：通常。全サンプルに同じゲート",
    "- このサンプルだけ／同じフォルダ／同じ Rep／同じグループ／同じサブグループ／組み合わせ：表示中のサンプルと同じ条件のサンプルだけ範囲を変更",
    "調整したサンプルはゲート名に「*」が付きます。「↺ 共通に戻す」「⇪ 全サンプルに適用」、🧬 ゲート タブの「↺ 統一」で元に戻せます。",
  ]],
  ["6. 解析ツール（右側のパネル）", [
    "ツールバーの「ツール」から開きます。プロットの右側に並ぶので、グラフを見ながらゲートを直せます。⇤ で幅を広げられます。",
    "- 📊 グループ統計：集団・指標を選び、グループ間で検定。グラフは書き出す図と同じものが表示されます",
    "- 〰 オーバーレイ：複数サンプル・グループのヒストグラムを重ねる",
    "- 📋 数値（CSV）：検定なしで、サンプルごとの細胞数・%・MFI を表にして CSV で保存（フォルダ・Rep・グループ・ファイルの列付き）",
    "- 🧬 ゲート：ゲートの名前変更・削除・番号の振り直し・サンプル別調整の確認",
  ]],
  ["7. グループ統計の流れ", [
    "1 集団と値 → 2 比べるグループ → 3 Control で補正（任意）→ 4 検定 → グラフ。",
    "- 比べる単位（グループ／サブグループ／組み合わせ）と、対象を絞る条件を選びます。例：2h だけでサブグループを比較",
    "- 同じ Rep の同じグループは平均して 1 点（n = Rep 数）にします（初期設定）",
    "- 検定：独立した群（t 検定・ANOVA など）または混合モデル（Rep をブロックとして日ごとのずれを補正）",
    "- グラフの点にカーソル：サンプル情報が下に表示／クリック：そのサンプルをプロットに表示",
    "- グラフをダブルクリック（または 🎨）：種類・点の形や大きさ・色・有意差バーなど",
    "- 軸の名前をクリック：ラベルを変更／値の軸の目盛りをクリック：範囲を変更",
  ]],
  ["8. 図の書き出し", [
    "- 統計とオーバーレイ：画面のプレビューがそのまま PDF / SVG / PNG / TIFF になります（Nature 規格の大きさと文字）",
    "- プロット：各プロットの「Export figure」。密度プロットは右側のカラースケールの表示・非表示を選べます",
  ]],
  ["9. 保存・設定", [
    "- 💾 セッション：名前を付けて保存・開く。保存先は自分の PC（%LOCALAPPDATA%\\FlowScope\\sessions）で、他の人とは共有されません",
    "- ⚙ 設定：言語（English / 日本語）、テーマ（ダーク / ライト）",
  ]],
];

export const MANUAL_EN: ManualSection[] = [
  ["1. Start and quit", [
    "Double-click FlowScope.exe (lab version) or FlowScope.bat; the browser opens.",
    "Quit by closing the black FlowScope window (closing the browser tab does not quit).",
    "Work is autosaved; next time press Restore at the top.",
  ]],
  ["2. Loading data", [
    "- Drag & drop .fcs / .atx files or folders onto the page (folders are read recursively)",
    "- 📂 Browse: tick several folders and load them at once",
    "- Or type a folder path and press Load",
  ]],
  ["3. Manage samples", [
    "- Groups / subgroups: edit in the table or set on checked samples",
    "- Auto from names: build groups / subgroups from parts of the sample names",
    "- Rename groups: one by one or find / replace",
    "- Experiments (Rep): put folders of the same day into one Rep (used for Control pairing, replicate averaging, mixed model)",
    "- Marker names: molecule per detector (per folder for different panels)",
  ]],
  ["4. Plots and gates", [
    "Add with ➕ Density / ➕ Histogram. Click a sample in the left list to show it in every plot (▲▼ / arrow keys step).",
    "- Click an axis title: change channel · click the tick labels: type a range · drag: pan · double-click: reset",
    "- ✏️ draws a gate (polygon, rectangle, ellipse, quadrant; range on histograms); drag edges / points to adjust",
    "- A histogram range dragged past the plot border becomes open-ended and also counts off-scale events",
    "- ↳ child opens a plot gated on that population",
  ]],
  ["5. Gate edit scope", [
    "'Gate edits apply to' in the toolbar decides which samples change when you move a gate: all samples (common), this sample, same folder, same Rep, same group, same subgroup or a combination. Adjusted samples show '*' after the gate name; ↺ use common / ⇪ apply to all / ↺ unify reset them.",
  ]],
  ["6. Tools (right-hand dock)", [
    "- 📊 Group stats: compare a gate's %, count or MFI between groups; the graph is the exported figure",
    "- 〰 Overlay: overlay histograms of samples or pooled groups",
    "- 📋 Values (CSV): per-sample counts, % and MFI without statistics, with folder / Rep / group / file columns",
    "- 🧬 Gates: rename, delete, renumber gates and review per-sample adjustments",
  ]],
  ["7. Group stats", [
    "Population & value → groups → (optional) normalise to Control → test → graph.",
    "- Replicates of the same group within one Rep are averaged (n = Reps) by default",
    "- Hover a point for details below the graph; click it to open that sample in the plots",
    "- Double-click the graph (or 🎨) for its style; click an axis title to edit the label; click the value axis to set its range",
  ]],
  ["8. Export", [
    "Stats and overlay figures are exported exactly as previewed (PDF / SVG / PNG / TIFF). Density plots can hide the colour scale on export.",
  ]],
  ["9. Sessions and settings", [
    "Sessions are saved on your own PC (%LOCALAPPDATA%\\FlowScope\\sessions) and are not shared. ⚙ Settings: language, dark / light theme.",
  ]],
];
