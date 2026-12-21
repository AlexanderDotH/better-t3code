import {
  createLibrary,
  FormNameContext,
  useDataSources,
  useFormName,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  type ComponentRenderer,
  type ComponentRenderProps,
} from "@openuidev/react-lang";
import {
  AGENT_UI_ACTIONS,
  AGENT_UI_COMPONENTS,
  AGENT_UI_FUNCTIONS,
} from "@t3tools/shared/agentUiLibrary";
import { agentMapHeight, agentMapPoints, mapPositions } from "@t3tools/shared/agentUiMap";
import Svg, { Circle, Polyline } from "react-native-svg";
import { agentUiSelectOptions, isAgentThreadButton } from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react-native";
import { lazy, Suspense, use, useState, type ReactNode } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import Animated, { Keyframe, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { MobileEnrichedMarkdownText } from "../../native/EnrichedMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  agentUiActionContinues,
  agentUiBuildUp,
  agentUiColumnWidths,
  agentUiInertMarkdown,
  isSafeImageSource,
} from "./agentUiLogic";
import {
  AgentUiActionHostContext,
  AgentUiBuildUpContext,
  AgentUiInertMarkdownContext,
  AgentUiMediaContext,
  AgentUiPressContext,
  AgentUiDownloaderContext,
  AgentUiUploaderContext,
} from "./context";

// Only apps with an archive need the list, the players and the file viewer.
const ArchiveMedia = lazy(() =>
  import("./ArchiveMedia").then((module) => ({ default: module.ArchiveMedia })),
);
const ArchiveGallery = lazy(() =>
  import("./ArchiveGallery").then((module) => ({ default: module.ArchiveGallery })),
);
const ArchiveMessages = lazy(() =>
  import("./ArchiveMessages").then((module) => ({ default: module.ArchiveMessages })),
);
const ArchiveSources = lazy(() =>
  import("./ArchiveMessages").then((module) => ({ default: module.ArchiveSources })),
);

type Definitions = typeof AGENT_UI_COMPONENTS;
type Renderers = {
  [K in keyof Definitions]: ComponentRenderer<Definitions[K]["props"]["_zod"]["output"]>;
};

const GAP = { s: 8, m: 12, l: 20 } as const;

const BUILD_UP_ENTERING = new Keyframe({
  0: {
    opacity: 0,
    transform: [{ translateX: 12 }, { translateY: -22 }, { rotate: "2.5deg" }, { scale: 0.96 }],
  },
  65: {
    opacity: 1,
    transform: [{ translateX: -1 }, { translateY: 2 }, { rotate: "-0.2deg" }, { scale: 1.002 }],
  },
  100: {
    opacity: 1,
    transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: "0deg" }, { scale: 1 }],
  },
})
  .duration(470)
  .reduceMotion(ReduceMotion.System);

/** Children as React Native needs them: bare text inside `Text`, everything else rendered. */
function nodes(value: unknown, renderNode: (value: unknown) => ReactNode): ReactNode {
  if (value === null || value === undefined || value === false) return null;
  if (Array.isArray(value)) {
    return value.map((item, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
      <View key={index}>{nodes(item, renderNode)}</View>
    ));
  }
  if (typeof value === "object") return renderNode(value);
  return <Text className="text-sm text-foreground">{String(value)}</Text>;
}

function cell(value: unknown, renderNode: (value: unknown) => ReactNode): ReactNode {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return renderNode(value);
  return <Text className="text-sm text-foreground">{String(value)}</Text>;
}

function list(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
}

function FieldLabel(props: { readonly label: string | undefined }) {
  return props.label ? (
    <Text className="text-xs font-t3-medium text-foreground-secondary">{props.label}</Text>
  ) : null;
}

const AgentUiMarkdown: Renderers["Markdown"] = ({ props }) => {
  const textStyle = useMarkdownPreviewStyles().nativeTextStyle;
  const { openUrl } = use(AgentUiActionHostContext);
  const isInert = use(AgentUiInertMarkdownContext);
  const text = typeof props.text === "string" ? props.text : "";
  return (
    <MobileEnrichedMarkdownText
      markdown={isInert ? agentUiInertMarkdown(text) : text}
      textStyle={textStyle}
      onLinkPress={isInert ? () => undefined : openUrl}
      marginBottom={0}
    />
  );
};

