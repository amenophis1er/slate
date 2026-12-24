import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { type ArchRun, type ProjectDetail, api } from "../api";
import { stamp } from "../time";
import { useUnsaved } from "../settled";
import { Button } from "../vendor/strata";
import { ConfirmDelete } from "./ConfirmDelete";
import styles from "./Settings.module.css";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface Field {
  name: string;
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  /** An empty value is a valid save (descriptions); names need text. */
  allowEmpty?: boolean;
}

/**
 * A group of one-line settings with one Save: Save is enabled once a field differs and none that needs text is empty,
 * Enter saves, Esc puts a field back. onSave gets the changed fields only; a failure stays on show under the group.
 */
export function Fields({ heading, fields, save, onSave, children }: { heading?: string; fields: Field[]; save: string; onSave: (changed: Record<string, string>) => Promise<unknown>; children?: ReactNode }) {
  const values = Object.fromEntries(fields.map((f) => [f.name, f.value]));
  const [draft, setDraft] = useState(values);
  const [base, setBase] = useState(values);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A change from elsewhere (an agent, another tab) replaces what was not edited here.
  if (fields.some((f) => base[f.name] !== f.value)) {
    setBase(values);
    setDraft(Object.fromEntries(fields.map((f) => [f.name, draft[f.name] === base[f.name] ? f.value : (draft[f.name] ?? f.value)])));
  }
  const next = (name: string) => (draft[name] ?? "").trim();
  const changed = fields.filter((f) => next(f.name) !== f.value.trim());
  useUnsaved(changed.length > 0);
  const valid = fields.every((f) => f.allowEmpty || next(f.name).length > 0);
  const submit = async () => {
    if (!changed.length || !valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(Object.fromEntries(changed.map((f) => [f.name, next(f.name)])));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="st-pref-group">
      {heading && <h2>{heading}</h2>}
      {fields.map((f) => (
        <label key={f.name} className="st-pref-line">
          {f.label}
          <input
            className={f.mono ? styles.mono : undefined}
            value={draft[f.name] ?? ""}
            placeholder={f.placeholder}
            onChange={(e) => setDraft({ ...draft, [f.name]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              } else if (e.key === "Escape" && draft[f.name] !== f.value) {
                e.stopPropagation();
                setDraft({ ...draft, [f.name]: f.value });
              }
            }}
          />
        </label>
      ))}
      {children}
      {!valid && <p role="alert">Fill in every field that needs a value.</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className="st-pref-save">
        {changed.length > 0 && <Button onClick={() => setDraft(values)}>Cancel</Button>}
        <Button tone="primary" disabled={!changed.length || !valid || busy} onClick={() => void submit()}>
          {save}
        </Button>
      </div>
    </div>
  );
}

/** A setting that is on or off, with what it does under it. */
function Toggle({ label, checked, onChange, children }: { label: string; checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <div className={styles.toggle}>
      <label className="st-pref-line">
        {label}
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      </label>
      {children}
    </div>
  );
}

interface Props {
  project: ProjectDetail;
  /** `kept`: slate's folder for it when that stays, as there are files in it. */
  onDeleted: (kept: string[]) => void;
  /** The workflow (statuses and milestones), between the details and the repository settings. */
  children?: ReactNode;
}

/** Rename, re-key, describe, move, automate, archive or delete the current project. */
export function ProjectSettings({ project, onDeleted, children }: Props) {
  const qc = useQueryClient();
  const [error, setError] = useState<{ group: "repository" | "lifecycle"; text: string } | null>(null);
  /** slate's folder for a project that had no repository, still there after it got one: it has files in it. */
  const [kept, setKept] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ predicate: (q) => ["projects", "project", "board", "items", "workspaces"].includes(String(q.queryKey[0])) });
  const save = async (body: Parameters<typeof api.updateProject>[1]) => {
    const { keptFolder } = await api.updateProject(project.id, body);
    if (keptFolder) setKept(keptFolder);
    await refresh();
  };
  const run = (group: "repository" | "lifecycle", fn: () => Promise<unknown>) => {
    setError(null);
    fn().then(
      refresh,
      (err: unknown) => setError({ group, text: message(err) }),
    );
  };
  const failure = (group: "repository" | "lifecycle") =>
    error?.group === group && (
      <p role="alert" className={styles.error}>
        {error.text}
      </p>
    );
  const key = project.key ?? "KEY";

  return (
    <>
      <Fields
        heading="Project details"
        save="Save project details"
        fields={[
          { name: "name", label: "Project name", value: project.name },
          { name: "key", label: "Project key", value: project.key ?? "", placeholder: "SLT", mono: true },
          { name: "description", label: "Description", value: project.description ?? "", placeholder: "What this project is", allowEmpty: true },
          { name: "path", label: "Repository folder", value: project.noRepository ? "" : project.path, mono: true, ...(project.noRepository ? { placeholder: "No repository", allowEmpty: true } : {}) },
        ]}
        onSave={({ description, ...rest }) => save({ ...rest, ...(description !== undefined ? { description: description || null } : {}) })}
      >
        <p className="st-artifact-note">
          The key is 2 to 5 letters; items are {key}-1, {key}-2… The old key keeps working after a change.{" "}
          {project.noRepository
            ? "This project has no repository. When it gets one, give its folder: the items, roadmap and artifacts stay. "
            : project.missing
              ? "The repository folder is not there any more: if it moved, give its new place. "
              : "Change the folder only when the repository moved; nothing on disk moves. "}
          The folder must be inside the project’s workspace.
        </p>
        {kept && (
          <p className="st-artifact-note" role="status">
            The folder slate kept for this project has files in it, so it stays: <code>{kept}</code>
          </p>
        )}
      </Fields>

      {children}

      <div className="st-pref-group">
        <h2>{project.noRepository ? "Pages and designs" : "Repository"}</h2>
        <Toggle label="Let pages and designs load from public CDNs" checked={project.artifactCdns} onChange={(on) => run("repository", () => api.updateProject(project.id, { artifactCdns: on }))}>
          <p className="st-artifact-note">
            Web pages and designs of this project may load libraries, styles and fonts from cdnjs, jsDelivr, unpkg and Google Fonts. They still load
            nothing from anywhere else, and cannot send data anywhere. Off, everything a page uses must be inside it.
          </p>
        </Toggle>
        {!project.noRepository && (
          <>
            <Toggle label="Move items from git activity" checked={project.gitTransitions} onChange={(on) => run("repository", () => api.updateProject(project.id, { gitTransitions: on }))}>
              <p className="st-artifact-note">
                A commit that names an item (slate: {key}-12) moves it from not started to the first active column; once that commit is on the default
                branch, to the first review column. Checked every minute; nothing moves backwards.
              </p>
            </Toggle>
            <Toggle
              label="Keep the board as a file in the repository"
              checked={project.roadmapFile !== null}
              onChange={(on) => run("repository", () => api.updateProject(project.id, { roadmapFile: on ? "docs/ROADMAP.md" : null }))}
            >
              {project.roadmapFile !== null && (
                <Fields
                  key={project.roadmapFile}
                  save="Save file"
                  fields={[{ name: "file", label: "Roadmap file", value: project.roadmapFile, mono: true }]}
                  onSave={({ file }) => save({ roadmapFile: file })}
                />
              )}
              <p className="st-artifact-note">
                slate rewrites it in the board-file format after each change (slate import reads it back). It never commits, and never writes over a hand
                edit or a file that was there before: slate doctor tells you to import it.
              </p>
            </Toggle>
            <Toggle label="Keep the architecture views in the repository" checked={project.archAuto} onChange={(on) => run("repository", () => api.updateProject(project.id, { archAuto: on }))}>
              <p className="st-artifact-note">
                slate regenerates <code>docs/architecture</code> (facts.json, the views and flows) in the background when the checked-out commit changes, for
                you to commit. It never commits, and leaves the component descriptions to /slate:arch. Off, a TypeScript or JavaScript project's views are kept
                in slate's own copy (<code>~/.slate/arch</code>), outside the repository, unless it has a <code>docs/architecture</code> of its own.
              </p>
              {project.archAuto && <p className="st-artifact-note">{archRunLine(project.archRun)}</p>}
            </Toggle>
          </>
        )}
        {failure("repository")}
      </div>

      <div className="st-pref-group">
        <h2>Archive or delete</h2>
        <div className="st-pref-line">
          {project.archived ? "Archived: listed under Show archived in the sidebar." : "Archiving hides the project behind Show archived in the sidebar."}
          <Button onClick={() => run("lifecycle", () => api.updateProject(project.id, { archived: !project.archived }))}>
            {project.archived ? "Unarchive project" : "Archive project"}
          </Button>
        </div>
        <div className="st-pref-line">
          <span>
            {project.noRepository ? (
              <>
                Deleting removes the project and its items from slate. Any files in <code>{project.path}</code> stay.
              </>
            ) : (
              <>
                Deleting removes the project and its items from slate; the repository at <code>{project.path}</code> is untouched.
              </>
            )}
          </span>
          <ConfirmDelete label="Delete project" onConfirm={() => run("lifecycle", () => api.deleteProject(project.id).then(({ keptFolder }) => onDeleted(keptFolder ? [keptFolder] : [])))} />
        </div>
        {failure("lifecycle")}
      </div>
    </>
  );
}

/** The last automatic run, one line. */
export function archRunLine(run: ArchRun | null) {
  if (!run) return "Not run yet: it runs within seconds, once the repository has a commit.";
  const at = run.head ? (
    <>
      <span className="mono-sm">{run.head.slice(0, 7)}</span>, {stamp(run.at, true)}
    </>
  ) : (
    stamp(run.at, true)
  );
  if (run.state === "skipped") return <>TypeScript 7 could not be loaded: reinstall slate (npm i -g slateboard), which installs it. Checked at {at}.</>;
  if (run.state === "failed") return <>Failed at {at}: {run.reason}</>;
  return run.reason ? <>Generated at {at}; slate arch check still reports: {run.reason}</> : <>Generated at {at}.</>;
}
