import { useRef } from "react";
import { Download, Upload } from "lucide-react";
import { exportBackup, mergeBackup, parseBackup, type Collection } from "../../lib/storage.ts";
import { useToast } from "./Toast";

/** Export / import for local-only data. Importing merges; it never deletes what is already saved. */
export default function BackupPanel({ favorites, collections, onRestore }: { favorites: string[]; collections: Collection[]; onRestore: (favorites: string[], collections: Collection[]) => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportBackup(favorites, collections)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "apihub-backup.json"; a.click(); URL.revokeObjectURL(url);
    toast("Backup downloaded", "info");
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const parsed = parseBackup(await f.text());
    if (!parsed.ok) { toast(parsed.error, "error"); return; }
    const merged = mergeBackup({ favorites, collections }, parsed);
    onRestore(merged.favorites, merged.collections);
    toast(`Restored: ${parsed.favorites.length} favorites and ${parsed.collections.length} collections merged`, "success");
    if (file.current) file.current.value = "";
  };

  return (
    <div className="backup-panel">
      <div><strong>Local storage only</strong>
        <p className="muted-small">Favorites and collections are saved in this browser. They are not synced to an account or to other devices, and clearing site data removes them. Download a backup to keep or move them.</p></div>
      <div className="backup-actions">
        <button className="btn-secondary" onClick={download}><Download size={15} aria-hidden="true" /> Download backup</button>
        <button className="btn-secondary" onClick={() => file.current?.click()}><Upload size={15} aria-hidden="true" /> Restore from file</button>
        <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Choose an APIHub backup file" tabIndex={-1} onChange={(e) => void upload(e.target.files?.[0])} />
      </div>
    </div>
  );
}
