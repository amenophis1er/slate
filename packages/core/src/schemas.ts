import { z } from "zod";
import { designOpSchema } from "./design.js";
import { MAX_SITE_BYTES, siteOpSchema } from "./site.js";
import { MAX_SHEET_ROWS, sheetOpSchema } from "./sheet.js";

export const MAX_LIST_LIMIT = 1000;
export const DEFAULT_LIST_LIMIT = 200;

export const idSchema = z.string().min(1);
export const nameSchema = z.string().trim().min(1).max(200);
export const pathSchema = z.string().min(1);
export const statusKindSchema = z.enum(["backlog", "active", "review", "done"]);
export const statusKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/, "status keys are lowercase letters, digits, '_' or '-', starting with a letter")
  .max(64);
export const refTypeSchema = z.enum(["file", "url", "commit", "pr", "artifact"]);
export const linkKindSchema = z.enum(["blocks", "relates"]);
export const prioritySchema = z.int().min(0).max(3);
export const tagsSchema = z.array(z.string().trim().min(1).max(64)).max(50);
export const milestoneSchema = z.string().trim().min(1).max(100);
export const positionSchema = z.enum(["top", "bottom"]);
export const titleSchema = z.string().trim().min(1).max(500);
export const detailsSchema = z.string().max(200_000);

export const placementSchema = z.object({
  position: positionSchema.optional(),
  after: idSchema.optional(),
  before: idSchema.optional(),
});

export const workspaceCreateSchema = z.object({ name: nameSchema, rootPath: pathSchema });
export const workspaceUpdateSchema = z
  .object({
    id: idSchema,
    name: nameSchema.optional(),
    /** Where the workspace's folder is now, when it moved: its projects move with it, at the same place inside. */
    rootPath: pathSchema.optional(),
  })
  .strict();

export const projectListSchema = z.object({
  workspaceId: idSchema.optional(),
  includeArchived: z.boolean().optional(),
  /** Only the pinned projects, in the user's order; false: only the others. */
  pinned: z.boolean().optional(),
});
/** A project key, the prefix of item keys: 2 to 5 letters, stored upper case. */
export const projectKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2,5}$/, "a project key is 2 to 5 letters, A to Z")
  .transform((k) => k.toUpperCase());

export const projectCreateSchema = z.object({
  workspaceId: idSchema.optional(),
  name: nameSchema,
  key: projectKeySchema.optional(),
  /** The repository's folder; left out, the project has no repository and slate keeps a folder for it. */
  path: pathSchema.optional(),
  description: z.string().max(10_000).nullable().optional(),
});
export const projectUpdateSchema = z
  .object({
  id: idSchema,
  name: nameSchema.optional(),
  /** Where the repository is now, when it moved, or the one a project without a repository now has: an existing folder inside the project's workspace. */
  path: pathSchema.optional(),
  key: projectKeySchema.optional(),
  gitTransitions: z.boolean().optional(),
  artifactCdns: z.boolean().optional(),
  /** A path inside the project for the roadmap file, or null to stop keeping it. */
  roadmapFile: z.string().trim().min(1).max(500).nullable().optional(),
  /** Keep docs/architecture current: regenerate it when HEAD moves (and once when turned on). */
  archAuto: z.boolean().optional(),
  description: z.string().max(10_000).nullable().optional(),
  milestones: z.array(milestoneSchema).optional(),
  remap: z.record(z.string(), milestoneSchema.nullable()).optional(),
  /** true pins it at the end of the user's list, a number at that place in it (from 1), false unpins it. */
  pinned: z.union([z.boolean(), z.int().min(1)], "pinned is true, false or a place in the list, from 1").optional(),
  })
  // A field it does not know is refused, not dropped: a caller asking for a change must learn it did not happen.
  .strict();
export const projectArchiveSchema = z.object({ id: idSchema, archived: z.boolean() });
export const resolveSchema = z.object({ cwd: pathSchema });

