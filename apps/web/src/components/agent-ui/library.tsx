import {
  createLibrary,
  FormNameContext,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  useFormName,
  type ComponentRenderer,
} from "@openuidev/react-lang";
import {
  AGENT_UI_ACTIONS,
  AGENT_UI_COMPONENTS,
  AGENT_UI_FUNCTIONS,
} from "@t3tools/shared/agentUiLibrary";
import {
  agentUiSelectOptions,
  isAgentThreadButton,
  plainFenceMarkdown,
} from "@t3tools/shared/agentUiTools";
import { agentMapHeight, agentMapPoints, chartMapPoints } from "@t3tools/shared/agentUiMap";
import { T, useGT } from "gt-react";
import {
  ChartNoAxesCombinedIcon,
  ChevronDownIcon,
  DownloadIcon,
  ImageIcon,
  MapIcon,
  UploadIcon,
} from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  use,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from "react";
import type * as z from "zod";

import ChatMarkdown from "../ChatMarkdown";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { NativeSelect } from "../ui/select";
import { Separator } from "../ui/separator";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Switch } from "../ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import type { MarkdownExtensions } from "../../markdown/wordsHast";
import { isMicroMotionActive } from "../../microMotion";
import { AgentUiFileUpload, ProgressBar } from "./AgentUiFileUpload";
import { ArchiveGallery } from "./ArchiveGallery";
import { ArchiveMedia } from "./ArchiveMedia";
import { ArchiveMessages, ArchiveSources } from "./ArchiveMessages";
import {
  AgentUiDownloaderContext,
  AgentUiInertMarkdownContext,
  AgentUiMediaContext,
  AgentUiPressContext,
} from "./context";

/** Set by AgentUiView: how links open and why `@ToAssistant` cannot send right now. */
export interface AgentUiActionHost {
  readonly allowStreetTiles: boolean;
  readonly openUrl: (url: string) => void;
  readonly continueDisabledReason: string | null;
}
export const AgentUiActionHostContext = createContext<AgentUiActionHost>({
  allowStreetTiles: false,
  openUrl: () => undefined,
  continueDisabledReason: null,
});

const MAX_APPEARANCES = 200;
const appearances = new Map<string, { readonly seen: Set<string>; armed: boolean }>();
const appearanceFor = (key: string) => {
  let appearance = appearances.get(key);
  if (!appearance) {
    appearance = { seen: new Set(), armed: true };
    appearances.set(key, appearance);
    const oldest = appearances.keys().next().value;
    if (appearances.size > MAX_APPEARANCES && oldest !== undefined) appearances.delete(oldest);
  }
  return appearance;
};

/**
 * Which statements of a block were already shown, kept across row remounts, so each one animates
 * in at most once. Armed only while a view that watched the block stream is mounted, after its
 * first commit on remount. A new live block can already have components on its first paint.
 */
export const agentUiAppearance = {
  arm: (key: string) => {
    appearanceFor(key).armed = true;
  },
  disarm: (key: string) => {
    appearanceFor(key).armed = false;
  },
};
/** The block's appearance key; null renders every element instantly, as a saved app does. */
export const AgentUiAppearanceContext = createContext<string | null>(null);

