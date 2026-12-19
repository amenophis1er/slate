import React, { type ReactNode } from 'react';
export declare function ProgressSummary({ counts, labels }: {
    counts: number[];
    labels: string[];
}): React.JSX.Element;
export declare function OverviewPanel({ labels, counts, percent, blocked, onBlocked, }: {
    labels: string[];
    counts: number[];
    percent: number;
    blocked: number;
    onBlocked: () => void;
}): React.JSX.Element;
export declare function RoadmapRow({ id, label, current, marker, total, done, closed, toggle, open, children, }: {
    id: string;
    label: string;
    current: boolean;
    marker: ReactNode;
    total: number;
    done: number;
    closed: boolean;
    toggle: () => void;
    open: () => void;
    children: ReactNode;
}): React.JSX.Element;
