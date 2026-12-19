import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, type Item, type ItemDetail, type LinkedItem } from "../api";
import { RelationshipList } from "../vendor/strata";
import { LinkPicker } from "./LinkPicker";

export type LinkSection = "blockedBy" | "blocks" | "relates";

const SECTIONS: { key: LinkSection; label: string; add: string }[] = [
  { key: "blockedBy", label: "Blocked by", add: "Blocker" },
  { key: "blocks", label: "Blocks", add: "Blocks" },
  { key: "relates", label: "Related", add: "Related" },
];

interface Props {
  item: ItemDetail;
  workspaceId: string;
  statusLabel: (key: string, projectId: string) => string;
  projectName: (id: string) => string;
  /** Bumped by the b shortcut to open the blocker picker. */
  blockerRequest: number;
  onOpen: (id: string) => void;
  onAdd: (section: LinkSection, other: Item) => Promise<unknown>;
  onRemove: (section: LinkSection, other: LinkedItem) => void;
}

/** Blocked by, blocks and related, each a list of items to open or unlink; the buttons under them search the workspace for one to link. */
export function LinkList({ item, workspaceId, statusLabel, projectName, blockerRequest, onOpen, onAdd, onRemove }: Props) {
  const [picking, setPicking] = useState<LinkSection | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (blockerRequest > 0) setPicking("blockedBy");
  }, [blockerRequest]);
  const pickIn = (section: LinkSection | null) => {
    setPicking(section);
    setError(null);
  };

  const linked = new Set([item.id, ...item.links.blockedBy.map((l) => l.id), ...item.links.blocks.map((l) => l.id), ...item.links.relates.map((l) => l.id)]);

  const pick = async (section: LinkSection, other: Item) => {
    try {
      await onAdd(section, other);
      pickIn(null);
    } catch (err) {
      setError(err instanceof ApiError && err.code === "link_cycle" ? "That would create a blocking cycle." : String((err as Error).message));
    }
  };
  const label = SECTIONS.find((s) => s.key === picking)?.label;

  return (
    <RelationshipList
      groups={SECTIONS.map(({ key, label }) => ({
        name: label,
        blocking: key === "blockedBy",
        links: item.links[key].map((other) => ({
          id: other.key ?? other.id,
          // Another project's item says which: its key names the project only by its short key.
          title: other.projectId !== item.projectId ? `${other.title} · ${projectName(other.projectId)}` : other.title,
          stage: statusLabel(other.status, other.projectId),
          done: other.done,
          open: () => onOpen(other.id),
          unlink: () => onRemove(key, other),
        })),
      }))}
    >
      <div className="st-item-adds">
        {SECTIONS.map(({ key, add }) => (
          <button
            key={key}
            type="button"
            className="st-light-btn"
            aria-expanded={picking === key}
            // The picker closes on a press outside it; this button toggles it instead.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => pickIn(picking === key ? null : key)}
          >
            <Plus aria-hidden="true" />
            {add}
          </button>
        ))}
      </div>
      {picking && (
        <LinkPicker
          key={picking}
          label={label!}
          workspaceId={workspaceId}
          exclude={linked}
          error={error}
          projectName={projectName}
          onPick={(o) => void pick(picking, o)}
          onClose={() => pickIn(null)}
        />
      )}
    </RelationshipList>
  );
}
