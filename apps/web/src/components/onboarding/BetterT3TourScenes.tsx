import { useGT } from "gt-react";
import {
  BlocksIcon,
  BookOpenIcon,
  BotIcon,
  CircleCheckIcon,
  CircleXIcon,
  FileCodeIcon,
  FileSearchIcon,
  FingerprintIcon,
  GitCommitHorizontalIcon,
  GlobeIcon,
  HashIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LockKeyholeIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  ShieldXIcon,
  TimerIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Switch } from "../ui/switch";

function Stage({ children }: { children: ReactNode }) {
  return (
    <div
      data-tour-stage=""
      className="relative flex min-h-48 items-center justify-center px-3 py-3 @min-[30rem]/tour:min-h-60 @min-[30rem]/tour:px-8 @min-[30rem]/tour:py-5"
    >
      {children}
    </div>
  );
}

function Result({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-16 flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card px-4 py-3 text-xs">
      {children}
    </div>
  );
}

// Stands in for text the demo does not need: the scenes show how a feature behaves, not a case.
function Bar({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("block h-1.5 rounded-full bg-current opacity-25", className)} />
  );
}

export function ExtensionScene() {
  const gt = useGT();
  const [enabled, setEnabled] = useState(true);
  return (
    <>
      <Stage>
        <div className="relative grid w-full max-w-xl grid-cols-1 items-center gap-y-3 @min-[31rem]/tour:grid-cols-[minmax(0,1fr)_12%_minmax(0,1.4fr)]">
          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card p-3 shadow-sm @min-[31rem]/tour:flex-col @min-[31rem]/tour:py-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary @min-[31rem]/tour:size-12">
              <BlocksIcon className="size-5 @min-[31rem]/tour:size-7" />
            </span>
            <span className="min-w-0 flex-1 text-xs font-medium @min-[31rem]/tour:flex-none @min-[31rem]/tour:text-center">
              {gt`Your extension`}
            </span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          <div aria-hidden className="hidden h-px bg-border @min-[31rem]/tour:block">
            {enabled && <div data-cue="bridge" className="h-full origin-left bg-primary" />}
          </div>
          <div
            aria-hidden
            className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
          >
            <div className="flex h-10 items-center gap-2 border-b border-border/70 bg-muted/40 px-3">
              <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
              <Bar className="w-20" />
              {enabled && (
                <span
                  data-cue="tally"
                  className="ms-auto flex h-6 items-center gap-1.5 rounded-md bg-primary/10 px-2 text-primary"
                >
                  <BlocksIcon className="size-3.5" />
                  <Bar className="w-7 opacity-50" />
                </span>
              )}
            </div>
            <div className="grid min-h-32 content-center gap-2.5 p-3">
              <div className="justify-self-end rounded-lg rounded-ee-sm bg-primary px-3 py-2.5 text-primary-foreground">
                <Bar className="w-24 opacity-70" />
              </div>
              {enabled && (
                <div
                  data-cue="source"
                  className="flex h-8 items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 text-primary"
                >
                  <BlocksIcon className="size-3.5 shrink-0" />
                  <Bar className="flex-1 opacity-40" />
                </div>
              )}
              <div className="grid gap-2 py-1">
                <Bar className="w-11/12" />
                <Bar className={enabled ? "w-3/4" : "w-1/2"} />
              </div>
            </div>
          </div>
        </div>
      </Stage>
      <Result>
        <div role="status" className="flex items-center gap-2">
          <BotIcon className="size-4 shrink-0 text-muted-foreground" />
          {enabled
            ? gt`The extension is active in every chat of this project.`
            : gt`The extension is off for this project.`}
        </div>
      </Result>
    </>
  );
}

const searchSeconds = [19, 28, 24];

