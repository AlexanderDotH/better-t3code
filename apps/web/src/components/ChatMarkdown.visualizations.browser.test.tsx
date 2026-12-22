import "../index.css";
import { EnvironmentId } from "@t3tools/contracts";
import { VISUALIZATION_CHANNEL } from "@t3tools/client-runtime/visualizations/model";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";

vi.mock("../hooks/useAgentUiEnabled", () => ({ useAgentUiEnabled: () => true }));

const feature = vi.hoisted(() => ({ enabled: false }));
vi.mock("../hooks/useVisualizationsEnabled", () => ({
  useVisualizationsEnabled: () => feature.enabled,
}));

import ChatMarkdown from "./ChatMarkdown";
import { AgentUiView } from "./agent-ui/AgentUiView";

it("keeps map locations local until consent and drops that consent for a different location", async () => {
  const urls: string[] = [];
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!.set!;
  using _images = vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
    this: HTMLImageElement,
    url: string,
  ) {
    if (url.startsWith("https://tile.openstreetmap.org/")) urls.push(url);
    else src.call(this, url);
  });
  const view = (lon: number, height?: number) => (
    <AgentUiView
      document={`root = Stack([Map([{lat: 0, lon: ${lon}}], "Map", false, null${height === undefined ? "" : `, ${height}`})])`}
      streaming={false}
    />
  );
  await using screen = await render(view(0));
  const load = screen.getByRole("button", { name: "Load streets" });
  const canvas = screen.getByRole("region", { name: "Map" }).last();
  await expect.element(load).toBeVisible();
  await expect.element(canvas).toHaveStyle({ height: "320px" });
  await screen.rerender(view(0, 560));
  await expect.element(canvas).toHaveStyle({ height: "560px" });
  expect(urls).toHaveLength(0);
  await load.click();
  await expect.element(screen.getByRole("button", { name: "Hide streets" })).toBeVisible();
  expect(urls.length).toBeGreaterThan(0);
  const before = urls.length;
  await screen.rerender(view(60, 0));
  await expect.element(load).toBeVisible();
  await expect.element(canvas).toHaveStyle({ height: "320px" });
  expect(urls).toHaveLength(before);

  const automatic = (allowStreetTiles: boolean) => (
    <AgentUiView
      document={'root = Map([{lat: 0, lon: 61}], "Map", false, null, 560, true)'}
      streaming={false}
      allowStreetTiles={allowStreetTiles}
    />
  );
  await screen.rerender(automatic(false));
  await expect.element(load).toBeVisible();
  expect(urls).toHaveLength(before);

  await screen.rerender(automatic(true));
  const hide = screen.getByRole("button", { name: "Hide streets" });
  await expect.element(hide).toBeVisible();
  expect(urls.length).toBeGreaterThan(before);
  await hide.click();
  await expect.element(load).toBeVisible();
});

it("stops the real preview bridge and releases its SVG when the feature switches off", async () => {
  feature.enabled = false;
  const channel = JSON.stringify(VISUALIZATION_CHANNEL);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Alpha to Beta</text></svg>';
  const frameHtml = `<script>
    const channel = ${channel};
    parent.postMessage({ channel, type: "ready" }, "*");
    addEventListener("message", ({ data }) => {
      if (data?.channel !== channel || data.type !== "render") return;
      parent.postMessage({
        channel,
        type: "result",
        requestId: data.requestId,
        svg: ${JSON.stringify(svg)}
      }, "*");
    });
  </script>`;
  const fetchOriginal = window.fetch.bind(window);
  const fetched = vi.fn();
  const fetchSpy = vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString(), document.baseURI);
    if (url.pathname !== "/visualizations/dot.html") return fetchOriginal(input, init);
    fetched();
    return Promise.resolve(new Response(frameHtml));
  });
  const createUrl = vi.spyOn(URL, "createObjectURL");
  const revokeUrl = vi.spyOn(URL, "revokeObjectURL");
  const received: MessageEvent[] = [];
  const receive = (event: MessageEvent) => {
    if (event.data?.channel === VISUALIZATION_CHANNEL && event.data.type === "result") {
      received.push(event);
    }
  };
  window.addEventListener("message", receive);

  const markdown = (isStreaming: boolean) => (
    <ChatMarkdown
      text={"```dot\ndigraph { Alpha -> Beta }\n```"}
      cwd="/tmp/project"
      environmentId={EnvironmentId.make("diagram-test")}
      isStreaming={isStreaming}
    />
  );

  try {
    await using screen = await render(markdown(false));
    const preview = () => screen.container.querySelector<HTMLImageElement>('img[src^="blob:"]');
    const renderer = () =>
      document.querySelector<HTMLIFrameElement>('iframe[title="Diagram renderer"]');
    expect(renderer()).toBeNull();
    expect(fetched).not.toHaveBeenCalled();

    feature.enabled = true;
    await screen.rerender(markdown(true));
    await expect.element(screen.getByRole("img")).toBeVisible();
    expect(preview()).not.toBeNull();
    const previewUrl = preview()!.src;
    expect(renderer()).not.toBeNull();
    expect(fetched).toHaveBeenCalledOnce();
    expect(received).toHaveLength(1);
    expect(createUrl).toHaveBeenCalledOnce();

    feature.enabled = false;
    await screen.rerender(markdown(false));
    expect(renderer()).toBeNull();
    expect(revokeUrl).toHaveBeenCalledWith(previewUrl);
    expect(preview()).toBeNull();
    await expect
      .element(page.elementLocator(screen.container.querySelector("[data-language=dot]")!))
      .toBeVisible();

    const result = received[0]!;
    await act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: result.source,
          data: { ...result.data, svg: "<svg/>" },
        }),
      );
    });
    expect(createUrl).toHaveBeenCalledOnce();
    expect(fetched).toHaveBeenCalledOnce();
  } finally {
    feature.enabled = false;
    window.removeEventListener("message", receive);
    fetchSpy.mockRestore();
    createUrl.mockRestore();
    revokeUrl.mockRestore();
  }
});

