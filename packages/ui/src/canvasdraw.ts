import { convertToExcalidrawElements, restoreElements } from "@excalidraw/excalidraw";
import { connectArrows, isSkeleton } from "./canvas";

// Excalidraw's fonts are served by slate (see scripts/excalidraw-fonts.mjs), not fetched from its CDN.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = `${location.origin}/excalidraw/`;

export type Elements = ReturnType<typeof restoreElements>;

/** The stored elements as Excalidraw draws them: an agent's short form is completed, a drawn one is restored. */
export function drawn(stored: Record<string, unknown>[]): Elements {
  if (isSkeleton(stored)) return convertToExcalidrawElements(connectArrows(stored) as never, { regenerateIds: false }) as Elements;
  return restoreElements(stored as never, null);
}
