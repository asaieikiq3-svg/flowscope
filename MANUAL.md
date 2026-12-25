# FlowScope manual

(Same content as ❓ Help in the app.)

## 1. Start and quit

Double-click FlowScope.exe (lab version) or FlowScope.bat; the browser opens.

Quit by closing the black FlowScope window (closing the browser tab does not quit).

Work is autosaved; next time press Restore at the top.


## 2. Loading data

- Drag & drop .fcs / .atx files or folders onto the page (folders are read recursively)
- 📂 Browse: tick several folders and load them at once
- Or type a folder path and press Load

## 3. Manage samples

- Groups / subgroups: edit in the table or set on checked samples
- Auto from names: build groups / subgroups from parts of the sample names
- Rename groups: one by one or find / replace
- Experiments (Rep): put folders of the same day into one Rep (used for Control pairing, replicate averaging, mixed model)
- Marker names: molecule per detector (per folder for different panels)

## 4. Plots and gates

Add with ➕ Density / ➕ Histogram. Click a sample in the left list to show it in every plot (▲▼ / arrow keys step).

- Click an axis title: change channel · click the tick labels: type a range · drag: pan · double-click: reset
- ✏️ draws a gate (polygon, rectangle, ellipse, quadrant; range on histograms); drag edges / points to adjust
- A histogram range dragged past the plot border becomes open-ended and also counts off-scale events
- ↳ child opens a plot gated on that population

## 5. Gate edit scope

'Gate edits apply to' in the toolbar decides which samples change when you move a gate: all samples (common), this sample, same folder, same Rep, same group, same subgroup or a combination. Adjusted samples show '*' after the gate name; ↺ use common / ⇪ apply to all / ↺ unify reset them.


## 6. Tools (right-hand dock)

- 📊 Group stats: compare a gate's %, count or MFI between groups; the graph is the exported figure
- 〰 Overlay: overlay histograms of samples or pooled groups
- 📋 Values (CSV): per-sample counts, % and MFI without statistics, with folder / Rep / group / file columns
- 🧬 Gates: rename, delete, renumber gates and review per-sample adjustments

## 7. Group stats

Population & value → groups → (optional) normalise to Control → test → graph.

- Replicates of the same group within one Rep are averaged (n = Reps) by default
- Hover a point for details below the graph; click it to open that sample in the plots
- Double-click the graph (or 🎨) for its style; click an axis title to edit the label; click the value axis to set its range

## 8. Export

Stats and overlay figures are exported exactly as previewed (PDF / SVG / PNG / TIFF). Density plots can hide the colour scale on export.


## 9. Sessions and settings

Sessions are saved on your own PC (%LOCALAPPDATA%\FlowScope\sessions) and are not shared. ⚙ Settings: language, dark / light theme.

