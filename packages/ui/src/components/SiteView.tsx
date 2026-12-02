import { Download, ExternalLink, FolderTree } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { SCREENS, type Screen, ScreenSwitch, useFit } from "./ScreenSwitch";
import styles from "./SiteView.module.css";

/** A site's files, read from its content; an unreadable one has none. */
export function siteFiles(content: string): { entry: string; files: { path: string; size: number }[] } {
  try {
    const raw = JSON.parse(content) as { entry?: string; files?: Record<string, string> };
    const files = Object.entries(raw.files ?? {}).map(([path, text]) => ({
      path,
      size: text.startsWith("data:") && text.includes(";base64,") ? Math.floor(((text.length - text.indexOf(",") - 1) * 3) / 4) : new Blob([text]).size,
    }));
    return { entry: raw.entry ?? "index.html", files };
  } catch {
    return { entry: "index.html", files: [] };
  }
}

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * A site: its pages served by slate from /sites/<key>/, in a frame sandboxed by the server's own policy (an origin that
 * is nobody's, its own files only). A new revision reloads it; the files are listed beside it, and a page opens in it.
 */
export function SiteView({ id, revision, latest, content, title }: { id: string; revision: number; latest: boolean; content: string; title: string }) {
  const { entry, files } = useMemo(() => siteFiles(content), [content]);
  const [page, setPage] = useState("");
  const [listing, setListing] = useState(false);
  /** Bumped by a click in the list, so the frame goes to that page even after the page itself navigated away. */
  const [visit, setVisit] = useState(0);
  const base = `/sites/${encodeURIComponent(latest ? id : `${id}@${revision}`)}/`;
  const total = files.reduce((n, f) => n + f.size, 0);
  /** The screen the site is shown on (null: the whole space); changing it resizes the frame, not reloads it. */
  const [screen, setScreen] = useState<Screen | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const size = screen ? SCREENS[screen] : null;
  const { scale } = useFit(stage, size?.width ?? 0, size?.height ?? 0, 32, 32);
  return (
    <div className={styles.site}>
      <div className={styles.bar}>
        <span className={styles.count}>
          {files.length === 1 ? "1 file" : `${files.length} files`}, {sizeOf(total)}
        </span>
        <span className={styles.path}>/{page || entry}</span>
        <span className={styles.grow} />
        {files.length > 0 && <ScreenSwitch value={screen} onChange={setScreen} clearable />}
        <button type="button" className={`btn btn-ghost ${styles.small}`} aria-pressed={listing} onClick={() => setListing((v) => !v)}>
          <FolderTree size={14} strokeWidth={1.5} aria-hidden="true" /> Files
        </button>
        <a className={`btn btn-ghost ${styles.small}`} href={`${base}${page}`} target="_blank" rel="noreferrer noopener">
          <ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" /> Open in a tab
        </a>
        {files.length > 0 && (
          <a className={`btn btn-ghost ${styles.small}`} href={`/api/artifacts/${encodeURIComponent(id)}/zip${latest ? "" : `?revision=${revision}`}`} download>
            <Download size={14} strokeWidth={1.5} aria-hidden="true" /> Download .zip
          </a>
        )}
      </div>
      <div className={styles.body} data-listing={listing || undefined}>
        {files.length === 0 ? (
          <p className={styles.empty}>No files yet. Ask an agent to build a site here, or push a folder with “slate site push”.</p>
        ) : (
          <div ref={stage} className={styles.stage} data-screen={screen ?? undefined}>
            <div style={size ? { width: size.width * scale, height: size.height * scale, boxShadow: "0 0 0 1px var(--border)" } : { width: "100%", height: "100%" }}>
              <iframe
                key={`${revision}:${page}:${visit}`}
                className={styles.frame}
                title={title}
                sandbox="allow-scripts allow-downloads"
                referrerPolicy="no-referrer"
                src={`${base}${page}`}
                style={size ? { width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: "0 0" } : undefined}
              />
            </div>
          </div>
        )}
        {listing && (
          <ul className={styles.files} aria-label="Files">
            {files
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((f) => (
                <li key={f.path}>
                  {/\.html?$/i.test(f.path) ? (
                    <button type="button" className={styles.file} aria-current={(page || entry) === f.path || undefined} onClick={() => {
                        setPage(f.path === entry ? "" : f.path);
                        setVisit((n) => n + 1);
                      }}>
                      {f.path}
                    </button>
                  ) : (
                    <a className={styles.file} href={`${base}${f.path}`} target="_blank" rel="noreferrer noopener">
                      {f.path}
                    </a>
                  )}
                  <span className={styles.size}>{sizeOf(f.size)}</span>
                </li>
              ))}
          </ul>
        )}
      </div>
    </div>
  );
}
