import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { EventId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { ASSET_ROUTE_PREFIX, issueAssetUrl, resolveAsset } from "../assets/AssetAccess.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as NativeAppIconResolver from "../assets/NativeAppIconResolver.ts";
import * as ViewedImageSnapshots from "../assets/ViewedImageSnapshots.ts";
import * as WorkspacePreviewRevisions from "../assets/WorkspacePreviewRevisions.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { isHtmlDocumentAssetUrl } from "./previewDocumentAccess.ts";

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-chat-assets-test-",
});

const layerTest = Layer.mergeAll(
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
  Layer.mock(Orchestrator.OrchestratorV2)({}),
  layerConfig,
  WorkspacePaths.layer,
  ProjectFaviconResolver.layer.pipe(
    Layer.provide(WorkspacePaths.layer),
    Layer.provide(T3ProjectFileLoader.layer),
  ),
  NativeAppIconResolver.layer.pipe(Layer.provide(layerConfig)),
  AssetSigner.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
  ),
  WorkspacePreviewRevisions.layer,
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const screenshotPng = new Uint8Array(24);
screenshotPng.set([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
]);
new DataView(screenshotPng.buffer).setUint32(16, 390);
new DataView(screenshotPng.buffer).setUint32(20, 844);

describe("chat assets", () => {
  it.effect("keeps a viewed screenshot that disappears before the first preview request", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const filePath = path.join(root, "mid.png");
      yield* fs.writeFile(filePath, screenshotPng);
      const threadId = ThreadId.make("thread-1");
      const viewedAt = DateTime.makeUnsafe("2026-10-05T00:00:01.000Z");
      const drained = yield* Deferred.make<void>();
      const event = {
        id: EventId.make("image-view"),
        threadId,
        occurredAt: viewedAt,
        type: "turn-item.updated" as const,
        payload: {
          id: TurnItemId.make("tool-screenshot"),
          type: "dynamic_tool" as const,
          threadId,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed" as const,
          title: null,
          toolName: "view_image",
          input: { path: filePath },
          output: null,
          viewedImagePath: filePath,
          startedAt: DateTime.makeUnsafe("2026-10-05T00:00:00.000Z"),
          completedAt: viewedAt,
          updatedAt: viewedAt,
        },
      };
      yield* Layer.build(
        ViewedImageSnapshots.layer.pipe(
          Layer.provide(
            Layer.mock(Orchestrator.OrchestratorV2)({
              streamDomainEvents: Stream.make(event).pipe(
                Stream.ensuring(Deferred.succeed(drained, undefined)),
              ),
            }),
          ),
          Layer.provide(Layer.mock(ProjectStore.ProjectStoreV2)({})),
        ),
      );
      yield* Deferred.await(drained);
      yield* fs.remove(filePath);
      const resource = { _tag: "media-file" as const, threadId, path: filePath };
      const issued = yield* issueAssetUrl({ resource });
      const [token, name] = issued.relativeUrl.slice(ASSET_ROUTE_PREFIX.length + 1).split("/");
      const asset = yield* resolveAsset(token!, name!);
      if (asset?.kind !== "file") throw new Error("Missing screenshot");
      expect(Buffer.from(yield* fs.readFile(asset.path))).toEqual(Buffer.from(screenshotPng));
      expect(
        (yield* Effect.flip(
          issueAssetUrl({ resource: { ...resource, threadId: ThreadId.make("other-thread") } }),
        ))._tag,
      ).toBe("AssetWorkspaceAssetNotFoundError");
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("keeps showing chat media after its original file is deleted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "t3-media-volatile-" });
      const filePath = path.join(tmp, "screenshot.png");
      const archivePath = path.join(tmp, "build.zip");
      yield* fs.writeFile(filePath, screenshotPng);
      yield* fs.writeFileString(archivePath, "zip");
      const input = {
        resource: {
          _tag: "media-file" as const,
          threadId: ThreadId.make("thread-1"),
          path: filePath,
        },
      };
      const download = {
        resource: {
          _tag: "media-file" as const,
          threadId: ThreadId.make("thread-1"),
          path: archivePath,
          disposition: "attachment" as const,
        },
      };
      yield* issueAssetUrl(input);
      yield* issueAssetUrl(download);

      // A reboot clears temporary folders that agents commonly save screenshots to.
      yield* fs.remove(filePath);
      yield* fs.remove(archivePath);
      const restored = yield* issueAssetUrl(input);
      const suffix = restored.relativeUrl.slice(`${ASSET_ROUTE_PREFIX}/`.length);
      const separator = suffix.indexOf("/");
      const asset = yield* resolveAsset(suffix.slice(0, separator), suffix.slice(separator + 1));
      expect(asset).toMatchObject({ kind: "file", mimeType: "image/png" });
      expect(Buffer.from(yield* fs.readFile(asset?.kind === "file" ? asset.path : ""))).toEqual(
        Buffer.from(screenshotPng),
      );
      expect(restored.imageDimensions).toEqual({ width: 390, height: 844 });

      const otherThread = yield* Effect.flip(
        issueAssetUrl({ resource: { ...input.resource, threadId: ThreadId.make("thread-2") } }),
      );
      expect(otherThread._tag).toBe("AssetWorkspaceAssetNotFoundError");
      expect((yield* Effect.flip(issueAssetUrl(download)))._tag).toBe(
        "AssetWorkspaceAssetNotFoundError",
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("takes only the opened page of a signed URL for an HTML document", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-html-document-" });
      const htmlPath = path.join(root, "report.html");
      yield* fs.writeFileString(htmlPath, "<h1>Report</h1>");
      const { relativeUrl } = yield* issueAssetUrl({
        resource: {
          _tag: "workspace-file",
          threadId: ThreadId.make("thread-1"),
          path: htmlPath,
        },
        workspaceRoot: root,
      });
      const token = relativeUrl.slice(ASSET_ROUTE_PREFIX.length + 1).split("/")[0]!;
      const documentUrl = new URL(relativeUrl, "https://environment.example");
      expect(yield* isHtmlDocumentAssetUrl(documentUrl.href)).toBe(true);
      expect(
        yield* isHtmlDocumentAssetUrl(documentUrl.href.replace("report.html", "other.html")),
      ).toBe(false);
      expect(
        yield* isHtmlDocumentAssetUrl(documentUrl.href.replace(token, `${token}invalid`)),
      ).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );
});
