import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { THREAD_AI_SEARCH_DESCRIPTION_MAX_LENGTH } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  InfoIcon,
  MessageSquareIcon,
  ScanSearchIcon,
} from "lucide-react";
import { useDeferredValue, useState, type KeyboardEvent, type ReactNode } from "react";

import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import { m } from "../../betterT3/messages";
import { cn, isMacPlatform } from "../../lib/utils";
import { useHiddenThreadKeys } from "../../state/entities";
import {
  type ThreadAiSearchStage,
  useThreadAiSearch,
  useThreadAiSearchEnvironmentIds,
} from "../../state/threadAiSearch";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { filterCommandPaletteGroups, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { useProjectLookups } from "../CommandPaletteLookups";
import { useCommandPaletteThreadItems } from "../CommandPaletteThreadItems";
import { SearchMatchHintLine, ThreadSearchMatchExcerpt } from "../ThreadSearchMatch";
import { Kbd, KbdGroup } from "../ui/kbd";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";

type SpotlightRow =
  | { readonly kind: "ask"; readonly key: string }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly ai: boolean;
      readonly title: string;
      readonly titleLeading?: ReactNode;
      readonly context: string | null;
      readonly timestamp: string | null;
      readonly detail: ReactNode;
      readonly open: () => Promise<void>;
    };

const ASK_AI_KEY = "ask-ai";
const AI_STEPS: ReadonlyArray<Exclude<ThreadAiSearchStage, "done">> = [
  "planning",
  "searching",
  "ranking",
];

function threadRowFromItem(item: CommandPaletteActionItem): SpotlightRow {
  const detail = item.threadContentMatch ? (
    <ThreadSearchMatchExcerpt match={item.threadContentMatch} />
  ) : item.matchHint ? (
    <SearchMatchHintLine hint={item.matchHint} />
  ) : (
    <span className="truncate text-xs text-muted-foreground/80">{item.description}</span>
  );
  return {
    kind: "thread",
    key: item.value,
    ai: false,
    title: typeof item.title === "string" ? item.title : (item.searchTitle ?? ""),
    titleLeading: item.titleLeadingContent,
    context:
      item.threadContentMatch || item.matchHint ? (item.threadSearch?.projectTitle ?? null) : null,
    timestamp: item.timestamp ?? null,
    detail,
    open: item.run,
  };
}

function AiProgress(props: { stage: ThreadAiSearchStage; queries: ReadonlyArray<string> }) {
  const gt = useGT();
  const current = props.stage === "done" ? AI_STEPS.length : AI_STEPS.indexOf(props.stage);
  const labels = {
    planning: gt`Finding search terms`,
    searching: gt`Searching threads`,
    ranking: gt`Ranking matches`,
  };
  return (
    <div className="flex flex-col gap-1.5">
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {AI_STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === current ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5",
              index < current && "text-muted-foreground",
              index === current && "font-medium text-foreground",
              index > current && "text-muted-foreground/55",
            )}
          >
            {index < current ? (
              <CheckIcon className="size-3.5 text-success-foreground" />
            ) : index === current ? (
              <CircleDotIcon className="size-3.5 text-info-foreground" />
            ) : (
              <CircleIcon className="size-3.5" />
            )}
            {labels[step]}
          </li>
        ))}
      </ol>
      {props.queries.length > 0 ? <AiQueries queries={props.queries} /> : null}
    </div>
  );
}

function AiQueries(props: { queries: ReadonlyArray<string> }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground">
      <T>Searched for</T>
      {props.queries.map((query) => (
        <span
          key={query}
          className="max-w-48 truncate rounded-md bg-foreground/[0.06] px-1.5 py-px text-foreground/80"
        >
          {query}
        </span>
      ))}
    </div>
  );
}

function AiNotice(props: { children: ReactNode; queries?: ReadonlyArray<string> }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-start gap-1.5 text-muted-foreground">
        <InfoIcon className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0">{props.children}</span>
      </p>
      {props.queries && props.queries.length > 0 ? <AiQueries queries={props.queries} /> : null}
    </div>
  );
}

