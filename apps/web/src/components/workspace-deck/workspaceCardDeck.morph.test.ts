import { describe, expect, it } from "vite-plus/test";

import {
  adaptWorkspaceDeckFrameMorphDescriptor,
  captureWorkspaceDeckSurface,
  createWorkspaceDeckAppearanceKeyframe,
  createWorkspaceDeckMorphProxy,
  localizeWorkspaceDeckChromeKeyframes,
  markWorkspaceDeckMorphSurface,
} from "./workspaceCardDeck.morph";
import { buildSurfaceMorphDescriptor, type SurfaceGeometry } from "../chat/surfaceMorph";

function frameDescriptor(input: { readonly from: SurfaceGeometry; readonly to: SurfaceGeometry }) {
  return adaptWorkspaceDeckFrameMorphDescriptor(buildSurfaceMorphDescriptor(input));
}

describe("workspace deck morph chrome", () => {
  it("uses only the interpolable background color in chrome keyframes", () => {
    const keyframe = createWorkspaceDeckAppearanceKeyframe({
      backdropFilter: "blur(18px)",
      backgroundColor: "rgba(20, 20, 20, 0.8)",
      borderColor: "rgba(255, 255, 255, 0.08)",
      boxShadow: "0 12px 28px rgba(0, 0, 0, 0.4)",
    });

    expect(keyframe).toMatchObject({
      backdropFilter: "blur(18px)",
      backgroundColor: "rgba(20, 20, 20, 0.8)",
      borderColor: "rgba(255, 255, 255, 0.08)",
      boxShadow: "0 12px 28px rgba(0, 0, 0, 0.4)",
    });
    expect(keyframe).not.toHaveProperty("background");
  });

  it("starts independent geometry, corner, and appearance animations on each proxy", () => {
    const host = fakeMorphHost();
    const descriptor = frameDescriptor({
      from: {
        rect: { left: 122, top: 300, width: 356, height: 32 },
        radii: { topLeft: 0, topRight: 0, bottomRight: 16, bottomLeft: 16 },
      },
      to: {
        rect: { left: 100, top: 100, width: 400, height: 200 },
        radii: { topLeft: 22, topRight: 22, bottomRight: 22, bottomLeft: 22 },
      },
    });
    const appearance = {
      backdropFilter: "blur(12px)",
      backgroundColor: "rgb(20, 20, 20)",
      borderColor: "rgb(40, 40, 40)",
      boxShadow: "none",
    };

    const proxy = createWorkspaceDeckMorphProxy({
      descriptor,
      from: appearance,
      host: host.element,
      role: "incoming",
      to: { ...appearance, backgroundColor: "rgb(60, 60, 60)" },
    });

    expect(host.animationCalls).toHaveLength(3);
    expect(
      new Set([proxy.appearanceAnimation, proxy.geometryAnimation, proxy.cornerAnimation]),
    ).toEqual(new Set(host.animations));
    expect(animationFramesFor(host, proxy.geometryAnimation).every(isGeometryOnlyFrame)).toBe(true);
    expect(animationFramesFor(host, proxy.cornerAnimation).every(isCornerOnlyFrame)).toBe(true);
    expect(host.appended).toEqual([proxy.element]);
    expect(proxy.element.dataset.surfaceMorphProxy).toBe("deck-incoming");
    expect(proxy.element.getAttribute("aria-hidden")).toBe("true");
    expect(proxy.element.getAttribute("inert")).toBe("");
  });

  it("keeps all proxy animation handles nullable for the non-WAAPI fallback", () => {
    const host = fakeMorphHost({ supportsAnimate: false });
    const descriptor = frameDescriptor({
      from: {
        rect: { left: 122, top: 68, width: 356, height: 32 },
        radii: { topLeft: 16, topRight: 16, bottomRight: 0, bottomLeft: 0 },
      },
      to: {
        rect: { left: 100, top: 100, width: 400, height: 200 },
        radii: { topLeft: 22, topRight: 22, bottomRight: 22, bottomLeft: 22 },
      },
    });
    const appearance = {
      backdropFilter: "none",
      backgroundColor: "transparent",
      borderColor: "transparent",
      boxShadow: "none",
    };

    const proxy = createWorkspaceDeckMorphProxy({
      descriptor,
      from: appearance,
      host: host.element,
      role: "incoming",
      to: appearance,
    });

    expect(proxy.appearanceAnimation).toBeNull();
    expect(proxy.geometryAnimation).toBeNull();
    expect(proxy.cornerAnimation).toBeNull();
  });

  it("keeps chrome geometry in the card-local coordinate system", () => {
    expect(
      localizeWorkspaceDeckChromeKeyframes(
        [
          {
            offset: 0,
            left: "122px",
            top: "68px",
            width: "356px",
            height: "32px",
            borderRadius: "16px 16px 0 0",
          },
        ],
        { left: 100, top: 100 },
      ),
    ).toEqual([
      {
        offset: 0,
        left: "22px",
        top: "-32px",
        width: "356px",
        height: "32px",
        borderRadius: "16px 16px 0 0",
      },
    ]);
  });

  it("marks both composer shell chrome hosts and restores them after the morph", () => {
    const ancestorHost = fakeElement();
    const descendantHost = fakeElement();
    const surface = fakeElement({ ancestorHost, descendantHost });

    const cleanup = markWorkspaceDeckMorphSurface(surface);

    expect(surface.dataset.deckMorphSurface).toBe("true");
    expect(ancestorHost.dataset.deckMorphSurface).toBe("true");
    expect(descendantHost.dataset.deckMorphSurface).toBe("true");

    cleanup();

    expect(surface.dataset.deckMorphSurface).toBeUndefined();
    expect(ancestorHost.dataset.deckMorphSurface).toBeUndefined();
    expect(descendantHost.dataset.deckMorphSurface).toBeUndefined();
  });

  it("captures composer glass from its shell and descendant outline pseudos", () => {
    const glassHost = fakeElement();
    const surface = fakeElement({ descendantHost: glassHost });
    const transparent = fakeStyle();
    const shellGlass = fakeStyle({
      backdropFilter: "blur(18px) saturate(1.2)",
      background: "rgba(20, 20, 20, 0.8)",
      backgroundColor: "rgba(20, 20, 20, 0.8)",
    });
    const hostStyle = fakeStyle({ boxShadow: "0 12px 28px -18px rgba(0, 0, 0, 0.4)" });
    const hostOutline = fakeStyle({
      borderColor: "rgba(255, 255, 255, 0.08)",
      borderStyle: "solid",
      borderTopWidth: "1px",
      borderRightWidth: "1px",
      borderBottomWidth: "1px",
      borderLeftWidth: "1px",
    });
    const readStyle = (element: Element, pseudo?: string) => {
      if (element === surface && pseudo === "::before") return shellGlass;
      if (element === glassHost && pseudo === "::after") return hostOutline;
      if (element === glassHost) return hostStyle;
      return transparent;
    };

    expect(captureWorkspaceDeckSurface(surface, readStyle).appearance).toEqual({
      backdropFilter: "blur(18px) saturate(1.2)",
      backgroundColor: "rgba(20, 20, 20, 0.8)",
      borderColor: "rgba(255, 255, 255, 0.08)",
      boxShadow: "0 12px 28px -18px rgba(0, 0, 0, 0.4)",
    });
    expect(captureWorkspaceDeckSurface(surface, readStyle).opacity).toBe(1);
  });

  it("captures the currently visible proxy radii before an interrupted follow-up", () => {
    const surface = fakeElement();
    const snapshot = captureWorkspaceDeckSurface(surface, () =>
      fakeStyle({
        borderTopLeftRadius: "13px",
        borderTopRightRadius: "17px",
        borderBottomRightRadius: "9px",
        borderBottomLeftRadius: "5px",
      }),
    );

    expect(snapshot.geometry.radii).toEqual({
      topLeft: 13,
      topRight: 17,
      bottomRight: 9,
      bottomLeft: 5,
    });
  });
});