export const statusInputSchema = z.object({
  key: statusKeySchema,
  label: z.string().trim().min(1).max(100),
  kind: statusKindSchema,
  isDefault: z.boolean().optional(),
  position: z.int().min(0).optional(),
});
export const statusScopeSchema = z.object({ type: z.enum(["workspace", "project"]), id: idSchema });
export const setStatusesSchema = z.object({
  scope: statusScopeSchema,
  statuses: z.array(statusInputSchema),
  remap: z.record(z.string(), statusKeySchema).optional(),
});

export const refInputSchema = z.object({
  type: refTypeSchema,
  target: z.string().trim().min(1).max(2000),
  label: z.string().trim().max(200).nullable().optional(),
});

export const itemFieldsSchema = z.object({
  title: titleSchema,
  details: detailsSchema.nullable().optional(),
  status: statusKeySchema.optional(),
  milestone: milestoneSchema.nullable().optional(),
  priority: prioritySchema.optional(),
  tags: tagsSchema.optional(),
  placement: placementSchema.optional(),
  refs: z.array(refInputSchema).max(50).optional(),
  blockedBy: z.array(idSchema).max(50).optional(),
});
export const itemCreateSchema = itemFieldsSchema.extend({ projectId: idSchema });
export const itemCreateManySchema = z.object({
  projectId: idSchema,
  items: z.array(itemFieldsSchema).min(1).max(500),
});
export const itemUpdateSchema = z.object({
  id: idSchema,
  title: titleSchema.optional(),
  details: detailsSchema.nullable().optional(),
  milestone: milestoneSchema.nullable().optional(),
  priority: prioritySchema.optional(),
  tags: tagsSchema.optional(),
  expectedRevision: z.int().min(1).optional(),
});
export const commitShaSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{4,64}$/, "a commit sha is 4 to 64 hex characters");
export const itemMoveSchema = z.object({
  id: idSchema,
  status: statusKeySchema.optional(),
  placement: placementSchema.optional(),
  expectedRevision: z.int().min(1).optional(),
  /** Destination must be a done kind; the sha is resolved in the project's repository and attached as a commit ref. */
  commit: commitShaSchema.optional(),
});
export const checklistTickSchema = z.object({
  id: idSchema,
  text: z.string().trim().min(1).max(2000),
  under: z.string().trim().min(1).max(2000).optional(),
  done: z.boolean().default(true),
});
export const itemListSchema = z.object({
  projectId: idSchema.optional(),
  workspaceId: idSchema.optional(),
  status: statusKeySchema.optional(),
  milestone: milestoneSchema.optional(),
  tag: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  includeDone: z.boolean().optional(),
  limit: z.int().min(1).max(MAX_LIST_LIMIT).optional(),
});
export const itemBoardSchema = z.object({ projectId: idSchema, includeDone: z.boolean().optional() });
/** `milestone: null` asks for items without a milestone; omitted means any. */
/** Who holds a claim: a worktree path, a session id, a name. */
export const claimantSchema = z.string().trim().min(1).max(500);
export const itemNextSchema = z.object({ projectId: idSchema, milestone: milestoneSchema.nullable().optional(), claimant: claimantSchema.optional() });
export const DEFAULT_CLAIM_MINUTES = 120;
export const itemClaimSchema = z.object({
  id: idSchema,
  by: claimantSchema,
  minutes: z.int().min(1).max(7 * 24 * 60).optional(),
  /** Take the item over from another claimant. */
  force: z.boolean().optional(),
});
export const itemReleaseSchema = z.object({ id: idSchema, by: claimantSchema.optional(), force: z.boolean().optional() });

export const itemCommitsSchema = z.object({ id: idSchema, limit: z.int().min(1).max(5000).optional() });
export const projectCommitsSchema = z.object({
  projectId: idSchema,
  limit: z.int().min(1).max(5000).optional(),
  recent: z.int().min(0).max(100).optional(),
});

/** A date (midnight UTC) or a time with its zone, as the UTC time the store's are written in, which compare as text. */
const instantSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true })], { error: "a date (2026-12-23) or an ISO time with its zone (2026-12-23T09:00:00Z)" }).transform((t) => new Date(t).toISOString())
  // A zone can put the first or last hours of the four-digit years in another one, whose text does not compare.
  .refine((t) => /^\d{4}-/.test(t), "a time in the years 0000 to 9999, in UTC");