function SpotlightThreadRow(props: {
  row: Extract<SpotlightRow, { kind: "thread" }>;
  selected: boolean;
  scrollIntoView: boolean;
  onHover: () => void;
  onActivate: () => void;
}) {
  const { row } = props;
  return (
    <button
      type="button"
      data-spotlight-row={row.key}
      data-selected={props.selected || undefined}
      ref={props.selected && props.scrollIntoView ? scrollRowIntoView : undefined}
      className={cn(
        "flex w-full min-w-0 items-start gap-3 rounded-lg px-3 py-2 text-left outline-none",
        props.selected ? "bg-accent text-accent-foreground" : "text-foreground",
      )}
      onMouseMove={props.onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onActivate}
    >
      {row.ai ? (
        <BotIcon className="mt-0.5 size-4 shrink-0 text-info-foreground" />
      ) : (
        <MessageSquareIcon className="mt-0.5 size-4 shrink-0 text-icon-muted" />
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          {row.titleLeading}
          <span className="truncate font-medium" dir={textDirection(row.title)}>
            {row.title}
          </span>
        </span>
        <span className="flex min-w-0">{row.detail}</span>
      </span>
      <span className="flex max-w-[38%] shrink-0 flex-col items-end gap-0.5 pt-0.5 text-xs text-muted-foreground/75">
        {row.timestamp ? <span className="tabular-nums">{row.timestamp}</span> : null}
        {row.context ? <span className="max-w-full truncate">{row.context}</span> : null}
      </span>
    </button>
  );
}

function scrollRowIntoView(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

/** A Spotlight-like search over every thread, with an explicit AI step for descriptions. */
export function ThreadSpotlight(props: { readonly setOpen: (open: boolean) => void }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [aiDescription, setAiDescription] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [keyboardMoved, setKeyboardMoved] = useState(false);
  const routeRef = useThreadRouteRef();
  const deferredQuery = useDeferredValue(query);
  const { threadItems, threadMessageItems, now } = useCommandPaletteThreadItems({
    activeThread: routeRef
      ? { environmentId: routeRef.environmentId, id: routeRef.threadId }
      : null,
    threadSearchQuery: deferredQuery,
  });
  const description = query.trim().slice(0, THREAD_AI_SEARCH_DESCRIPTION_MAX_LENGTH).trim();
  const aiEnvironmentIds = useThreadAiSearchEnvironmentIds();
  const canAskAi = aiEnvironmentIds.length > 0 && description.length >= 2;
  // Editing the text stops the AI run; typing it back shows the finished answer again.
  const aiQuery = aiDescription !== null && aiDescription === description ? aiDescription : null;
  const ai = useThreadAiSearch(aiEnvironmentIds, aiQuery);
  const hiddenKeys = useHiddenThreadKeys();
  const { projectByKey } = useProjectLookups();
  const modKey = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";

  const instantItems =
    deferredQuery.trim().length === 0
      ? []
      : filterCommandPaletteGroups(
          {
            activeGroups: [],
            query: deferredQuery,
            isInSubmenu: false,
            projectSearchItems: [],
            threadSearchItems: threadItems,
            threadMessageItems,
            now,
          },
          messages,
        )
          .flatMap((group) => group.items)
          .filter((item): item is CommandPaletteActionItem => item.kind === "action");
  const itemByValue = new Map(threadItems.map((item) => [item.value, item]));

  const aiQueryText = ai?.queries.join(" ") ?? "";
  const aiRows: SpotlightRow[] = (ai?.matches ?? [])
    .filter(
      (match) => !hiddenKeys.has(threadKey(scopeThreadRef(match.environmentId, match.threadId))),
    )
    .map((match) => {
      const value = `thread:${match.environmentId}:${match.threadId}`;
      const item = itemByValue.get(value);
      const project = projectByKey.get(`${match.environmentId}:${match.projectId}`);
      return {
        kind: "thread",
        key: value,
        ai: match.reason !== undefined,
        title: item && typeof item.title === "string" ? item.title : match.title,
        titleLeading: item?.titleLeadingContent,
        context: project?.title ?? null,
        timestamp:
          item?.timestamp ??
          (match.updatedAt ? formatRelativeTimeLabel(match.updatedAt, undefined, messages) : null),
        detail:
          match.reason !== undefined ? (
            <span className="truncate text-xs text-muted-foreground">{match.reason}</span>
          ) : match.snippet !== undefined && match.source !== "title" ? (
            <ThreadSearchMatchExcerpt
              match={{ source: match.source, snippet: match.snippet, query: aiQueryText }}
            />
          ) : null,
        open: async () => {
          if (item) return item.run();
          await navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(scopeThreadRef(match.environmentId, match.threadId)),
          });
        },
      } satisfies SpotlightRow;
    });
  const aiKeys = new Set(aiRows.map((row) => row.key));
  const rows: SpotlightRow[] = [
    ...(canAskAi && aiQuery === null ? [{ kind: "ask" as const, key: ASK_AI_KEY }] : []),
    ...aiRows,
    ...instantItems.filter((item) => !aiKeys.has(item.value)).map(threadRowFromItem),
  ];
  const firstOtherIndex = aiRows.length > 0 && rows.length > aiRows.length ? aiRows.length : -1;
  const selected =
    rows.find((row) => row.key === selectedKey) ??
    rows.find((row) => row.kind === "thread") ??
    rows[0] ??
    null;
  const selectedIndex = selected === null ? -1 : rows.indexOf(selected);

  const askAi = () => {
    if (!canAskAi) return;
    setAiDescription(description);
    setSelectedKey(null);
  };
  const activate = (row: SpotlightRow) => {
    if (row.kind === "ask") {
      askAi();
      return;
    }
    props.setOpen(false);
    void row.open().catch((error: unknown) => {
      toastManager.add({
        type: "error",
        title: gt`Unable to open thread`,
        description: thrownErrorMessage(error, m) ?? gt`An unexpected error occurred.`,
      });
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length > 0) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setKeyboardMoved(true);
      setSelectedKey(rows[(selectedIndex + step + rows.length) % rows.length]!.key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (mod) askAi();
      else if (selected !== null) activate(selected);
    }
  };

  const aiStatus =
    ai === null ? null : ai.failed ? (
      <AiNotice>
        <T>The AI search failed. The matches below come from the regular search.</T>
      </AiNotice>
    ) : ai.stage !== "done" ? (
      <AiProgress stage={ai.stage} queries={ai.queries} />
    ) : ai.skippedDetail !== null ? (
      <AiNotice queries={ai.queries}>
        <T>
          AI step skipped: <Var>{ai.skippedDetail}</Var> These are keyword matches.
        </T>
      </AiNotice>
    ) : aiRows.length === 0 ? (
      <AiNotice queries={ai.queries}>
        <T>The AI found no thread that matches this description.</T>
      </AiNotice>
    ) : (
      <AiQueries queries={ai.queries} />
    );

  const emptyMessage =
    rows.length > 0 || ai !== null ? null : query.trim().length === 0 ? (
      aiEnvironmentIds.length > 0 ? (
        <T>
          Search thread titles and messages, or describe a thread and press{" "}
          <Kbd>
            <Var>{modKey}</Var>
          </Kbd>
          <Kbd>Enter</Kbd> to ask AI.
        </T>
      ) : (
        <T>Search thread titles and messages.</T>
      )
    ) : (
      <T>No matching threads.</T>
    );

  return (
    <CommandPaletteContent
      aria-label={gt`Thread search`}
      footerActionLabel={gt`Open thread`}
      footerTrailing={
        canAskAi && aiQuery === null ? (
          <KbdGroup>
            <Kbd>{modKey}</Kbd>
            <Kbd>Enter</Kbd>
            <span>
              <T>Ask AI</T>
            </span>
          </KbdGroup>
        ) : null
      }
      inputProps={{
        variant: "spotlight",
        placeholder: gt`Search threads or describe one`,
        onKeyDown,
      }}
      mode="none"
      onValueChange={(next) => {
        setQuery(next);
        setSelectedKey(null);
        setKeyboardMoved(false);
      }}
      testId="thread-spotlight"
      value={query}
    >
      {aiStatus ? (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-foreground/[0.07] px-4 py-2.5 text-xs"
        >
          {aiStatus}
        </div>
      ) : null}
      {emptyMessage ? (
        <div className="px-6 py-8 text-center text-sm text-muted-foreground">{emptyMessage}</div>
      ) : rows.length === 0 ? null : (
        <ScrollArea className="max-h-[min(26rem,58vh)]" scrollFade>
          <div className="flex flex-col gap-0.5 p-2">
            {rows.map((row, index) => [
              index === firstOtherIndex ? (
                <div
                  key="other-heading"
                  className="px-3 pt-2.5 pb-1 text-xs font-medium text-muted-foreground"
                >
                  <T>More threads</T>
                </div>
              ) : null,
              row.kind === "ask" ? (
                <button
                  type="button"
                  key={row.key}
                  data-spotlight-row={row.key}
                  data-selected={row === selected || undefined}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none",
                    row === selected ? "bg-accent text-accent-foreground" : "text-foreground",
                  )}
                  onMouseMove={() => setSelectedKey(row.key)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={askAi}
                >
                  <ScanSearchIcon className="size-4 shrink-0 text-info-foreground" />
                  <span className="min-w-0 flex-1 truncate">{gt`Ask AI: ${{ description }}`}</span>
                  <KbdGroup className="shrink-0">
                    <Kbd>{modKey}</Kbd>
                    <Kbd>Enter</Kbd>
                  </KbdGroup>
                </button>
              ) : (
                <SpotlightThreadRow
                  key={row.key}
                  row={row}
                  selected={row === selected}
                  scrollIntoView={keyboardMoved}
                  onHover={() => setSelectedKey(row.key)}
                  onActivate={() => activate(row)}
                />
              ),
            ])}
          </div>
        </ScrollArea>
      )}
    </CommandPaletteContent>
  );
}