export function FetchScene() {
  const gt = useGT();
  const [parallel, setParallel] = useState(true);
  const total = searchSeconds.reduce((sum, seconds) => sum + seconds, 0);
  const elapsed = parallel ? Math.max(...searchSeconds) : total;
  const duration = (seconds: number) => gt({ context: "elapsed time, seconds" })`${{ seconds }}s`;
  return (
    <>
      <Stage>
        <div className="relative grid w-full max-w-xl gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-medium">
              <Switch checked={parallel} onCheckedChange={setParallel} />
              {gt`Parallel searches`}
            </label>
            <span role="status" className="flex items-center gap-1.5 font-medium tabular-nums">
              <TimerIcon className="size-4 text-muted-foreground" />
              {gt`Elapsed time`}
              <span key={elapsed} data-cue="tally" className="font-mono text-sm">
                {duration(elapsed)}
              </span>
            </span>
          </div>
          {searchSeconds.map((seconds, index) => {
            const start = parallel
              ? 0
              : searchSeconds.slice(0, index).reduce((sum, earlier) => sum + earlier, 0);
            return (
              <div
                key={seconds}
                className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-xs @min-[26rem]/tour:min-h-11 @min-[26rem]/tour:grid-cols-[7.5rem_1fr_3rem]"
              >
                <span className="flex items-center gap-2 font-medium">
                  <FileSearchIcon className="size-4 text-muted-foreground" />
                  {gt({ context: "numbered subagent" })`Agent ${{ number: index + 1 }}`}
                </span>
                <span
                  aria-hidden
                  className="col-span-full row-start-2 h-2 rounded-full bg-muted @min-[26rem]/tour:col-span-1 @min-[26rem]/tour:row-start-auto"
                >
                  <span
                    key={String(parallel)}
                    data-cue="search"
                    className="block h-full origin-left rounded-full bg-primary"
                    style={{
                      marginInlineStart: `${(start / total) * 100}%`,
                      width: `${(seconds / total) * 100}%`,
                      animationDelay: `calc(${start * 36} * var(--beat))`,
                      animationDuration: `calc(${seconds * 36} * var(--beat))`,
                    }}
                  />
                </span>
                <span className="text-end font-mono tabular-nums">{duration(seconds)}</span>
              </div>
            );
          })}
        </div>
      </Stage>
      <Result>
        <div className="flex items-center gap-2">
          <BotIcon className="size-4 shrink-0 text-muted-foreground" />
          {gt`Fetch agents only read. The main agent starts with what they found.`}
        </div>
      </Result>
    </>
  );
}

function ReviewPaths() {
  return (
    <svg
      viewBox="0 0 160 168"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden
      className="h-full w-full text-primary"
    >
      {["M0 24 C84 24 72 84 160 84", "M0 84 H160", "M0 144 C84 144 72 84 160 84"].map((d) => (
        <g key={d}>
          <path d={d} stroke="currentColor" opacity=".18" vectorEffect="non-scaling-stroke" />
          <path data-cue="route" d={d} stroke="currentColor" strokeWidth="2" pathLength={1} />
        </g>
      ))}
      <path
        d="M160 89 Q80 119 0 89"
        stroke="currentColor"
        strokeWidth="2"
        pathLength={1}
        data-cue="return"
        className="text-warning"
      />
    </svg>
  );
}

