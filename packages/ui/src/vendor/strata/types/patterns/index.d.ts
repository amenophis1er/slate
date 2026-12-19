import { type RowProps } from './index/board';
import React, { type ReactNode } from 'react';
export type ItemSummary = {
    id: string;
    title: string;
    milestone?: string;
    tag?: string;
    high?: boolean;
    waitingOn?: string;
};
export declare function ItemCard({ presentation, onOpen, item, selected, ...props }: RowProps & {
    presentation?: 'board' | 'compact';
    onOpen?: () => void;
}): React.JSX.Element;
export declare function ItemRail({ items, onRestore, onDismiss, }: {
    items: readonly ItemSummary[];
    onRestore: (id: string) => void;
    onDismiss: (id: string) => void;
}): React.JSX.Element | null;
export declare function SectionHeading({ title, actions }: {
    title: string;
    actions?: ReactNode;
}): React.JSX.Element;
export * from './Feedback';
