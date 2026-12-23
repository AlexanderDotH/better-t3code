import { cursorKeychainOfferEnvironments } from "@t3tools/client-runtime/state/usage";
import { AuthProvidersManageScope, AuthSettingsWriteScope, UsageSpeed } from "@t3tools/contracts";
import type { UsageChartMetric } from "../../features/usage/usageChartData";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { UsageBreakdown } from "../../features/usage/UsageInsights";
import { UsagePriceEditor } from "../../features/usage/UsagePriceEditor";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";

/** The fork's usage breakdown: by model, project or time, with a speed filter and a price editor. */
export function useBetterT3UsageBreakdown() {
  const translator = useMobileInterfaceTranslator();
  const [speed, setSpeed] = useState<UsageSpeed | "all">("all");
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [priceEditor, setPriceEditor] = useState<{ readonly model?: string } | null>(null);
  const includedSpeed = showBreakdown && speed !== "all" ? speed : undefined;
  return {
    translator,
    speed,
    setSpeed,
    showBreakdown,
    setShowBreakdown,
    priceEditor,
    setPriceEditor,
    includedSpeed,
  };
}

type Breakdown = ReturnType<typeof useBetterT3UsageBreakdown>;

export function BetterT3UsagePriceEditor(props: {
  readonly breakdown: Breakdown;
  readonly environments: ReadonlyArray<EnvironmentUsageStatus>;
}) {
  const { priceEditor, setPriceEditor } = props.breakdown;
  return priceEditor ? (
    <UsagePriceEditor
      environments={props.environments}
      {...(priceEditor.model !== undefined ? { initialModel: priceEditor.model } : {})}
      onClose={() => setPriceEditor(null)}
    />
  ) : null;
}

export function BetterT3UsageSpeedFilter(props: { readonly breakdown: Breakdown }) {
  const { translator, speed, setSpeed } = props.breakdown;
  return (
    <SegmentedControl
      options={[
        {
          value: "all" as const,
          label: translator.message("mobile.insights.speedFilter.all"),
        },
        ...UsageSpeed.literals.map((value) => ({
          value,
          label: translator.message(`mobile.insights.speedFilter.${value}`),
        })),
      ]}
      selected={speed}
      onSelect={setSpeed}
      size="compact"
    />
  );
}

/** Switches between upstream's model list (`children`) and the fork's breakdown. */
export function BetterT3UsageModels(props: {
  readonly breakdown: Breakdown;
  readonly merged: MergedUsage;
  readonly environments: ReadonlyArray<EnvironmentUsageStatus>;
  readonly metric: UsageChartMetric;
  readonly hourly: boolean;
  readonly days: readonly string[];
  readonly children: ReactNode;
}) {
  const { translator, showBreakdown, setShowBreakdown, includedSpeed, setPriceEditor } =
    props.breakdown;
  return (
    <>
      <SegmentedControl
        options={[
          {
            value: "models" as const,
            label: translator.message("mobile.usage.byModel"),
          },
          {
            value: "breakdown" as const,
            label: translator.message("mobile.insights.breakdown"),
          },
        ]}
        selected={showBreakdown ? "breakdown" : "models"}
        onSelect={(value) => setShowBreakdown(value === "breakdown")}
        size="compact"
      />
      {showBreakdown ? (
        <UsageBreakdown
          merged={props.merged}
          environments={props.environments.flatMap((environment) =>
            environment.summary === null
              ? []
              : [
                  {
                    environmentId: environment.environmentId,
                    label: environment.label,
                    summary: environment.summary,
                  },
                ],
          )}
          metric={props.metric}
          speed={includedSpeed}
          hourly={props.hourly}
          days={props.days}
          onSetPrice={(model) => setPriceEditor(model === undefined ? {} : { model })}
        />
      ) : (
        props.children
      )}
    </>
  );
}

/** Gated like the Settings switch it stands in for. */
function CursorKeychainOffer(props: {
  readonly environment: EnvironmentUsageStatus;
  readonly onEnabled: () => void;
}) {
  const gt = useGT();
  const { environmentId } = props.environment;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canManageProviderAuth = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "enable Cursor account usage",
  });
  const [pending, setPending] = useState(false);
  if (!canWriteSettings || !canManageProviderAuth) return null;
  const enable = async () => {
    setPending(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { cursorKeychainUsageEnabled: true } },
    });
    setPending(false);
    if (result._tag === "Success") props.onEnabled();
  };
  return (
    <View className="flex-row items-center gap-3">
      <Text className="min-w-0 flex-1 text-sm text-foreground-muted">
        {gt`Cursor account usage is off on ${{ environment: props.environment.label }}. Turning it on reads a Cursor login that machine can already access, without password dialogs.`}
      </Text>
      <Button label={gt`Turn on`} size="compact" loading={pending} onPress={() => void enable()} />
    </View>
  );
}

export function BetterT3CursorKeychainOffers(props: {
  readonly environments: ReadonlyArray<EnvironmentUsageStatus>;
  readonly onEnabled: () => void;
}) {
  return cursorKeychainOfferEnvironments(props.environments).map((environment) => (
    <CursorKeychainOffer
      key={environment.environmentId}
      environment={environment}
      onEnabled={props.onEnabled}
    />
  ));
}
