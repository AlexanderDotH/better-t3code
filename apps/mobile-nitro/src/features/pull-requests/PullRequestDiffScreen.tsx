import { useAtomValue } from "@effect/atom-react";
import {
  pullRequestReviewKey,
  reviewDraftReplacement,
} from "@t3tools/client-runtime/pull-request-review-drafts";
import { isTestChangedFile } from "@t3tools/shared/changedFileKind";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import {
  SplitInspector,
  type SplitInspectorConfig,
  useCanUseSplitInspector,
  useOptionalSplitView,
} from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import { pullRequests } from "../../state/forge.ts";
import { usePullRequestReviewDraft } from "../../state/pullRequestReviewDrafts.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { preferencesAtom } from "../../state/preferences.ts";
import { useTheme } from "../../ui/theme.ts";
import { alert, chooseOption } from "../../ui/uikit.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { ChangedFilesInspectorPane } from "../review/ChangedFilesInspectorPane.tsx";
import { useReviewFileLayout } from "../review/useReviewFileLayout.ts";
import { getCachedNativeReviewDiffData } from "../review/nativeReviewDiffAdapter.ts";
import { type ReviewDiffHandle, ReviewDiffView } from "../review/ReviewDiffView.tsx";
import {
  pullRequestTarget,
  usePullRequestDiff,
  usePullRequestFilesViewed,
  withoutTestFiles,
} from "./pullRequestDiff.ts";
import { guideFocusedRows } from "@t3tools/client-runtime/review-guide-tour";
import { annotatePullRequestDiff, reviewPosition } from "./pullRequestDiffComments.ts";
import { usePullRequestPermissions } from "./pullRequestPermissions.ts";

/** Files opened or closed by hand; the rest follow their viewed mark (viewed files start closed). */
type FoldChoices = ReadonlyMap<string, boolean>;

