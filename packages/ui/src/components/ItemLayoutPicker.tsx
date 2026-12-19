import { Maximize2, PanelRight, SquareStack } from "lucide-react";
import { ITEM_LAYOUTS, type ItemLayout } from "../itemLayout";

const NAMES: Record<ItemLayout, string> = { sidebar: "Sidebar", modal: "Modal", full: "Full screen" };
const ICONS = { sidebar: PanelRight, modal: SquareStack, full: Maximize2 } as const;

/** The item's layouts side by side, the current one pressed. Picking one keeps the focus where it was, so an edit goes on. */
export function ItemLayoutPicker({ layout, onLayout }: { layout: ItemLayout; onLayout: (layout: ItemLayout) => void }) {
  return (
    <div className="st-mode-group" role="group" aria-label="Item layout">
      {ITEM_LAYOUTS.map((l) => {
        const Icon = ICONS[l];
        return (
          <button
            key={l}
            type="button"
            title={NAMES[l]}
            aria-label={NAMES[l]}
            aria-pressed={l === layout}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => l !== layout && onLayout(l)}
          >
            <Icon aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
