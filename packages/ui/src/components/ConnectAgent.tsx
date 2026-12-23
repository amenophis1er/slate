import { useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { connectAllCommand, connectCommand, mcpHttpUrl, mcpServersJson, serverPort } from "../connect";
import { keys } from "../queries";
import styles from "./ConnectAgent.module.css";

function selectText(node: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** A Strata snippet with a Copy button that reads "Copied" for 1.5s. Without clipboard access it selects the text instead. */
export function CodeLine({ text, label }: { text: string; label: string }) {
  const code = useRef<HTMLPreElement>(null);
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
    <div className="st-snippet">
      <pre ref={code}>{text}</pre>
      <button type="button" aria-label={`Copy ${label}`} onClick={() => void copy()}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** How to register slate with the coding agents on this machine, and what to give a client by hand. */
export function ConnectAgent() {
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, staleTime: 60_000 });
  const port = serverPort(window.location, health.data);
  return (
    <div className={styles.connect}>
      <CodeLine text={connectAllCommand(port)} label="command" />
      <details className={styles.other}>
        <summary className={styles.summary}>
          <ChevronRight className={styles.chevron} aria-hidden />
          Connect by hand
        </summary>
        <div className={styles.otherBody}>
          <p>Only Claude Code:</p>
          <CodeLine text={connectCommand(port)} label="Claude Code command" />
          <p>Another client, in its MCP config:</p>
          <CodeLine text={mcpServersJson(port)} label="config" />
          <p>Or connect over streamable HTTP:</p>
          <CodeLine text={mcpHttpUrl(window.location, port)} label="URL" />
        </div>
      </details>
    </div>
  );
}