/** apps/mobile's PullRequestFile route: the whole diff in the native surface, opened at `path`. */
export function PullRequestDiffScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const params = useRoute().params as DetailRoutes["PullRequestDiff"];
  const pullRequest = pullRequestTarget(params);
  const detail = AsyncResult.getOrElse(useAtomValue(pullRequests.detail(pullRequest)), () => null);
  const activity = AsyncResult.getOrElse(
    useAtomValue(pullRequests.activity(pullRequest)),
    () => null,
  );
  const permissions = usePullRequestPermissions(params.environmentId, detail);
  const reviewDraft = usePullRequestReviewDraft(params);
  const diff = usePullRequestDiff(params);
  const viewed = usePullRequestFilesViewed(params, detail);
  const [hideTests, setHideTests] = useState(false);
  const defaultWordWrap = useAtomValue(preferencesAtom, (p) => p.codeWordBreak);
  const [wordWrapOverride, setWordWrapOverride] = useState<boolean | null>(null);
  const wordWrap = wordWrapOverride ?? defaultWordWrap;
  const setWordWrap = (update: (current: boolean) => boolean) =>
    setWordWrapOverride((current) => update(current ?? defaultWordWrap));
  const [folds, setFolds] = useState<FoldChoices>(new Map());
  // The head the shown diff was read at; line comments anchor to it, as in apps/mobile.
  const scopeKey = pullRequestReviewKey(params);
  const [diffHead, setDiffHead] = useState({ scopeKey, sha: detail?.headSha ?? null });
  if (diffHead.scopeKey !== scopeKey || (diffHead.sha === null && detail?.headSha))
    setDiffHead({ scopeKey, sha: detail?.headSha ?? null });
  const staleDiff = Boolean(diffHead.sha && detail?.headSha && diffHead.sha !== detail.headSha);
  const parsed = useMemo(() => withoutTestFiles(diff.parsed, hideTests), [diff.parsed, hideTests]);
  const baseData = useMemo(() => getCachedNativeReviewDiffData({ parsedDiff: parsed }), [parsed]);
  const reviewThreads = activity?.reviewThreads;
  const data = useMemo(
    () =>
      annotatePullRequestDiff(
        baseData,
        staleDiff ? [] : (reviewThreads ?? []),
        reviewDraft.draft.comments,
        diffHead.sha ?? undefined,
        m,
      ),
    [baseData, staleDiff, reviewThreads, reviewDraft.draft.comments, diffHead.sha, m],
  );
  const handle = useRef<ReviewDiffHandle | null>(null);
  const { draftId: replacingDraftId, resetOnReload } = reviewDraftReplacement(
    reviewDraft.draft,
    reviewDraft.ready ? diffHead.sha : null,
    params.replacingDraftId,
  );
  const canCommentOnDiff =
    permissions.canInlineComment && !staleDiff && !diff.pending && diff.error === null;

  const reload = () => {
    if (resetOnReload) navigation.setParams(resetOnReload);
    diff.refresh();
    appAtomRegistry.refresh(pullRequests.activity(pullRequest));
    setDiffHead({ scopeKey, sha: detail?.headSha ?? null });
  };
  const commentOnLine = (rowId: string) => {
    const row = data.rows.find((entry) => entry.id === rowId);
    const file = data.files.find((entry) => entry.id === row?.fileId);
    if (row === undefined || file === undefined || diffHead.sha === null) return;
    if (staleDiff) {
      alert(
        mNow(msg("The branch changed")),
        mNow(msg("Reload the changes before adding line comments.")),
      );
      return;
    }
    if (!canCommentOnDiff) return;
    const position = reviewPosition(row);
    if (position === null) return;
    const oldPath =
      parsed.kind === "files"
        ? parsed.files.find((entry) => entry.id === file.id)?.previousPath
        : null;
    navigation.push("PullRequestInlineComment", {
      ...params,
      ...(replacingDraftId ? { draftId: replacingDraftId } : {}),
      path: file.path,
      ...(oldPath ? { oldPath } : {}),
      position,
      headSha: diffHead.sha,
      code: row.content ?? "",
    });
  };
  const openComment = (commentId: string) => {
    if (commentId.startsWith("discussion:"))
      navigation.push("PullRequestDiscussion", {
        ...params,
        discussionId: commentId.slice("discussion:".length),
      });
    if (commentId.startsWith("draft:")) {
      const draft = reviewDraft.draft.comments.find(
        (entry) => entry.id === commentId.slice("draft:".length),
      );
      if (draft)
        navigation.push("PullRequestInlineComment", { ...params, ...draft, draftId: draft.id });
    }
  };

  const targetPath = params.path || null;
  const target = targetPath ? data.files.find((file) => file.path === targetPath) : undefined;
  const needsTargetPage =
    targetPath !== null && target === undefined && !(hideTests && isTestChangedFile(targetPath));
  const { loadMore } = diff;
  const isViewed = viewed.isViewed;
  const viewedIds = useMemo(
    () => data.files.filter((file) => isViewed(file.path)).map((file) => file.id),
    [data.files, isViewed],
  );
  const viewedSet = useMemo(() => new Set(viewedIds), [viewedIds]);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const scrollToChangedFile = (fileId: string) => {
    setSelectedFileId(fileId);
    setFolds((current) => new Map(current).set(fileId, false));
    handle.current?.scrollToFile(fileId);
  };
  const layout = useReviewFileLayout({
    data,
    scope: scopeKey,
    viewed: viewedSet,
    supportsViewed: viewed.supported,
    selectedFileId,
    onJump: scrollToChangedFile,
  });
  const visibleFiles = layout.data.files;
  // A filtered-out page has no end-of-scroll callback to request the next one.
  const needsNextPage = needsTargetPage || data.files.length === 0 || layout.hiddenAll;
  useEffect(() => {
    if (needsNextPage) loadMore();
  }, [loadMore, needsNextPage]);

  const collapsedIds = data.files
    .filter((file) => folds.get(file.id) ?? (file.id !== target?.id && viewedSet.has(file.id)))
    .map((file) => file.id);
  const focusedRowIds = useMemo(
    () => guideFocusedRows(data.rows, target?.id, params.focus).map((row) => row.id),
    [data.rows, target?.id, params.focus],
  );

  const loadMoreNearEnd = (fileId: string | null) => {
    const file = layout.onVisibleFile(fileId);
    setSelectedFileId(file);
    const index = visibleFiles.findIndex((entry) => entry.id === file);
    if (index >= visibleFiles.length - 3) diff.loadMore();
  };
  const canUseInspector = useCanUseSplitInspector();
  const split = useOptionalSplitView();
  const jumpToFile = () => {
    if (canUseInspector && split !== null && layout.groups.length > 0) {
      if (split.isInspectorVisible) split.hideInspector();
      else split.showInspector();
      return;
    }
    if (!visibleFiles.length) {
      layout.onFilter("unfold-folders");
      return;
    }
    void chooseOption(
      mNow(msg("Jump to file")),
      visibleFiles.map((file) => ({
        title: `${file.path}  +${file.additions} −${file.deletions}`,
        selected: viewedSet.has(file.id),
      })),
    ).then((index) => {
      const file = visibleFiles[index];
      if (file === undefined) return;
      scrollToChangedFile(file.id);
    });
  };
  const inspectorConfig: SplitInspectorConfig | null =
    !canUseInspector || layout.groups.length === 0
      ? null
      : {
          active: "changes",
          revealKey: scopeKey,
          revision: `${scopeKey}:${hideTests}:${layout.ids.join("\0")}:${viewedIds.length}:${selectedFileId ?? target?.id ?? ""}`,
          panes: [
            {
              key: "changes",
              title: m(msg("Changed files")),
              render: () => (
                <ChangedFilesInspectorPane
                  groups={layout.groups}
                  onToggleFolder={layout.toggleFolder}
                  viewedIds={viewedSet}
                  selectedFileId={selectedFileId ?? target?.id ?? null}
                  onSelectFile={scrollToChangedFile}
                />
              ),
            },
          ],
        };

  const empty =
    data.rows.length === 0
      ? diff.error
        ? {
            icon: "exclamationmark.triangle",
            title: m(msg("Couldn't load changes")),
            detail: diff.error,
          }
        : diff.pending
          ? { icon: "ellipsis", title: m(msg("Loading changes")), detail: "" }
          : { icon: "doc", title: m(msg("No text changes")), detail: "" }
      : null;
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.codeBackground }}>
      {canUseInspector ? <SplitInspector config={inspectorConfig} /> : null}
      <NavigationBar
        {...(staleDiff || replacingDraftId
          ? {
              title: {
                text: m(msg`#${{ number: params.number }} changes`),
                subtitle: staleDiff
                  ? m(msg("Branch changed · Reload to comment"))
                  : m(msg("Tap a line to move the draft")),
              },
            }
          : {})}
        actions={{
          items: [
            ...(staleDiff
              ? [{ id: "reload", title: m(msg("Reload changes")), systemImage: "arrow.clockwise" }]
              : []),
            { id: "files", title: m(msg("Jump to file")), systemImage: "list.bullet" },
          ],
          onSelect: (id) => (id === "reload" ? reload() : jumpToFile()),
        }}
        filters={{
          items: [
            ...layout.filters,
            {
              id: "hide-tests",
              title: m(msg("Hide test files")),
              group: m(msg("Files")),
              on: hideTests,
            },
            {
              id: "word-wrap",
              title: m(msg("Word wrap")),
              group: m(msg({ context: "menu section, display options" })`View`),
              on: wordWrap,
            },
          ],
          onSelect: (id) => {
            if (layout.onFilter(id)) return;
            if (id === "hide-tests") setHideTests((hide) => !hide);
            else setWordWrap((wrap) => !wrap);
          },
        }}
      />
      {layout.hiddenAll ? (
        <ListMessage
          icon="checkmark.circle"
          title={m(msg("All files viewed"))}
          detail={m(msg("Turn off the filter to see viewed files."))}
        />
      ) : empty ? (
        <ListMessage {...empty} />
      ) : (
        <ReviewDiffView
          data={layout.data}
          onViewportWidth={layout.onViewportWidth}
          onFileSwipe={layout.onFileSwipe}
          contentResetKey={`pr:${params.repository}:${params.number}:${hideTests}`}
          collapsedFileIds={layout.collapsedIds(collapsedIds)}
          selectedRowIds={focusedRowIds}
          viewedFileIds={viewedIds}
          initialFileId={target && layout.ids.includes(target.id) ? target.id : ""}
          wordWrap={wordWrap}
          handle={handle}
          onVisibleFileChange={loadMoreNearEnd}
          onToggleFile={(fileId) => {
            if (!layout.toggleFolder(fileId))
              setFolds((current) => new Map(current).set(fileId, !collapsedIds.includes(fileId)));
          }}
          {...(viewed.supported
            ? {
                onToggleViewedFile: (fileId: string) => {
                  const file = data.files.find((entry) => entry.id === fileId);
                  if (file === undefined) return;
                  // Marking a file viewed closes it, as on the host.
                  setFolds((current) => {
                    const next = new Map(current);
                    next.delete(fileId);
                    return next;
                  });
                  void viewed.toggle(file.path);
                },
              }
            : {})}
          onPressLine={commentOnLine}
          onToggleComment={openComment}
          onPullToRefresh={reload}
        />
      )}
    </View>
  );
}