export const projectMovesSchema = z.object({ projectId: idSchema, since: instantSchema.optional(), until: instantSchema.optional() });

export const statsSchema = z
  .object({ projectId: idSchema.optional(), workspaceId: idSchema.optional() })
  .refine((s) => !s.projectId || !s.workspaceId, "give a project or a workspace, not both");

export const refAddSchema = refInputSchema.extend({ itemId: idSchema });
export const linkSchema = z.object({ fromId: idSchema, toId: idSchema, kind: linkKindSchema });

export type StatusKind = z.infer<typeof statusKindSchema>;
export type RefType = z.infer<typeof refTypeSchema>;
export type LinkKind = z.infer<typeof linkKindSchema>;
export type Placement = z.infer<typeof placementSchema>;
export type WorkspaceCreateInput = z.input<typeof workspaceCreateSchema>;
export type WorkspaceUpdateInput = z.input<typeof workspaceUpdateSchema>;
export type ProjectListInput = z.input<typeof projectListSchema>;
export type ProjectCreateInput = z.input<typeof projectCreateSchema>;
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>;
export type ProjectArchiveInput = z.input<typeof projectArchiveSchema>;
export type StatusInput = z.input<typeof statusInputSchema>;
export type StatusScope = z.input<typeof statusScopeSchema>;
export type SetStatusesInput = z.input<typeof setStatusesSchema>;
export type RefInput = z.input<typeof refInputSchema>;
export type ItemFieldsInput = z.input<typeof itemFieldsSchema>;
export type ItemCreateInput = z.input<typeof itemCreateSchema>;
export type ItemCreateManyInput = z.input<typeof itemCreateManySchema>;
export type ItemUpdateInput = z.input<typeof itemUpdateSchema>;
export type ChecklistTickInput = z.input<typeof checklistTickSchema>;
export type ItemMoveInput = z.input<typeof itemMoveSchema>;
export type ItemListInput = z.input<typeof itemListSchema>;
export type ItemBoardInput = z.input<typeof itemBoardSchema>;
export type ItemNextOptions = Omit<z.input<typeof itemNextSchema>, "projectId">;
export type ItemClaimInput = z.input<typeof itemClaimSchema>;
export type ItemReleaseInput = z.input<typeof itemReleaseSchema>;
export type ProjectMovesOptions = Omit<z.input<typeof projectMovesSchema>, "projectId">;
export type StatsInput = z.input<typeof statsSchema>;
export type RefAddInput = z.input<typeof refAddSchema>;
export type LinkInput = z.input<typeof linkSchema>;

/** How an artifact is rendered. */
export const ARTIFACT_KINDS = ["markdown", "sheet", "html", "canvas", "design", "site"] as const;
/** An op on a sheet (cells, rows, columns) or a design (frames); which ones apply depends on the artifact's kind. */
export const artifactOpSchema = z.discriminatedUnion("op", [...sheetOpSchema.options, ...designOpSchema.options, ...siteOpSchema.options]);
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
/** Who wrote a revision: an agent (over MCP) or the user (in the UI). */
export const artifactAuthorSchema = z.enum(["agent", "user"]);
/** An artifact's content is capped at 1 MB (a site's at MAX_SITE_BYTES); the service checks bytes by kind, this only bounds the string. */
export const MAX_ARTIFACT_BYTES = 1024 * 1024;
const artifactContentSchema = z.string().max(MAX_SITE_BYTES * 2);
const artifactNoteSchema = z.string().trim().min(1).max(500);
/** One exact replacement: `old` must occur once in the content as it is when the edit is applied. */
export const artifactEditSchema = z.object({ old: z.string().min(1), new: z.string() });

