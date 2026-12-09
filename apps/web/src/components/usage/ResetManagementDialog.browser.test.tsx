import { act, render as renderTest, type Screen } from "../../../test/render";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";
import { usageLimitsBannerItem } from "../chat/ComposerUsageLimits";
import { ComposerBannerStack } from "../chat/ComposerBannerStack";
const consume = vi.hoisted(() => vi.fn());
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => new Map(),
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    presentationsWithProvidersAtom: "presentations",
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    consumeResetCredit: "consume",
  },
}));
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => consume,
}));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select?: (settings: object) => unknown) => {
    const settings = {
      usagePacingEnabled: false,
    };
    return select ? select(settings) : settings;
  },
  usePrimarySettings: (select?: (settings: object) => unknown) => {
    const settings = {
      timestampFormat: "locale",
    };
    return select ? select(settings) : settings;
  },
}));
describe("reset management", () => {
  it("opens from the overflow menu and shows credits between the gauge and reset list", async () => {
    await using fixture = await setupFixture();
    const { openManager } = fixture;
    await openManager();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Manage resets");
    expect(dialog.textContent).toContain("42.5");
    expect(dialog.querySelector('[role="meter"]')?.getAttribute("aria-valuenow")).toBe("90");
    const text = dialog.textContent!;
    expect(text.indexOf("Good time to reset")).toBeLessThan(text.indexOf("ChatGPT credits"));
    expect(text.indexOf("ChatGPT credits")).toBeLessThan(text.indexOf("Available resets"));
    expect(dialog.querySelector('[role="separator"],[data-slot="separator"]')).not.toBeNull();
    expect(text).toContain("Available grant");
    expect(text).toContain("Current usage limits");
    expect(text).toContain("95% used");
    expect(text).toContain("Reset usage history");
    expect(text).toContain("Previous reset");
    expect(consume).not.toHaveBeenCalled();
  });
  it("requires the existing confirmation before consuming a reset", async () => {
    await using fixture = await setupFixture();
    const { openManager, button, environmentId, instanceId } = fixture;
    await openManager();
    await act(async () => {
      await button("Use reset").click();
    });
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      "Use a reset credit?",
    );
    expect(consume).not.toHaveBeenCalled();
    await act(async () => {
      await button("Use credit").click();
    });
    expect(consume).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: {
        instanceId,
      },
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
  it("keeps cancellation and failed redemption in the management dialog", async () => {
    await using fixture = await setupFixture();
    const { openManager, button } = fixture;
    await openManager();
    await act(async () => {
      await button("Use reset").click();
    });
    await act(async () => {
      await button("Cancel").click();
    });
    expect(consume).not.toHaveBeenCalled();
    consume.mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new Error("Account disconnected")),
    });
    await act(async () => {
      await button("Use reset").click();
    });
    await act(async () => {
      await button("Use credit").click();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Account disconnected",
    );
    expect(button("Use reset").disabled).toBe(false);
  });
  it("shows missing balances and history honestly, and disables redemption with no resets", async () => {
    await using fixture = await setupFixture();
    const { report, openManager, button } = fixture;
    const data = report();
    const account = data.accounts[0]!;
    await openManager({
      ...data,
      accounts: [
        {
          ...account,
          limits: {
            ...account.limits,
            accountCredits: undefined,
            resetCredits: {
              availableCount: 0,
            },
          },
        },
      ],
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Not reported");
    expect(dialog.textContent).toContain("No past redemptions were included");
    expect(dialog.querySelector('[role="meter"]')?.hasAttribute("aria-valuenow")).toBe(false);
    expect(button("Use reset").disabled).toBe(true);
    expect(consume).not.toHaveBeenCalled();
  });
});
async function setupFixture() {
  const fixtureResources = new AsyncDisposableStack();
  const environmentId = EnvironmentId.make("environment");
  const instanceId = ProviderInstanceId.make("codex");
  const now = "2026-10-13T10:00:00.000Z";
  function report(): UsageLimitsReport {
    return {
      createdAt: now,
      notices: [],
      accounts: [
        {
          id: "codex",
          label: "Codex",
          driver: ProviderDriverKind.make("codex"),
          instanceId,
          limits: {
            checkedAt: now,
            accountCredits: {
              hasCredits: true,
              unlimited: false,
              balance: "42.50",
            },
            windows: [
              {
                id: "primary",
                kind: "session",
                label: "Session",
                usedPercent: 95,
                resetsAt: "2026-10-13T14:00:00.000Z",
              },
            ],
            resetCredits: {
              availableCount: 1,
              nextExpiresAt: "2026-11-01T10:00:00.000Z",
              credits: [
                {
                  id: "available",
                  status: "available",
                  resetType: "codexRateLimits",
                  title: "Available grant",
                  grantedAt: now,
                  expiresAt: "2026-11-01T10:00:00.000Z",
                },
                {
                  id: "used",
                  status: "redeemed",
                  resetType: "codexRateLimits",
                  title: "Previous reset",
                  redeemedAt: "2026-10-12T10:00:00.000Z",
                },
              ],
            },
          },
        },
      ],
    };
  }
  let screen: Screen;
  let container: HTMLDivElement;
  const button = (text: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (element) => element.textContent?.trim() === text,
    )!;
  async function openManager(data = report()) {
    await act(async () => {
      await screen.rerender(
        <ComposerBannerStack
          items={[usageLimitsBannerItem("usage-test", data, environmentId, () => {})]}
        />,
      );
    });
    const trigger = document.querySelector<HTMLButtonElement>(
      '[aria-label="Usage limit options"]',
    )!;
    const dismiss = document.querySelector('[aria-label="Dismiss usage limits"]')!;
    expect(
      trigger.compareDocumentPosition(dismiss) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(button("Use reset")).toBeUndefined();
    await act(async () => {
      await trigger.click();
    });
    const action = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(action.textContent).toContain("Manage resets");
    await act(async () => {
      await action.click();
    });
  }
  fixtureResources.defer(async () => {
    await act(async () => {
      await screen.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, "getAnimations");
  });
  try {
    Object.assign(globalThis, {
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(now));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [],
    });
    consume.mockReset().mockResolvedValue({
      _tag: "Success",
      value: {
        outcome: "reset",
      },
    });
    container = document.createElement("div");
    document.body.append(container);
    screen = fixtureResources.use(
      await renderTest(null, {
        container: container,
        /* The fixture exercises local state without router navigation.*/ router: false,
      }),
    );
    return {
      environmentId,
      instanceId,
      now,
      report,
      get screen() {
        return screen;
      },
      set screen(value: Screen) {
        screen = value;
      },
      get container() {
        return container;
      },
      set container(value: HTMLDivElement) {
        container = value;
      },
      button,
      openManager,
      async [Symbol.asyncDispose]() {
        await fixtureResources.disposeAsync();
      },
    };
  } catch (error) {
    await fixtureResources.disposeAsync();
    throw error;
  }
}
