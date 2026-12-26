import { duration } from "@slate/core/duration";
import { ArrowUp, Check, CheckCircle2, CircleDashed, CircleDot, Clock3, type LucideIcon, X } from "lucide-react";
import { type ReactNode, createContext, useContext, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Stats, StatsCard, StatsGroup, StatsSpan, StatusKind } from "../api";
import { useStats } from "../queries";
import { axis, calm, plural, timesOf, weekName } from "../statistics";
import { PageSurface } from "../vendor/strata";
import styles from "./Statistics.module.css";
import { Loading, Trouble } from "./Trouble";

interface Props {
  /** The project, or null for several together. */
  project: { id: string; name: string } | null;
  /** With no project: the workspace whose projects are counted, or null for every one. */
  workspace: { id: string; name: string } | null;
  onItem: (projectId: string, itemId: string) => void;
  onProject: (id: string) => void;
}

/** The items behind a figure. */
interface Group {
  title: string;
  items: string[];
}
type Note = (card: StatsCard) => string | null;

/** The figure whose items are listed, under the section it is in; one at a time. */
interface Picked {
  section: string;
  figure: string;
}

const Page = createContext<{ stats: Stats; picked: Picked | null; pick: (p: Picked | null) => void; onItem: Props["onItem"] } | null>(null);
/** Where a section lists the items of the figure picked in it. */
const ListPlace = createContext<HTMLElement | null>(null);
const usePage = () => useContext(Page)!;

const KIND_ICONS: Record<StatusKind, LucideIcon> = { backlog: CircleDashed, active: CircleDot, review: Clock3, done: CheckCircle2 };
/** Rows of a list, and groups of a breakdown, before "Show more". */
const FEW = 8;

