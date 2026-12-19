import { type LucideIcon } from 'lucide-react';
import React, { type ReactNode, type HTMLAttributes, type ButtonHTMLAttributes } from 'react';
import type { ItemSummary } from '..';
export type BoardView = 'List' | 'Kanban' | 'Table';
export declare function IndexScreen({ view, className, ...props }: HTMLAttributes<HTMLElement> & {
    view?: BoardView;
}): React.JSX.Element;
export declare function GroupedList({ children, view }: {
    children: ReactNode;
    view?: BoardView;
}): React.JSX.Element;
type LaneProps = HTMLAttributes<HTMLDivElement> & {
    stage: number;
    label: string;
    icon: ReactNode;
    count: number;
    onAdd?: () => void;
};
export declare function KanbanLane({ stage, label, icon, count, onAdd, children, className, ...props }: LaneProps): React.JSX.Element;
export type RowProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    item: ItemSummary;
    selected?: boolean;
    blockerTitle?: string;
    verbose?: boolean;
};
export declare function ItemRow({ item, selected, blockerTitle, verbose, className, ...props }: RowProps): React.JSX.Element;
export declare function DataTable({ columns, sort, onSort, children, }: {
    columns: readonly string[];
    sort: readonly [number, number];
    onSort: (value: [number, number]) => void;
    children: ReactNode;
}): React.JSX.Element;
export declare function PageSurface({ kind, children, }: {
    kind: 'planning' | 'resource arch' | 'resource' | 'directory' | 'prefs';
    children: ReactNode;
}): React.JSX.Element;
export declare function IndexContent({ children, legacy, inert, }: {
    children: ReactNode;
    legacy?: boolean;
    inert?: boolean;
}): React.JSX.Element;
export declare function BoardHeader({ count, children, title, }: {
    count: number;
    children: ReactNode;
    title?: string;
}): React.JSX.Element;
export declare function BoardViews({ view, onChange, }: {
    view: BoardView;
    onChange: (view: BoardView) => void;
}): React.JSX.Element;
export declare function ResourceHeader({ title, detail, children, }: {
    title: string;
    detail: ReactNode;
    children?: ReactNode;
}): React.JSX.Element;
export declare function DirectoryHeader({ title, summary, query, filter, }: {
    title: string;
    summary: ReactNode;
    query: string;
    filter: (query: string) => void;
}): React.JSX.Element;
export declare function SettingsNavigation({ sections, selected, onChange, compact, }: {
    sections: {
        id: string;
        label: string;
        Icon: LucideIcon;
    }[];
    selected: string;
    onChange: (id: string) => void;
    compact?: boolean;
}): React.JSX.Element;
export declare function Inspector({ children }: {
    children: ReactNode;
}): React.JSX.Element;
export {};
