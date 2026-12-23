import type { ReactNode } from "react";
import { useState } from "react";
import { View } from "nitro-ui-renderer";

/** The tools drawer belongs to one draft: switching threads closes it. */
export function useBetterT3ComposerTools(composerKey: string) {
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const showTools = toolsFor === composerKey;
  return {
    showTools,
    toggleTools: () => setToolsFor(showTools ? null : composerKey),
    closeTools: () => setToolsFor(null),
  };
}

export function BetterT3ComposerTools(props: { readonly children: ReactNode }) {
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>{props.children}</View>
  );
}