export function DeepPlanScene() {
  const gt = useGT();
  const [first, setFirst] = useState(false);
  return (
    <div data-review={first ? "first" : "fixed"}>
      <Stage>
        <div className="relative grid w-full max-w-xl grid-cols-[minmax(0,3fr)_1fr_4.25rem] items-center @min-[24rem]/tour:grid-cols-[minmax(0,1.6fr)_1fr_6rem]">
          <div className="grid gap-3">
            {[1, 2, 3].map((number) => (
              <div
                key={number}
                data-lane={number === 2 ? "redo" : "other"}
                className="relative flex h-12 items-center gap-2.5 overflow-hidden rounded-lg border border-border bg-card px-2.5 shadow-xs @min-[30rem]/tour:px-3"
              >
                <span className="shrink-0 text-xs font-medium">{gt`Step ${{ number }}`}</span>
                <Bar className="min-w-0 flex-1" />
                {number === 2 && (
                  <RotateCcwIcon
                    data-cue="round"
                    className="hidden size-3.5 shrink-0 text-warning-foreground @min-[26rem]/tour:block"
                  />
                )}
                <span
                  data-cue="verdict"
                  className="relative flex size-4 shrink-0 items-center justify-center"
                >
                  {number === 2 && (
                    <CircleXIcon
                      data-cue="fail"
                      className="absolute size-4 text-warning-foreground"
                    />
                  )}
                  <CircleCheckIcon
                    data-cue="pass"
                    className="absolute size-4 text-success-foreground"
                  />
                </span>
                <div
                  data-cue="build"
                  className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-success"
                />
              </div>
            ))}
          </div>
          <div className="h-42">
            <ReviewPaths />
          </div>
          <div className="relative flex flex-col items-center">
            <div
              className="relative grid size-17 place-items-center @min-[24rem]/tour:size-24"
              aria-hidden
            >
              <svg
                viewBox="0 0 96 96"
                fill="none"
                className="absolute inset-0 size-full -rotate-90 text-primary"
              >
                <circle
                  cx="48"
                  cy="48"
                  r="46"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeDasharray="1 5"
                  opacity=".42"
                />
                <circle
                  data-cue="scan"
                  cx="48"
                  cy="48"
                  r="39"
                  stroke="currentColor"
                  strokeWidth="2"
                  pathLength={1}
                />
              </svg>
              <div
                data-cue="shield"
                className="grid size-11 place-items-center rounded-full bg-success/10 text-success-foreground @min-[24rem]/tour:size-15"
              >
                <ShieldXIcon
                  data-cue="fail"
                  className="col-start-1 row-start-1 size-6 @min-[24rem]/tour:size-8"
                />
                <ShieldCheckIcon
                  data-cue="pass"
                  className="col-start-1 row-start-1 size-6 @min-[24rem]/tour:size-8"
                />
              </div>
            </div>
            <span className="absolute bottom-full mb-1 text-center text-xs font-medium">{gt`Review`}</span>
            <div
              className="absolute top-full mt-1 grid text-xs font-medium tabular-nums"
              aria-live="polite"
            >
              <span
                data-cue="fail"
                aria-hidden={!first}
                className="col-start-1 row-start-1 text-warning-foreground"
              >
                2 / 3
              </span>
              <span
                data-cue="pass"
                aria-hidden={first}
                className="col-start-1 row-start-1 text-success-foreground"
              >
                3 / 3
              </span>
            </div>
          </div>
        </div>
      </Stage>
      <Result>
        <div aria-live="polite" className="grid">
          <span
            data-cue="fail"
            aria-hidden={!first}
            className="col-start-1 row-start-1 text-warning-foreground"
          >{gt`Step 2 failed the review and goes back to its agent.`}</span>
          <span
            data-cue="pass"
            aria-hidden={first}
            className="col-start-1 row-start-1"
          >{gt`All three steps passed the review.`}</span>
        </div>
        <Button size="sm-multiline" variant="outline" onClick={() => setFirst(!first)}>
          {first ? gt`See second review` : gt`See first review`}
        </Button>
      </Result>
    </div>
  );
}

const paths = [
  { keyword: "login", file: "login.tsx", line: 18 },
  { keyword: "session", file: "session.ts", line: 42 },
  { keyword: "logout", file: "logout.ts", line: 76 },
];
const files = [...paths, { file: "session.test.ts", line: 27 }];
const neighbors = [
  [0, 1],
  [1, 3],
  [2, 1],
];

