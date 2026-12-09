import "~/index.css";

import { createElement } from "react";
import { render } from "../../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";

const stageArtworkState = vi.hoisted(() => ({
  mode: "none" as "artwork" | "none",
  variant: null as "nightly" | "dev" | null,
}));

vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentIdentificationMode: () => stageArtworkState.mode,
  useClientSettings: () => false,
}));
vi.mock("../SidebarStageBackdrop", () => ({
  StageBackdropButtonArt: ({ variant }: { variant: string }) => `stage-${variant}`,
  useSidebarStageBackdropVariant: (mode: string) =>
    mode === "artwork" ? stageArtworkState.variant : null,
}));

import { ComposerPrimaryActions } from "./ComposerPrimaryActions";

function renderPendingActions(isRunning: boolean) {
  return render(
    createElement(ComposerPrimaryActions, {
      compact: true,
      pendingAction: {
        questionIndex: 0,
        isLastQuestion: true,
        canAdvance: true,
        isResponding: false,
        isComplete: true,
      },
      canOperateThread: true,
      canInterrupt: isRunning,
      isRunning,
      showPlanFollowUpPrompt: false,
      promptHasText: false,
      isSendBusy: false,
      sendDisabledReason: null,
      isConnecting: false,
      isEnvironmentUnavailable: false,
      isPreparingWorktree: false,
      hasSendableContent: false,
      onPreviousPendingQuestion: () => {},
      onInterrupt: () => {},
      onImplementPlanInNewThread: () => {},
    }),
  );
}

function renderRunningActions(hasSendableContent: boolean) {
  return render(
    createElement(ComposerPrimaryActions, {
      compact: true,
      pendingAction: null,
      canOperateThread: true,
      canInterrupt: true,
      followUpBehavior: "queue",
      isRunning: true,
      showPlanFollowUpPrompt: false,
      promptHasText: hasSendableContent,
      isSendBusy: false,
      sendDisabledReason: null,
      isConnecting: false,
      isEnvironmentUnavailable: false,
      isPreparingWorktree: false,
      hasSendableContent,
      onPreviousPendingQuestion: () => {},
      onInterrupt: () => {},
      onImplementPlanInNewThread: () => {},
    }),
  );
}

function renderSendButton(sendDisabledReason: string | null = null) {
  return render(
    createElement(ComposerPrimaryActions, {
      compact: true,
      pendingAction: null,
      canOperateThread: true,
      canInterrupt: false,
      isRunning: false,
      showPlanFollowUpPrompt: false,
      promptHasText: true,
      isSendBusy: false,
      sendDisabledReason,
      isConnecting: false,
      isEnvironmentUnavailable: false,
      isPreparingWorktree: false,
      hasSendableContent: true,
      onPreviousPendingQuestion: () => {},
      onInterrupt: () => {},
      onImplementPlanInNewThread: () => {},
    }),
  );
}

function stageArtwork(mode: "none" | "artwork", variant: "nightly" | "dev" | null) {
  const previous = { ...stageArtworkState };
  Object.assign(stageArtworkState, { mode, variant });
  return {
    [Symbol.dispose]() {
      Object.assign(stageArtworkState, previous);
    },
  };
}

describe("ComposerPrimaryActions", () => {
  it("disables and labels the send button while feedback is uploading", async () => {
    await using screen = await renderSendButton("Sending feedback");
    await expect.element(screen.getByRole("button", { name: "Sending feedback" })).toBeDisabled();
  });

  it("offers Stop generation while a running turn is waiting for user input", async () => {
    await using screen = await renderPendingActions(true);
    await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
  });

  it("does not offer Stop generation for a pending request without a running turn", async () => {
    await using screen = await renderPendingActions(false);
    await expect
      .element(screen.getByRole("button", { name: "Stop generation" }))
      .not.toBeInTheDocument();
  });

  it("renders stage artwork inside the send button when artwork identification is active", async () => {
    using _artwork = stageArtwork("artwork", "nightly");

    await using screen = await renderSendButton();
    expect(screen.container.innerHTML).toContain("stage-nightly");
  });

  it("hides stage artwork when artwork identification is inactive", async () => {
    using _artwork = stageArtwork("none", "nightly");

    await using screen = await renderSendButton();
    expect(screen.container.innerHTML).not.toContain("stage-nightly");
  });

  it("renders a queue action alongside stop while running with a sendable draft", async () => {
    await using screen = await renderRunningActions(true);
    await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Queue message" }))
      .toHaveAttribute("type", "submit");
  });

  it("keeps stop as the only action while running with an empty composer", async () => {
    await using screen = await renderRunningActions(false);
    await expect.element(screen.getByRole("button", { name: "Stop generation" })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Queue message" }))
      .not.toBeInTheDocument();
  });
});
