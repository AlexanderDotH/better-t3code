import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  disposeWorkspaceDeckMorph,
  type ActiveWorkspaceDeckMorph,
} from "./workspaceCardDeck.morph";
import type { SurfaceGeometry } from "../chat/surfaceMorph";
import {
  buildWorkspaceDeckMotionPlan,
  WORKSPACE_DECK_MOTION_STYLES,
  workspaceDeckDepthKeyframes,
  workspaceDeckOrbitKeyframes,
  workspaceDeckOrbitTriggerKeyframes,
  workspaceDeckRideKeyframes,
  type WorkspaceDeckMotionStep,
} from "./workspaceCardDeck.motion";
import { findWorkspaceDeckCompactContent } from "./useWorkspaceCardDeckMeasurements";

const card: SurfaceGeometry = {
  rect: { left: 0, top: 100, width: 400, height: 112 },
  radii: { topLeft: 20, topRight: 20, bottomRight: 20, bottomLeft: 20 },
};
const peekAbove: SurfaceGeometry = {
  rect: { left: 22, top: 68, width: 356, height: 32 },
  radii: { topLeft: 16, topRight: 16, bottomRight: 0, bottomLeft: 0 },
};
const peekBelow: SurfaceGeometry = {
  rect: { left: 22, top: 212, width: 356, height: 32 },
  radii: { topLeft: 0, topRight: 0, bottomRight: 16, bottomLeft: 16 },
};
const forward = {
  direction: "forward",
  incoming: { from: peekBelow, to: card },
  outgoing: { from: card, to: peekAbove },
} as const;
const backward = {
  direction: "backward",
  incoming: { from: peekAbove, to: card },
  outgoing: { from: card, to: peekBelow },
} as const;
const highestStep = (path: readonly WorkspaceDeckMotionStep[]) =>
  path.toSorted((a, b) => a.geometry.rect.top - b.geometry.rect.top)[0];

const deckCssPath = decodeURIComponent(
  new URL("./WorkspaceCardDeck.css", import.meta.url).pathname,
);
const readDeckCss = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const css = yield* fileSystem.readFileString(deckCssPath);
  return css.replace(/^@utility ([\w-]+)(?=\s*\{)/gm, ".$1");
}).pipe(Effect.provide(NodeServices.layer));

describe("workspace card deck motion behavior", () => {
  it("lands every style exactly on the measured card and peek", () => {
    for (const style of WORKSPACE_DECK_MOTION_STYLES) {
      for (const input of [forward, backward]) {
        const plan = buildWorkspaceDeckMotionPlan({ ...input, style });
        for (const [body, ends] of [
          [plan.incoming, input.incoming],
          [plan.outgoing, input.outgoing],
        ] as const) {
          const offsets = body.path.map((step) => step.offset);
          expect(body.path[0]?.geometry).toEqual(ends.from);
          expect(body.path.at(-1)?.geometry).toEqual(ends.to);
          expect(offsets).toEqual(offsets.toSorted((a, b) => a - b));
          expect([offsets[0], offsets.at(-1)]).toEqual([0, 1]);
        }
      }
    }
  });

  it("pins riding content to its frame without scaling it", () => {
    const plan = buildWorkspaceDeckMotionPlan({ ...forward, style: "ride" });
    const frames = workspaceDeckRideKeyframes(plan.incoming.path);

    expect(frames[0]).toMatchObject({
      translate: "22px 112px",
      clipPath: "inset(0px 44px 80px 0px round 0px 0px 16px 16px)",
    });
    expect(frames.at(-1)).toMatchObject({
      translate: "0px 0px",
      clipPath: "inset(0px 0px 0px 0px round 20px 20px 20px 20px)",
    });
    expect(frames.every((frame) => !("scale" in frame) && !("transform" in frame))).toBe(true);
  });

  it("lifts a drawn card clear of the deck before it changes depth", () => {
    const tucked = buildWorkspaceDeckMotionPlan({ ...forward, style: "draw" });
    const pulled = buildWorkspaceDeckMotionPlan({ ...backward, style: "draw" });

    for (const [plan, path] of [
      [tucked, tucked.outgoing.path],
      [pulled, pulled.incoming.path],
    ] as const) {
      const apex = highestStep(path);
      expect(apex?.offset).toBe(plan.outgoingBehindFrom);
      expect((apex?.geometry.rect.top ?? 0) + card.rect.height).toBeLessThan(card.rect.top);
    }
    expect(
      workspaceDeckDepthKeyframes(tucked.outgoingBehindFrom).map((frame) => frame.zIndex),
    ).toEqual([5, 5, -1, -1]);
    expect(workspaceDeckDepthKeyframes(0).every((frame) => frame.zIndex === -1)).toBe(true);
  });

  it("brings the third card's peek back from the side it left", () => {
    const frames = workspaceDeckOrbitKeyframes({
      from: peekAbove,
      to: peekBelow,
      orbit: { hiddenBy: 0.3, returnsFrom: 0.38, settledBy: 1 },
    });

    expect(frames.map((frame) => frame.translate)).toEqual([
      "0px -144px",
      "0px -124px",
      "0px -20px",
      "0px 0px",
    ]);
    expect(frames.map((frame) => frame.opacity)).toEqual([1, 0, 0, 1]);
    // The trigger stays where the peek lands, so a click while the deck turns is not lost.
    expect(workspaceDeckOrbitTriggerKeyframes(frames).map((frame) => frame.translate)).toEqual([
      "0px 144px",
      "0px 124px",
      "0px 20px",
      "0px 0px",
    ]);
  });

  it("discovers the lightweight compact content used for morph measurements", () => {
    let compactContentSelector = "";
    const compactContent = {} as HTMLElement;
    const intrinsic = {
      querySelector: (selector: string) => {
        compactContentSelector = selector;
        return compactContent;
      },
    } as unknown as HTMLElement;

    expect(findWorkspaceDeckCompactContent(intrinsic)).toBe(compactContent);
    expect(compactContentSelector).toBe('[data-workspace-card-compact-content="true"]');
  });

  it("owns every active morph resource until cleanup", () => {
    const cleanup: string[] = [];
    disposeWorkspaceDeckMorph({
      animations: [{ cancel: () => cleanup.push("animation") } as unknown as Animation],
      cleanupCallbacks: [() => cleanup.push("callback")],
      coordinators: [{ dispose: () => cleanup.push("coordinator") }],
      proxies: [{ remove: () => cleanup.push("proxy") } as unknown as HTMLElement],
      token: 1,
    } satisfies ActiveWorkspaceDeckMorph);

    expect(cleanup).toEqual(["animation", "coordinator", "callback", "proxy"]);
  });
});

