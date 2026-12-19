import { Excalidraw, convertToExcalidrawElements, getSceneVersion, restoreElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useEffect, useMemo, useRef, useState } from "react";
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

interface Props {
  /** The artifact's content, an Excalidraw scene. */
  content: string;
  title: string;
  /** An earlier revision: shown, not edited. */
  readOnly: boolean;
  /** Saves the scene, a moment after the user stops drawing. */
  onSave: (content: string) => void;
}

/**
 * A canvas artifact in Excalidraw. The user's strokes are saved a moment after they stop; a revision written elsewhere
 * (an agent's) replaces the scene. Which of the two a change is, is told by the scene's version: the sum of its
 * elements' versions, which only a real change moves.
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

  const flush = () => {
    if (timer.current === null || !api.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    const elements = api.current.getSceneElementsIncludingDeleted();
    settled.current = getSceneVersion(elements);
    save.current(writeScene(elements as never, api.current.getAppState().viewBackgroundColor, api.current.getFiles() as never));
  };
  // Leaving the page saves what was drawn in the last moment.
  useEffect(() => flush, []);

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

  // A revision from elsewhere: when it is not the scene already on show, it replaces it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!api.current) return;
    opened.current = scene;
    const elements = drawn(scene.elements);
    const version = getSceneVersion(elements);
    if (version === getSceneVersion(api.current.getSceneElementsIncludingDeleted())) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    settled.current = version;
    if (Object.keys(scene.files).length > 0) api.current.addFiles(Object.values(scene.files) as never);
    api.current.updateScene({ elements, ...(typeof scene.appState.viewBackgroundColor === "string" ? { appState: { viewBackgroundColor: scene.appState.viewBackgroundColor } as never } : {}) });
  }, [scene]);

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
