import { EnvironmentId } from "@t3tools/contracts";
import { VISUALIZATION_CHANNEL } from "@t3tools/client-runtime/visualizations/model";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";

const feature = vi.hoisted(() => ({ enabled: false }));
vi.mock("../hooks/useVisualizationsEnabled", () => ({
  useVisualizationsEnabled: () => feature.enabled,
}));

import ChatMarkdown from "./ChatMarkdown";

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
