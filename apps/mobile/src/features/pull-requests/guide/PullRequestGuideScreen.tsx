import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";
import type { PullRequestReviewGuideExcerpt } from "@t3tools/contracts";
import { Button } from "../../../components/ui/Button";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import type { FileDiffMetadata } from "@pierre/diffs";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { AppBar } from "../../../components/ui/AppBar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  letterStopNotes,
  reviewGuideState,
  stepTourPosition,
  stopFilePaths,
  excerptRows,
  fileDiffRows,
  rowsToPatch,
} from "@t3tools/client-runtime/review-guide-tour";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { GuideOutline } from "./GuideOutline";
import { AppText as Text } from "../../../components/ui/AppText";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { PullRequestCardGroup, PullRequestCardRow } from "../PullRequestControls";
import { PullRequestMarkdown, PullRequestMarkdownRepository } from "../PullRequestMarkdown";
import { usePullRequestDiff, type PullRequestParams } from "../usePullRequestDiff";
import { ReviewGuideExcerpt } from "./ReviewGuideExcerpt";
import { GuideNotice } from "./GuideNotice";
import Animated from "react-native-reanimated";
import { PR_ROW_ENTER, PR_ROW_EXIT, PR_ROW_LAYOUT } from "../pullRequestAnimations";
import { useEnvironmentQuery } from "../../../state/query";
import { composerPullRequests } from "../../../state/pull-requests";
import { usePullRequestPermissions } from "../usePullRequestPermissions";
import { pullRequestTarget } from "../usePullRequestDiff";
import { useReviewGuide } from "./useReviewGuide";
import { useMobileInterfaceTranslator } from "../../../localization/useMobileInterfaceTranslator";
import { useGuideProgress } from "./useGuideProgress";
import { usePullRequestAgentActions } from "../usePullRequestAgentActions";
import { usePullRequestReviewDraft } from "../usePullRequestReviewDraft";
import { guideExcerptComment } from "./guideExcerptComment";

export type GuideStopParams = PullRequestParams & {
  readonly position: number;
  readonly guideHeadSha: string;
  readonly guideGeneratedAt: string;
};

const attentionLabels = {
  tradeoff: msg("A tradeoff to weigh"),
  contract: msg("A contract to check"),
  product: msg("A product call"),
  risk: msg("A risk to judge"),
  accessibility: msg("An accessibility call"),
};

export function PullRequestGuideContent({
  params,
  visible = true,
}: {
  readonly params: PullRequestParams;
  readonly visible?: boolean;
}) {
  const navigation = useNavigation();
  const state = useReviewGuide(params, visible);
  const { guide, stale } = reviewGuideState(state.data);
  const progress = useGuideProgress(params, guide);
  return (
    <Animated.View layout={PR_ROW_LAYOUT} className="w-full max-w-[760px] self-center">
      {!state.enabled ? (
        <Text>
          <T>Review guides are disabled for this server.</T>
        </Text>
      ) : (
        <>
          <GuideNotice state={state} />
          {guide ? (
            <Animated.View
              key={`outline:${guide.headSha}:${guide.generatedAt}`}
              layout={PR_ROW_LAYOUT}
              entering={PR_ROW_ENTER}
              exiting={PR_ROW_EXIT}
            >
              <GuideOutline
                guide={guide}
                progress={progress}
                onOpen={(position) => {
                  progress.open(position);
                  navigation.dispatch(
                    StackActions.push("PullRequestGuideStop", {
                      ...params,
                      position,
                      guideHeadSha: guide.headSha,
                      guideGeneratedAt: guide.generatedAt,
                    }),
                  );
                }}
                onRewrite={
                  state.canWrite && !state.running && !stale && !state.startError && !state.error
                    ? () => void state.write()
                    : undefined
                }
              />
            </Animated.View>
          ) : null}
        </>
      )}
    </Animated.View>
  );
}