export const artifactCreateSchema = z.object({
  projectId: idSchema,
  /** The item it belongs to: an id or a key. */
  itemId: idSchema.optional(),
  kind: artifactKindSchema.optional(),
  title: titleSchema,
  content: artifactContentSchema,
  author: artifactAuthorSchema.optional(),
  note: artifactNoteSchema.optional(),
});
/** Of a row or a column. The columns an author still sees may be more than a sheet has, with those others took out. */
const place = z.int().min(0).max(MAX_SHEET_ROWS);
const movedSchema = z.object({ of: place, to: place, runs: z.array(z.tuple([place, place, z.int().min(1)])) });
const sheetViewSchema = z.object({
  rows: movedSchema.optional(),
  columns: movedSchema.optional(),
  gone: z.object({ rows: z.array(place), columns: z.array(place) }).optional(),
  cells: z.array(z.tuple([place, place, z.int().min(1), artifactAuthorSchema])).optional(),
});
export const artifactUpdateSchema = z
  .object({
    id: idSchema,
    title: titleSchema.optional(),
    /** Another kind than it has needs `content`, written for that kind. */
    kind: artifactKindSchema.optional(),
    /** The whole new content; or `edits`, not both. */
    content: artifactContentSchema.optional(),
    edits: z.array(artifactEditSchema).min(1).max(200).optional(),
    /** Sheets only: changes to cells, rows and columns, applied in order. */
    ops: z.array(artifactOpSchema).min(1).max(2000).optional(),
    /** Attach it to another item, or null to detach it. */
    itemId: idSchema.nullable().optional(),
    expectedRevision: z.int().min(1).optional(),
    /**
     * Sheets only: the revision `ops` number rows and columns on. When others wrote since, they are made where those are
     * now, and refused when that is not certain.
     */
    madeTo: z.int().min(1).optional(),
    /** With `madeTo`: an id for each of `ops`, so that one sent again, its answer lost, is made once. */
    opIds: z.array(z.string().min(1).max(64)).optional(),
    /** With `madeTo`: the `view` the answer that made that revision gave, when `ops` go on from the sheet it answered. */
    view: sheetViewSchema.optional(),
    /** Refused when it is another kind by now: a save the page makes by itself is of the kind it was drawn as, and never converts. */
    expectedKind: artifactKindSchema.optional(),
    author: artifactAuthorSchema.optional(),
    note: artifactNoteSchema.optional(),
    /**
     * One step of a run of saves (a drawing saved as it is drawn): kept with the author's last revision when that is
     * recent; given a revision, only when that is still the last. Ops are such steps unless this is false.
     */
    burst: z.union([z.boolean(), z.int().min(1)]).optional(),
  })
  .refine((u) => [u.content, u.edits, u.ops].filter((x) => x !== undefined).length <= 1, { message: "pass one of content, edits or ops" })
  .refine((u) => u.madeTo === undefined || u.ops !== undefined, { message: "madeTo goes with ops" })
  .refine((u) => u.view === undefined || u.madeTo !== undefined, { message: "view goes with madeTo" })
  .refine((u) => u.opIds === undefined || (u.madeTo !== undefined && u.opIds.length === u.ops?.length), { message: "opIds goes with madeTo, an id for each op" });
export const artifactListSchema = z.object({ projectId: idSchema, itemId: idSchema.optional() });
export const artifactRestoreSchema = z.object({ id: idSchema, revision: z.int().min(1), expectedRevision: z.int().min(1).optional(), author: artifactAuthorSchema.optional() });
/** To another project, keeping its revisions; it takes that project's next key. itemId attaches it to an item there. */
export const artifactMoveSchema = z.object({ id: idSchema, projectId: idSchema, itemId: idSchema.nullable().optional() });

export type ArtifactCreateInput = z.input<typeof artifactCreateSchema>;
export type ArtifactUpdateInput = z.input<typeof artifactUpdateSchema>;
export type ArtifactListInput = z.input<typeof artifactListSchema>;
export type ArtifactRestoreInput = z.input<typeof artifactRestoreSchema>;
export type ArtifactMoveInput = z.input<typeof artifactMoveSchema>;

