import React, { type ButtonHTMLAttributes } from 'react';
import { type LucideIcon } from 'lucide-react';
export declare function TooltipButton({ label, hint, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
    hint: string;
}): React.JSX.Element;
export declare function TagBadge({ tag, remove }: {
    tag: string;
    remove: () => void;
}): React.JSX.Element;
export declare function BoardSearch({ value, onChange, label, }: {
    value: string;
    onChange: (q: string) => void;
    label?: string;
}): React.JSX.Element;
export declare function PropertyField({ label, Icon, value, options, onChange, }: {
    label: string;
    Icon: LucideIcon;
    value: string;
    options: readonly string[];
    onChange: (value: string) => void;
}): React.JSX.Element;
