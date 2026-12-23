export const BETTER_T3_RIGHT_PANEL_KINDS = ["agents", "knowledge-graph", "vault"] as const;

export type BetterT3RightPanelKind = (typeof BETTER_T3_RIGHT_PANEL_KINDS)[number];

export type BetterT3RightPanelSurface =
  | { id: "agents"; kind: "agents" }
  | { id: "knowledge-graph"; kind: "knowledge-graph" }
  /** The environment's 1Password items. What is open in it is never stored here. */
  | { id: "vault"; kind: "vault" };

export function isBetterT3RightPanelKind(kind: unknown): kind is BetterT3RightPanelKind {
  return (BETTER_T3_RIGHT_PANEL_KINDS as ReadonlyArray<unknown>).includes(kind);
}

export function betterT3SingletonSurface(kind: BetterT3RightPanelKind): BetterT3RightPanelSurface {
  switch (kind) {
    case "agents":
      return { id: "agents", kind };
    case "knowledge-graph":
      return { id: "knowledge-graph", kind };
    case "vault":
      return { id: "vault", kind };
  }
}