const AgentUiButton: Renderers["Button"] = ({ props }) => {
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const streaming = useIsStreaming();
  const { continueDisabledReason } = use(AgentUiActionHostContext);
  const onPress = use(AgentUiPressContext);
  // The schema also admits OpenUI's legacy action objects; the parser emits action plans.
  const action = props.action as Parameters<typeof triggerAction>[2];
  if (isAgentThreadButton(action)) return null;
  const blockedReason = agentUiActionContinues(action) ? continueDisabledReason : null;
  const run = () => {
    onPress?.();
    void triggerAction(props.label ?? "", formName, action);
  };
  return (
    <View className="gap-1 self-start">
      <Button
        label={props.label ?? ""}
        size="compact"
        tone={
          props.variant === "secondary"
            ? "secondary"
            : props.variant === "destructive"
              ? "danger"
              : "primary"
        }
        disabled={streaming || blockedReason !== null}
        accessibilityHint={blockedReason ?? undefined}
        onPress={() =>
          props.confirm
            ? Dialog.confirm({
                title: props.label ?? "",
                message: props.confirm,
                confirmText: props.label ?? "",
                destructive: props.variant === "destructive",
                onConfirm: run,
              })
            : run()
        }
      />
      {blockedReason !== null && !streaming ? (
        <Text className="text-xs text-foreground-muted">{blockedReason}</Text>
      ) : null}
    </View>
  );
};

const AgentUiLink: Renderers["Link"] = ({ props }) => {
  const { openUrl } = use(AgentUiActionHostContext);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      hitSlop={6}
      className="self-start py-1"
      onPress={() => openUrl(props.url ?? "")}
    >
      <Text className="text-sm font-t3-medium text-primary-text">{props.label}</Text>
    </Pressable>
  );
};