/** How a project is going, or all of them: what waits, what was made and finished, and how long it takes. Each figure opens the items behind it. */
export function Statistics({ project, workspace, onItem, onProject }: Props) {
  const { data: s, error, refetch } = useStats(project?.id ?? null, workspace?.id ?? null);
  const [picked, pick] = useState<Picked | null>(null);
  if (!s) return <PageSurface kind="planning">{error ? <Trouble title="The statistics did not load" detail={error.message} onRetry={() => void refetch()} /> : <Loading what="the statistics" />}</PageSurface>;
  const since = (iso: string) => duration(Date.parse(s.at) - Date.parse(iso));
  const untouched = (c: StatsCard) => `untouched for ${since(c.touchedAt)}`;
  const empty = s.open.length + s.done === 0;
  return (
    <Page.Provider value={{ stats: s, picked, pick, onItem }}>
      <PageSurface kind="planning">
        <div className="st-plan-top">
          <h1>Statistics</h1>
        </div>
        <p className="st-lead">
          {project?.name ?? workspace?.name ?? "All projects"} · {s.open.length} open, {s.done} done
        </p>
        {empty ? (
          <p className={styles.quiet}>No items yet. The figures come as you and your agents work.</p>
        ) : (
          <div className={styles.page}>
            <Section id="now" title="Right now">
              {calm(s) && s.waitedFor.length === 0 ? (
                <p className={styles.quiet}>
                  <Check aria-hidden="true" />
                  Nothing waits for you, is blocked or lies untouched.
                </p>
              ) : (
                <div className={styles.tiles}>
                  <Tile section="now" label="Ready to check" hint="Waits for you" items={s.review} />
                  <Tile section="now" label="Stuck" hint={`In motion, untouched for ${s.staleDays} days`} items={s.stuck} note={untouched} />
                  <Tile section="now" label="Blocked" hint="Waits for another item" items={s.blocked} />
                  <Tile section="now" label="Untouched" hint={`Open, no change for ${s.staleDays} days`} items={s.stale} note={untouched} />
                </div>
              )}
            </Section>
            {s.waitedFor.length > 0 && (
              <Section id="waited" title="What the most items wait for">
                <Bars section="waited" of={s.waitedFor.map((w) => ({ name: `${s.cards[w.id]?.key ?? ""} ${s.cards[w.id]?.title ?? ""}`.trim(), items: w.items, title: `Waiting for ${s.cards[w.id]?.key ?? s.cards[w.id]?.title}`, open: s.cards[w.id] }))} />
              </Section>
            )}
            <Weeks />
            <Section id="long" title="How long it takes" about="Items finished in the last 12 weeks">
              <div className={styles.spans}>
                <Span section="long" title="From made to done" span={s.createdToDone} none="No item was finished in these weeks." />
                <Span section="long" title="From started to done" span={s.startedToDone} none={s.createdToDone ? "Not known for these: their start was not recorded." : "No item was finished in these weeks."} />
              </div>
              {s.stays && <Stays stays={s.stays} />}
              {s.movesSince && (
                <p className={styles.note}>
                  Times from the start and in columns count only what was recorded, which slate does since {new Date(s.movesSince).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.
                </p>
              )}
            </Section>
            {s.open.length > 0 && (
              <div className={styles.pair}>
                <Breakdown id="age" title="Open, by age" of={s.ages} note={(c) => `made ${since(c.createdAt)} ago`} />
                <Breakdown id="column" title={project ? "Open, by column" : "Open, by stage"} of={s.columns} />
                <Breakdown id="priority" title="Open, by priority" of={s.priorities} />
                {s.milestones?.some((m) => m.name !== null) && <Breakdown id="milestone" title="Open, by milestone" of={s.milestones} none="No milestone" />}
                {s.tags.length > 0 && <Breakdown id="tag" title="Open, by tag" of={s.tags} />}
              </div>
            )}
            {s.projects.length > 0 && <Projects onProject={onProject} />}
          </div>
        )}
      </PageSurface>
    </Page.Provider>
  );
}

/** A heading, what is under it, and the list of the figure picked in it. */
function Section({ id, title, about, children }: { id: string; title: string; about?: string; children: ReactNode }) {
  const [place, setPlace] = useState<HTMLElement | null>(null);
  return (
    <section className={styles.section} aria-labelledby={`stats-${id}`}>
      <h3 id={`stats-${id}`}>{title}</h3>
      {about && <p className={styles.about}>{about}</p>}
      <ListPlace.Provider value={place}>{children}</ListPlace.Provider>
      <div ref={setPlace} />
    </section>
  );
}

/**
 * What a figure's button does and says of itself, and the list of its items while it is picked. The figure itself draws
 * the list, so the two always say the same: an item that leaves the figure leaves the list.
 */
function useFigure(section: string, figure: string, groups: Group[], note?: Note) {
  const { picked, pick } = usePage();
  const place = useContext(ListPlace);
  const button = useRef<HTMLButtonElement>(null);
  const open = picked?.section === section && picked.figure === figure;
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  const close = () => {
    button.current?.focus();
    pick(null);
  };
  return {
    list: open && place && createPortal(<PickedList groups={groups} note={note} onClose={close} />, place),
    button: { ref: button, "aria-expanded": open, disabled: count === 0 && !open, onClick: () => pick(open ? null : { section, figure }) },
  };
}

function Tile({ section, label, hint, items, note }: { section: string; label: string; hint: string; items: string[]; note?: Note }) {
  const { list, button } = useFigure(section, label, [{ title: label, items }], note);
  return (
    <>
      <button type="button" className={styles.tile} {...button}>
        <span>{label}</span>
        <strong>{items.length}</strong>
        <small>{hint}</small>
      </button>
      {list}
    </>
  );
}

function PickedList({ groups, note, onClose }: { groups: Group[]; note: Note | undefined; onClose: () => void }) {
  const { stats } = usePage();
  const lists = groups.map((g) => ({ title: g.title, cards: g.items.map((id) => stats.cards[id]).filter((c) => c !== undefined) })).filter((g) => g.cards.length > 0);
  return (
    <div className={styles.picked} role="group" aria-label="Items behind the figure">
      <button type="button" className={styles.close} aria-label="Close the list" onClick={onClose}>
        <X aria-hidden="true" />
      </button>
      {lists.length === 0 && <p className={styles.none}>No items any more.</p>}
      {lists.map((g, i) => (
        <CardList key={i} title={g.title} cards={g.cards} note={note} />
      ))}
    </div>
  );
}

function CardList({ title, cards, note }: { title: string; cards: StatsCard[]; note: Note | undefined }) {
  const { stats, onItem } = usePage();
  const [all, setAll] = useState(false);
  const projects = new Map(stats.projects.map((p) => [p.id, p.name]));
  return (
    <>
      <h4>
        {title} <code>{cards.length}</code>
      </h4>
      <ul>
        {cards.slice(0, all ? undefined : FEW).map((c) => {
          const Icon = KIND_ICONS[c.kind];
          const more = note?.(c);
          return (
            <li key={c.id}>
              <button type="button" className={styles.card} onClick={() => onItem(c.projectId, c.id)}>
                {c.key && <code>{c.key}</code>}
                <strong>{c.title}</strong>
                {c.priority === 3 && <ArrowUp className="st-high-priority" aria-label="High priority" />}
                <span className={styles.where}>
                  {[projects.get(c.projectId), more].filter(Boolean).join(" · ")}
                  <Icon aria-hidden="true" />
                  {c.statusLabel}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {cards.length > FEW && (
        <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${cards.length - FEW} more`}
        </button>
      )}
    </>
  );
}

/** Two charts on the same weeks, one scale each: what was made and finished, and how many were open. A week opens its items. */
function Weeks() {
  const { stats: s } = usePage();
  const weeks = s.weeks;
  if (weeks.length === 0) return null;
  const flow = axis(Math.max(...weeks.map((w) => Math.max(w.made.length, w.finished.length))));
  const open = axis(Math.max(...weeks.map((w) => w.open)));
  const last = weeks.length - 1;
  const x = (i: number) => ((i + 0.5) / weeks.length) * 100;
  const y = (n: number) => 100 - (n / open.at(-1)!) * 100;
  return (
    <Section id="weeks" title="Week by week">
      <div className={styles.charts}>
        <figure>
          <figcaption>
            Items made and finished
            <span className={styles.legend}>
              <i className={styles.made} aria-hidden="true" /> Made
              <i className={styles.finished} aria-hidden="true" /> Finished
            </span>
          </figcaption>
          <Plot marks={flow}>
            {weeks.map((w, i) => (
              <Week key={w.start} at={i} chart="flow">
                <i className={styles.made} style={{ height: `${(w.made.length / flow.at(-1)!) * 100}%` }} />
                <i className={styles.finished} style={{ height: `${(w.finished.length / flow.at(-1)!) * 100}%` }} />
              </Week>
            ))}
          </Plot>
        </figure>
        <figure>
          <figcaption>Items open at the end of the week</figcaption>
          <Plot marks={open}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polyline points={weeks.map((w, i) => `${x(i)},${y(w.open)}`).join(" ")} vectorEffect="non-scaling-stroke" />
            </svg>
            {weeks.map((w, i) => (
              <Week key={w.start} at={i} chart="open">
                <b className={i === last ? styles.end : ""} style={{ top: `${y(w.open)}%` }}>
                  {i === last && <span>{w.open}</span>}
                </b>
              </Week>
            ))}
          </Plot>
        </figure>
      </div>
      <details className={styles.table}>
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              <th scope="col">Made</th>
              <th scope="col">Finished</th>
              <th scope="col">Open at its end</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w, i) => (
              <tr key={w.start}>
                <th scope="row">
                  {weekName(w.start)}
                  {i === last && " (so far)"}
                </th>
                <td>{w.made.length}</td>
                <td>{w.finished.length}</td>
                <td>{w.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Section>
  );
}

/** A chart's ground: its lines with their numbers, and the weeks under it. */
function Plot({ marks, children }: { marks: number[]; children: ReactNode }) {
  const { stats } = usePage();
  const count = stats.weeks.length;
  return (
    <div className={styles.plot}>
      <div className={styles.grid} aria-hidden="true">
        {marks.map((n) => (
          <span key={n} style={{ bottom: `${(n / marks.at(-1)!) * 100}%` }}>
            {n}
          </span>
        ))}
      </div>
      <div className={styles.slots}>{children}</div>
      <div className={styles.names} aria-hidden="true">
        {stats.weeks.map((w, i) => (
          // The last week and every third before it are named: twelve names do not fit a phone.
          <span key={w.start}>{(count - 1 - i) % 3 === 0 && weekName(w.start)}</span>
        ))}
      </div>
    </div>
  );
}

/** One week of a chart: as tall as the chart, so that it is easy to hit whatever its numbers. */
function Week({ at, chart, children }: { at: number; chart: string; children: ReactNode }) {
  const { stats } = usePage();
  const w = stats.weeks[at]!;
  const now = at === stats.weeks.length - 1;
  const { list, button } = useFigure("weeks", `${chart} ${w.start}`, [
    { title: `Made in the week of ${weekName(w.start)}`, items: w.made },
    { title: `Finished in the week of ${weekName(w.start)}`, items: w.finished },
  ]);
  const said = `Week of ${weekName(w.start)}${now ? ", so far" : ""}: ${w.made.length} made, ${w.finished.length} finished, ${w.open} open${now ? " now" : " at its end"}`;
  const { disabled, onClick, ...rest } = button;
  // With one week or two, a tip beside its week would leave the page.
  const side = stats.weeks.length < 3 ? styles.over : at >= stats.weeks.length / 2 ? styles.late : "";
  return (
    <>
      {/* Not disabled without items: its numbers are still to be read, by pointer and by keyboard. */}
      <button type="button" className={`${styles.week} ${side}`} aria-label={said} aria-disabled={disabled || undefined} {...rest} onClick={() => !disabled && onClick()}>
        {children}
        <span className={styles.tip} aria-hidden="true">
          <span className={styles.when}>
            Week of {weekName(w.start)}
            {now && ", so far"}
          </span>
          <span>
            <i className={styles.made} /> {w.made.length} made
          </span>
          <span>
            <i className={styles.finished} /> {w.finished.length} finished
          </span>
          <span>
            <i className={styles.line} /> {w.open} open
          </span>
        </span>
      </button>
      {list}
    </>
  );
}

function Span({ section, title, span, none }: { section: string; title: string; span: StatsSpan | null; none: string }) {
  const times = span && timesOf(span);
  const { list, button } = useFigure(section, title, [{ title: `${title}, the longest first`, items: span?.items ?? [] }], (c) => times?.get(c.id) ?? null);
  return (
    <>
      <button type="button" className={styles.span} {...button}>
        <span>{title}</span>
        {span ? (
          <>
            <strong>{duration(span.median)}</strong>
            <small>{span.items.length === 1 ? "The one item measured" : `Half of ${span.items.length} items took less; 9 in 10 took ${duration(span.slow)} or less`}</small>
          </>
        ) : (
          <small>{none}</small>
        )}
      </button>
      {list}
    </>
  );
}

function Stays({ stays }: { stays: NonNullable<Stats["stays"]> }) {
  const known = stays.filter((s) => s.time);
  if (known.length === 0) return null;
  return (
    <>
      <h4 className={styles.sub}>In each column, at the median</h4>
      <Bars
        section="long"
        of={known.map((s) => {
          const times = timesOf(s.time!);
          return { name: s.label, items: s.time!.items, size: s.time!.median, value: duration(s.time!.median), title: `Time in ${s.label}, the longest first`, note: (c: StatsCard) => times.get(c.id) ?? null };
        })}
      />
    </>
  );
}

function Breakdown({ id, title, of, none, note }: { id: string; title: string; of: StatsGroup[]; none?: string; note?: Note }) {
  return (
    <Section id={id} title={title}>
      <Bars section={id} of={of.map((g) => ({ name: g.name ?? none ?? "None", items: g.items, note }))} />
    </Section>
  );
}

interface Bar {
  name: string;
  items: string[];
  /** The bar's length and what it says; without them, how many items. */
  size?: number;
  value?: string;
  /** The list's heading, when the name alone does not say it. */
  title?: string;
  note?: Note;
  /** An item the bar is about, which its name opens. */
  open?: StatsCard;
}

/** Rows of a name, a bar and its number. One colour: the length is the figure. */
function Bars({ section, of }: { section: string; of: Bar[] }) {
  const [all, setAll] = useState(false);
  const longest = Math.max(1, ...of.map((b) => b.size ?? b.items.length));
  return (
    <>
      <ul className={styles.bars}>
        {of.slice(0, all ? undefined : FEW).map((b, i) => {
          // Two columns may have one name.
          const figure = b.open?.id ?? `${b.name} ${of.slice(0, i).filter((o) => o.name === b.name).length}`;
          return (
            <li key={figure}>
              <BarRow section={section} figure={figure} bar={b} part={(b.size ?? b.items.length) / longest} />
            </li>
          );
        })}
      </ul>
      {of.length > FEW && (
        <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${of.length - FEW} more`}
        </button>
      )}
    </>
  );
}

function BarRow({ section, figure, bar, part }: { section: string; figure: string; bar: Bar; part: number }) {
  const { onItem } = usePage();
  const { list, button } = useFigure(section, figure, [{ title: bar.title ?? bar.name, items: bar.items }], bar.note);
  const value = bar.value ?? String(bar.items.length);
  const { open } = bar;
  return (
    <>
      <div className={styles.bar}>
        {open && (
          <button type="button" className={styles.name} title={bar.name} onClick={() => onItem(open.projectId, open.id)}>
            {open.key && <code>{open.key}</code>} {open.title}
          </button>
        )}
        <button type="button" className={open ? styles.only : ""} aria-label={`${open ? `Waiting for ${bar.name}` : bar.name}: ${bar.value ? `${value}, ${plural(bar.items.length, "item")}` : plural(bar.items.length, "item")}`} {...button}>
          {!open && (
            <span className={styles.name} title={bar.name}>
              {bar.name}
            </span>
          )}
          <span className={styles.track}>
            <i style={{ width: `${part * 100}%` }} />
            <span>{value}</span>
          </span>
        </button>
      </div>
      {list}
    </>
  );
}

/** Each project's figures; its name opens its own statistics. */
function Projects({ onProject }: { onProject: (id: string) => void }) {
  const { stats } = usePage();
  const heads = [["open", "Open"], ["review", "Ready to check"], ["stale", "Untouched"], ["blocked", "Blocked"], ["finished", "Finished in 28 days"]] as const;
  return (
    <Section id="projects" title="By project">
      <div className={styles.scroll}>
        <table className={styles.projects}>
          <thead>
            <tr>
              <th scope="col">Project</th>
              {heads.map(([, label]) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.projects.map((p) => (
              <tr key={p.id}>
                <th scope="row">
                  <button type="button" onClick={() => onProject(p.id)}>
                    {p.name}
                  </button>
                </th>
                {heads.map(([key, label]) => (
                  <td key={key}>
                    <Cell figure={`${p.id} ${key}`} title={`${p.name}: ${label.toLowerCase()}`} items={p[key]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Cell({ figure, title, items }: { figure: string; title: string; items: string[] }) {
  const { list, button } = useFigure("projects", figure, [{ title, items }]);
  return (
    <>
      <button type="button" aria-label={`${title}, ${items.length}`} {...button}>
        {items.length}
      </button>
      {list}
    </>
  );
}
