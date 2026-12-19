import React, { type ReactNode } from 'react';
type Content = {
    children: ReactNode;
};
export declare function WorkspaceLayout({ sidebar, children, rail, }: Content & {
    sidebar: ReactNode;
    rail?: ReactNode;
}): React.JSX.Element;
export declare function SplitLayout({ children, inspector }: Content & {
    inspector: ReactNode;
}): React.JSX.Element;
export declare function BoardLayout({ columns, }: {
    columns: readonly {
        id: string;
        heading: ReactNode;
        content: ReactNode;
    }[];
}): React.JSX.Element;
export declare function ItemLayout({ toolbar, children, properties, footer, }: Content & {
    toolbar: ReactNode;
    properties: ReactNode;
    footer: ReactNode;
}): React.JSX.Element;
export {};
