import { act, Component, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = Record<string, unknown> & { readonly children?: ReactNode };

vi.mock("react-native", () => {
  const tag =
    (name: string) =>
    ({ children, onPress, disabled, accessibilityLabel }: Props) =>
      createElement(
        name,
        {
          "aria-label": accessibilityLabel as string | undefined,
          disabled: disabled as boolean | undefined,
          onClick: onPress as (() => void) | undefined,
        },
        children,
      );
  return {
    View: tag("div"),
    ActivityIndicator: tag("span"),
    ScrollView: tag("div"),
    Pressable: tag("button"),
    Image: tag("img"),
    TextInput: ({ value, onChangeText, accessibilityLabel }: Props) =>
      createElement("input", {
        "aria-label": accessibilityLabel as string,
        value: value as string,
        onChange: (event: { target: { value: string } }) =>
          (onChangeText as (value: string) => void)(event.target.value),
      }),
    Platform: { OS: "android" },
  };
});
vi.mock("react-native-svg", () => ({
  default: "svg",
  Circle: "circle",
  Polyline: "polyline",
}));
const navigation = vi.hoisted(() => ({ dispatch: vi.fn(), goBack: vi.fn() }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => navigation,
  useIsFocused: () => true,
  StackActions: { push: (name: string, params: unknown) => ({ type: "PUSH", name, params }) },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ title }: Props) => createElement("header", {}, title as string),
}));
vi.mock("../agent-apps/OpenSavedAppButton", () => ({ OpenSavedAppButton: () => null }));
vi.mock("react-native-reanimated", () => {
  const preset = {
    duration: () => preset,
    withInitialValues: () => preset,
    reduceMotion: () => preset,
  };
  return {
    default: {
      View: ({ children }: Props) => createElement("div", { "data-build-up": "" }, children),
    },
    Keyframe: class {
      duration() {
        return preset;
      }
    },
    ReduceMotion: { System: "system" },
    useReducedMotion: () => false,
  };
});
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => createElement("span", {}, children),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: Props) =>
    createElement(
      "button",
      { onClick: onPress as () => void, disabled: disabled as boolean },
      label as string,
    ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: Props) => createElement("div", {}, children),
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/RenderErrorBoundary", () => ({
  RenderErrorBoundary: class extends Component<Props, { failed: boolean }> {
    override state = { failed: false };
    static getDerivedStateFromError = () => ({ failed: true });
    override render() {
      return this.state.failed ? "render failed" : this.props.children;
    }
  },
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: vi.fn() }));
vi.mock("../../native/CodeBlockFrame", () => ({
  CodeBlockFrame: ({ children, actions }: Props) =>
    createElement("section", {}, actions as ReactNode, children),
  CodeBlockHeaderButton: ({ label, onPress }: Props) =>
    createElement("button", { onClick: onPress as () => void }, label as string),
}));
vi.mock("../../native/EnrichedMarkdownText", () => ({ MobileEnrichedMarkdownText: () => null }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../agent-apps/AgentAppSaveBar", () => ({
  AgentAppSaveBar: () => createElement("aside", {}, "save bar"),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ chatPresentation: { mode: "classic" } }),
}));

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AgentUiChatBlock } from "./AgentUiChatBlock";
import { AgentUiFullscreenScreen } from "./AgentUiFullscreenScreen";
import { AgentUiChatHostContext } from "./context";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";

const DOCUMENT = [
  "root = Stack([title, form])",
  'title = Heading("Plan a trip")',
  'form = Form("trip", [city], [send])',
  'city = Input("city", "City")',
  'send = Button("Book", @ToAssistant("Book the trip"))',
].join("\n");
const lines = DOCUMENT.split("\n");
const textStyle = { fontSize: 14 } as NativeMarkdownTextStyle;
const send = vi.fn(() => Promise.resolve());

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  send.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(input: {
  readonly code: string;
  readonly streaming: boolean;
  readonly blockKey: string;
  readonly language?: string;
}) {
  act(() =>
    root.render(
      <AgentUiChatHostContext
        value={{
          send,
          disabledReason: null,
          environmentId: "env" as EnvironmentId,
          threadId: "thread" as ThreadId,
        }}
      >
        <AgentUiChatBlock
          code={input.code}
          language={input.language ?? "openui"}
          streaming={input.streaming}
          blockKey={input.blockKey}
          messageId="message"
          textStyle={textStyle}
        />
      </AgentUiChatHostContext>,
    ),
  );
}