/** An issue's texts come from any program on the machine, so they are bounded well below an item's. */
export const MAX_ISSUE_DETAILS = 20_000;
/** Control characters and line separators: they can drive a terminal, or make one line of text two. */
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
/** What joins letters and emoji, or picks an emoji's form: invisible by itself, but text needs it. */
const JOINERS = "\\u200C\\u200D\\uFE0E\\uFE0F";
/** Characters nobody sees (zero-width, tags, fillers, those that turn text around): an agent would read what the user cannot. */
const UNSEEN = new RegExp(`(?![${JOINERS}])[\\p{Cf}\\p{Default_Ignorable_Code_Point}]`, "gu");
const seen = (text: string) => text.replace(/\p{Cs}/gu, "\uFFFD").replace(UNSEEN, "");
/** One line of plain text, whatever was sent: a title, a name, a path as it is shown. Empty when there is nothing to see in it. */
export const plainLine = (text: string) =>
  seen(text).replace(new RegExp(`(?:${CONTROL.source}|\\s)+`, "gu"), " ").trim().replace(new RegExp(`^[${JOINERS}\\s]+$`, "u"), "");
const plainText = (text: string) => seen(text.replace(/\r\n?|[\u2028\u2029]/g, "\n")).replace(new RegExp(`(?![\\n\\t])${CONTROL.source}`, "gu"), "");
const issueLine = (max: number) => z.string().transform(plainLine).pipe(z.string().min(1).max(max));

export const ISSUE_STATES = ["open", "accepted", "duplicate", "dismissed"] as const;
export const issueStateSchema = z.enum(ISSUE_STATES);
export const issueActionSchema = z.enum(["accept", "duplicate", "dismiss", "reopen"]);
export const issueFileSchema = z
  .object({
    projectId: idSchema,
    title: issueLine(500),
    details: z.string().transform(plainText).pipe(z.string().max(MAX_ISSUE_DETAILS)).nullable().optional(),
    /** Who files it: an agent's or an app's name. */
    reporter: issueLine(200),
    /** The absolute directory it was filed from; the project it is in is recorded with it. */
    cwd: pathSchema.max(4096).optional(),
    /** The same one again is the same issue, whoever files it. */
    fingerprint: issueLine(200).optional(),
  })
  .strict();
export const issueListSchema = z.object({ projectId: idSchema, state: z.enum(["open", "closed", "all"]).optional() });
export const issueTriageSchema = z
  .object({
    id: idSchema,
    action: issueActionSchema,
    /** duplicate: the item it repeats. */
    itemId: idSchema.optional(),
    /** accept: where the item goes. */
    status: statusKeySchema.optional(),
    placement: placementSchema.optional(),
  })
  .strict()
  .refine((t) => (t.action === "duplicate") === (t.itemId !== undefined), { message: "duplicate needs the item it repeats, and no other action takes one" })
  .refine((t) => t.action === "accept" || (t.status === undefined && t.placement === undefined), { message: "only accept takes a column and a place in it" });
/** Several at once: those named, or all the open ones of a reporter. */
export const issuesTriageSchema = z
  .object({
    projectId: idSchema,
    action: z.enum(["dismiss", "reopen"]),
    issues: z.array(idSchema).min(1).max(1000).optional(),
    /** dismiss: the reporter, as the inbox shows it. */
    reporter: issueLine(200).optional(),
  })
  .strict()
  .refine((t) => (t.issues === undefined) !== (t.reporter === undefined), { message: "name the issues, or their reporter" })
  .refine((t) => t.action === "dismiss" || t.issues !== undefined, { message: "reopen takes the issues, not a reporter" });

export type IssueState = z.infer<typeof issueStateSchema>;
export type IssueAction = z.infer<typeof issueActionSchema>;
export type IssueFileInput = z.input<typeof issueFileSchema>;
export type IssueListInput = z.input<typeof issueListSchema>;
export type IssueTriageInput = z.input<typeof issueTriageSchema>;
export type IssuesTriageInput = z.input<typeof issuesTriageSchema>;

/** A message's words are bounded as an issue's are: any program on the machine may write them. */
export const MAX_MESSAGE_TEXT = 20_000;
const messageText = z
  .string()
  .transform((t) => plainText(t).trim())
  .pipe(z.string().min(1).max(MAX_MESSAGE_TEXT));
export const MESSAGE_KINDS = ["note", "handoff", "question"] as const;
export const messageKindSchema = z.enum(MESSAGE_KINDS);
export const handoffSchema = z
  .object({
    done: messageText,
    left: messageText,
    watchOut: messageText.optional(),
    branch: issueLine(300).optional(),
    commit: commitShaSchema.optional(),
  })
  .strict();
