import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  GuestShareId,
  guestSessionCookieName,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

import { GuestShareAccessError, GuestShareService } from "../guest/GuestShareService.ts";
import * as GuestHttp from "../guest/http.ts";

it.effect("refuses a read-only guest before parsing a message or its attachments", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const shareId = GuestShareId.make("read-only");
      const app = GuestHttp.layer.pipe(
        Layer.provideMerge(
          Layer.mock(GuestShareService)({
            check: (session, action) =>
              session === "visitor" && action === "submit"
                ? Effect.fail(new GuestShareAccessError({ reason: "read_only" }))
                : Effect.void,
          }),
        ),
        Layer.provideMerge(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer, NodeCrypto.layerDigest),
        ),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const response = yield* Effect.promise(() =>
        handler(
          new Request(
            `http://localhost${GUEST_ROUTE_PREFIX}/messages?${GUEST_SHARE_PARAM}=${shareId}`,
            {
              method: "POST",
              headers: { cookie: `${guestSessionCookieName(shareId)}=visitor` },
              body: "invalid",
            },
          ),
        ),
      );
      assert.strictEqual(response.status, 403);
      assert.include(yield* Effect.promise(() => response.text()), "read_only");
    }),
  ),
);