export function PullRequestGuideStopScreen({ route }: StaticScreenProps<GuideStopParams>) {
  const translator = useMobileInterfaceTranslator();
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const state = useReviewGuide(route.params);
  const detail = useEnvironmentQuery(composerPullRequests.detail(pullRequestTarget(route.params)));
  const permissions = usePullRequestPermissions(route.params, detail.data);
  const canReview =
    permissions.verdicts.length > 0 && detail.data?.headSha === route.params.guideHeadSha;
  const { guide, stale } = reviewGuideState(state.data);
  const progress = useGuideProgress(route.params, guide);
  const agent = usePullRequestAgentActions(route.params, detail.data);
  const reviewDraft = usePullRequestReviewDraft(route.params);
  const position = Math.max(0, Math.min(route.params.position, (guide?.stops.length ?? 1) - 1));
  const stop = guide?.stops[Math.max(0, position)];
  const diff = usePullRequestDiff(
    route.params,
    sourceControlClients.get((detail.data ?? route.params.initialSummary)?.provider).changeRequest,
  );
  const excerptFiles = diffFilesByPath(diff.patch);
  const wanted = stop ? stopFilePaths(stop) : [];
  const loadedPaths = new Set(
    diff.parsed.kind === "files" ? diff.parsed.files.map((file) => file.path) : [],
  );
  const missing = wanted.some((path) => !loadedPaths.has(path));
  const { error: diffError, loadMore } = diff;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests the next page of the paged diff query until the stop's files have loaded
  useEffect(() => {
    if (state.enabled && missing && !diffError) loadMore();
  }, [state.enabled, missing, diffError, loadMore]);
  const insets = useSafeAreaInsets();
  const changedGuide =
    guide !== null &&
    (guide.headSha !== route.params.guideHeadSha ||
      guide.generatedAt !== route.params.guideGeneratedAt);
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const notes = stop ? letterStopNotes(stop).lettered : [];
  const openProgress = progress.open;
  useFocusEffect(
    useCallback(() => {
      if (guide && !changedGuide) openProgress(position);
    }, [changedGuide, guide, openProgress, position]),
  );
  const canActOnGuide = !stale && !changedGuide && detail.data?.headSha === guide?.headSha;
  const ask = (question = "", excerpt?: PullRequestReviewGuideExcerpt) => {
    if (!stop || !guide || !canActOnGuide || agent.disabled) return;
    const file = excerpt ? excerptFiles.get(excerpt.path) : undefined;
    agent.start("ask", undefined, {
      request: question || translator.message("mobile.pulls.guide.askPrompt"),
      text: JSON.stringify({
        guideHeadSha: guide.headSha,
        stop: position + 1,
        title: stop.title,
        summary: stop.summary,
        question,
        ...(excerpt ? { excerpt } : {}),
      }),
      filePath: excerpt?.path ?? stopFilePaths(stop)[0],
      rangeLabel: excerpt ? `${excerpt.path}:${excerpt.start}–${excerpt.end}` : stop.title,
      ...(file && excerpt
        ? {
            diff: rowsToPatch(
              excerpt.path,
              file.prevName ?? excerpt.path,
              excerptRows(fileDiffRows(file), excerpt),
            ),
          }
        : {}),
    });
  };
  const commentOnStop = () => {
    if (!stop || !permissions.canComment || !canActOnGuide || !reviewDraft.ready) return;
    const context = `> ${stop.title}\n> ${stop.summary.replace(/\n/g, "\n> ")}\n\n`;
    reviewDraft.update((draft) => ({
      ...draft,
      comment: draft.comment.includes(context)
        ? draft.comment
        : `${draft.comment ? `${draft.comment.trimEnd()}\n\n` : ""}${context}`.slice(0, 65_536),
    }));
    navigation.navigate("PullRequestReview", { ...route.params, mode: "comment" });
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt`Stop ${{ position: route.params.position + 1 }} of ${{ total: guide?.stops.length ?? "…" }}`}
        onBack={() => navigation.goBack()}
        menus={[
          {
            title: gt`Guide options`,
            icon: "ellipsis",
            items: [
              {
                id: "word-wrap",
                title: gt`Word wrap`,
                icon: "text.alignleft",
                selected: appearance.codeWordBreak,
                onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
              },
            ],
          },
        ]}
      />
      <PullRequestMarkdownRepository params={route.params} changeRequest={detail.data}>
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 20 }}
        >
          <View className="w-full max-w-[760px] self-center gap-5">
            {!state.enabled ? (
              <Text>
                <T>Review guides are disabled for this server.</T>
              </Text>
            ) : changedGuide ? (
              <Text>
                <T>This guide was rewritten. Go back to start the new tour.</T>
              </Text>
            ) : !stop ? (
              <Text>{state.error ?? gt`Loading stop…`}</Text>
            ) : (
              <>
                <GuideNotice state={state} />
                <Text className="text-2xl leading-8 font-t3-semibold">{stop.title}</Text>
                <View className="flex-row flex-wrap items-center gap-2">
                  <Button
                    tone="text"
                    icon="checkmark.circle"
                    label={translator.message(
                      progress.readStops.has(position)
                        ? "mobile.pulls.guide.markUnread"
                        : "mobile.pulls.guide.markRead",
                    )}
                    onPress={() => progress.markRead(position, !progress.readStops.has(position))}
                  />
                  {canActOnGuide && agent.canAsk ? (
                    <Button
                      tone="text"
                      icon="robot"
                      disabled={agent.disabled}
                      label={translator.message("mobile.pulls.guide.askAgent")}
                      onPress={() => ask()}
                    />
                  ) : null}
                  {canActOnGuide && permissions.canComment ? (
                    <Button
                      tone="text"
                      disabled={!reviewDraft.ready}
                      icon="bubble.left"
                      label={translator.message("mobile.review.comment")}
                      onPress={commentOnStop}
                    />
                  ) : null}
                </View>
                <PullRequestMarkdown lineBreaks={false} markdown={stop.summary} />
                {stop.attention ? (
                  <View className="gap-3 rounded-xl border border-border bg-grouped-card p-4">
                    <View className="flex-row items-center gap-2">
                      <SymbolView name="eye" size={17} tintColorClassName="accent-icon-muted" />
                      <Text className="text-sm font-t3-semibold">
                        {m(attentionLabels[stop.attention.kind])}
                      </Text>
                    </View>
                    <PullRequestMarkdown lineBreaks={false} markdown={stop.attention.note} />
                  </View>
                ) : null}
                {stale ? (
                  <Text className="text-sm text-foreground-muted">
                    <T>Excerpts are hidden until the guide is rewritten for the current head.</T>
                  </Text>
                ) : (
                  stop.excerpts.map((excerpt) => (
                    <ReviewGuideExcerpt
                      key={`${guide?.headSha}:${JSON.stringify(excerpt)}`}
                      onOpen={() =>
                        navigation.dispatch(
                          StackActions.push("PullRequestFile", {
                            ...route.params,
                            path: excerpt.path,
                            focus: { side: excerpt.side, start: excerpt.start, end: excerpt.end },
                          }),
                        )
                      }
                      excerpt={excerpt}
                      file={excerptFiles.get(excerpt.path)}
                      loading={diff.isPending || (missing && diff.nextCursor !== null)}
                      onAsk={
                        canActOnGuide && agent.canAsk && !agent.disabled
                          ? () => ask("", excerpt)
                          : undefined
                      }
                      onComment={
                        canActOnGuide &&
                        permissions.canInlineComment &&
                        guideExcerptComment(
                          excerptFiles.get(excerpt.path),
                          excerpt,
                          detail.data?.capabilities.review.rangeComment === true,
                        )
                          ? () => {
                              const comment = guideExcerptComment(
                                excerptFiles.get(excerpt.path),
                                excerpt,
                                detail.data?.capabilities.review.rangeComment === true,
                              );
                              if (comment && guide)
                                navigation.navigate("PullRequestInlineComment", {
                                  ...route.params,
                                  ...comment,
                                  headSha: guide.headSha,
                                });
                            }
                          : undefined
                      }
                    />
                  ))
                )}
                {diff.error ? <Text className="text-danger-foreground">{diff.error}</Text> : null}
                {notes.length ? (
                  <View className="gap-4">
                    <Text className="font-t3-semibold">
                      <T>Notes on this stop</T>
                    </Text>
                    {notes.map(({ marker, note }) => (
                      <View key={marker} className="flex-row gap-3">
                        <View className="h-7 w-7 items-center justify-center rounded-lg bg-grouped-card">
                          <Text className="text-xs font-t3-semibold">{marker}</Text>
                        </View>
                        <View className="min-w-0 flex-1 gap-2">
                          <Text className="font-t3-semibold">{note.title}</Text>
                          <Text className="text-xs text-foreground-muted">
                            {note.path.split("/").at(-1)}:{note.line}
                          </Text>
                          <PullRequestMarkdown lineBreaks={false} markdown={note.body} />
                        </View>
                      </View>
                    ))}
                  </View>
                ) : null}
                {stop.files.length ? (
                  <PullRequestCardGroup>
                    {stop.files.map((file, index) => (
                      <PullRequestCardRow
                        key={file.path}
                        title={file.path}
                        detail={file.note}
                        icon="doc"
                        last={index === stop.files.length - 1}
                        onPress={() =>
                          navigation.navigate("PullRequestFile", {
                            ...route.params,
                            path: file.path,
                          })
                        }
                      />
                    ))}
                  </PullRequestCardGroup>
                ) : null}
                {stop.questions.length ? (
                  <View className="gap-3">
                    <Text className="font-t3-semibold">
                      <T>Questions to consider</T>
                    </Text>
                    {stop.questions.map((question) => (
                      <View key={question} className="gap-1">
                        <PullRequestMarkdown lineBreaks={false} markdown={question} />
                        {canActOnGuide && agent.canAsk ? (
                          <Button
                            tone="text"
                            disabled={agent.disabled}
                            label={translator.message("mobile.pulls.guide.askAgent")}
                            onPress={() => ask(question)}
                          />
                        ) : null}
                      </View>
                    ))}
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    guide && position < guide.stops.length - 1
                      ? gt`Next stop`
                      : canReview
                        ? gt`Finish review`
                        : gt`Finish tour`
                  }
                  className="mt-2 flex-row items-center gap-4 border-t border-border-subtle pt-5 pb-2 active:opacity-60"
                  onPress={() =>
                    guide && position < guide.stops.length - 1
                      ? navigation.dispatch(
                          StackActions.push("PullRequestGuideStop", {
                            ...route.params,
                            position: stepTourPosition(position, 1, guide.stops.length),
                          }),
                        )
                      : canReview
                        ? navigation.navigate("PullRequestReview", {
                            ...route.params,
                            mode: "review",
                            reviewedHeadSha: route.params.guideHeadSha,
                          })
                        : navigation.dispatch(StackActions.popTo("PullRequest", route.params))
                  }
                >
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-xs text-foreground-muted">
                      {guide && position < guide.stops.length - 1
                        ? gt`Next · ${{ position: position + 2 }} of ${{ total: guide.stops.length }}`
                        : gt`End of guide`}
                    </Text>
                    <Text className="text-base font-t3-semibold">
                      {guide && position < guide.stops.length - 1
                        ? guide.stops[position + 1]?.title
                        : canReview
                          ? gt`Finish review`
                          : gt`Finish tour`}
                    </Text>
                  </View>
                  <View className="h-11 w-11 items-center justify-center rounded-full bg-foreground">
                    <SymbolView
                      name={
                        guide && position < guide.stops.length - 1 ? "arrow.right" : "checkmark"
                      }
                      size={20}
                      tintColorClassName="accent-screen"
                    />
                  </View>
                </Pressable>
              </>
            )}
          </View>
        </ScreenScrollView>
      </PullRequestMarkdownRepository>
    </View>
  );
}

function diffFilesByPath(patchText: string): Map<string, FileDiffMetadata> {
  const files = new Map<string, FileDiffMetadata>();
  try {
    for (const patch of parsePatchFiles(patchText)) {
      for (const file of patch.files) {
        files.set(file.name, file);
        if (file.prevName) files.set(file.prevName, file);
      }
    }
  } catch {}
  return files;
}
