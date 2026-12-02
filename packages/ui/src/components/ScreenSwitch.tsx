import { Monitor, Smartphone, Tablet } from "lucide-react";
import { type RefObject, useLayoutEffect, useState } from "react";
import styles from "./SvgEditor.module.css";

export type Screen = "desktop" | "tablet" | "phone";
export const SCREENS: Record<Screen, { width: number; height: number; label: string; icon: typeof Monitor }> = {
  desktop: { width: 1280, height: 900, label: "Desktop", icon: Monitor },
  tablet: { width: 820, height: 1180, label: "Tablet", icon: Tablet },
  phone: { width: 390, height: 844, label: "Phone", icon: Smartphone },
};

/**
 * Desktop, Tablet and Phone: the screen a page is shown on. `value` is the one pressed (null for none); pressing it
 * again calls `onChange(null)`, back to the page's own size, when `clearable`.
 */
export function ScreenSwitch({ value, onChange, clearable = false }: { value: Screen | null; onChange: (screen: Screen | null) => void; clearable?: boolean }) {
  return (
    <div className={styles.modes} role="group" aria-label="Screen size">
      {(Object.keys(SCREENS) as Screen[]).map((k) => {
        const { label, icon: Icon, width } = SCREENS[k];
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            className={`btn ${styles.small}`}
            aria-pressed={on}
            aria-label={label}
            title={on && clearable ? `${label}, ${width} px wide: press again to fill the space` : `${label}, ${width} px wide`}
            onClick={() => onChange(on && clearable ? null : k)}
          >
            <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The scale at which a page `width` × `height` fits in the element (never larger than 1), less `padX` and `padY`; and
 * the element's own size, for a page that fills it.
 */
export function useFit(ref: RefObject<HTMLElement | null>, width: number, height: number, padX = 0, padY = 0): { scale: number; box: { width: number; height: number } } {
  const [state, setState] = useState({ scale: 0, box: { width: 0, height: 0 } });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth - padX;
      const h = el.clientHeight - padY;
      setState({ scale: width && height ? Math.max(0.05, Math.min(w / width, h / height, 1)) : 1, box: { width: Math.max(0, w), height: Math.max(0, h) } });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, width, height, padX, padY]);
  return state;
}
