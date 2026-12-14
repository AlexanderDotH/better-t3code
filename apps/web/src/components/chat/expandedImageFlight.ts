import { animationDuration } from "~/animationSpeed";

const EASE_DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";
const OPEN_DURATION_MS = 320;
const CLOSE_DURATION_MS = 260;
const FADE_DURATION_MS = 160;
// The expanded frame casts a shadow; a negative inset leaves room for it once the crop is gone.
const SETTLED_CLIP = "inset(-64px round 8px)";

export const IMAGE_FLIGHT_REVEAL_DELAY_MS = 250;

export interface ImageFlightSource {
  readonly element: HTMLElement;
  readonly image: HTMLImageElement;
  readonly src: string;
}

interface SourceBox {
  readonly rect: DOMRect;
  readonly radius: number;
  readonly contain: boolean;
}

function imageSrc(image: HTMLImageElement): string {
  return image.currentSrc || image.src;
}

export function captureImageFlightSource(
  element: HTMLElement | undefined,
): ImageFlightSource | null {
  if (!element?.isConnected) return null;
  const image = element instanceof HTMLImageElement ? element : element.querySelector("img");
  if (!image) return null;
  const src = imageSrc(image);
  return src ? { element, image, src } : null;
}

function sourceRadius(source: ImageFlightSource): number {
  const stop = source.element.parentElement;
  for (let node: Element | null = source.image; node && node !== stop; node = node.parentElement) {
    const radius = Number.parseFloat(getComputedStyle(node).borderTopLeftRadius);
    if (radius > 0) return radius;
  }
  return 0;
}

function measureSource(source: ImageFlightSource, requireUncovered: boolean): SourceBox | null {
  const { image } = source;
  if (!image.isConnected || imageSrc(image) !== source.src) return null;
  const rect = image.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return null;
  if (requireUncovered) {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(source.element.contains(hit) || hit === image)) return null;
  }
  const fit = getComputedStyle(image).objectFit;
  return {
    rect,
    radius: sourceRadius(source),
    contain: fit === "contain" || fit === "scale-down",
  };
}

// One uniform scale keeps the image undistorted; the inset crops it to an object-cover source box.
function sourceKeyframe(target: DOMRect, box: SourceBox): Keyframe {
  const widthRatio = box.rect.width / target.width;
  const heightRatio = box.rect.height / target.height;
  const scale = box.contain ? Math.min(widthRatio, heightRatio) : Math.max(widthRatio, heightRatio);
  const insetX = box.contain ? 0 : Math.max(0, (target.width - box.rect.width / scale) / 2);
  const insetY = box.contain ? 0 : Math.max(0, (target.height - box.rect.height / scale) / 2);
  const dx = box.rect.left + box.rect.width / 2 - (target.left + target.width / 2);
  const dy = box.rect.top + box.rect.height / 2 - (target.top + target.height / 2);
  return {
    translate: `${dx}px ${dy}px`,
    scale: `${scale}`,
    clipPath: `inset(${insetY}px ${insetX}px round ${box.radius / scale}px)`,
  };
}

const SETTLED_KEYFRAME: Keyframe = { translate: "0px 0px", scale: "1", clipPath: SETTLED_CLIP };

export function flyImageOpen(viewport: HTMLElement, source: ImageFlightSource): void {
  const box = measureSource(source, false);
  const target = viewport.getBoundingClientRect();
  if (!box || target.width < 1 || target.height < 1) return;
  viewport.animate([sourceKeyframe(target, box), SETTLED_KEYFRAME], {
    duration: animationDuration("large", OPEN_DURATION_MS),
    easing: EASE_DRAWER,
  });
}

// Revoking a blob URL the closing copy still loads would blank it, so revokes wait for the copy.
const heldObjectUrls = new Map<string, number>();
const deferredRevokes = new Set<string>();

export function revokeObjectUrlWhenReleased(url: string): void {
  if (heldObjectUrls.has(url)) deferredRevokes.add(url);
  else URL.revokeObjectURL(url);
}

function holdObjectUrl(url: string): () => void {
  heldObjectUrls.set(url, (heldObjectUrls.get(url) ?? 0) + 1);
  return () => {
    const count = (heldObjectUrls.get(url) ?? 1) - 1;
    if (count > 0) {
      heldObjectUrls.set(url, count);
      return;
    }
    heldObjectUrls.delete(url);
    if (deferredRevokes.delete(url)) URL.revokeObjectURL(url);
  };
}

export interface ImageCloseCopy {
  /** Flies the copy back to `source` when it is still visible, otherwise fades it out in place. */
  readonly land: (source: ImageFlightSource | null) => void;
}

/** Copies the shown image onto <body> so it can leave after the dialog unmounts. */
export function createImageCloseCopy(viewport: HTMLElement): ImageCloseCopy | null {
  const image = viewport.querySelector("img");
  const rect = viewport.getBoundingClientRect();
  if (!image || rect.width < 1 || rect.height < 1) return null;
  const imageRect = image.getBoundingClientRect();
  const copy = document.createElement("div");
  copy.className =
    "pointer-events-none fixed z-[60] overflow-hidden rounded-lg bg-background shadow-2xl ring-1 ring-border/70";
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  const clone = document.createElement("img");
  clone.alt = "";
  clone.draggable = false;
  clone.className = "block max-w-none select-none";
  Object.assign(clone.style, {
    position: "absolute",
    left: `${imageRect.left - rect.left}px`,
    top: `${imageRect.top - rect.top}px`,
    width: `${imageRect.width}px`,
    height: `${imageRect.height}px`,
  });
  clone.src = imageSrc(image);
  copy.append(clone);
  document.body.append(copy);
  const release =
    clone.complete || !clone.src.startsWith("blob:") ? null : holdObjectUrl(clone.src);
  // The dialog's backdrop is gone the moment it unmounts; this stand-in fades out with the copy.
  const shade = document.createElement("div");
  shade.className = "pointer-events-none fixed inset-0 z-50 bg-black/75";
  shade.setAttribute("aria-hidden", "true");
  const finish = () => {
    copy.remove();
    shade.remove();
    release?.();
  };
  return {
    land(source) {
      const box = source ? measureSource(source, true) : null;
      copy.before(shade);
      shade.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: animationDuration("large", box ? CLOSE_DURATION_MS : FADE_DURATION_MS),
        easing: "ease-out",
        fill: "forwards",
      });
      const animation = box
        ? copy.animate([SETTLED_KEYFRAME, sourceKeyframe(rect, box)], {
            duration: animationDuration("large", CLOSE_DURATION_MS),
            easing: EASE_DRAWER,
            fill: "forwards",
          })
        : copy.animate(
            [
              { opacity: 1, scale: "1" },
              { opacity: 0, scale: "0.98" },
            ],
            {
              duration: animationDuration("large", FADE_DURATION_MS),
              easing: "ease-out",
              fill: "forwards",
            },
          );
      animation.finished.then(finish, finish);
    },
  };
}
