import { useDataSources, useTriggerAction } from "@openuidev/react-lang";
import { T, useGT } from "gt-react";
import { FileCheckIcon, MapIcon, UploadIcon } from "lucide-react";
import { lazy, Suspense, use, useId, useRef, useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { AgentUiFileReaderContext, AgentUiUploaderContext, type AgentUiUploader } from "./context";

export function ProgressBar({
  value,
  label,
}: {
  readonly value: number;
  readonly label?: string | undefined;
}) {
  const percent = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      {label ? (
        <div className="flex justify-between gap-3 text-muted-foreground text-xs">
          <span className="min-w-0 wrap-anywhere">{label}</span>
          <span className="tabular-nums">{Math.round(percent)}%</span>
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-label={label}
        className="h-1.5 overflow-hidden rounded-full bg-input"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** Whether a dropped file fits `accept`, which a browser only applies to its file picker. */
function isAccepted(file: File, accept: string | undefined) {
  const rules = (accept ?? "")
    .split(",")
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean);
  if (rules.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return rules.some((rule) =>
    rule.startsWith(".")
      ? name.endsWith(rule)
      : rule.endsWith("/*")
        ? type.startsWith(rule.slice(0, -1))
        : type === rule,
  );
}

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

interface FileUploadProps {
  readonly label: string;
  readonly accept: string | undefined;
  /** The last attached file. */
  readonly fileName: string;
  readonly onAttached: (name: string) => void;
}

function UploadButton({
  label,
  accept,
  fileName,
  upload,
  onAttached,
}: FileUploadProps & { readonly upload: AgentUiUploader | null }) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const shown = status ?? fileName;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={upload === null}
        className="min-w-0 max-w-full"
        onClick={() => inputRef.current?.click()}
      >
        <UploadIcon />
        <span className="truncate">{label}</span>
      </Button>
      {shown ? <span className="text-muted-foreground text-xs">{shown}</span> : null}
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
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
          if (!failed) onAttached(file.name);
        }}
      />
    </div>
  );
}

type DropState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "uploading";
      readonly name: string;
      readonly sizeBytes: number;
      readonly percent: number;
      readonly cancel: () => void;
    }
  | { readonly kind: "failed"; readonly text: string };

function DropZone({
  label,
  accept,
  fileName,
  upload,
  onAttached,
}: FileUploadProps & { readonly upload: AgentUiUploader | null }) {
  const gt = useGT();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<DropState>({ kind: "idle" });
  const [isOver, setIsOver] = useState(false);
  const isUploading = state.kind === "uploading";

  const attach = async (file: File | undefined) => {
    if (!file || upload === null || isUploading) return;
    if (!isAccepted(file, accept)) {
      setState({
        kind: "failed",
        text: gt`${{ name: file.name }} does not fit here. Choose a file of this type: ${{ types: accept ?? "" }}`,
      });
      return;
    }
    const controller = new AbortController();
    const show = (percent: number) =>
      setState({
        kind: "uploading",
        name: file.name,
        sizeBytes: file.size,
        percent,
        cancel: () => controller.abort(),
      });
    show(0);
    const failure = await upload(file, { signal: controller.signal, onProgress: show }).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    if (failure === null) {
      setState({ kind: "idle" });
      onAttached(file.name);
    } else if (controller.signal.aborted) setState({ kind: "idle" });
    else setState({ kind: "failed", text: failure });
  };

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        // Keeps the drop here: the page around it would otherwise open or attach the file.
        event.preventDefault();
        event.stopPropagation();
        const accepts = upload !== null && !isUploading;
        event.dataTransfer.dropEffect = accepts ? "copy" : "none";
        setIsOver(accepts);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setIsOver(false);
        void attach(event.dataTransfer.files[0]);
      }}
      className={cn(
        "flex min-w-0 flex-col items-center gap-2 rounded-lg border border-border border-dashed px-4 py-6 text-center transition-colors",
        isOver && "border-primary bg-primary/5",
      )}
    >
      {state.kind === "uploading" ? (
        <div className="flex w-full max-w-md flex-col items-center gap-3">
          <ProgressBar
            value={state.percent}
            label={gt`Uploading ${{ name: state.name }} (${{ size: formatBytes(state.sizeBytes) }})`}
          />
          <Button type="button" size="sm" variant="outline" onClick={state.cancel}>
            <T>Cancel</T>
          </Button>
        </div>
      ) : (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={upload === null}
            aria-describedby={hintId}
            className="min-w-0 max-w-full"
            onClick={() => inputRef.current?.click()}
          >
            <UploadIcon />
            <span className="truncate">{label}</span>
          </Button>
          <p id={hintId} className="text-muted-foreground text-xs">
            {isOver ? (
              <T>Drop the file to attach it</T>
            ) : upload === null ? (
              <T>Save this app to attach files.</T>
            ) : (
              <T>or drop it here</T>
            )}
          </p>
          {state.kind === "failed" ? (
            <p role="alert" className="text-destructive-foreground text-xs wrap-anywhere">
              {state.text}
            </p>
          ) : fileName ? (
            <p role="status" className="flex min-w-0 items-center gap-1.5 text-xs">
              <FileCheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
              <span className="min-w-0 wrap-anywhere">{fileName}</span>
            </p>
          ) : null}
        </>
      )}
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void attach(file);
        }}
      />
    </div>
  );
}

const TimelineMap = lazy(() => import("./TimelineMap"));

function TimelinePreview({ fileName }: { readonly fileName: string }) {
  const gt = useGT();
  const read = use(AgentUiFileReaderContext);
  const queries = useDataSources()?.queries;
  const [opened, setOpened] = useState("");
  const files = Object.values(queries ?? {}).find((q) => q.toolName === "files")?.data;
  const timelines = Array.isArray(files)
    ? files
        .filter(
          (f): f is { name: string; uploadedAt: string } =>
            typeof f?.name === "string" &&
            typeof f.uploadedAt === "string" &&
            /^(zeitachse|timeline|location[- ]history).*\.json$/i.test(f.name),
        )
        .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
    : [];
  const file = fileName ? timelines.find((f) => f.name === fileName) : timelines[0];
  if (!read || !file) return null;
  const key = file.name + file.uploadedAt;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={key === opened}
          onClick={() => setOpened(key === opened ? "" : key)}
        >
          <MapIcon />
          {key === opened ? gt`Close map` : gt`Show timeline on map`}
        </Button>
        <span className="truncate text-xs text-muted-foreground">{file.name}</span>
      </div>
      {key === opened ? (
        <Suspense fallback={null}>
          <TimelineMap name={file.name} read={read} />
        </Suspense>
      ) : null}
    </div>
  );
}

export function AgentUiFileUpload({
  isDropZone,
  onAttached,
  ...props
}: FileUploadProps & { readonly isDropZone: boolean }) {
  const gt = useGT();
  const upload = use(AgentUiUploaderContext);
  const refreshFiles = useRefreshFileQueries();
  const attached = (name: string) => {
    onAttached(name);
    refreshFiles();
  };
  const preview = props.accept?.includes(".json") ? (
    <TimelinePreview fileName={props.fileName} />
  ) : null;
  if (isDropZone)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {preview}
        <DropZone {...props} upload={upload} onAttached={attached} />
      </div>
    );
  return (
    <div className="flex flex-col gap-1.5">
      {preview}
      <UploadButton {...props} upload={upload} onAttached={attached} />
      {upload === null ? (
        <span className="text-muted-foreground text-xs">{gt`Save this app to attach files.`}</span>
      ) : null}
    </div>
  );
}
