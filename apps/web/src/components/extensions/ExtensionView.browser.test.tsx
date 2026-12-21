import type { ExtensionPackage } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ExtensionView } from "./ExtensionView";

it("accepts only declared actions from the mounted package frame and disconnects on navigation", async () => {
  const pkg: ExtensionPackage = {
    name: "example",
    version: "1.0.0",
    description: "",
    source: "local",
    publisher: "Example",
    digest: "123",
    history: [],
    manifest: {
      apiVersion: 1,
      entry: "index.js",
      title: "Example",
      permissions: [],
      contributes: ["views"],
      actions: [{ id: "inspect", title: "Inspect", kind: "read" }],
    },
  };
  const invoke = vi.fn(async () => ({ result: true }));
  const view = `<script>
   let sent=false;
   addEventListener("message",event=>{
     if(event.data==="leave"){location.href="about:blank";return;}
     if(!sent&&event.data?.type==="better-t3-result" && event.data.result===true){sent=true;parent.postMessage({type:"better-t3-action",action:"inspect",args:{reply:true}},"*");}
   });
   parent.postMessage({type:"better-t3-action",action:"approve"},"*");
   parent.postMessage({type:"better-t3-action",action:"inspect",args:{first:true}},"*");
  </script>`;
  await using screen = await render(
    <ExtensionView pkg={pkg} view={view} invoke={invoke} decision={null} />,
  );
  const frame = screen.getByTitle("Example").element() as HTMLIFrameElement;
  expect(frame.sandbox.contains("allow-same-origin")).toBe(false);
  window.dispatchEvent(
    new MessageEvent("message", {
      source: window,
      origin: "null",
      data: { type: "better-t3-action", action: "inspect" },
    }),
  );
  await vi.waitFor(() =>
    expect(invoke.mock.calls).toEqual([
      [pkg.manifest.actions[0], { first: true }],
      [pkg.manifest.actions[0], { reply: true }],
    ]),
  );
  frame.contentWindow!.postMessage("leave", "*");
  await expect.element(screen.getByRole("button", { name: "Reload" })).toBeVisible();
  expect(frame.isConnected).toBe(false);
});