const buildUps = () => host.querySelectorAll("[data-build-up]").length;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((element) => element.textContent === label);

it("builds the UI up while it streams, animating each element once", () => {
  render({ code: lines.slice(0, 2).join("\n"), streaming: true, blockKey: "stream" });
  expect(host.textContent).toContain("Plan a trip");
  expect(host.querySelector("input")).toBeNull();
  const afterTitle = buildUps();
  expect(afterTitle).toBeGreaterThan(0);

  render({ code: lines.slice(0, 4).join("\n"), streaming: true, blockKey: "stream" });
  expect(host.querySelector("input")?.getAttribute("aria-label")).toBe("City");
  const afterForm = buildUps();
  expect(afterForm).toBeGreaterThan(afterTitle);
  expect(button("Book")).toBeUndefined();

  render({ code: lines.slice(0, 4).join("\n"), streaming: true, blockKey: "stream" });
  expect(buildUps()).toBe(afterForm);

  render({ code: DOCUMENT, streaming: false, blockKey: "stream" });
  expect(button("Book")?.disabled).toBe(false);
  expect(host.textContent).toContain("Plan a trip");

  // The row recycles: everything already shown appears without animating again.
  act(() => root.render(null));
  render({ code: DOCUMENT, streaming: true, blockKey: "stream" });
  expect(buildUps()).toBe(0);
});

it("never animates a block from history and sends @ToAssistant with the form values", () => {
  render({ code: DOCUMENT, streaming: false, blockKey: "history" });
  expect(buildUps()).toBe(0);
  const input = host.querySelector("input")!;
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(input, "Lisbon");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => button("Book")!.click());
  expect(send).toHaveBeenCalledWith('Book the trip\n\n{"city":"Lisbon"}');
});

it("shows the source with a notice when the document cannot render", () => {
  render({ code: "this is not openui", streaming: false, blockKey: "broken" });
  expect(host.textContent).toContain("This UI could not be shown.");
  expect(host.textContent).toContain("this is not openui");
  expect(button("Show source")).toBeUndefined();
});

it("expands a live app without source code and offers to save it once finished", () => {
  render({
    code: `name: Trip\nhosts: api.example.com\n---\n${lines.slice(0, 2).join("\n")}`,
    language: "openui-app",
    streaming: true,
    blockKey: "app",
  });
  expect(host.textContent).toContain("Plan a trip");
  expect(host.textContent).not.toContain("hosts:");
  expect(button("Show source")).toBeUndefined();
  expect(host.textContent).not.toContain("save bar");
  act(() => button("Expand")!.click());
  expect(button("Show less")).toBeDefined();
  act(() => button("Show less")!.click());
  render({
    code: `name: Trip\nhosts: api.example.com\n---\n${DOCUMENT}`,
    language: "openui-app",
    streaming: false,
    blockKey: "app",
  });
  expect(host.textContent).toContain("save bar");
  expect(button("Show source")).toBeUndefined();
  expect(button("Copy code")).toBeUndefined();
  act(() => button("Show full screen")!.click());
  expect(navigation.dispatch).toHaveBeenCalledWith({
    type: "PUSH",
    name: "AgentUiFullscreen",
    params: { blockKey: "app" },
  });
});

it("opens a finished block full screen with the values typed in the reply", async () => {
  render({ code: DOCUMENT, streaming: true, blockKey: "expand" });
  expect(button("Show full screen")).toBeUndefined();
  render({ code: DOCUMENT, streaming: false, blockKey: "expand" });
  const input = host.querySelector("input")!;
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(input, "Porto");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => button("Show full screen")!.click());
  expect(navigation.dispatch).toHaveBeenCalledWith({
    type: "PUSH",
    name: "AgentUiFullscreen",
    params: { blockKey: "expand" },
  });

  act(() => root.render(null));
  await act(async () => {
    root.render(
      createElement(AgentUiFullscreenScreen, {
        route: { params: { blockKey: "expand" } },
      } as never),
    );
  });
  expect(host.querySelector("input")?.value).toBe("Porto");
  act(() => button("Book")!.click());
  expect(send).toHaveBeenCalledWith('Book the trip\n\n{"city":"Porto"}');
  expect(navigation.goBack).toHaveBeenCalled();
});
