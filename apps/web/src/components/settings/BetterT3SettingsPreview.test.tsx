import type { ContextWindowSelector } from "@t3tools/contracts";
import { createInterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vite-plus/test";

import { BetterT3FeatureChoice } from "./BetterT3SettingsPreview";
import { buildBetterT3SettingsPreviewModel } from "./BetterT3SettingsPreview.logic";

const translate = createInterfaceTranslator({ language: "de", locale: "de-DE" }).message;

function ContextWindowChoiceHarness({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState<ContextWindowSelector>("better-t3");
  return (
    <BetterT3FeatureChoice
      featureId="chat.contextWindowSelector"
      disabled={disabled}
      model={buildBetterT3SettingsPreviewModel({
        features: [],
        chatVisualMode: "current",
        sidebarPosition: "left",
        contextWindowSelector: value,
      })}
      translate={translate}
      value={value}
      onChange={(nextValue) => {
        if (nextValue !== "native" && nextValue !== "better-t3") {
          throw new Error("Unexpected context window selector value");
        }
        setValue(nextValue);
      }}
    />
  );
}

function PlanBubbleChoiceHarness() {
  const [enabled, setEnabled] = useState(false);
  return (
    <BetterT3FeatureChoice
      disabled={false}
      featureId="chat.classicBubbleOnly"
      model={buildBetterT3SettingsPreviewModel({
        features: [],
        chatVisualMode: "current",
        sidebarPosition: "left",
        contextWindowSelector: "native",
      })}
      translate={translate}
      value={enabled}
      onChange={(nextValue) => setEnabled(nextValue === true)}
    />
  );
}

function SidebarStyleChoiceHarness() {
  const [enabled, setEnabled] = useState(false);
  return (
    <BetterT3FeatureChoice
      disabled={false}
      featureId="chat.classicSidebar"
      model={buildBetterT3SettingsPreviewModel({
        features: [],
        chatVisualMode: "current",
        sidebarPosition: "left",
        contextWindowSelector: "native",
      })}
      translate={translate}
      value={enabled}
      onChange={(nextValue) => setEnabled(nextValue === true)}
    />
  );
}

describe("context window visual choice", () => {
  it("switches between two translated cards and preserves the selection while disabled", async () => {
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(<ContextWindowChoiceHarness />);
      });
      const radios = () => renderer!.root.findAllByProps({ role: "radio" });
      const selection = () => radios().map((radio) => radio.props["aria-checked"]);

      expect(radios()).toHaveLength(2);
      expect(renderer!.root.findAllByType("button")).toHaveLength(2);
      expect(JSON.stringify(renderer!.toJSON())).toContain("Natives T3 Code");
      expect(JSON.stringify(renderer!.toJSON())).toContain("Better T3");
      expect(selection()).toEqual([false, true]);

      await act(async () => {
        await radios()[0]!.props.onClick();
      });
      expect(selection()).toEqual([true, false]);
      await act(async () => {
        await radios()[1]!.props.onClick();
      });
      expect(selection()).toEqual([false, true]);

      await act(async () => {
        await renderer!.update(<ContextWindowChoiceHarness disabled />);
      });
      expect(radios().every((radio) => radio.props.disabled === true)).toBe(true);
      expect(selection()).toEqual([false, true]);

      await act(async () => {
        await renderer!.update(<ContextWindowChoiceHarness />);
      });
      expect(radios().every((radio) => radio.props.disabled === false)).toBe(true);
      await act(async () => {
        await radios()[0]!.props.onClick();
      });
      expect(selection()).toEqual([true, false]);
    } finally {
      await act(async () => {
        await renderer?.unmount();
      });
      vi.unstubAllGlobals();
    }
  });
});

describe("plan bubble visual choice", () => {
  it("defaults to native T3 Code and enables the blue bubble card", async () => {
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(<PlanBubbleChoiceHarness />);
      });
      const radios = renderer!.root.findAllByProps({ role: "radio" });
      expect(JSON.stringify(renderer!.toJSON())).toContain("Natives T3 Code");
      expect(JSON.stringify(renderer!.toJSON())).toContain("Blaue Plan-Bubble");
      expect(radios.map((radio) => radio.props["aria-checked"])).toEqual([true, false]);

      await act(async () => {
        await radios[1]!.props.onClick();
      });
      expect(radios.map((radio) => radio.props["aria-checked"])).toEqual([false, true]);
    } finally {
      await act(async () => {
        await renderer?.unmount();
      });
      vi.unstubAllGlobals();
    }
  });
});

describe("sidebar style visual choice", () => {
  const labels = ["Standard", "Klassisch", "Boring"];
  it("shows each layout and updates the selected card", async () => {
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(<SidebarStyleChoiceHarness />);
      });
      const radios = renderer!.root.findAllByProps({ role: "radio" });
      expect(radios.map((radio) => radio.props["aria-label"])).toEqual(labels);
      const selection = () => radios.map((radio) => radio.props["aria-checked"]).slice(0, 2);
      expect(selection()).toEqual([true, false]);
      const previews = renderer!.root.findAllByProps({
        "data-better-t3-feature-visual": "chat.classicSidebar",
      });
      expect(previews).toHaveLength(labels.length);

      await act(async () => {
        await radios[1]!.props.onClick();
      });
      expect(selection()).toEqual([false, true]);
    } finally {
      await act(async () => {
        await renderer?.unmount();
      });
      vi.unstubAllGlobals();
    }
  });
});
