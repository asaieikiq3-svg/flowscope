"""Minimal two-language (English/Japanese) UI string table.

Usage in the app::

    from flowscope.i18n import tr
    lang = st.session_state["lang"]       # "EN" or "JA"
    st.subheader(tr("load_title", lang))

``tr`` falls back to the key itself if a string is missing, so the app never
crashes on an untranslated label.
"""

from __future__ import annotations

STRINGS: dict[str, dict[str, str]] = {
    # app chrome
    "app_caption": {
        "EN": "Local flow-cytometry analysis · FCS & Attune .atx · Nature-ready figures",
        "JA": "ローカル実行のフローサイトメトリー解析 · FCS & Attune .atx · Nature 品質の図",
    },
    "tab_load": {"EN": "Load", "JA": "読み込み"},
    "tab_plots": {"EN": "Plots & Gates", "JA": "プロット・ゲート"},
    "tab_overlay": {"EN": "Overlay", "JA": "オーバーレイ"},
    "tab_stats": {"EN": "Statistics", "JA": "統計"},
    "tab_export": {"EN": "Export", "JA": "書き出し"},
    "language": {"EN": "Language", "JA": "言語"},
    # Load tab
    "load_title": {"EN": "1. Load data", "JA": "1. データ読み込み"},
    "load_caption": {
        "EN": "Running locally, point FlowScope at a folder on your machine — no uploading. The uploader below is a fallback.",
        "JA": "ローカル実行では、PC 上のフォルダを直接指定できます（アップロード不要）。下のアップローダーは補助用です。",
    },
    "path_label": {"EN": "Local file or folder path", "JA": "ファイル/フォルダのパス"},
    "load_button": {"EN": "Load path", "JA": "読み込む"},
    "uploader_label": {"EN": "…or upload files", "JA": "…またはファイルをアップロード"},
    "loaded_n": {"EN": "Loaded {n} sample(s).", "JA": "{n} 件のサンプルを読み込みました。"},
    "no_samples": {"EN": "No samples loaded yet.", "JA": "まだサンプルが読み込まれていません。"},
    "session_header": {"EN": "Session (save / restore group assignments)", "JA": "セッション（グループ割り当ての保存／復元）"},
    "session_help": {
        "EN": "Saves settings only (which files were loaded, groups, subgroups, marker names) — not the event data. Restoring re-reads the files, then re-applies the assignments.",
        "JA": "設定のみ保存します（読み込んだファイル・グループ・サブグループ・マーカー名）。イベントデータは保存しません。復元時はファイルを再読込してから割り当てを適用します。",
    },
    "session_name": {"EN": "Session name", "JA": "セッション名"},
    "session_save": {"EN": "💾 Save session", "JA": "💾 セッションを保存"},
    "session_pick": {"EN": "Saved sessions", "JA": "保存済みセッション"},
    "session_restore": {"EN": "📂 Restore", "JA": "📂 復元"},
    "session_restore_last": {"EN": "↩️ Restore last session", "JA": "↩️ 前回のセッションを復元"},
    "session_saved": {"EN": "Saved session '{name}'.", "JA": "セッション「{name}」を保存しました。"},
    "session_restored": {"EN": "Restored session '{name}' ({n} samples).", "JA": "セッション「{name}」を復元しました（{n} サンプル）。"},
    "session_none": {"EN": "No saved sessions yet.", "JA": "保存済みセッションはありません。"},
    "session_download": {"EN": "Download session file", "JA": "セッションファイルをダウンロード"},
    "session_upload": {"EN": "…or restore from an uploaded session file", "JA": "…またはアップロードしたセッションファイルから復元"},
    "group_setup": {
        "EN": "⚙️ Group setup — define groups & subgroups",
        "JA": "⚙️ グループ設定 — グループ／サブグループの定義",
    },
    "group_setup_help": {
        "EN": "Two axes you can use however you like (e.g. Group = timepoint, Subgroup = treatment, or the reverse). Groups found in loaded files (including Attune .atx groups) are added automatically.",
        "JA": "2 つの軸を自由に使えます（例：グループ＝時点、サブグループ＝処理、またはその逆）。読み込んだファイル（Attune .atx のグループを含む）のグループは自動で追加されます。",
    },
    "groups_header": {"EN": "Groups (edit a name to rename it everywhere)", "JA": "グループ（名前を書き換えると全体に反映）"},
    "shared_subs_header": {"EN": "Shared subgroups (apply to every group)", "JA": "共通サブグループ（全グループに適用）"},
    "pergroup_header": {"EN": "Per-group subgroups (optional)", "JA": "グループ別サブグループ（任意）"},
    "pergroup_help": {
        "EN": "Give a specific group its own subgroup names, in addition to the shared ones.",
        "JA": "特定のグループに、共通とは別の固有サブグループ名を追加できます。",
    },
    "pick_group": {"EN": "Group", "JA": "グループ"},
    "apply_groups": {"EN": "Apply group changes", "JA": "グループの変更を適用"},
    "apply_subs": {"EN": "Apply subgroup changes", "JA": "サブグループの変更を適用"},
    "applied": {"EN": "Applied.", "JA": "適用しました。"},
    "edit_then_apply": {
        "EN": "Edit the names, then press Apply — changes are not applied until you do.",
        "JA": "名前を編集してから「適用」を押してください。押すまで反映されません。",
    },
    "add_row_hint": {
        "EN": "Edit a cell to rename; clear a cell and press Enter to add a new blank row.",
        "JA": "セルを編集すると名前変更。新しい行に入力すると追加されます。",
    },
    "samples_header": {"EN": "Loaded samples & group assignment", "JA": "読み込み済みサンプルとグループ割り当て"},
    "search_label": {
        "EN": "🔍 Filter samples (matches name, group, subgroup, or folder)",
        "JA": "🔍 サンプル検索（名前・グループ・サブグループ・フォルダで絞り込み）",
    },
    "show_folder": {"EN": "Show source folder in labels", "JA": "ラベルに元フォルダを表示"},
    "shown_count": {
        "EN": "{v} of {t} samples shown.",
        "JA": "{t} 件中 {v} 件を表示。",
    },
    "bulk_header": {"EN": "Bulk assign all shown samples", "JA": "表示中のサンプルを一括割り当て"},
    "bulk_group": {"EN": "Group", "JA": "グループ"},
    "bulk_sub": {"EN": "Subgroup", "JA": "サブグループ"},
    "set_group": {"EN": "Set group →", "JA": "グループを適用 →"},
    "set_sub": {"EN": "Set subgroup →", "JA": "サブグループを適用 →"},
    "bulk_group_done": {"EN": "Set group on {n} sample(s).", "JA": "{n} 件にグループを適用しました。"},
    "bulk_sub_done": {"EN": "Set subgroup on {n} sample(s).", "JA": "{n} 件にサブグループを適用しました。"},
    "col_sample": {"EN": "Sample", "JA": "サンプル"},
    "col_folder": {"EN": "Folder", "JA": "フォルダ"},
    "col_events": {"EN": "Events", "JA": "イベント数"},
    "col_group": {"EN": "Group", "JA": "グループ"},
    "col_subgroup": {"EN": "Subgroup", "JA": "サブグループ"},
    "col_origin": {"EN": "Origin", "JA": "読み込み元"},
    "channel_details": {"EN": "Channel / parameter details", "JA": "チャンネル／パラメータ詳細"},
    # Plots tab
    "plots_title": {"EN": "2. Plots & gating", "JA": "2. プロット・ゲーティング"},
    "plots_cols": {"EN": "Columns", "JA": "列数"},
    "plots_add": {"EN": "➕ Add plot", "JA": "➕ プロットを追加"},
    "plots_add_multi": {"EN": "➕ Add a plot for each selected sample", "JA": "➕ 選択した各サンプルのプロットを追加"},
    "plots_none": {"EN": "No plots yet. Click 'Add plot' to start.", "JA": "プロットがありません。「プロットを追加」で始めてください。"},
    "plot_n": {"EN": "Plot {i}", "JA": "プロット {i}"},
    "plot_delete": {"EN": "🗑 Delete", "JA": "🗑 削除"},
    "plot_position": {"EN": "Position", "JA": "位置"},
    "plot_settings": {"EN": "⚙ Settings", "JA": "⚙ 設定"},
    "plot_kind": {"EN": "Plot type", "JA": "プロット種類"},
    "plot_sample": {"EN": "Sample", "JA": "サンプル"},
    "axis_range": {"EN": "Axis range", "JA": "軸範囲"},
    "axis_auto": {"EN": "Auto", "JA": "自動"},
    "axis_manual": {"EN": "Manual", "JA": "手動"},
    "x_min": {"EN": "x min", "JA": "x 最小"},
    "x_max": {"EN": "x max", "JA": "x 最大"},
    "y_min": {"EN": "y min", "JA": "y 最小"},
    "y_max": {"EN": "y max", "JA": "y 最大"},
    "bins": {"EN": "Bins", "JA": "ビン数"},
    "select_samples": {"EN": "Select samples", "JA": "サンプルを選択"},
    "marker_header": {"EN": "Marker (molecule) names per detector", "JA": "検出器ごとのマーカー（分子）名"},
    "marker_help": {
        "EN": "Name the molecule each detector measures (e.g. BL1 = CD45). Shown as 'marker detector-param' (e.g. CD45 BL1-A) across all tabs.",
        "JA": "各検出器が測定する分子名を設定します（例：BL1 = CD45）。全タブで「分子名 検出器-パラメータ」（例：CD45 BL1-A）として表示されます。",
    },
    "marker_scope": {"EN": "Apply marker names to", "JA": "マーカー名の適用範囲"},
    "marker_scope_all": {"EN": "all folders", "JA": "全フォルダ"},
    "marker_scope_folder": {"EN": "this folder only", "JA": "このフォルダのみ"},
    "col_detector": {"EN": "Detector", "JA": "検出器"},
    "col_marker": {"EN": "Marker", "JA": "マーカー"},
    "col_fluor": {"EN": "Fluorophore (auto)", "JA": "蛍光色素（自動）"},
    "apply_markers": {"EN": "Apply marker names", "JA": "マーカー名を適用"},
    "marker_target": {"EN": "Target folder: {origin}", "JA": "対象フォルダ: {origin}"},
    "marker_folder_pick": {"EN": "Choose folder to edit", "JA": "編集するフォルダを選択"},
    "group_by_origin": {"EN": "Group samples by source", "JA": "読み込み元ごとに分けて表示"},
    "origin_section": {"EN": "📁 {origin} ({n})", "JA": "📁 {origin}（{n}件）"},
    "no_match": {"EN": "No samples match the filter.", "JA": "検索条件に一致するサンプルがありません。"},
    "scope_label": {"EN": "Group/subgroup names are", "JA": "グループ／サブグループ名の管理"},
    "scope_common": {"EN": "shared across folders", "JA": "全フォルダ共通"},
    "scope_perfolder": {"EN": "edited per folder", "JA": "フォルダごとに編集"},
    "scope_help": {
        "EN": "Either way, samples with the same group name are treated as one group downstream (Statistics, Overlay).",
        "JA": "どちらのモードでも、同じグループ名のサンプルは下流（統計・オーバーレイ）では 1 つのグループとして扱われます。",
    },
    "perfolder_groups_for": {"EN": "Groups for 📁 {origin}", "JA": "📁 {origin} のグループ"},
    "perfolder_subs_for": {"EN": "Subgroups for 📁 {origin}", "JA": "📁 {origin} のサブグループ"},
    "apply_map_header": {"EN": "Copy group assignment to other folders (by sample name)", "JA": "グループ割り当てを他フォルダへコピー（サンプル名で対応付け）"},
    "apply_map_from": {"EN": "Copy from folder", "JA": "コピー元フォルダ"},
    "apply_map_to": {"EN": "to folder(s)", "JA": "コピー先フォルダ"},
    "apply_map_all": {"EN": "All other folders", "JA": "他のすべてのフォルダ"},
    "apply_map_btn": {"EN": "Copy assignment", "JA": "割り当てをコピー"},
    "apply_map_done": {"EN": "Copied group/subgroup to {n} matching sample(s).", "JA": "{n} 件の同名サンプルにグループ／サブグループをコピーしました。"},
    "bulk_target": {"EN": "Target", "JA": "対象"},
    "bulk_target_all": {"EN": "All shown", "JA": "表示中すべて"},
    "bulk_target_folder": {"EN": "Folder: {origin}", "JA": "フォルダ: {origin}"},
}


def tr(key: str, lang: str = "EN", **fmt) -> str:
    """Translate ``key`` into ``lang`` (EN/JA); format with ``**fmt`` if given."""
    entry = STRINGS.get(key)
    if entry is None:
        text = key
    else:
        text = entry.get(lang) or entry.get("EN") or key
    return text.format(**fmt) if fmt else text
