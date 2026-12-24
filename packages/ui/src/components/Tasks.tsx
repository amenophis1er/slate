import { createContext, useContext } from "react";
import type { Components, ExtraProps } from "react-markdown";

/** The source line of the task item a checkbox belongs to. */
const TaskLine = createContext<number | null>(null);

/** A list item of rendered markdown; a task's tells its checkbox the line it is on. */
export function TaskItem({ node, children, className, ...props }: React.LiHTMLAttributes<HTMLLIElement> & ExtraProps) {
  return (
    <li {...props} className={className}>
      {className?.includes("task-list-item") ? <TaskLine.Provider value={node?.position?.start.line ?? null}>{children}</TaskLine.Provider> : children}
    </li>
  );
}

/** A task's checkbox: it ticks the task in the source when that can be written, and only shows otherwise. */
export function TaskBox({ enabled, onToggle, type, checked, disabled: _, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { enabled: boolean; onToggle: (line: number) => void }) {
  const line = useContext(TaskLine);
  if (type !== "checkbox") return <input {...props} type={type} />;
  const live = enabled && line !== null;
  return <input {...props} type="checkbox" checked={checked ?? false} disabled={!live} onChange={() => live && onToggle(line)} />;
}

/** The elements that make a text's tasks tick, given what a tick of the task on a line does. */
export const taskComponents = (onToggle: (line: number) => void): Components => ({
  li: TaskItem,
  input: ({ node: _, ...props }) => <TaskBox {...props} enabled onToggle={onToggle} />,
});
