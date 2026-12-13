import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({ navigate: vi.fn(), openPullRequest: vi.fn() }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/entities", () => ({ useThreadShell: () => null }));
vi.mock("../../state/pull-request-observations", () => ({
  useReconciledThreadPullRequests: (_environment: unknown, refs: unknown) => refs,
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useRemoteEnvironmentRuntime: () => null,
}));
vi.mock("../../localization/useMobileInterfaceTranslator", async () => {
  const { createInterfaceTranslator } = await import("@t3tools/shared/interfaceLanguage");
  return {
    useMobileInterfaceTranslator: () =>
      createInterfaceTranslator({ language: "en", locale: "en-US" }),
  };
});
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => harness.openPullRequest,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: vi.fn() }));
vi.mock("../../components/ui/Toolbar", () => ({ Toolbar: () => null }));
vi.mock("../../components/ui/nativeHeaderMenu.ios", () => ({ createNativeHeaderMenu: () => null }));

import { useThreadGitMenuDefinition } from "./ThreadGitControls";

it("does not offer Git operations for a disabled workspace", () => {
  harness.navigate.mockReset();
  harness.openPullRequest.mockReset();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const openGit = vi.fn();
  const props = {
    environmentId: "environment",
    threadId: "thread",
    currentBranch: "main",
    gitStatus: null,
    gitOperationLabel: null,
    canOpenTerminal: true,
    canOperateTerminal: true,
    canOpenFiles: true,
    projectScripts: [],
    terminalSessions: [],
    onOpenTerminal: vi.fn(),
    onOpenNewTerminal: vi.fn(),
    onRunProjectScript: async () => {},
    onPull: async () => {},
    onRunAction: async () => null,
    onOpenGitInspector: openGit,
  };
  let menu: ReturnType<typeof useThreadGitMenuDefinition> = null;
  function Probe({ enabled }: { enabled: boolean }) {
    const controls = { ...props, gitEnabled: enabled };
    const currentMenu = useThreadGitMenuDefinition(controls);
    useLayoutEffect(() => {
      menu = currentMenu;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  act(() => root.render(<Probe enabled />));
  expect(menu).not.toBeNull();
  act(() => root.render(<Probe enabled={false} />));
  expect(menu).toBeNull();
  expect(openGit).not.toHaveBeenCalled();
  expect(harness.navigate).not.toHaveBeenCalled();
  act(() => root.render(<Probe enabled />));
  expect(menu).not.toBeNull();
});
