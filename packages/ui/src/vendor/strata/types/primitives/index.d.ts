import React, { type ButtonHTMLAttributes, type ReactNode, type HTMLAttributes } from 'react';
type Native = ButtonHTMLAttributes<HTMLButtonElement>;
export type ButtonProps = Native & {
    tone?: 'primary' | 'outline' | 'quiet' | 'danger';
};
export declare const Button: React.ForwardRefExoticComponent<Native & {
    tone?: "primary" | "outline" | "quiet" | "danger";
} & React.RefAttributes<HTMLButtonElement>>;
export declare function IconButton({ label, ...props }: ButtonProps & {
    label: string;
}): React.JSX.Element;
export declare function Stack({ className, ...props }: HTMLAttributes<HTMLDivElement>): React.JSX.Element;
export declare function Inline({ className, ...props }: HTMLAttributes<HTMLDivElement>): React.JSX.Element;
export declare function Keycap({ children }: {
    children: ReactNode;
}): React.JSX.Element;
export declare function Progress({ done, total, label }: {
    done: number;
    total: number;
    label: string;
}): React.JSX.Element;
export * from './fields';