function isGeometryOnlyFrame(frame: Keyframe): boolean {
  return (
    "left" in frame &&
    "top" in frame &&
    "width" in frame &&
    "height" in frame &&
    !("borderRadius" in frame)
  );
}

function isCornerOnlyFrame(frame: Keyframe): boolean {
  return (
    "borderRadius" in frame &&
    !("left" in frame) &&
    !("top" in frame) &&
    !("width" in frame) &&
    !("height" in frame)
  );
}

function fakeMorphHost(options: { readonly supportsAnimate?: boolean } = {}) {
  const animations: Animation[] = [];
  const animationCalls: Array<{
    readonly frames: Keyframe[];
    readonly options: KeyframeAnimationOptions;
  }> = [];
  const appended: Element[] = [];
  const attributes = new Map<string, string>();
  const proxyElement = {
    animate:
      options.supportsAnimate === false
        ? undefined
        : (frames: Keyframe[], animationOptions: KeyframeAnimationOptions) => {
            const animation = { cancel: () => undefined } as Animation;
            animations.push(animation);
            animationCalls.push({ frames, options: animationOptions });
            return animation;
          },
    className: "",
    dataset: {},
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    style: {
      backdropFilter: "",
      backgroundColor: "",
      borderColor: "",
      boxShadow: "",
      setProperty: () => undefined,
    },
  } as unknown as HTMLDivElement;
  const element = {
    append: (child: Element) => appended.push(child),
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 400, height: 200 }),
    ownerDocument: { createElement: () => proxyElement },
  } as unknown as HTMLElement;
  return { animationCalls, animations, appended, element };
}

function animationFramesFor(
  host: ReturnType<typeof fakeMorphHost>,
  animation: Animation | null,
): readonly Keyframe[] {
  const index = animation === null ? -1 : host.animations.indexOf(animation);
  return host.animationCalls[index]?.frames ?? [];
}

function fakeElement(options?: {
  readonly ancestorHost?: HTMLElement;
  readonly descendantHost?: HTMLElement;
}): HTMLElement {
  return {
    dataset: {},
    closest: (selector: string) =>
      selector === '[data-slot="composer-host"]' ? (options?.ancestorHost ?? null) : null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 200 }),
    querySelector: (selector: string) =>
      selector === '[data-slot="composer-host"]' ? (options?.descendantHost ?? null) : null,
  } as unknown as HTMLElement;
}

function fakeStyle(overrides: Partial<CSSStyleDeclaration> = {}): CSSStyleDeclaration {
  return Object.assign(
    {
      backdropFilter: "none",
      background: "transparent",
      backgroundColor: "rgba(0, 0, 0, 0)",
      backgroundImage: "none",
      borderBottomLeftRadius: "22px",
      borderBottomRightRadius: "22px",
      borderBottomWidth: "0px",
      borderColor: "transparent",
      borderLeftWidth: "0px",
      borderRightWidth: "0px",
      borderStyle: "none",
      borderTopLeftRadius: "22px",
      borderTopRightRadius: "22px",
      borderTopWidth: "0px",
      boxShadow: "none",
      opacity: "1",
      getPropertyValue: () => "",
    },
    overrides,
  ) as CSSStyleDeclaration;
}
