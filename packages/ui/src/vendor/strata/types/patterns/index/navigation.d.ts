import React, { type ReactNode, type MouseEventHandler } from 'react';
export declare function Sidebar({ mobile, collapsed, children, }: {
    mobile?: boolean;
    collapsed?: boolean;
    children: ReactNode;
}): React.JSX.Element;
export declare function MilestoneNavigation({ children }: {
    children: ReactNode;
}): React.JSX.Element;
type SwitchProps = {
    name: string;
    caption: string;
    open: boolean;
    term: string;
    search: (v: string) => void;
    onToggle: MouseEventHandler<HTMLButtonElement>;
    options: {
        id: string;
        label: string;
        detail: string;
        selected: boolean;
        select: () => void;
    }[];
    onManage: () => void;
    manageLabel: string;
};
export declare const WorkspaceSwitcher: (props: SwitchProps) => React.JSX.Element;
export declare const ProjectSwitcher: (props: SwitchProps) => React.JSX.Element;
export declare function ChoiceMenu({ label, children }: {
    label: string;
    children: ReactNode;
}): React.JSX.Element;
export {};
