// @vitest-environment happy-dom
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { Artifact } from "../src/api";
import { artifactQuery, keys } from "../src/queries";

const at = (revision: number, content: string) => ({ id: "a", revision, content }) as Artifact;

describe("the artifact on show", () => {
  it("is not taken back by a read that began before the last write", async () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.artifact("a"), at(1, "one"));
    let answer!: (artifact: Artifact) => void;
    const observer = new QueryObserver(qc, { ...artifactQuery("a"), queryFn: () => new Promise<Artifact>((resolve) => (answer = resolve)), staleTime: Infinity });
    const stop = observer.subscribe(() => {});
    const read = observer.refetch();
    qc.setQueryData(keys.artifact("a"), at(3, "three"));
    answer(at(2, "two"));
    await read;
    expect(qc.getQueryData(keys.artifact("a"))).toEqual(at(3, "three"));
    // A newer one, and the same one read again (its cards may have changed), are taken.
    qc.setQueryData(keys.artifact("a"), at(4, "four"));
    qc.setQueryData(keys.artifact("a"), { ...at(4, "four"), referencedBy: [] });
    expect(qc.getQueryData(keys.artifact("a"))).toEqual({ ...at(4, "four"), referencedBy: [] });
    stop();
  });
});
