import React, { type ReactNode } from 'react';
export type RelationshipGroup = {
    name: string;
    blocking?: boolean;
    links: {
        id: string;
        title: string;
        stage: string;
        done: boolean;
        open: () => void;
        unlink: () => void;
    }[];
};
export declare function RelationshipList({ groups, children, }: {
    groups: RelationshipGroup[];
    children?: ReactNode;
}): React.JSX.Element;
export declare function ItemBody({ scrollRef, properties, children, }: {
    scrollRef?: React.Ref<HTMLDivElement>;
    properties: ReactNode;
    children: ReactNode;
}): React.JSX.Element;
export declare function ItemProperties({ children }: {
    children: ReactNode;
}): React.JSX.Element;
export type DrawerProps = {
    mode: 'drawer' | 'modal' | 'full';
    label: string;
    close: () => void;
    onEscape?: () => void;
    width?: number;
    children: ReactNode;
};
export declare const Drawer: React.ForwardRefExoticComponent<DrawerProps & React.RefAttributes<HTMLDivElement>>;
export declare function MinimizedRail<T extends {
    code: string;
    id: string | number;
    title: string;
}>({ items, restore, dismiss, }: {
    items: T[];
    restore: (item: T) => void;
    dismiss: (item: T) => void;
}): React.JSX.Element | null;
export declare function Modal({ children, close, labelId, }: {
    children: ReactNode;
    close: () => void;
    labelId: string;
}): React.JSX.Element;
