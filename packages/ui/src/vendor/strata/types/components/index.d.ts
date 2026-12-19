import React, { type ReactNode } from 'react';
export type Option<T extends string> = {
    value: T;
    label: string;
    icon?: ReactNode;
    disabled?: boolean;
};
type Choice<T extends string> = {
    label: string;
    value: T;
    options: readonly Option<T>[];
    onChange: (value: T) => void;
};
export declare function Segments<T extends string>({ label, value, options, onChange }: Choice<T>): React.JSX.Element;
export declare function SelectField<T extends string>({ label, value, options, onChange }: Choice<T>): React.JSX.Element;
export declare function SearchField({ label, value, onChange, }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
}): React.JSX.Element;
declare const statuses: {
    backlog: import("lucide-react").LucideIcon;
    active: import("lucide-react").LucideIcon;
    review: import("lucide-react").LucideIcon;
    done: import("lucide-react").LucideIcon;
    blocked: import("lucide-react").LucideIcon;
};
export type StatusKind = keyof typeof statuses;
export declare function Status({ kind, children }: {
    kind: StatusKind;
    children: ReactNode;
}): React.JSX.Element;
export declare function Milestone({ name, done, total, selected, onSelect, }: {
    name: string;
    done: number;
    total: number;
    selected: boolean;
    onSelect: () => void;
}): React.JSX.Element;
export declare function EmptyState({ title, action, onAction, }: {
    title: string;
    action: string;
    onAction: () => void;
}): React.JSX.Element;
export {};
