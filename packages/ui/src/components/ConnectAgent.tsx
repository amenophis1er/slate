import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { connectCommand, mcpHttpUrl, mcpServersJson, serverPort } from "../connect";
import { keys } from "../queries";
import styles from "./ConnectAgent.module.css";

function selectText(node: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** A mono code block with a Copy button that reads "Copied" for 1.5s. Without clipboard access it selects the text instead. */
export function CodeLine({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      if (code.current) selectText(code.current);
    }
  };
  return (
    <div className={styles.code}>
      <code ref={code} className={`mono ${styles.text}`}>
        {text}
      </code>
      <button type="button" className={`btn ${styles.copy}`} aria-label={`Copy ${label}`} onClick={() => void copy()}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** How to register slate with Claude Code, and the config other MCP clients take; with `others`, only the latter. */
export function ConnectAgent({ others = false }: { others?: boolean }) {
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, staleTime: 60_000 });
  const port = serverPort(window.location, health.data);
  return (
    <div className={styles.connect}>
      {!others && <CodeLine text={connectCommand(port)} label="command" />}
      <details className={styles.other}>
        <summary className={styles.summary}>
          <ChevronRight size={14} strokeWidth={1.5} className={styles.chevron} aria-hidden />
          Other MCP clients
        </summary>
        <div className={styles.otherBody}>
          <p>Add slate to the client's MCP config:</p>
          <CodeLine text={mcpServersJson(port)} label="config" />
          <p>Or connect over streamable HTTP:</p>
          <CodeLine text={mcpHttpUrl(window.location, port)} label="URL" />
        </div>
      </details>
    </div>
  );
}
