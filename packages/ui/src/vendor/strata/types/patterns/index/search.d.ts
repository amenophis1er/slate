import { type LucideIcon } from 'lucide-react';
import React, { type ReactNode } from 'react';
export type CommandEntry = {
    category: string;
    Icon: LucideIcon;
    label: string;
    run: () => void;
    meta?: string;
    key?: string;
    extra?: string;
};
export declare function FilterBar({ children }: {
    children: ReactNode;
}): React.JSX.Element;
export declare function SearchResults({ children, count, id, }: {
    children: ReactNode;
    count: number;
    id?: string;
}): React.JSX.Element;
export declare function CommandPalette({ entries, workspace, project, close, product, }: {
    entries: (scope: string) => CommandEntry[];
    workspace: string;
    project: string;
    close: () => void;
    product?: string;
}): React.JSX.Element;
