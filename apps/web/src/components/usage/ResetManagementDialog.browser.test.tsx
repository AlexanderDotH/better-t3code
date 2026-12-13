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
  it("opens from the overflow menu with resets, limits, balance, and used resets", async () => {
    await using fixture = await setupFixture();
    const { openManager } = fixture;
    await openManager();
    const dialog = document.querySelector('[role="dialog"]')!;
    const text = dialog.textContent!;
    expect(text).toContain("Manage resets");
    expect(text).toContain("Good time to reset");
    expect(text).toContain("Available grant");
    expect(text).toContain("Expires in 19d 0h");
    expect(text).toContain("5% left");
    expect(text).toContain("42.5");
    expect(text).toContain("Previous reset");
    expect(consume).not.toHaveBeenCalled();
  });
  it("redeems the Claude reset the user picked and offers no button for a locked one", async () => {
    await using fixture = await setupFixture();
    const { report, openManager, button, environmentId } = fixture;
    const data = report();
    const claude = ProviderInstanceId.make("claudeAgent");
    await openManager({
      ...data,
      accounts: [
        {
          ...data.accounts[0]!,
          id: "claudeAgent",
          label: "Claude",
          driver: ProviderDriverKind.make("claudeAgent"),
          instanceId: claude,
          limits: {
            ...data.accounts[0]!.limits,
            resetCredits: {
              availableCount: 1,
              nextCreditId: "weekly",
              options: [
                {
                  creditId: "weekly",
                  label: "Weekly reset",
                  description: "Refills your weekly limit.",
                  availableCount: 1,
                },
              ],
              lockedOptions: [
                {
                  creditId: "fable",
                  label: "Fable reset",
                  description: "Refills your Fable allowance.",
                  availableCount: 1,
                },
              ],
            },
          },
        },
      ],
    });
    const rows = [...document.querySelectorAll('[role="dialog"] li')];
    expect(rows.map((row) => row.textContent)).toEqual([
      "Weekly resetUse",
      "Fable resetNot usable yet",
    ]);
    await act(async () => {
      await button("Use").click();
    });
    await act(async () => {
      await button("Use credit").click();
    });
    expect(consume).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { instanceId: claude, creditId: "weekly" },
    });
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
  it("keeps an account without resets to one line and no button", async () => {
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
    const text = document.querySelector('[role="dialog"]')!.textContent!;
    expect(text).toContain("No resets available");
    expect(text).not.toContain("Credit balance");
    expect(text).not.toContain("Used resets");
    expect(button("Use reset")).toBeUndefined();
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
