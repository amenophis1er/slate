import React, { type HTMLAttributes } from 'react';
export type Appearance = 'light' | 'dark' | 'system';
export declare function useTheme(appearance?: Appearance): "light" | "dark";
export declare function Strata({ appearance, className, ...props }: HTMLAttributes<HTMLDivElement> & {
    appearance?: Appearance;
}): React.JSX.Element;
/** Scope the full Index screen styles and resolve system preference once. */
export declare function IndexRoot({ appearance, className, ...props }: HTMLAttributes<HTMLDivElement> & {
    appearance?: Appearance;
}): React.JSX.Element;