export function KnowledgeScene() {
  const [keyword, setKeyword] = useState(1);
  const [selected, select] = useState(1);
  const hit = files[selected]!;
  return (
    <>
      <Stage>
        <div className="relative grid w-full max-w-xl grid-cols-[minmax(0,1fr)_13%_minmax(0,1.25fr)] items-center @min-[26rem]/tour:grid-cols-[minmax(0,1fr)_30%_minmax(0,1.25fr)]">
          <div className="grid gap-3">
            {paths.map((path, i) => (
              <div className="flex h-12 items-center justify-end" key={path.keyword}>
                <button
                  type="button"
                  onClick={() => {
                    setKeyword(i);
                    select(i);
                  }}
                  aria-pressed={keyword === i}
                  className="inline-flex h-9 min-w-0 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2 font-mono text-2xs font-medium text-muted-foreground shadow-xs outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:border-primary/60 aria-pressed:bg-primary/10 aria-pressed:text-foreground @min-[26rem]/tour:px-3.5 @min-[26rem]/tour:text-sm"
                >
                  <HashIcon className="size-3.5 shrink-0 text-primary" />
                  {path.keyword}
                </button>
              </div>
            ))}
          </div>
          <svg
            aria-hidden
            viewBox="0 0 160 168"
            preserveAspectRatio="none"
            fill="none"
            className="h-42 w-full"
          >
            {neighbors.flatMap((group, i) =>
              group.map((j) => {
                const active = i === keyword;
                const from = 24 + i * 60;
                const to = 18 + j * 44;
                return (
                  <path
                    key={`${i}-${j}`}
                    data-cue={active ? "connect" : undefined}
                    d={`M0 ${from} C80 ${from} 80 ${to} 160 ${to}`}
                    stroke="currentColor"
                    fill="none"
                    strokeWidth={active ? 2 : 1.5}
                    className={cn(
                      "text-muted-foreground/30",
                      active && (j === selected ? "text-primary" : "text-primary/55"),
                    )}
                    pathLength={1}
                  />
                );
              }),
            )}
          </svg>
          <div className="grid gap-2">
            {files.map((file, j) => {
              const related = neighbors[keyword]!.includes(j);
              return (
                <button
                  type="button"
                  key={file.file}
                  aria-pressed={selected === j}
                  onClick={() => {
                    select(j);
                    if (!related) setKeyword(neighbors.findIndex((group) => group.includes(j)));
                  }}
                  className={cn(
                    "relative flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 font-mono text-2xs text-muted-foreground shadow-xs outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none @min-[26rem]/tour:px-3 @min-[26rem]/tour:text-xs",
                    related && "border-primary/40 text-foreground",
                    selected === j && "border-success/50 bg-success/10 text-success-foreground",
                  )}
                >
                  <span className="absolute -left-1 size-2 rounded-full bg-current" />
                  <FileCodeIcon className="hidden size-4 shrink-0 @min-[26rem]/tour:block" />
                  <span className="min-w-0 truncate">{file.file}</span>
                  <span className="ms-auto hidden @min-[26rem]/tour:block">{file.line}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Stage>
      <Result>
        <div
          role="status"
          key={hit.file}
          data-cue="source"
          className="flex min-w-0 flex-1 items-center gap-x-4 font-mono"
        >
          <span className="shrink-0 text-muted-foreground">
            {hit.file}:{hit.line}
          </span>
          <Bar className="w-40 min-w-0" />
        </div>
      </Result>
    </>
  );
}

const savedSite = "example.com";
const otherSite = "example.org";

export function VaultScene() {
  const gt = useGT();
  const [allowed, setAllowed] = useState(true);
  return (
    <>
      <Stage>
        <div
          key={String(allowed)}
          className="relative grid w-full max-w-xl grid-cols-1 items-center gap-y-3 @min-[29rem]/tour:grid-cols-[minmax(0,1fr)_16%_minmax(0,1.35fr)]"
        >
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 shadow-sm @min-[29rem]/tour:flex-col @min-[29rem]/tour:py-5">
            <div className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary @min-[29rem]/tour:size-12">
              <FingerprintIcon className="size-6 @min-[29rem]/tour:size-8" />
            </div>
            <div className="min-w-0 @min-[29rem]/tour:text-center">
              <p className="text-sm font-medium">{gt`1Password`}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">{savedSite}</p>
            </div>
          </div>
          <div aria-hidden className="relative hidden h-px bg-border @min-[29rem]/tour:block">
            <div
              data-cue="bridge"
              className={cn("absolute inset-0 origin-left", allowed ? "bg-primary" : "bg-warning")}
            />
            <span
              data-cue={allowed ? "key" : "blocked"}
              className={cn(
                "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-background p-1.5 shadow-xs",
                allowed ? "text-primary" : "text-warning-foreground",
              )}
            >
              {allowed ? <KeyRoundIcon className="size-4" /> : <ShieldXIcon className="size-4" />}
            </span>
          </div>
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div
              className={cn(
                "flex items-center gap-2 border-b border-border/70 bg-muted/40 px-3 py-2.5 font-mono text-xs",
                allowed ? "text-muted-foreground" : "text-warning-foreground",
              )}
            >
              <GlobeIcon className="size-3.5" />
              {allowed ? savedSite : otherSite}
            </div>
            <div aria-hidden className="space-y-2 p-3">
              <div className="flex h-9 items-center rounded-md border border-input bg-background px-2.5">
                {allowed && <Bar className="w-28" />}
              </div>
              <div className="flex h-9 items-center gap-2 rounded-md border border-input bg-background px-2.5">
                <LockKeyholeIcon className="size-3.5 shrink-0 text-muted-foreground" />
                {allowed && (
                  <span data-cue="password" className="font-mono text-sm tracking-widest">
                    ••••••••••
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </Stage>
      <Result>
        <div
          role="status"
          key={String(allowed)}
          data-cue="login"
          className={cn(
            "flex items-center gap-2 font-medium",
            allowed ? "text-success-foreground" : "text-warning-foreground",
          )}
        >
          {allowed ? (
            <ShieldCheckIcon className="size-4 shrink-0" />
          ) : (
            <ShieldXIcon className="size-4 shrink-0" />
          )}
          {allowed ? gt`Login filled on the saved site` : gt`Different domain. Password withheld.`}
        </div>
        <Button size="sm-multiline" variant="outline" onClick={() => setAllowed(!allowed)}>
          {allowed ? gt`Try another domain` : gt`Use the saved site`}
        </Button>
      </Result>
    </>
  );
}

const itemWidths = ["w-32", "w-24", "w-28"];

export function AppScene() {
  const gt = useGT();
  const [done, setDone] = useState([0]);
  const [saved, setSaved] = useState(false);
  return (
    <>
      <Stage>
        <div className="relative w-full max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex h-10 items-center gap-2 border-b border-border/70 bg-muted/40 px-4">
            <LayoutGridIcon className="size-4 shrink-0 text-primary" />
            <Bar className="w-24" />
            <span
              role="status"
              className="ms-auto font-mono text-xs text-muted-foreground tabular-nums"
            >
              <span key={done.length} data-cue="tally" className="inline-block text-foreground">
                {done.length}
              </span>{" "}
              / {itemWidths.length}
            </span>
          </div>
          <div className="grid gap-1 p-3">
            <div aria-hidden className="mx-1 mb-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full origin-left rounded-full bg-success transition-transform duration-300 motion-reduce:transition-none"
                style={{ transform: `scaleX(${done.length / itemWidths.length})` }}
              />
            </div>
            {itemWidths.map((width, index) => {
              const checked = done.includes(index);
              return (
                <label
                  key={width}
                  className="flex h-9 cursor-pointer items-center gap-3 rounded-md px-1 hover:bg-muted/70"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(next) =>
                      setDone(next ? [...done, index] : done.filter((item) => item !== index))
                    }
                    aria-label={gt({
                      context: "numbered list entry",
                    })`Item ${{ number: index + 1 }}`}
                  />
                  <Bar className={cn(width, checked && "opacity-10")} />
                </label>
              );
            })}
          </div>
        </div>
      </Stage>
      <Result>
        <span
          key={String(saved)}
          role="status"
          data-cue="tally"
          className="flex items-center gap-2"
        >
          {saved ? (
            <CircleCheckIcon className="size-4 shrink-0 text-success-foreground" />
          ) : (
            <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          {saved ? gt`Saved in Apps for this demo` : gt`Preview in chat`}
        </span>
        <Button size="sm-multiline" variant="outline" onClick={() => setSaved(!saved)}>
          {saved ? gt`Undo` : gt`Save as app`}
        </Button>
      </Result>
    </>
  );
}

const changedFile = "login.ts";
const diffCommand = "git diff --cached";
const debugLine = 'console.log("debug");';
const additions = [
  { id: 1, width: "w-36" },
  { id: 2, code: debugLine },
  { id: 3, width: "w-24" },
];
const withoutDebugLine = [1, 3];

function DiffLine({ line }: { line: (typeof additions)[number] }) {
  return line.code ? (
    <span className="min-w-0 wrap-anywhere">{line.code}</span>
  ) : (
    <Bar className={cn(line.width, "opacity-50")} />
  );
}

function ContextLine({ selectable, className }: { selectable?: boolean; className: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "flex h-6 items-center gap-2 px-2 text-muted-foreground",
        selectable && "@min-[26rem]/tour:px-3",
      )}
    >
      {selectable && <span className="size-4.5 shrink-0 sm:size-4" />}
      <span className="invisible">+</span>
      <span className={cn("flex items-center", selectable && "@min-[26rem]/tour:ps-4")}>
        <Bar className={className} />
      </span>
    </div>
  );
}

export function GitScene() {
  const gt = useGT();
  const [selection, setSelected] = useState<number[] | null>(null);
  const selected = selection ?? withoutDebugLine;
  const debugLeftOut =
    selected.length === withoutDebugLine.length &&
    withoutDebugLine.every((id) => selected.includes(id));
  return (
    <>
      <Stage>
        <div
          data-intro={selection === null}
          className="relative grid w-full min-w-0 grid-cols-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm @min-[37rem]/tour:grid-cols-[1.05fr_1fr]"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2 font-mono text-xs">
              <FileCodeIcon className="size-4 text-muted-foreground" />
              {changedFile}
              <span className="ms-auto text-diff-addition-foreground">+{additions.length}</span>
            </div>
            <div className="space-y-0.5 py-1.5 font-mono text-2xs @min-[26rem]/tour:text-xs">
              <ContextLine selectable className="w-28" />
              {additions.map((line) => {
                const checked = selected.includes(line.id);
                return (
                  <label
                    key={line.id}
                    data-cue="line"
                    data-staged={checked}
                    className={cn(
                      "flex min-h-8 cursor-pointer items-center gap-2 px-2 py-1.5 transition-colors motion-reduce:transition-none @min-[26rem]/tour:px-3",
                      checked
                        ? "bg-diff-addition/12 text-diff-addition-foreground"
                        : "text-muted-foreground hover:bg-muted/70",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) =>
                        setSelected(
                          next ? [...selected, line.id] : selected.filter((id) => id !== line.id),
                        )
                      }
                      aria-label={gt({
                        context: "numbered line of code",
                      })`Line ${{ number: line.id }}`}
                    />
                    <span className="text-diff-addition-foreground">+</span>
                    <span className="flex min-w-0 items-center @min-[26rem]/tour:ps-4">
                      <DiffLine line={line} />
                    </span>
                  </label>
                );
              })}
              <ContextLine selectable className="w-10" />
            </div>
          </div>
          <div
            aria-hidden
            className="hidden min-w-0 border-s border-border bg-background/80 font-mono text-xs @min-[37rem]/tour:block"
          >
            <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
              <GitCommitHorizontalIcon className="size-4 text-primary" />
              {diffCommand}
              <span className="ms-auto text-diff-addition-foreground">+{selected.length}</span>
            </div>
            {selected.length > 0 && (
              <div className="space-y-0.5 py-1.5">
                <ContextLine className="w-28" />
                {additions.map(
                  (line) =>
                    selected.includes(line.id) && (
                      <div
                        key={line.id}
                        data-cue="staged"
                        className="flex min-h-8 items-center gap-2 bg-diff-addition/10 px-2 text-diff-addition-foreground"
                      >
                        <span>+</span>
                        <DiffLine line={line} />
                      </div>
                    ),
                )}
                <ContextLine className="w-10" />
              </div>
            )}
          </div>
        </div>
      </Stage>
      <Result>
        <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 font-medium">
          <span className="flex items-center gap-1.5">
            <GitCommitHorizontalIcon className="size-4 text-primary" />
            {gt`Staged`}
            <span
              key={selected.length}
              data-cue="tally"
              className="font-mono text-diff-addition-foreground"
            >
              +{selected.length}
            </span>
          </span>
          <span className="text-muted-foreground">
            {gt`Unstaged`} <span className="font-mono">+{additions.length - selected.length}</span>
          </span>
        </div>
        <Button
          size="sm-multiline"
          variant="outline"
          onClick={() =>
            setSelected(debugLeftOut ? additions.map((line) => line.id) : withoutDebugLine)
          }
        >
          {debugLeftOut ? gt`Stage all` : gt`Leave out the debug line`}
        </Button>
      </Result>
    </>
  );
}

export function MemoryScene() {
  const gt = useGT();
  const [remember, setRemember] = useState(true);
  return (
    <>
      <Stage>
        <div className="relative grid w-full max-w-md gap-3 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <MessageSquareIcon className="size-4" />
            {gt`New thread`}
          </div>
          <div
            aria-hidden
            data-cue="line"
            className="grid gap-2 justify-self-end rounded-xl rounded-ee-sm bg-primary px-3.5 py-3 text-primary-foreground"
          >
            <Bar className="w-40 opacity-70" />
            <Bar className="w-24 opacity-70" />
          </div>
          <div
            key={String(remember)}
            role="status"
            data-cue="source"
            className="me-5 grid max-w-64 gap-2.5 rounded-xl rounded-es-sm border border-border bg-card p-3 shadow-xs"
          >
            <span
              className={cn(
                "flex items-center gap-1.5 font-medium",
                remember ? "text-success-foreground" : "text-muted-foreground",
              )}
            >
              {remember ? (
                <BookOpenIcon className="size-3.5 shrink-0" />
              ) : (
                <FileSearchIcon className="size-3.5 shrink-0" />
              )}
              {remember ? gt`Answers from project memory` : gt`Has to search the project first`}
            </span>
            <Bar className="w-full" />
            <Bar className={cn("w-2/3", !remember && "invisible")} />
          </div>
        </div>
      </Stage>
      <Result>
        <label className="flex w-full cursor-pointer items-center gap-2">
          <BookOpenIcon className="size-4 shrink-0 text-primary" />
          <span className="flex-1">{gt`Keep the note in project memory`}</span>
          <Switch checked={remember} onCheckedChange={setRemember} />
        </label>
      </Result>
    </>
  );
}
