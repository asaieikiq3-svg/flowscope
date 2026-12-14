// Drag & drop loading: collect .fcs/.atx files from dropped files AND folders
// (folders are walked recursively), keeping each file's path relative to what
// was dropped so the backend can use the parent folder name as its origin.

export interface DroppedFile {
  file: File;
  relPath: string;   // e.g. "exp/2h/s1.fcs"
}

const isData = (name: string) => /\.(fcs|atx)$/i.test(name);

function readAll(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  // readEntries returns at most ~100 entries per call; keep reading until empty.
  return new Promise((resolve, reject) => {
    const out: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) resolve(out);
        else { out.push(...batch); next(); }
      }, reject);
    next();
  });
}

async function walk(entry: FileSystemEntry, out: DroppedFile[]): Promise<void> {
  if (entry.isFile) {
    if (!isData(entry.name)) return;
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, relPath: entry.fullPath.replace(/^\/+/, "") });
  } else if (entry.isDirectory) {
    const children = await readAll((entry as FileSystemDirectoryEntry).createReader());
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const c of children) await walk(c, out);
  }
}

export async function collectDropped(dt: DataTransfer): Promise<DroppedFile[]> {
  const out: DroppedFile[] = [];
  // Grab entries synchronously: DataTransfer items are cleared after the event.
  const entries = [...dt.items]
    .map((it) => (it.kind === "file" ? it.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => e !== null);
  if (entries.length) {
    for (const e of entries) await walk(e, out);
    return out;
  }
  // Fallback (no entry API): plain files only.
  for (const f of [...dt.files]) if (isData(f.name)) out.push({ file: f, relPath: f.name });
  return out;
}

export async function uploadFile(f: DroppedFile): Promise<number> {
  const res = await fetch(`/api/upload?path=${encodeURIComponent(f.relPath)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: f.file,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail ?? detail; } catch { /* ignore */ }
    throw new Error(detail);
  }
  return ((await res.json()) as { count: number }).count;
}