export const messagePostSchema = z
  .object({
    /** The item it is left on, or the project: one of them. */
    itemId: idSchema.optional(),
    projectId: idSchema.optional(),
    kind: messageKindSchema.optional(),
    /** A note's or a question's words. */
    text: messageText.optional(),
    handoff: handoffSchema.optional(),
    /** question: who should answer. Default: the user, or whoever works on the item when the user asks. */
    to: z.enum(["user", "agent"]).optional(),
    /** Who writes it, by the name they give: "Codex reviewer". */
    name: issueLine(200).optional(),
    /** handoff: the absolute directory worked in, whose branch and commit it takes when it names none. */
    cwd: pathSchema.max(4096).optional(),
  })
  .strict()
  .refine((m) => (m.itemId === undefined) !== (m.projectId === undefined), { message: "say what the message is left on: an item, or a project, not both" })
  .refine((m) => m.projectId === undefined || m.kind !== "handoff", { message: "a handoff is of an item; a project takes notes and questions" })
  .refine((m) => (m.kind === "handoff") === (m.handoff !== undefined), { message: "a handoff needs what is done and what is left, and no other kind takes them" })
  .refine((m) => (m.kind === "handoff") === (m.text === undefined), { message: "a note or a question needs text, and a handoff takes none: it has done, left and watch out for" })
  .refine((m) => m.to === undefined || m.kind === "question", { message: "only a question is for someone" });
export const messagesWaitingSchema = z.object({ workspaceId: idSchema.optional(), projectId: idSchema.optional() }).strict();
export const messageResolveSchema = z.object({ id: idSchema, answer: messageText.optional(), name: issueLine(200).optional() }).strict();

export type MessageKind = z.infer<typeof messageKindSchema>;
export type MessagePostInput = z.input<typeof messagePostSchema>;
export type MessagesWaitingInput = z.input<typeof messagesWaitingSchema>;
export type MessageResolveInput = z.input<typeof messageResolveSchema>;

/** What an agent can wait for on an item: a handoff, a question to an agent, the answer to a question, a review that can be read. */
export const ARRIVAL_KINDS = ["handoff", "question", "answer", "review"] as const;
export const arrivalKindSchema = z.enum(ARRIVAL_KINDS);
/** The longest one call waits: what is in between (an agent, a proxy) may give up after a minute. */
export const MAX_WAIT_SECONDS = 50;
/** The most times an item wakes who waits on it before the user is asked again, and how many when they do not say. */
export const MAX_WAKES = 50;
export const DEFAULT_WAKES = 6;
export const waitSchema = z
  .object({
    itemId: idSchema,
    /** Go on from what an earlier wait answered; 0 for all there ever was. Default: from now. */
    after: z.int().min(0).optional(),
    /** Default: all of them. */
    kinds: z.array(arrivalKindSchema).min(1).max(ARRIVAL_KINDS.length).optional(),
    /** The name the waiting one writes under: what it wrote itself is left out. */
    as: issueLine(200).optional(),
    seconds: z.number().min(0).max(MAX_WAIT_SECONDS).optional(),
  })
  .strict();
/** How many more times the item may wake who waits on it; 0 turns it off. */
export const wakesSchema = z.object({ itemId: idSchema, wakes: z.int().min(0).max(MAX_WAKES) }).strict();
export type ArrivalKind = z.infer<typeof arrivalKindSchema>;
export type WaitInput = z.input<typeof waitSchema>;
export type WakesInput = z.input<typeof wakesSchema>;

