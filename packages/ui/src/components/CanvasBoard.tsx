import { Excalidraw, convertToExcalidrawElements, getSceneVersion, restoreElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { connectArrows, isSkeleton, readScene, writeScene } from "../canvas";
import styles from "./CanvasBoard.module.css";

// Excalidraw's fonts are served by slate (see scripts/excalidraw-fonts.mjs), not fetched from its CDN.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = `${location.origin}/excalidraw/`;

type Api = Parameters<NonNullable<React.ComponentProps<typeof Excalidraw>["excalidrawAPI"]>>[0];
type Elements = ReturnType<typeof restoreElements>;

/** How long after the last stroke the drawing is saved. */
const SAVE_AFTER_MS = 700;

/** The stored elements as Excalidraw draws them: an agent's short form is completed, a drawn one is restored. */
function drawn(stored: Record<string, unknown>[]): Elements {
  if (isSkeleton(stored)) return convertToExcalidrawElements(connectArrows(stored) as never, { regenerateIds: false }) as Elements;
  return restoreElements(stored as never, null);
}

/** The hand-drawn font labels are set in; a label is measured in it to fit its shape. */
const LABEL_FONT = "Excalifont";

/** Resolves once Excalidraw has registered and loaded `family`, or after `ms` if it never does. */
async function fontLoaded(family: string, ms = 3000): Promise<void> {
  const loaded = () => [...document.fonts].some((f) => f.family.replace(/["']/g, "") === family && f.status === "loaded");
  void document.fonts.load(`20px ${family}`).catch(() => {});
  for (let waited = 0; waited < ms && !loaded(); waited += 50) {
    void document.fonts.load(`20px ${family}`).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A scene's content in one wording, to tell whether two are the same. */
const sameScene = (content: string) => JSON.stringify(readScene(content));

interface Props {
  /** The artifact's content, an Excalidraw scene. */
  content: string;
  title: string;
  /** An earlier revision: shown, not edited. */
  readOnly: boolean;
  /** Saves the scene, a moment after the user stops drawing. Gives the content as the server keeps it; null when it was not saved. */
  onSave: (content: string) => Promise<string | null>;
}

/**
 * A canvas artifact in Excalidraw. The user's strokes are saved a moment after they stop; a revision written elsewhere
 * (an agent's) replaces the scene. A change on the canvas is the user's when it moves the scene's version, the sum of
 * its elements' versions; content that arrives is the user's own when it is what their last save held.
 */
export default function CanvasBoard({ content, title, readOnly, onSave }: Props) {
  const api = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const scene = useMemo(() => readScene(content), [content]);
  const initial = useRef<{ elements: Elements; version: number } | null>(null);
  if (!initial.current) {
    const elements = drawn(scene.elements);
    initial.current = { elements, version: getSceneVersion(elements) };
  }
  /** The version of the scene as last saved or last received: a change away from it is the user's. */
  const settled = useRef(initial.current.version);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useRef(onSave);
  save.current = onSave;

  /** Saves not answered yet, and the content the last answered one was kept as. */
  const [unanswered, setUnanswered] = useState(0);
  const own = useRef<string | null>(null);
  /** The content last looked at, on show or the user's own, and that of the last save; the server words it its own way. */
  const taken = useRef<string | null>(null);
  taken.current ??= sameScene(content);
  const sent = useRef<string | null>(null);

  const flush = () => {
    if (timer.current === null || !api.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    const elements = api.current.getSceneElementsIncludingDeleted();
    settled.current = getSceneVersion(elements);
    setUnanswered((n) => n + 1);
    const text = writeScene(elements as never, api.current.getAppState().viewBackgroundColor, api.current.getFiles() as never);
    sent.current = sameScene(text);
    void save.current(text).then((kept) => {
      if (kept !== null) own.current = sameScene(kept);
      setUnanswered((n) => n - 1);
    });
  };
  // Leaving the page saves what was drawn in the last moment: the artifact's page, or slate altogether (first of the
  // listeners, so this save takes the place of one still waiting). As a layout effect: a plain one is cleaned up when
  // Excalidraw is gone already, and would save an empty drawing over the user's.
  useLayoutEffect(() => {
    for (const type of ["beforeunload", "pagehide"]) window.addEventListener(type, flush, true);
    return () => {
      for (const type of ["beforeunload", "pagehide"]) window.removeEventListener(type, flush, true);
      flush();
    };
  }, []);

  // An agent's short elements were completed before Excalidraw had its font, so their labels were measured in another
  // and overflow their shapes. Once the font is there they are completed again, unless the user has drawn meanwhile;
  // then the whole drawing is brought into view.
  const opened = useRef(scene);
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    void fontLoaded(LABEL_FONT).then(() => {
      const current = api.current;
      if (gone || !current) return;
      if (isSkeleton(opened.current.elements) && getSceneVersion(current.getSceneElementsIncludingDeleted()) === settled.current) {
        const elements = drawn(opened.current.elements);
        settled.current = getSceneVersion(elements);
        current.updateScene({ elements });
      }
      // Clear of Excalidraw's own toolbar and hint above, and its zoom controls below.
      current.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9, maxZoom: 1, animate: false, canvasOffsets: { top: 96, bottom: 64, left: 0, right: 0 } });
    });
    return () => {
      gone = true;
    };
  }, [ready]);

  // A revision from elsewhere: when it is not the scene already on show, it replaces it. The user's own saves come back
  // too, when more may have been drawn since; until the last is answered, what comes cannot be told from an earlier one.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const arrived = sameScene(content);
    if (!api.current || unanswered > 0 || arrived === taken.current) return;
    taken.current = arrived;
    if (arrived === sent.current || arrived === own.current) return;
    own.current = null;
    sent.current = null;
    opened.current = scene;
    const elements = drawn(scene.elements);
    const version = getSceneVersion(elements);
    if (version === getSceneVersion(api.current.getSceneElementsIncludingDeleted())) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    settled.current = version;
    if (Object.keys(scene.files).length > 0) api.current.addFiles(Object.values(scene.files) as never);
    api.current.updateScene({ elements, ...(typeof scene.appState.viewBackgroundColor === "string" ? { appState: { viewBackgroundColor: scene.appState.viewBackgroundColor } as never } : {}) });
  }, [scene, unanswered]);

  return (
    <div className={styles.canvas} data-keys-own="" aria-label={`${title}, canvas`}>
      <Excalidraw
        excalidrawAPI={(next) => {
          api.current = next;
          setReady(true);
        }}
        initialData={{
          elements: initial.current.elements,
          appState: typeof scene.appState.viewBackgroundColor === "string" ? { viewBackgroundColor: scene.appState.viewBackgroundColor } : {},
          files: scene.files as never,
          scrollToContent: true,
        }}
        name={title}
        // A drawing keeps its own colours whatever the app's theme (Excalidraw's dark theme inverts the scene).
        theme="light"
        viewModeEnabled={readOnly}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, export: false, saveAsImage: true } }}
        onChange={(elements) => {
          if (readOnly || getSceneVersion(elements) === settled.current) return;
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = setTimeout(flush, SAVE_AFTER_MS);
        }}
      />
    </div>
  );
}