it("keeps a streaming app below the reply and preserves its preview while expanding", async () => {
  const start =
    "Here is your planner.\n\n```openui-app\nname: Weekly planner\ndescription: Track your tasks for the week\n---\nroot = Stack([heading, body, extra])";
  const view = (text: string, streaming = true) => (
    <ChatMarkdown
      text={text}
      cwd="/tmp/project"
      environmentId={EnvironmentId.make("app-test")}
      isStreaming={streaming}
      streamId="app-turn"
      messageId="app-message"
    />
  );
  const first = start + '\nheading = Heading("Monday")';
  const container = document.createElement("div");
  container.className = "macos-vibrancy bg-background";
  await using screen = await render(view(start), { container });
  const assertPreviewOnly = () => {
    expect(screen.container.querySelector("pre, .chat-markdown-codeblock")).toBeNull();
    expect(screen.container.textContent).not.toContain("root = Stack");
  };
  assertPreviewOnly();
  await screen.rerender(view(first));
  await expect.element(screen.getByText("Monday", { exact: true })).toBeInTheDocument();
  const attachment = screen.container.querySelector("[data-agent-app-attachment]");
  expect(attachment).not.toBeNull();
  assertPreviewOnly();
  const second = first + '\nbody = Textarea("notes", "Notes", "What matters?")';
  await screen.rerender(view(second));
  await expect.element(screen.getByText("Notes", { exact: true })).toBeInTheDocument();
  await screen.getByRole("button", { name: "Expand" }).click();
  await expect.element(page.getByRole("button", { name: "Close" })).toBeVisible();
  const overlay = container.querySelector("[data-agent-ui-overlay]:popover-open");
  expect(overlay).not.toBeNull();
  expect(getComputedStyle(overlay!).backgroundColor).toBe(
    getComputedStyle(container).backgroundColor,
  );
  const finished = second + '\nextra = Text("Review on Friday")\n```\n\nSave this for next week.';
  await screen.rerender(view(finished, false));
  await expect.element(page.getByText("Review on Friday")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  expect(screen.container.querySelector("[data-agent-app-attachment]")).toBe(attachment);
  expect(screen.container.textContent!.indexOf("Save this for next week.")).toBeLessThan(
    screen.container.textContent!.indexOf("Weekly planner"),
  );
  assertPreviewOnly();
  await screen.rerender(view("```openui-app\nname: Broken\n---\nroot = Stack(\n```", false));
  assertPreviewOnly();
});

it("explains why a chat card cannot load archive data when expanded", async () => {
  const text = [
    "```openui-app",
    "name: Example chat archive",
    "permissions: archive",
    "---",
    'overview = Query("archive", {view: "overview"}, {view: "loading"})',
    'root = Stack([Text(overview.view == "error" ? overview.message : "Loading archive")])',
    "```",
  ].join("\n");
  const root = document.documentElement;
  const wasDark = root.classList.contains("dark");
  root.classList.add("dark");
  try {
    await using screen = await render(
      <div data-chat-presentation="better-t3" className="macos-vibrancy bg-background">
        <div className="better-chat-bubble" data-presentation-bubble="assistant">
          <ChatMarkdown
            text={text}
            cwd="/tmp/project"
            environmentId={EnvironmentId.make("archive-test")}
          />
        </div>
      </div>,
    );
    await screen.getByRole("button", { name: "Expand" }).click();
    await expect
      .element(page.getByText("Save and open this app to access its archive."))
      .toBeVisible();
    await expect.element(page.getByText("Loading archive")).not.toBeInTheDocument();
    const overlay = screen.container.querySelector("[data-agent-ui-overlay]:popover-open");
    expect(overlay).not.toBeNull();
    expect(getComputedStyle(overlay!, "::backdrop").backgroundColor).toBe("color(srgb 0 0 0)");
    expect(getComputedStyle(overlay!).backgroundColor).toBe(
      getComputedStyle(screen.container.firstElementChild!).backgroundColor,
    );
  } finally {
    root.classList.toggle("dark", wasDark);
  }
});
