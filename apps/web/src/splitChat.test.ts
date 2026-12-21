import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useSplitStore } from "./splitChat";

const local = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("same"));
const remote = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("same"));
const other = scopeThreadRef(local.environmentId, ThreadId.make("other"));

beforeEach(() => {
  useSplitStore.setState({ groups: [] });
});

describe("split chat groups", () => {
  it("allows overlapping pairs, reuses a reversed pair and restores the chosen order, focus and size", async () => {
    const { create, activate, resize } = useSplitStore.getState();
    const first = create(local, remote, "right");
    const second = create(local, other, "left");
    resize(first.id, 0.62);
    const reversed = create(local, remote, "left");
    expect(reversed).toEqual({
      ...first,
      left: remote,
      right: local,
      activeSide: "left",
      splitRatio: 0.62,
    });
    activate(first.id, "right");
    const { storage, name } = useSplitStore.persist.getOptions();
    const persisted = await storage!.getItem(name!);
    useSplitStore.setState({ groups: [] });
    await storage!.setItem(name!, persisted!);
    await useSplitStore.persist.rehydrate();
    expect(useSplitStore.getState().groups).toEqual([{ ...reversed, activeSide: "right" }, second]);
  });

  it("forgets every group containing an archived thread, keeping namesakes in other environments", () => {
    const { create, forgetThread, remove } = useSplitStore.getState();
    create(local, remote, "left");
    create(other, local, "right");
    const kept = create(other, remote, "right");
    forgetThread(local);
    expect(useSplitStore.getState().groups).toEqual([kept]);
    remove(kept.id);
    expect(useSplitStore.getState().groups).toEqual([]);
  });
});
