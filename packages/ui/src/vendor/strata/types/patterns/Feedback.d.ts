import React from 'react';
export type FeedbackProps = {
    kind: 'loading';
    message: string;
} | {
    kind: 'error';
    message: string;
    onRetry: () => void;
};
export declare function Feedback(props: FeedbackProps): React.JSX.Element;
