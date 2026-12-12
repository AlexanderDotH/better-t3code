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
import { isAgentThreadButton } from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react";
import { ChartNoAxesCombinedIcon, ChevronDownIcon, ImageIcon, UploadIcon } from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type * as z from "zod";

import ChatMarkdown from "../ChatMarkdown";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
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
import { isMicroMotionActive } from "../../microMotion";
import { AgentUiUploaderContext } from "./context";

/** Set by AgentUiView: how links open and why `@ToAssistant` cannot send right now. */
export interface AgentUiActionHost {
  readonly openUrl: (url: string) => void;
  readonly continueDisabledReason: string | null;
}
export const AgentUiActionHostContext = createContext<AgentUiActionHost>({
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
  // The schema also admits OpenUI's legacy action objects; the parser emits action plans.
  const action = props.action as Parameters<typeof triggerAction>[2];
  if (isAgentThreadButton(action)) return null;
  const plan = action as { steps?: ReadonlyArray<{ type: string }> } | undefined;
  const continues =
    plan?.steps === undefined || plan.steps.some((step) => step.type === "continue_conversation");
  const blockedReason = continues ? continueDisabledReason : null;
  const button = (
    <Button
      type="button"
      size="sm"
      variant={
        props.variant === "secondary"
          ? "outline"
          : props.variant === "destructive"
            ? "destructive"
            : "default"
      }
      disabled={streaming || blockedReason !== null}
      onClick={() => void triggerAction(props.label, formName, action)}
    >
      {props.label}
    </Button>
  );
  return blockedReason === null ? (
    <span className="inline-flex self-start">{button}</span>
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
  const [selected, setSelected] = useState(0);
  const current = sections[Math.min(selected, sections.length - 1)];
  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        variant="segmented"
        value={[String(Math.min(selected, sections.length - 1))]}
        onValueChange={(next) => {
          if (next[0] !== undefined) setSelected(Number(next[0]));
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
  const options = props.options ?? [];
  const value = typeof field.value === "string" ? field.value : (options[0] ?? "");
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
          <option key={option} value={option}>
            {option}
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

const AgentUiFileUpload: Renderers["FileUpload"] = ({ props }) => {
  const gt = useGT();
  const upload = use(AgentUiUploaderContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={upload === null}
          className="min-w-0 max-w-full"
          onClick={() => inputRef.current?.click()}
        >
          <UploadIcon />
          <span className="truncate">{props.label}</span>
        </Button>
        {status ? <span className="text-muted-foreground text-xs">{status}</span> : null}
      </div>
      {upload === null ? (
        <span className="text-muted-foreground text-xs">{gt`Save this app to attach files.`}</span>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={props.accept}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || upload === null) return;
          setStatus(gt`Uploading ${{ name: file.name }}…`);
          const failed = await upload(file).then(
            () => false,
            () => true,
          );
          setStatus(failed ? gt`Could not attach ${{ name: file.name }}.` : file.name);
        }}
      />
    </div>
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

const AgentUiChart: Renderers["Chart"] = ({ props }) => {
  const theme = useRenderedAppearance();
  const source = JSON.stringify(props.spec ?? {});
  return (
    <RenderErrorBoundary resetKeys={[source, theme]} fallback={null}>
      <Suspense fallback={null}>
        <VisualizationBlock format="vega-lite" source={source} theme={theme} />
      </Suspense>
    </RenderErrorBoundary>
  );
};

const renderers: Renderers = {
  Stack: ({ props, renderNode }) => (
    <div className={cn("flex min-w-0 flex-col", GAP[props.gap ?? "m"])}>
      {renderNode(props.children)}
    </div>
  ),
  Row: ({ props, renderNode }) => (
    <div className={cn("flex min-w-0 flex-wrap items-center", GAP[props.gap ?? "m"])}>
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
  Markdown: ({ props }) => (
    <ChatMarkdown text={typeof props.text === "string" ? props.text : ""} cwd={undefined} />
  ),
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
        aria-label={props.name}
      >
        {renderNode(props.fields)}
        <div className="flex flex-wrap gap-2">{renderNode(props.buttons)}</div>
      </form>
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
      <div className="flex flex-col gap-1">
        {props.label ? (
          <div className="flex justify-between text-muted-foreground text-xs">
            <span>{props.label}</span>
            <span className="tabular-nums">{Math.round(value)}%</span>
          </div>
        ) : null}
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          aria-label={props.label}
          className="h-1.5 overflow-hidden rounded-full bg-input"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
        </div>
      </div>
    );
  },
  Alert: ({ props }) => (
    <Alert variant={props.variant ?? "info"}>
      {props.title ? <AlertTitle>{props.title}</AlertTitle> : null}
      <AlertDescription>{props.text}</AlertDescription>
    </Alert>
  ),
  Chart: AgentUiChart,
  FileUpload: AgentUiFileUpload,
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
    Chart: () => <ChartNoAxesCombinedIcon className="h-16 w-full text-muted-foreground" />,
    FileUpload: ({ props }) => (
      <span className="flex items-center gap-2 text-sm">
        <UploadIcon className="size-4" />
        {props.label}
      </span>
    ),
  });
}
