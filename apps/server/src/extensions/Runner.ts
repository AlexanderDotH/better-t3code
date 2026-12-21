// @effect-diagnostics nodeBuiltinImport:off -- This bootstrap runs outside the server in a dedicated Node process.
import * as NodeNet from "node:net";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import type {
  ExtensionHandler,
  ExtensionProgress,
  ExtensionRequest,
} from "@better-t3/extension-sdk";

/** Loaded directly from source in development and through the CLI bootstrap in packaged builds. */
export async function runExtensionHost(entry: string) {
  // Keep the reply channel separate from arbitrary output written by a package or its CLI.
  const channel = new NodeNet.Socket({ fd: 3, readable: false, writable: true });
  channel.on("error", () => process.exit(1));
  const input = NodeReadline.createInterface({ input: process.stdin });
  input.once("close", () => process.exit(0));
  const handler: Promise<ExtensionHandler> = import(NodeURL.pathToFileURL(entry).href).then(
    (module) => {
      if (typeof module.default !== "function") throw new Error("Missing extension entry function");
      return module.default;
    },
  );
  const dispatch = async (id: number, request: ExtensionRequest) => {
    let active = true;
    let remaining = 1_000;
    const progress = (update: string | ExtensionProgress) => {
      if (!active || remaining-- <= 0 || !update || channel.writableNeedDrain) return;
      const frame =
        typeof update === "string"
          ? { progress: update.slice(0, 2048) }
          : {
              status: {
                title: update.title,
                steps: update.steps,
                detail: update.detail,
                html: update.html,
              },
            };
      channel.write(JSON.stringify({ id, ...frame }) + "\n");
    };
    try {
      const response = await (await handler)(request, progress);
      channel.write(JSON.stringify({ id, response }) + "\n");
    } catch {
      // The exception may contain a command, credentials, or raw provider output.
      channel.write(JSON.stringify({ id, failed: true }) + "\n");
    } finally {
      active = false;
    }
  };
  input.on("line", (line) => {
    const { id, request } = JSON.parse(line) as { id: number; request: ExtensionRequest };
    void dispatch(id, request);
  });
  await handler;
}