// Deliberate repository-policy assertions: the Node test runtime has no CSS
// layout or compositor engine, so computed geometry, stacking, clipping, and
// reduced-motion CSS cannot be observed behaviorally here. Browser acceptance
// remains the separate proof for rendered motion and computed styles.
describe("workspace card deck CSS repository motion policy", () => {
  it.effect("uses equal compact dimensions with mirrored 32px peeks", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(/\.workspace-card-deck\s*\{[^}]*padding-block:\s*2rem;/);
      expect(css).toMatch(/\.workspace-card-deck__peeks\s*\{[^}]*inset-block:\s*2rem;/);
      expect(css).toMatch(
        /\.workspace-card-deck__viewport\s*\{[^}]*height:\s*var\(--workspace-card-deck-compact-height\);[^}]*transition:\s*height calc\(200ms \/ var\(--cards-motion-speed, 1\)\) ease-out;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__viewport\[data-expanded="true"\]\s*\{[^}]*transition:\s*height calc\(420ms \/ var\(--cards-motion-speed, 1\)\)[^;]*;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__viewport\[data-height-ready="true"\]:not\(\[data-expanded="true"\]\)\s+\.workspace-card-deck__intrinsic\s*\{[^}]*display:\s*grid;[^}]*height:\s*100%;/,
      );
      expect(css).toMatch(/\.workspace-card-deck__card\s*\{[^}]*min-height:\s*0;/);
      expect(css).toMatch(
        /\.workspace-card-deck__viewport:not\(\[data-expanded="true"\]\)\s+\.workspace-card-deck__card\s*\{[^}]*overflow:\s*clip;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__peek\s*\{[^}]*inset-inline:\s*1\.375rem;[^}]*height:\s*2rem;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__peek--previous\s*\{[^}]*inset-block-start:\s*-2rem;/,
      );
      expect(css).toMatch(/\.workspace-card-deck__peek--next\s*\{[^}]*inset-block-end:\s*-2rem;/);
      expect(css).toMatch(
        /\.workspace-card-deck__peek--previous\s*\{[^}]*box-shadow:\s*0 -12px 28px -18px/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__peek--next\s*\{[^}]*box-shadow:\s*0 12px 28px -18px/,
      );
    }),
  );

  it.effect("pins morph styling to lightweight chrome", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;
      const compactMorphCss = css.slice(
        css.indexOf('.workspace-card-deck[data-deck-motion="morph"]'),
        css.indexOf(".workspace-card-deck [data-deck-morph-back-peek"),
      );

      expect(compactMorphCss).not.toContain(".workspace-card-deck__intrinsic");
      expect(css).not.toContain("rotate(");
      expect(css).not.toContain("translateX(");
    }),
  );

  it.effect("locks the deck during compact collapse without starting card transforms", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(
        /\.workspace-card-deck\[data-deck-collapsing\]\s*\{[^}]*pointer-events:\s*none;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__viewport\[data-collapsing="true"\]\s*\{[^}]*transition:\s*height calc\(360ms \/ var\(--cards-motion-speed, 1\)\)[^;]*;[^}]*will-change:\s*height;/,
      );
      expect(css).not.toMatch(
        /\.workspace-card-deck\[data-deck-collapsing\][^{]*\{[^}]*animation:/,
      );
    }),
  );

  it.effect("keeps the legacy carousel only as the explicit non-WAAPI fallback", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(
        /\[data-deck-motion="fallback"\]\[data-deck-transition="forward"\]\s*\{[^}]*--workspace-card-carousel-in-y:\s*100%;[^}]*--workspace-card-carousel-out-y:\s*-100%;/,
      );
      expect(css).toMatch(
        /\[data-deck-motion="fallback"\]\[data-deck-transition="backward"\]\s*\{[^}]*--workspace-card-carousel-in-y:\s*-100%;[^}]*--workspace-card-carousel-out-y:\s*100%;/,
      );
      expect(css).toMatch(
        /workspace-card-carousel-in calc\(420ms \/ var\(--cards-motion-speed, 1\)\)[^;]*both/,
      );
      expect(css).toMatch(
        /workspace-card-carousel-out calc\(420ms \/ var\(--cards-motion-speed, 1\)\)[^;]*both/,
      );
    }),
  );

  it.effect("reveals the reordered back peek only at its destination edge", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(/\.workspace-card-deck__peeks\s*\{[^}]*z-index:\s*1;/);
      expect(css).toMatch(/\.workspace-card-deck__viewport\s*\{[^}]*z-index:\s*2;/);
      // A z-index here would pin the outgoing frame to one side of the card content.
      expect(css).not.toMatch(/\.workspace-card-deck__morph-front\s*\{[^}]*z-index/);
      expect(css).not.toContain('[data-deck-morph-third="true"]');
    }),
  );

  it.effect("keeps each pointerless glass proxy inside its moving card", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(
        /\.workspace-card-deck__morph-proxy\s*\{[^}]*position:\s*absolute;[^}]*border:\s*1px solid;[^}]*pointer-events:\s*none;/,
      );
      expect(css).not.toMatch(/\.workspace-card-deck__morph-proxy\s*\{[^}]*position:\s*fixed;/);
      expect(css).toMatch(
        /\[data-deck-morph-surface="true"\]\s*\{[^}]*border-color:\s*transparent[^}]*background:\s*transparent[^}]*box-shadow:\s*none/,
      );
      expect(css).not.toMatch(
        /\[data-deck-morph-surface="true"\]\s*\{[^}]*border-radius:\s*0\s*!important/,
      );
    }),
  );

  it.effect("keeps static peek content on the activator while preserving marked controls", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(/\.workspace-card-deck__peek-trigger\s*\{[^}]*z-index:\s*1;/);
      expect(css).toMatch(
        /\.workspace-card-deck__peek-content\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*2;[^}]*pointer-events:\s*none;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__peek-content \[data-composer-context-control\]\s*\{[^}]*z-index:\s*3;[^}]*pointer-events:\s*auto;/,
      );
      expect(css).toMatch(
        /\.workspace-card-deck__peek-content > \[data-workspace-card-peek-id\]\s*\{[^}]*display:\s*flex;[^}]*height:\s*100%;[^}]*align-items:\s*center;[^}]*padding-inline:\s*1rem;/,
      );
    }),
  );

  it.effect(
    "limits compositor hints to chrome proxies, compact handoffs, and fallback labels",
    () =>
      Effect.gen(function* () {
        const css = yield* readDeckCss;

        expect(css).toMatch(/\.workspace-card-deck__morph-proxy\s*\{[^}]*will-change:/);
        expect(css).toMatch(
          /\.workspace-card-deck\[data-deck-motion="fallback"\][\s\S]*?\.workspace-card-deck__peek-content\s*\{[^}]*will-change:\s*transform, opacity;/,
        );
        expect(css).not.toMatch(/\.workspace-card-deck__card\s*\{[^}]*will-change:/);
        expect(css).not.toMatch(/\.workspace-card-deck__card\s*\{[^}]*opacity:/);
        expect(css).not.toMatch(/\.workspace-card-deck__card-content\s*\{[^}]*will-change:/);
        expect(css).not.toMatch(/\.workspace-card-deck__surface\s*\{[^}]*opacity:/);
        expect(css).not.toMatch(/\.workspace-card-deck__peek\s*\{[^}]*opacity:/);
      }),
  );

  it.effect("disables transforms, fades, and height transitions for reduced motion", () =>
    Effect.gen(function* () {
      const css = yield* readDeckCss;

      expect(css).toMatch(
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.workspace-card-deck__viewport\s*\{[^}]*transition:\s*none;/,
      );
      expect(css).toMatch(
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.workspace-card-deck\[data-deck-transition\][\s\S]*?animation:\s*none;/,
      );
    }),
  );
});
