import { measureRestingComposerControls } from "./restingComposerControlsMeasurement";
import { observeResize } from "~/lib/observeResize";
import { resolveRestingComposerControlsLayout } from "../composerFooterLayout";
import { startTransition, useLayoutEffect, useRef, useState } from "react";

export function useRestingComposerControlsLayout(host: HTMLDivElement | null, footerKey?: string) {
  const useControlsAsHost = footerKey !== undefined;
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const attachControls = (element: HTMLDivElement | null) => {
    controlsRef.current = element;
    setControls(element);
  };
  const [layout, setLayout] = useState<{
    hiddenCount: number;
    iconOnlyCount?: number;
    visible: boolean;
  }>({ hiddenCount: 0, visible: true });

  const [compact, setCompact] = useState<{ key: string; restoreWidth: number } | null>(null);
  const narrowFooter = compact !== null && compact.key === footerKey;
  const measure = () => {
    const currentHost = useControlsAsHost ? controls : host;
    if (currentHost === null || !controls) return;

    if (footerKey !== undefined) {
      const width = controls.parentElement?.clientWidth ?? 0;
      const first = controls.firstElementChild;
      if (!width || !(first instanceof HTMLElement)) return;
      // The full row aligns to the end without shrinking. Keep its required width while the compact controls take less space.
      if (!narrowFooter) {
        const overhang = -first.offsetLeft;
        if (overhang > 0) setCompact({ key: footerKey, restoreWidth: width + overhang });
        return;
      }
      if (width >= compact.restoreWidth) {
        setCompact(null);
        return;
      }
    }
    const measurement = measureRestingComposerControls(controls);
    if (!measurement) return;
    const style = getComputedStyle(currentHost);
    const hostWidth =
      currentHost.clientWidth -
      (Number.parseFloat(style.paddingInlineStart) || 0) -
      (Number.parseFloat(style.paddingInlineEnd) || 0);

    setLayout((current) => {
      const next = resolveRestingComposerControlsLayout({
        ...measurement,
        hostWidth,
        previous: current,
      });
      return next.hiddenCount === current.hiddenCount &&
        next.iconOnlyCount === current.iconOnlyCount &&
        next.visible === current.visible
        ? current
        : next;
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes control resize, DOM mutations and font loading to measure which controls fit
  useLayoutEffect(() => {
    const currentHost = useControlsAsHost ? controls : host;
    if (!currentHost || !controls) return;
    let stopObserving = () => {};
    const observeControls = () => {
      stopObserving();
      stopObserving = observeResize(
        [
          currentHost,
          ...(useControlsAsHost && controls.parentElement ? [controls.parentElement] : [controls]),
          ...controls.querySelectorAll<HTMLElement>(
            "[data-composer-fixed-controls], [data-resting-block], [data-composer-control-label], [data-chat-provider-model-picker-label]",
          ),
        ],
        // Swapping the toolbar changes the observed boxes. Commit outside the ResizeObserver delivery.
        useControlsAsHost ? () => startTransition(measure) : measure,
      );
      measure();
    };
    observeControls();
    const mutations = new MutationObserver(observeControls);
    mutations.observe(controls, { childList: true, subtree: true, characterData: true });
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      stopObserving();
      mutations.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [host, controls, useControlsAsHost, measure]);

  return {
    controlsRef,
    attachControls,
    narrowFooter,
    hiddenBlockCount: useControlsAsHost && !narrowFooter ? 0 : layout.hiddenCount,
    iconOnlyBlockCount: useControlsAsHost && !narrowFooter ? 0 : (layout.iconOnlyCount ?? 0),
    controlsVisible: layout.visible,
  };
}