/** Limits of a review: the longest text of a summary and of a finding, and how many findings it takes. */
export const MAX_REVIEW_SUMMARY = 20_000;
export const MAX_FINDING_TEXT = 5_000;
export const MAX_FINDINGS = 50;
const longText = (max: number) => z.string().transform(plainText).pipe(z.string().trim().min(1).max(max));
export const SEVERITIES = ["high", "medium", "low"] as const;
export const severitySchema = z.enum(SEVERITIES);
export const VERDICTS = ["clear", "changes"] as const;
export const verdictSchema = z.enum(VERDICTS);
export const FINDING_STATES = ["open", "fixed", "declined", "duplicate"] as const;
export const findingStateSchema = z.enum(FINDING_STATES);
export const findingInputSchema = z
  .object({
    severity: severitySchema,
    /** Relative to the repository, as git names it. */
    file: issueLine(1000).optional(),
    line: z.int().min(1).max(10_000_000).optional(),
    /** What goes wrong, and when: markdown. */
    text: longText(MAX_FINDING_TEXT),
  })
  .strict()
  .refine((f) => f.line === undefined || f.file !== undefined, { message: "a line needs its file" });
const reviewed = {
  /** The item, or how to find it: one of its pull requests, else the branch checked out at `cwd`. */
  itemId: idSchema.optional(),
  /** The number or the address of a pull request attached to the item. */
  pr: z.string().trim().min(1).max(2000).optional(),
  /** The absolute directory read in: its commit and branch are the default ones. */
  cwd: pathSchema.max(4096).optional(),
  /** Who reviews, by the name they give: "Codex". */
  reviewer: issueLine(200),
  commit: commitShaSchema.optional(),
  branch: issueLine(300).optional(),
};
const report = {
  verdict: verdictSchema,
  summary: longText(MAX_REVIEW_SUMMARY).optional(),
  findings: z.array(findingInputSchema).max(MAX_FINDINGS).optional(),
};
const saysWhat = (r: { verdict?: string | undefined; summary?: string | undefined; findings?: unknown[] | undefined }) => r.verdict !== "changes" || r.summary !== undefined || (r.findings?.length ?? 0) > 0;
const SAY_WHAT = { message: "a review that asks for changes says which: findings, or a summary" };
export const reviewStartSchema = z.object(reviewed).strict();
/** A review filed whole, without having been started. */
export const reviewCreateSchema = z.object({ ...reviewed, ...report }).strict().refine(saysWhat, SAY_WHAT);
/** What a review that was started came to. */
export const reviewFileSchema = z.object({ id: idSchema, ...report }).strict().refine(saysWhat, SAY_WHAT);
export const reviewReadSchema = z
  .object({
    /** A review of the reader's own that is filed: it may read the others of its round. */
    as: idSchema.optional(),
    /** Also what reviews say whose round is not over. */
    all: z.boolean().optional(),
  })
  .strict();
export const reviewListSchema = reviewReadSchema.extend({ itemId: idSchema });
export const reviewGetSchema = reviewReadSchema.extend({ id: idSchema });
export const findingSettleSchema = z
  .object({
    /** `SLT-R12.3`. */
    finding: z.string().trim().min(1).max(100),
    state: findingStateSchema,
    /** fixed: the commit that does it. */
    commit: commitShaSchema.optional(),
    /** declined: why. Also for a fix or a duplicate, when there is something to say. */
    reason: longText(MAX_FINDING_TEXT).optional(),
    /** duplicate: the finding it repeats, on the same item. */
    of: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine((f) => f.state !== "declined" || f.reason !== undefined, { message: "a finding is declined with a reason" })
  .refine((f) => (f.state === "duplicate") === (f.of !== undefined), { message: "a duplicate names the finding it repeats (of), and nothing else does" })
  .refine((f) => f.commit === undefined || f.state === "fixed", { message: "only a fixed finding takes a commit" });
export const findingsSettleSchema = z.object({ findings: z.array(findingSettleSchema).min(1).max(200), name: issueLine(200).optional() }).strict();

export type Severity = z.infer<typeof severitySchema>;
export type Verdict = z.infer<typeof verdictSchema>;
export type FindingState = z.infer<typeof findingStateSchema>;
export type ReviewStartInput = z.input<typeof reviewStartSchema>;
export type ReviewCreateInput = z.input<typeof reviewCreateSchema>;
export type ReviewFileInput = z.input<typeof reviewFileSchema>;
export type ReviewListInput = z.input<typeof reviewListSchema>;
export type ReviewGetInput = z.input<typeof reviewGetSchema>;
export type FindingsSettleInput = z.input<typeof findingsSettleSchema>;
