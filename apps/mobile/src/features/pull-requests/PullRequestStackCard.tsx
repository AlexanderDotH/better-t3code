import type { PullRequestDetail } from "@t3tools/contracts";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useRef } from "react";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { useAtomCommand } from "../../state/use-atom-command";
import { composerPullRequests } from "../../state/pull-requests";
import { useAtomRefresh } from "@effect/atom-react";
import { pullRequestStackRebase } from "./pullRequestStack";
import { AsyncResult } from "effect/reactivity";
import * as Dialog from "../../components/ui/Dialog";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Button } from "../../components/ui/Button";
import { StackActions, useNavigation } from "@react-navigation/native";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { PullRequestCardGroup, PullRequestCardRow } from "./PullRequestControls";
import { pullRequestLayerParams } from "@t3tools/client-runtime/pull-request-stack";
import { pullRequestStatus } from "./pullRequestStatus";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import type { PullRequestStackState } from "./usePullRequestStack";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { withKnownPullRequestSummary } from "../../state/use-thread-pr";

export function PullRequestStackCard(props: {
  readonly params: PullRequestParams;
  readonly state: PullRequestStackState;
  readonly pr?: PullRequestDetail;
}) {
  const translator = useMobileInterfaceTranslator();
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const target = pullRequestTarget(props.params);
  const permissions = usePullRequestPermissions(props.params, props.pr ?? null);
  const runAction = useAtomCommand(composerPullRequests.runAction, { reportFailure: false });
  const refreshDetail = useAtomRefresh(composerPullRequests.detail(target));
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(target));
  const stack = props.state.stack;
  const rebase = stack ? pullRequestStackRebase(stack) : null;
  const canRebase =
    props.state.supportsStackActions &&
    permissions.canWrite &&
    props.pr?.viewerPermissions.stackRebase === true;
  const performRebase = async () => {
    const top = rebase?.top;
    if (pending.current || !canRebase || !props.state.isFresh || !rebase?.ready || !top || !stack)
      return;
    pending.current = true;
    setBusy(true);
    await (async () => {
      const result = await runAction({
        ...target,
        input: {
          ...target.input,
          number: top.number,
          action: "update-branch",
          updateMethod: "rebase",
          stackNumber: stack.number,
          expectedStackHeads: rebase.heads,
        },
      });
      if (AsyncResult.isFailure(result))
        Dialog.alert(
          translator.message("mobile.pulls.stack.rebaseFailed"),
          String(squashAtomCommandFailure(result)),
        );
      else Dialog.alert(translator.message("mobile.pulls.stack.rebased"));
    })().finally(() => {
      pending.current = false;
      setBusy(false);
      props.state.refresh();
      refreshDetail();
      refreshActivity();
    });
  };
  if (!stack) {
    const summary =
      props.params.initialSummary?.number === props.params.number
        ? props.params.initialSummary.stack
        : undefined;
    if (!summary) return null;
    return (
      <PullRequestCardGroup>
        <PullRequestCardRow
          title={gt({ context: "stacked pull requests" })`Stack`}
          icon={PullRequestGlyph.stack}
          value={gt`${{ position: summary.position }} of ${{ total: summary.size }}`}
          last
        />
      </PullRequestCardGroup>
    );
  }
  const position = stack.layers.findIndex((layer) => layer.number === props.params.number) + 1;
  return (
    <PullRequestCardGroup>
      <PullRequestCardRow
        title={gt({ context: "stacked pull requests" })`Stack`}
        icon={PullRequestGlyph.stack}
        value={gt`${{ position }} of ${{ total: stack.layers.length }}`}
        accessibilityLabel={
          props.state.isFresh
            ? gt`Stack, ${{ position }} of ${{ total: stack.layers.length }}`
            : gt`Stack, ${{ position }} of ${{ total: stack.layers.length }}, showing saved stack`
        }
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
        last={!expanded}
      />
      {expanded ? (
        <View>
          {stack.layers.map((layer, index) => {
            const selected = layer.number === props.params.number;
            const status = pullRequestStatus(
              { state: layer.state, isDraft: layer.isDraft === true },
              m,
            );
            return (
              <View key={layer.number} className={selected ? "bg-thread-selected" : undefined}>
                <PullRequestCardRow
                  title={layer.title ?? layer.headBranch}
                  icon={status.icon}
                  tint={status.tint}
                  value={selected ? gt({ context: "current stack layer" })`Current` : status.label}
                  detail={`#${layer.number} · ${gt`${{ position: index + 1 }} of ${{ total: stack.layers.length }}`}`}
                  onPress={
                    selected
                      ? undefined
                      : () =>
                          navigation.dispatch(
                            StackActions.push(
                              "PullRequest",
                              withKnownPullRequestSummary(
                                pullRequestLayerParams(props.params, layer.number),
                              ),
                            ),
                          )
                  }
                  last={index === stack.layers.length - 1}
                />
              </View>
            );
          })}
          <Text className="px-4 py-3 text-xs text-foreground-muted">
            <T>
              Base: <Var>{stack.base}</Var>. Open a layer to review it or merge the stack through
              that layer.
            </T>
          </Text>
          {canRebase ? (
            <View className="gap-2 px-4 pb-3">
              <Button
                label={translator.message("mobile.pulls.stack.rebase")}
                disabled={busy || !props.state.isFresh || !rebase?.ready}
                loading={busy}
                onPress={() =>
                  Dialog.alert(
                    translator.message("mobile.pulls.stack.rebase"),
                    translator.message("mobile.pulls.stack.rebaseConfirm", {
                      count: rebase?.layers.length ?? 0,
                      base: stack.base,
                    }),
                    [
                      {
                        text: translator.message("mobile.settings.projects.settings.cancel"),
                        style: "cancel",
                      },
                      {
                        text: translator.message("mobile.pulls.stack.rebase"),
                        onPress: () => void performRebase(),
                      },
                    ],
                  )
                }
              />
              {!props.state.isFresh ? (
                <Button
                  tone="text"
                  label={translator.message("mobile.ui.retryStackLookup")}
                  onPress={props.state.refresh}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </PullRequestCardGroup>
  );
}