function Appear({ id, children }: { id: string | undefined; children: ReactNode }) {
  const key = use(AgentUiAppearanceContext);
  const [animate] = useState(() => {
    if (key === null || id === "root") return false;
    const appearance = appearanceFor(key);
    return (
      appearance.armed && (id === undefined || !appearance.seen.has(id)) && isMicroMotionActive()
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the statement as shown in the block's registry, so a re-parse or remount never replays it
  useEffect(() => {
    if (key !== null && id !== undefined) appearanceFor(key).seen.add(id);
  }, [key, id]);
  return animate ? (
    <div
      data-agent-ui-enter=""
      className="min-w-0 origin-bottom-left micro:animate-agent-ui-appear"
    >
      {children}
    </div>
  ) : (
    children
  );
}

const VisualizationBlock = lazy(() =>
  import("../visualizations/VisualizationBlock").then((module) => ({
    default: module.VisualizationBlock,
  })),
);

type Definitions = typeof AGENT_UI_COMPONENTS;
type Renderers = {
  [K in keyof Definitions]: ComponentRenderer<z.infer<Definitions[K]["props"]>>;
};

const GAP = { s: "gap-2", m: "gap-3", l: "gap-5" } as const;
const GRID_COLUMNS = ["", "sm:grid-cols-1", "sm:grid-cols-2", "sm:grid-cols-3", "sm:grid-cols-4"];

function isSafeImageSource(src: string) {
  return /^https:\/\//i.test(src) || /^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(src);
}

function renderCell(value: unknown, renderNode: (value: unknown) => ReactNode): ReactNode {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return renderNode(value);
  return String(value);
}

function FieldLabel({ id, label }: { id: string; label: string | undefined }) {
  return label ? <Label htmlFor={id}>{label}</Label> : null;
}

const AgentUiButton: Renderers["Button"] = ({ props }) => {
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const streaming = useIsStreaming();
  const { continueDisabledReason } = use(AgentUiActionHostContext);
  const onPress = use(AgentUiPressContext);
  const [isConfirming, setIsConfirming] = useState(false);
  // The schema also admits OpenUI's legacy action objects; the parser emits action plans.
  const action = props.action as Parameters<typeof triggerAction>[2];
  if (isAgentThreadButton(action)) return null;
  const plan = action as { steps?: ReadonlyArray<{ type: string }> } | undefined;
  const continues =
    plan?.steps === undefined || plan.steps.some((step) => step.type === "continue_conversation");
  const blockedReason = continues ? continueDisabledReason : null;
  const variant =
    props.variant === "secondary"
      ? "outline"
      : props.variant === "destructive"
        ? "destructive"
        : "default";
  const run = () => {
    onPress?.();
    void triggerAction(props.label, formName, action);
  };
  const button = (
    <Button
      type="button"
      size="sm"
      variant={variant}
      data-agent-ui-primary={variant === "default" ? "" : undefined}
      disabled={streaming || blockedReason !== null}
      onClick={() => (props.confirm ? setIsConfirming(true) : run())}
    >
      {props.label}
    </Button>
  );
  return blockedReason === null ? (
    <span className="inline-flex self-start">
      {button}
      {props.confirm ? (
        <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{props.label}</AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-line">
                {props.confirm}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <AlertDialogClose render={<Button variant={variant} />} onClick={run}>
                {props.label}
              </AlertDialogClose>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
    </span>
  ) : (
    <SharedTooltipTrigger
      label={blockedReason}
      render={<span className="inline-flex self-start" />}
    >
      {button}
    </SharedTooltipTrigger>
  );
};

const AgentUiTabs: Renderers["Tabs"] = ({ props, renderNode }) => {
  const sections = (props.sections ?? []).filter((section) => section?.props);
  const [position, setPosition] = useState(0);
  const open = useStateField("", props.value);
  const bound = open.isReactive
    ? sections.findIndex((section) => section.props.title === open.value)
    : position;
  const selected = Math.max(0, Math.min(bound, sections.length - 1));
  const current = sections[selected];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ToggleGroup
        variant="segmented"
        className="max-w-full flex-wrap"
        value={[String(selected)]}
        onValueChange={(next) => {
          const index = Number(next[0] ?? selected);
          if (open.isReactive) open.setValue(sections[index]?.props.title ?? "");
          else setPosition(index);
        }}
      >
        {sections.map((section, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
          <ToggleGroupItem key={index} value={String(index)}>
            {section.props.title}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {current ? (
        <div className="flex flex-col gap-3">{renderNode(current.props.children)}</div>
      ) : null}
    </div>
  );
};

const AgentUiInput: Renderers["Input"] = ({ props }) => {
  const id = useId();
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel id={id} label={props.label} />
      <Input
        id={id}
        name={field.name}
        type={props.type ?? "text"}
        placeholder={props.placeholder ?? ""}
        value={typeof field.value === "string" ? field.value : ""}
        disabled={streaming}
        onValueChange={(value) => field.setValue(value)}
      />
    </div>
  );
};

const AgentUiTextarea: Renderers["Textarea"] = ({ props }) => {
  const id = useId();
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel id={id} label={props.label} />
      <Textarea
        id={id}
        name={field.name}
        placeholder={props.placeholder ?? ""}
        value={typeof field.value === "string" ? field.value : ""}
        disabled={streaming}
        onChange={(event) => field.setValue(event.target.value)}
      />
    </div>
  );
};

const AgentUiSelect: Renderers["Select"] = ({ props }) => {
  const id = useId();
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  const options = agentUiSelectOptions(props.options);
  const value = typeof field.value === "string" ? field.value : (options[0]?.value ?? "");
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel id={id} label={props.label} />
      <NativeSelect
        id={id}
        name={field.name}
        value={value}
        disabled={streaming}
        onChange={(event) => field.setValue(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
};

const AgentUiCheckbox: Renderers["Checkbox"] = ({ props }) => {
  const id = useId();
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <Label htmlFor={id}>
      <Checkbox
        id={id}
        checked={field.value === true}
        disabled={streaming}
        onCheckedChange={(checked) => field.setValue(checked)}
      />
      {props.label}
    </Label>
  );
};

const AgentUiSwitch: Renderers["Switch"] = ({ props }) => {
  const id = useId();
  const field = useStateField(props.name, props.value);
  const streaming = useIsStreaming();
  return (
    <Label htmlFor={id}>
      <Switch
        id={id}
        checked={field.value === true}
        disabled={streaming}
        onCheckedChange={(checked) => field.setValue(checked)}
      />
      {props.label}
    </Label>
  );
};

const FileUploadRenderer: Renderers["FileUpload"] = ({ props }) => {
  const field = useStateField("", props.value);
  return (
    <AgentUiFileUpload
      label={props.label}
      accept={props.accept}
      isDropZone={props.drop === true}
      fileName={field.isReactive && typeof field.value === "string" ? field.value : ""}
      onAttached={(name) => {
        if (field.isReactive) field.setValue(name);
      }}
    />
  );
};

const FileDownloadRenderer: Renderers["FileDownload"] = ({ props }) => {
  const download = use(AgentUiDownloaderContext);
  const [isPreparing, setIsPreparing] = useState(false);
  if (!props.name) return null;
  return (
    <span className="inline-flex self-start">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={download === null || isPreparing}
        onClick={() => {
          if (download === null) return;
          setIsPreparing(true);
          void download(props.name).finally(() => setIsPreparing(false));
        }}
      >
        <DownloadIcon />
        {props.label || props.name}
      </Button>
    </span>
  );
};

const MediaRenderer: Renderers["Media"] = ({ props }) => {
  const source = use(AgentUiMediaContext);
  if (!props.mediaId) return null;
  return source === null ? (
    <span className="text-muted-foreground text-xs">{props.alt}</span>
  ) : (
    <ArchiveMedia
      key={props.mediaId}
      mediaId={props.mediaId}
      kind={props.kind}
      alt={props.alt ?? ""}
      size={props.size}
    />
  );
};

const MessagesRenderer: Renderers["Messages"] = ({ props }) => {
  const selected = useStateField("", props.selected);
  const media = useStateField("", props.media);
  return (
    <ArchiveMessages
      answer={props.items}
      selected={typeof selected.value === "number" ? selected.value : null}
      onOpenMedia={media.isReactive ? (mediaId) => media.setValue(mediaId) : null}
    />
  );
};

const GalleryRenderer: Renderers["Gallery"] = ({ props }) => {
  const media = useStateField("", props.media);
  return (
    <ArchiveGallery
      answer={props.items}
      onOpenMedia={media.isReactive ? (mediaId) => media.setValue(mediaId) : null}
    />
  );
};

const SourcesRenderer: Renderers["Sources"] = ({ props }) => {
  const target = useStateField("", props.target);
  const tab = useStateField("", props.tab);
  return (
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
  );
};

const AgentUiImage: Renderers["Image"] = ({ props }) =>
  isSafeImageSource(props.src) ? (
    <img src={props.src} alt={props.alt} className="max-h-96 max-w-full rounded-md" />
  ) : (
    <span className="text-muted-foreground text-xs">{props.alt}</span>
  );

const AgentUiLink: Renderers["Link"] = ({ props }) => {
  const { openUrl } = use(AgentUiActionHostContext);
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="self-start"
      onClick={() => openUrl(props.url)}
    >
      {props.label}
    </Button>
  );
};

const MapView = lazy(() => import("./AgentUiMap").then((m) => ({ default: m.AgentUiMap })));

const MapRenderer: Renderers["Map"] = ({ props }) => {
  const { allowStreetTiles } = use(AgentUiActionHostContext);
  const selected = useStateField("", props.selected);
  return (
    <Suspense fallback={null}>
      <MapView
        points={agentMapPoints(props.points)}
        title={props.title}
        connect={props.connect}
        height={agentMapHeight(props.height)}
        autoLoadStreets={allowStreetTiles && props.autoLoadStreets === true}
        selected={
          selected.isReactive && typeof selected.value === "string" ? selected.value : undefined
        }
        onSelect={selected.isReactive ? (id) => selected.setValue(id) : undefined}
      />
    </Suspense>
  );
};

const AgentUiChart: Renderers["Chart"] = ({ props }) => {
  const gt = useGT();
  const points = chartMapPoints(props.spec);
  const [chart, setChart] = useState(false);
  if (!points.length) return <AgentUiPlot spec={props.spec} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1">
        <Button
          type="button"
          size="sm"
          variant={chart ? "outline" : "default"}
          aria-pressed={!chart}
          onClick={() => setChart(false)}
        >
          <MapIcon />
          {gt`Map`}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={chart ? "default" : "outline"}
          aria-pressed={chart}
          onClick={() => setChart(true)}
        >
          <ChartNoAxesCombinedIcon />
          {gt`Chart`}
        </Button>
      </div>
      {chart ? (
        <AgentUiPlot spec={props.spec} />
      ) : (
        <Suspense fallback={null}>
          <MapView points={points} />
        </Suspense>
      )}
    </div>
  );
};

function AgentUiPlot({ spec }: { readonly spec: unknown }) {
  const theme = useRenderedAppearance();
  const source = JSON.stringify(spec ?? {});
  return (
    <RenderErrorBoundary resetKeys={[source, theme]} fallback={null}>
      <Suspense fallback={null}>
        <VisualizationBlock format="vega-lite" source={source} theme={theme} />
      </Suspense>
    </RenderErrorBoundary>
  );
}

const INERT: MarkdownExtensions = { inert: true };

const MarkdownRenderer: Renderers["Markdown"] = ({ props }) => {
  const isInert = use(AgentUiInertMarkdownContext);
  const text = typeof props.text === "string" ? props.text : "";
  return isInert ? (
    <ChatMarkdown
      text={plainFenceMarkdown(text)}
      cwd={undefined}
      parseRawHtml={false}
      extensions={INERT}
    />
  ) : (
    <ChatMarkdown text={text} cwd={undefined} />
  );
};

const renderers: Renderers = {
  Stack: ({ props, renderNode }) => (
    <div className={cn("flex min-w-0 flex-col", GAP[props.gap ?? "m"])}>
      {renderNode(props.children)}
    </div>
  ),
  Row: ({ props, renderNode }) => (
    <div className={cn("flex min-w-0 flex-wrap items-center *:self-center", GAP[props.gap ?? "m"])}>
      {renderNode(props.children)}
    </div>
  ),
  Grid: ({ props, renderNode }) => (
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 gap-3",
        GRID_COLUMNS[Math.max(1, Math.min(4, Math.round(props.columns ?? 2)))],
      )}
    >
      {renderNode(props.children)}
    </div>
  ),
  Card: ({ props, renderNode }) => (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border/70 p-3">
      {props.title || props.description ? (
        <header className="flex flex-col gap-0.5">
          {props.title ? <h4 className="font-medium text-sm">{props.title}</h4> : null}
          {props.description ? (
            <p className="text-muted-foreground text-xs">{props.description}</p>
          ) : null}
        </header>
      ) : null}
      {renderNode(props.children)}
    </section>
  ),
  Heading: ({ props }) => (
    // Not an h-tag: chat markdown styles headings, and the level stays relative to the message.
    <div
      role="heading"
      aria-level={props.level === "1" ? 3 : props.level === "3" ? 5 : 4}
      className={cn(
        "font-semibold",
        props.level === "1" ? "text-lg" : props.level === "3" ? "text-sm" : "text-base",
      )}
    >
      {props.text}
    </div>
  ),
  Text: ({ props }) => (
    <p className={cn("text-sm", props.tone === "muted" && "text-muted-foreground")}>{props.text}</p>
  ),
  Markdown: MarkdownRenderer,
  Badge: ({ props }) => (
    <Badge
      className="self-start"
      variant={
        props.variant === undefined || props.variant === "default" ? "secondary" : props.variant
      }
    >
      {props.text}
    </Badge>
  ),
  Divider: () => <Separator />,
  Stat: ({ props }) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">{props.label}</span>
      <span className="font-semibold text-xl tabular-nums">{props.value}</span>
      {props.hint ? <span className="text-muted-foreground text-xs">{props.hint}</span> : null}
    </div>
  ),
  Table: ({ props, renderNode }) => (
    <Table>
      <TableHeader>
        <TableRow>
          {(props.columns ?? []).map((column, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
            <TableHead key={index}>{column}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {(props.rows ?? []).map((row, rowIndex) => (
          // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
          <TableRow key={rowIndex}>
            {(Array.isArray(row) ? row : []).map((cell, cellIndex) => (
              // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
              <TableCell key={cellIndex}>{renderCell(cell, renderNode)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
  List: ({ props, renderNode }) => {
    const ListTag = props.ordered ? "ol" : "ul";
    return (
      <ListTag
        className={cn(
          "flex flex-col gap-1 ps-5 text-sm",
          props.ordered ? "list-decimal" : "list-disc",
        )}
      >
        {(props.items ?? []).map((item, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
          <li key={index}>{renderCell(item, renderNode)}</li>
        ))}
      </ListTag>
    );
  },
  Image: AgentUiImage,
  Button: AgentUiButton,
  Link: AgentUiLink,
  Section: ({ props, renderNode }) => (
    <div className="flex flex-col gap-3">{renderNode(props.children)}</div>
  ),
  Tabs: AgentUiTabs,
  Accordion: ({ props, renderNode }) => (
    <div className="flex flex-col divide-y divide-border/70">
      {(props.sections ?? [])
        .filter((section) => section?.props)
        .map((section, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- generated items have no identity besides position
          <Collapsible key={index}>
            <CollapsibleTrigger className="group flex w-full items-center justify-between py-2 text-start font-medium text-sm">
              {section.props.title}
              <ChevronDownIcon className="size-4 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="flex flex-col gap-3 pb-3">{renderNode(section.props.children)}</div>
            </CollapsiblePanel>
          </Collapsible>
        ))}
    </div>
  ),
  Form: ({ props, renderNode }) => (
    <FormNameContext value={props.name}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => event.preventDefault()}
        // Enter in a field presses the form's own button, as a submit would.
        onKeyDown={(event) => {
          const field = event.target;
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          if (!(field instanceof HTMLInputElement) || field.type === "checkbox") return;
          const [first] = event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "[data-agent-ui-form-buttons] button",
          );
          if (first?.dataset.agentUiPrimary === undefined) return;
          event.preventDefault();
          first.click();
        }}
        aria-label={props.name}
      >
        {renderNode(props.fields)}
        <div data-agent-ui-form-buttons="" className="flex flex-wrap gap-2">
          {renderNode(props.buttons)}
        </div>
      </form>
    </FormNameContext>
  ),
  Input: AgentUiInput,
  Textarea: AgentUiTextarea,
  Select: AgentUiSelect,
  Checkbox: AgentUiCheckbox,
  Switch: AgentUiSwitch,
  Progress: ({ props }) => <ProgressBar value={props.value} label={props.label} />,
  Alert: ({ props }) => (
    <Alert variant={props.variant ?? "info"}>
      {props.title ? <AlertTitle>{props.title}</AlertTitle> : null}
      <AlertDescription>{props.text}</AlertDescription>
    </Alert>
  ),
  Map: MapRenderer,
  Chart: AgentUiChart,
  FileUpload: FileUploadRenderer,
  FileDownload: FileDownloadRenderer,
  Media: MediaRenderer,
  Messages: MessagesRenderer,
  Gallery: GalleryRenderer,
  Sources: SourcesRenderer,
  Empty: ({ props }) => (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.description ? <EmptyDescription>{props.description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  ),
};

function makeLibrary(components: Renderers) {
  return createLibrary({
    components: Object.values(AGENT_UI_COMPONENTS).map((definition) => {
      const Render = components[definition.name as keyof Renderers] as ComponentRenderer;
      const component: ComponentRenderer = (props) => (
        <Appear id={props.statementId}>
          <Render {...props} />
        </Appear>
      );
      return { ...definition, component };
    }),
    functions: AGENT_UI_FUNCTIONS,
    actions: AGENT_UI_ACTIONS,
    root: "Stack",
  });
}

export const agentUiLibrary = makeLibrary(renderers);

// Browsing a gallery must not fetch remote images, interpret Markdown embeds or start chart workers.
export function createPreviewLibrary() {
  return makeLibrary({
    ...renderers,
    Markdown: ({ props }) => <p className="whitespace-pre-wrap text-sm">{props.text}</p>,
    Image: ({ props }) => (
      <span className="flex items-center gap-2 text-muted-foreground text-sm">
        <ImageIcon className="size-4" />
        {props.alt}
      </span>
    ),
    Map: () => <MapIcon className="h-16 w-full text-muted-foreground" />,
    Chart: () => <ChartNoAxesCombinedIcon className="h-16 w-full text-muted-foreground" />,
    Media: ({ props }) => (
      <span className="flex items-center gap-2 text-muted-foreground text-sm">
        <ImageIcon className="size-4" />
        {props.alt}
      </span>
    ),
    FileUpload: ({ props }) => (
      <span className="flex items-center gap-2 text-sm">
        <UploadIcon className="size-4" />
        {props.label}
      </span>
    ),
    FileDownload: ({ props }) => (
      <span className="flex items-center gap-2 text-sm">
        <DownloadIcon className="size-4" />
        {props.label || props.name}
      </span>
    ),
  });
}