const AgentUiTabs: Renderers["Tabs"] = ({ props, renderNode }) => {
  const sections = list(props.sections).filter(
    (section): section is { props: { title: string; children: unknown } } =>
      typeof section === "object" && section !== null && "props" in section,
  );
  const [position, setPosition] = useState(0);
  const open = useStateField("", props.value);
  const bound = open.isReactive
    ? sections.findIndex((section) => section.props.title === open.value)
    : position;
  const index = Math.max(0, Math.min(bound, sections.length - 1));
  const current = sections[index];
  return (
    <View className="gap-3">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-1 rounded-lg bg-subtle p-1">
          {sections.map((section, sectionIndex) => (
            <Pressable
              // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
              key={sectionIndex}
              accessibilityRole="tab"
              accessibilityState={{ selected: sectionIndex === index }}
              onPress={() =>
                open.isReactive ? open.setValue(section.props.title) : setPosition(sectionIndex)
              }
              className={cn(
                "min-h-8 justify-center rounded-md px-3",
                sectionIndex === index && "bg-card",
              )}
            >
              <Text
                className={cn(
                  "text-sm",
                  sectionIndex === index
                    ? "font-t3-medium text-foreground"
                    : "text-foreground-secondary",
                )}
              >
                {section.props.title}
              </Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
      {current ? <View className="gap-3">{nodes(current.props.children, renderNode)}</View> : null}
    </View>
  );
};

function AccordionSection(props: {
  readonly title: string;
  readonly children: unknown;
  readonly renderNode: (value: unknown) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View className="border-b border-border-subtle">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-11 flex-row items-center justify-between gap-2 py-2"
        onPress={() => setOpen(!open)}
      >
        <Text className="flex-1 text-sm font-t3-medium text-foreground">{props.title}</Text>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      {open ? <View className="gap-3 pb-3">{nodes(props.children, props.renderNode)}</View> : null}
    </View>
  );
}

const TEXT_KEYBOARD: Record<string, KeyboardTypeOptions> = {
  number: "numeric",
  email: "email-address",
  url: "url",
};

const AgentUiInput: Renderers["Input"] = ({ props }) => {
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <View className="gap-1.5">
      <FieldLabel label={props.label} />
      <TextInput
        accessibilityLabel={props.label ?? props.name}
        className="min-h-10 rounded-lg border border-input-border bg-input px-3 py-2 text-base text-foreground"
        placeholderTextColorClassName="accent-placeholder"
        placeholder={props.placeholder ?? ""}
        keyboardType={TEXT_KEYBOARD[props.type ?? "text"] ?? "default"}
        autoCapitalize={props.type && props.type !== "text" ? "none" : "sentences"}
        value={typeof field.value === "string" ? field.value : ""}
        editable={!streaming}
        onChangeText={(value) => field.setValue(value)}
      />
    </View>
  );
};

const AgentUiTextarea: Renderers["Textarea"] = ({ props }) => {
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <View className="gap-1.5">
      <FieldLabel label={props.label} />
      <TextInput
        accessibilityLabel={props.label ?? props.name}
        className="min-h-24 rounded-lg border border-input-border bg-input px-3 py-2 text-base text-foreground"
        placeholderTextColorClassName="accent-placeholder"
        placeholder={props.placeholder ?? ""}
        multiline
        textAlignVertical="top"
        value={typeof field.value === "string" ? field.value : ""}
        editable={!streaming}
        onChangeText={(value) => field.setValue(value)}
      />
    </View>
  );
};

const AgentUiSelect: Renderers["Select"] = ({ props }) => {
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  const options = agentUiSelectOptions(props.options);
  const value = typeof field.value === "string" ? field.value : (options[0]?.value ?? "");
  return (
    <View className="gap-1.5">
      <FieldLabel label={props.label} />
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={props.label ?? props.name}
        title={props.label}
        actions={options.map((option) => ({
          id: option.value,
          title: option.label,
          state: option.value === value ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => {
          if (!streaming) field.setValue(nativeEvent.event);
        }}
      >
        <View className="min-h-10 flex-row items-center justify-between gap-2 rounded-lg border border-input-border bg-input px-3">
          <Text className="flex-1 text-base text-foreground" numberOfLines={1}>
            {options.find((option) => option.value === value)?.label ?? value}
          </Text>
          <SymbolView
            name="chevron.down"
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
      </Menu>
    </View>
  );
};

const AgentUiCheckbox: Renderers["Checkbox"] = ({ props }) => {
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  const checked = field.value === true;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={props.label}
      accessibilityState={{ checked, disabled: streaming }}
      disabled={streaming}
      className="min-h-10 flex-row items-center gap-3 self-start"
      onPress={() => field.setValue(!checked)}
    >
      <View
        className={cn(
          "size-5 items-center justify-center rounded border",
          checked ? "border-primary bg-primary" : "border-input-border bg-input",
        )}
      >
        {checked ? (
          <SymbolView
            name="checkmark"
            size={12}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
          />
        ) : null}
      </View>
      <Text className="text-sm text-foreground">{props.label}</Text>
    </Pressable>
  );
};

const AgentUiSwitch: Renderers["Switch"] = ({ props }) => {
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <View className="min-h-10 flex-row items-center justify-between gap-3">
      <Text className="flex-1 text-sm text-foreground">{props.label}</Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        value={field.value === true}
        disabled={streaming}
        onValueChange={(value) => field.setValue(value)}
      />
    </View>
  );
};

const FILE_TOOLS = new Set(["files", "file_text"]);

/** Runs the document's queries over its files again, and no others: the rest of the page stays. */
function useRefreshFileQueries() {
  const queries = useDataSources()?.queries ?? {};
  const trigger = useTriggerAction();
  return () => {
    const steps = Object.entries(queries).flatMap(([statementId, { toolName }]) =>
      toolName !== undefined && FILE_TOOLS.has(toolName)
        ? [{ type: "run" as const, statementId, refType: "query" as const }]
        : [],
    );
    if (steps.length > 0) void trigger("", undefined, { steps });
  };
}

const AgentUiFileDownload: Renderers["FileDownload"] = ({ props }) => {
  const download = use(AgentUiDownloaderContext);
  const [isLoading, setIsLoading] = useState(false);
  if (!props.name) return null;
  return (
    <View className="self-start">
      <Button
        label={props.label || props.name}
        icon="tray.and.arrow.down"
        tone="secondary"
        size="compact"
        loading={isLoading}
        disabled={download === null || isLoading}
        onPress={() => {
          if (download === null) return;
          setIsLoading(true);
          void download(props.name).finally(() => setIsLoading(false));
        }}
      />
    </View>
  );
};

const AgentUiFileUpload: Renderers["FileUpload"] = ({ props }) => {
  const gt = useGT();
  const refresh = useRefreshFileQueries();
  const attached = useStateField("", props.value);
  const upload = use(AgentUiUploaderContext);
  const [status, setStatus] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{
    readonly progress: number;
    readonly controller: AbortController;
  } | null>(null);
  const pick = async () => {
    if (upload === null) return;
    const controller = new AbortController();
    setStatus(null);
    setTransfer({ progress: 0, controller });
    const name = await upload({
      signal: controller.signal,
      onProgress: (progress) => setTransfer({ progress, controller }),
    }).catch(() => undefined);
    setTransfer(null);
    if (controller.signal.aborted) setStatus(gt`Upload cancelled.`);
    else if (name === undefined) setStatus(gt`Could not attach the file.`);
    else if (name !== null) {
      setStatus(name);
      if (attached.isReactive) attached.setValue(name);
      refresh();
    }
  };
  return (
    <View className="gap-1.5 self-start">
      <View className="flex-row flex-wrap items-center gap-2">
        <Button
          label={props.label ?? ""}
          icon="tray.and.arrow.up"
          tone="secondary"
          size="compact"
          loading={transfer !== null}
          disabled={upload === null || transfer !== null}
          onPress={() => void pick()}
        />
        {transfer ? (
          <>
            <Text className="text-xs tabular-nums text-foreground-muted">
              {gt`Uploading ${{ percent: Math.round(transfer.progress * 100) }}%`}
            </Text>
            <Button
              label={gt({ context: "verb, stops an upload" })`Cancel`}
              tone="text"
              size="compact"
              onPress={() => transfer.controller.abort()}
            />
          </>
        ) : status ? (
          <Text className="text-xs text-foreground-muted">{status}</Text>
        ) : null}
      </View>
      {upload === null ? (
        <Text className="text-xs text-foreground-muted">{gt`Save this app to attach files.`}</Text>
      ) : null}
    </View>
  );
};

const AgentUiMedia: Renderers["Media"] = ({ props }) => {
  const source = use(AgentUiMediaContext);
  if (!props.mediaId) return null;
  return source === null ? (
    <Text className="text-xs text-foreground-muted">{props.alt}</Text>
  ) : (
    <Suspense fallback={null}>
      <ArchiveMedia
        key={props.mediaId}
        mediaId={props.mediaId}
        kind={props.kind}
        alt={props.alt ?? ""}
        size={props.size}
      />
    </Suspense>
  );
};

const AgentUiMessages: Renderers["Messages"] = ({ props }) => {
  const selected = useStateField("", props.selected);
  const media = useStateField("", props.media);
  return (
    <Suspense fallback={null}>
      <ArchiveMessages
        answer={props.items}
        selected={typeof selected.value === "number" ? selected.value : null}
        onOpenMedia={media.isReactive ? (mediaId) => media.setValue(mediaId) : null}
      />
    </Suspense>
  );
};

const AgentUiGallery: Renderers["Gallery"] = ({ props }) => {
  const media = useStateField("", props.media);
  return (
    <Suspense fallback={null}>
      <ArchiveGallery
        answer={props.items}
        onOpenMedia={media.isReactive ? (mediaId) => media.setValue(mediaId) : null}
      />
    </Suspense>
  );
};

const AgentUiSources: Renderers["Sources"] = ({ props }) => {
  const target = useStateField("", props.target);
  const tab = useStateField("", props.tab);
  return (
    <Suspense fallback={null}>
      <ArchiveSources
        items={props.items}
        onSelect={
          target.isReactive
            ? ({ messageId }) => {
                target.setValue(messageId);
                if (tab.isReactive && props.tabName) tab.setValue(props.tabName);
              }
            : null
        }
      />
    </Suspense>
  );
};

const AgentUiImage: Renderers["Image"] = ({ props }) => {
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  return isSafeImageSource(props.src ?? "") ? (
    <Image
      accessibilityLabel={props.alt}
      source={{ uri: props.src }}
      resizeMode="contain"
      onLoad={({ nativeEvent }) => {
        const { width, height } = nativeEvent.source;
        if (width > 0 && height > 0) setAspectRatio(width / height);
      }}
      className="max-h-96 w-full rounded-md"
      style={{ aspectRatio }}
    />
  ) : (
    <Text className="text-xs text-foreground-muted">{props.alt}</Text>
  );
};

/** Vega-Lite needs the web chart runtime, which the agent UI on mobile does not load. */
const AgentUiChart: Renderers["Chart"] = ({ props }) => {
  const gt = useGT();
  const spec = props.spec as { readonly title?: unknown; readonly description?: unknown } | null;
  const title =
    typeof spec?.title === "string"
      ? spec.title
      : typeof spec?.description === "string"
        ? spec.description
        : null;
  return (
    <View className="flex-row items-center gap-3 rounded-lg border border-border-subtle p-3">
      <SymbolView
        name="chart.bar.xaxis"
        size={18}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-t3-medium text-foreground">{title ?? gt`Chart`}</Text>
        <Text className="text-xs text-foreground-muted">
          {gt`Charts show on web and desktop. Show source to see its data.`}
        </Text>
      </View>
    </View>
  );
};

const AgentUiMap: Renderers["Map"] = ({ props }) => {
  const gt = useGT();
  const { openUrl } = use(AgentUiActionHostContext);
  const field = useStateField("", props.selected);
  const [id, setId] = useState("");
  const points = agentMapPoints(props.points);
  const positions = mapPositions(points).map(([lat, lon]) => ({
    x: (lon * Math.PI) / 180,
    y: -Math.asinh(Math.tan((lat * Math.PI) / 180)),
  }));
  const active = points.find((p) => p.id === (field.isReactive ? field.value : id)) ?? points[0];
  if (!active)
    return <Text className="text-sm text-foreground-muted">{gt`No valid coordinates.`}</Text>;
  const height = agentMapHeight(props.height) ?? 200;
  const viewHeight = Math.max(200, height);
  const xs = positions.map((p) => p.x),
    ys = positions.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const scale = Math.min(
    288 / (right - left || 1e-10),
    (viewHeight - 32) / (bottom - top || 1e-10),
  );
  const coords = positions.map((p) => ({
    x: 160 + (p.x - (right + left) / 2) * scale,
    y: viewHeight / 2 + (p.y - (top + bottom) / 2) * scale,
  }));
  function select(key: string) {
    if (field.isReactive) field.setValue(key);
    else setId(key);
  }
  return (
    <View className="gap-2">
      <Text className="text-sm font-t3-medium text-foreground">{props.title || gt`Map`}</Text>
      <View className="overflow-hidden rounded-lg bg-input">
        <Svg width="100%" height={height} viewBox={`0 0 320 ${viewHeight}`}>
          {props.connect && coords.length > 1 ? (
            <Polyline
              points={coords.map((p) => p.x + "," + p.y).join(" ")}
              stroke="#0d9488"
              strokeWidth={2}
              fill="none"
            />
          ) : null}
          {coords.map((p, i) => (
            <Circle
              key={points[i]!.id}
              cx={p.x}
              cy={p.y}
              r={points[i] === active ? 7 : 4}
              fill={points[i] === active ? "#ea580c" : "#0f766e"}
              stroke="white"
              onPress={() => select(points[i]!.id)}
            />
          ))}
        </Svg>
      </View>
      <Menu
        accessibilityRole="button"
        accessibilityLabel={gt`Map point`}
        actions={points.map((p, i) => ({
          id: p.id,
          title: [i + 1, p.time, p.label].filter(Boolean).join(" · "),
        }))}
        onPressAction={({ nativeEvent }) => select(nativeEvent.event)}
      >
        <Text className="text-sm text-foreground">
          {[active.time, active.label, active.lat + ", " + active.lon].filter(Boolean).join(" · ")}
        </Text>
      </Menu>
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          openUrl("https://www.openstreetmap.org/?mlat=" + active.lat + "&mlon=" + active.lon)
        }
      >
        <Text className="text-sm text-primary-text">{gt`Open in OpenStreetMap`}</Text>
      </Pressable>
    </View>
  );
};

const TONE_TEXT = {
  default: "text-foreground-secondary",
  info: "text-primary-text",
  success: "text-emerald-500",
  warning: "text-warning-foreground",
  error: "text-danger-foreground",
} as const;

const TONE_BORDER = {
  default: "border-border",
  info: "border-primary",
  success: "border-emerald-500",
  warning: "border-warning-border",
  error: "border-danger-border",
} as const;

const renderers: Renderers = {
  Stack: ({ props, renderNode }) => (
    <View className="min-w-0" style={{ gap: GAP[props.gap ?? "m"] }}>
      {nodes(props.children, renderNode)}
    </View>
  ),
  Row: ({ props, renderNode }) => (
    <View
      className="min-w-0 flex-row flex-wrap items-center"
      style={{ gap: GAP[props.gap ?? "m"] }}
    >
      {nodes(props.children, renderNode)}
    </View>
  ),
  Grid: ({ props, renderNode }) => {
    const columns = Math.max(1, Math.min(4, Math.round(props.columns ?? 2)));
    return (
      <View className="min-w-0 flex-row flex-wrap gap-3">
        {list(props.children).map((child, index) => (
          // A narrow phone wraps to fewer columns, as web drops to one below its small breakpoint.
          <View
            // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
            key={index}
            style={{ flexGrow: 1, flexBasis: `${Math.floor(100 / columns) - 4}%`, minWidth: 140 }}
          >
            {cell(child, renderNode)}
          </View>
        ))}
      </View>
    );
  },
  Card: ({ props, renderNode }) => (
    <View className="min-w-0 gap-3 rounded-lg border border-border-subtle p-3">
      {props.title || props.description ? (
        <View className="gap-0.5">
          {props.title ? (
            <Text className="text-sm font-t3-medium text-foreground">{props.title}</Text>
          ) : null}
          {props.description ? (
            <Text className="text-xs text-foreground-muted">{props.description}</Text>
          ) : null}
        </View>
      ) : null}
      {nodes(props.children, renderNode)}
    </View>
  ),
  Heading: ({ props }) => (
    <Text
      accessibilityRole="header"
      className={cn(
        "font-t3-bold text-foreground",
        props.level === "1" ? "text-lg" : props.level === "3" ? "text-sm" : "text-base",
      )}
    >
      {props.text}
    </Text>
  ),
  Text: ({ props }) => (
    <Text
      className={cn(
        "text-sm",
        props.tone === "muted" ? "text-foreground-muted" : "text-foreground",
      )}
    >
      {props.text}
    </Text>
  ),
  Markdown: AgentUiMarkdown,
  Badge: ({ props }) => {
    const tone = props.variant ?? "default";
    return (
      <View className={cn("self-start rounded-full border px-2 py-0.5", TONE_BORDER[tone])}>
        <Text className={cn("text-xs font-t3-medium", TONE_TEXT[tone])}>{props.text}</Text>
      </View>
    );
  },
  Divider: () => <View className="h-px bg-separator" />,
  Stat: ({ props }) => (
    <View className="min-w-0 gap-0.5">
      <Text className="text-xs text-foreground-muted">{props.label}</Text>
      <Text className="text-xl font-t3-bold tabular-nums text-foreground">{props.value}</Text>
      {props.hint ? <Text className="text-xs text-foreground-muted">{props.hint}</Text> : null}
    </View>
  ),
  Table: ({ props, renderNode }) => {
    const columns = props.columns ?? [];
    const rows = (props.rows ?? []).map(list);
    const widths = agentUiColumnWidths(columns, rows);
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="rounded-lg border border-border-subtle">
          <View className="flex-row border-b border-border-subtle bg-subtle">
            {columns.map((column, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
              <View key={index} className="px-2 py-1.5" style={{ width: widths[index] }}>
                <Text className="text-xs font-t3-medium text-foreground-secondary">{column}</Text>
              </View>
            ))}
          </View>
          {rows.map((row, rowIndex) => (
            <View
              // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
              key={rowIndex}
              className="flex-row border-b border-border-subtle"
            >
              {row.map((value, cellIndex) => (
                <View
                  // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
                  key={cellIndex}
                  className="px-2 py-1.5"
                  style={{ width: widths[cellIndex] }}
                >
                  {cell(value, renderNode)}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    );
  },
  List: ({ props, renderNode }) => (
    <View className="gap-1">
      {list(props.items).map((item, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
        <View key={index} className="flex-row gap-2">
          <Text className="min-w-4 text-sm text-foreground-muted">
            {props.ordered ? `${index + 1}.` : "•"}
          </Text>
          <View className="min-w-0 flex-1">{cell(item, renderNode)}</View>
        </View>
      ))}
    </View>
  ),
  Image: AgentUiImage,
  Button: AgentUiButton,
  Link: AgentUiLink,
  Section: ({ props, renderNode }) => (
    <View className="gap-3">{nodes(props.children, renderNode)}</View>
  ),
  Tabs: AgentUiTabs,
  Accordion: ({ props, renderNode }) => (
    <View>
      {list(props.sections)
        .filter(
          (section): section is { props: { title: string; children: unknown } } =>
            typeof section === "object" && section !== null && "props" in section,
        )
        .map((section, index) => (
          <AccordionSection
            // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
            key={index}
            title={section.props.title}
            renderNode={renderNode}
          >
            {section.props.children}
          </AccordionSection>
        ))}
    </View>
  ),
  Form: ({ props, renderNode }) => (
    <FormNameContext value={props.name}>
      <View accessibilityLabel={props.name} className="gap-3">
        {nodes(props.fields, renderNode)}
        <View className="flex-row flex-wrap gap-2">{nodes(props.buttons, renderNode)}</View>
      </View>
    </FormNameContext>
  ),
  Input: AgentUiInput,
  Textarea: AgentUiTextarea,
  Select: AgentUiSelect,
  Checkbox: AgentUiCheckbox,
  Switch: AgentUiSwitch,
  Progress: ({ props }) => {
    const value = Math.max(0, Math.min(100, Number(props.value) || 0));
    return (
      <View className="gap-1">
        {props.label ? (
          <View className="flex-row justify-between">
            <Text className="text-xs text-foreground-muted">{props.label}</Text>
            <Text className="text-xs tabular-nums text-foreground-muted">{Math.round(value)}%</Text>
          </View>
        ) : null}
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={props.label}
          accessibilityValue={{ min: 0, max: 100, now: value }}
          className="h-1.5 overflow-hidden rounded-full bg-subtle-strong"
        >
          <View className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
        </View>
      </View>
    );
  },
  Alert: ({ props }) => {
    const tone = props.variant ?? "info";
    return (
      <View className={cn("gap-0.5 rounded-lg border p-3", TONE_BORDER[tone])}>
        {props.title ? (
          <Text className={cn("text-sm font-t3-medium", TONE_TEXT[tone])}>{props.title}</Text>
        ) : null}
        <Text className="text-sm text-foreground">{props.text}</Text>
      </View>
    );
  },
  Map: AgentUiMap,
  Chart: AgentUiChart,
  FileUpload: AgentUiFileUpload,
  FileDownload: AgentUiFileDownload,
  Media: AgentUiMedia,
  Messages: AgentUiMessages,
  Gallery: AgentUiGallery,
  Sources: AgentUiSources,
  Empty: ({ props }) => (
    <View className="items-center gap-1 px-4 py-6">
      <Text className="text-center text-sm font-t3-medium text-foreground">{props.title}</Text>
      {props.description ? (
        <Text className="text-center text-xs text-foreground-muted">{props.description}</Text>
      ) : null}
    </View>
  ),
};

/** Animates the element in when it first appears in a live block; never again for that block. */
function withBuildUp(Component: ComponentRenderer): ComponentRenderer {
  return function BuildUpElement(props: ComponentRenderProps) {
    const scope = use(AgentUiBuildUpContext);
    const [animate] = useState(() =>
      scope && props.statementId !== "root"
        ? agentUiBuildUp.claim(scope.blockKey, props.statementId, scope.live)
        : false,
    );
    const element = <Component {...props} />;
    return animate ? (
      <Animated.View entering={BUILD_UP_ENTERING}>{element}</Animated.View>
    ) : (
      element
    );
  };
}

export const agentUiLibrary = createLibrary({
  components: Object.values(AGENT_UI_COMPONENTS).map((definition) => ({
    ...definition,
    component: withBuildUp(renderers[definition.name as keyof Renderers] as ComponentRenderer),
  })),
  functions: AGENT_UI_FUNCTIONS,
  actions: AGENT_UI_ACTIONS,
  root: "Stack",
});
