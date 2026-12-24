import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError, type UpdateInfo } from "./api";
import { keys } from "./queries";
import { type Settled, settled } from "./settled";
import { load, save } from "./storage";
import { newsOf } from "./versions";

/** The version of slate this page came with; null in development, where the page is always the newest. */
export const PAGE_VERSION: string | null = import.meta.env.DEV ? null : __SLATE_VERSION__;

/** What stands in the way of leaving the page, for the user. */
export const HELD: Record<Exclude<Settled, "saved">, string> = {
  draft: "Something you typed is not saved yet. Save it or clear it first.",
  lost: "A change of yours could not be saved. Look at it first.",
  slow: "Your last changes are still being saved. Try again in a moment.",
};

export const releaseNotes = (version: string) => `https://github.com/amenophis1er/slate/releases/tag/v${version}`;

/** Another site may show slate in a frame and have the user click what they do not see: an update is not started there. */
const framed = typeof window !== "undefined" && window.top !== window;

export function useUpdate() {
  const qc = useQueryClient();
  const info = useQuery({
    queryKey: keys.update,
    queryFn: api.update,
    refetchInterval: (q) => (q.state.data?.run?.state === "running" ? 1500 : 10 * 60_000),
  });
  const [dismissed, setDismissed] = useState(() => load("updateDismissed"));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[] | null>(null);
  // Read again with each answer and each failure to get one, so that a server that stays away is told of.
  void info.errorUpdatedAt;
  const news = newsOf(info.data, PAGE_VERSION, dismissed, Date.now());

  /** Does `then` once nothing the user made can be lost by it. */
  const safely = async (then: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const state = await settled(qc);
      if (state === "saved") await then();
      else setProblem(HELD[state]);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return {
    news,
    log: info.data?.log ?? null,
    busy,
    problem,
    steps,
    reload: () => safely(() => location.reload()),
    install: () => {
      // Asked for in Settings after it was dismissed: how it goes is told where the notice was.
      save("updateDismissed", null);
      setDismissed(null);
      return safely(async () => {
        if (framed) return setSteps(["slate upgrade"]);
        try {
          const answer = await api.startUpdate();
          setSteps(answer.started ? null : answer.steps);
          // From here the page asks often, also when the server stops before the next answer.
          if (answer.started) qc.setQueryData<UpdateInfo>(keys.update, (now) => now && { ...now, run: answer.run });
        } catch (err) {
          // Another tab was first, or there is nothing to install any more: the next read says which.
          if (!(err instanceof ApiError && err.code === "conflict")) throw err;
        }
        await qc.invalidateQueries({ queryKey: keys.update });
      });
    },
    dismiss: () => {
      if (news?.kind !== "available" && news?.kind !== "failed") return;
      const what = news.kind === "failed" ? news.id : news.version;
      save("updateDismissed", what);
      setDismissed(what);
      setSteps(null);
      setProblem(null);
    },
  };
}
