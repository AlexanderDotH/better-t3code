import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { PreviewPickElementResult } from "@t3tools/contracts";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";
import { use, useEffectEvent } from "react";
import { InspectorCloseContext } from "../layout/inspector-bar-store";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useAtomValue } from "@effect/atom-react";
import * as Dialog from "../../components/ui/Dialog";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { m } from "../../i18n/messages";
import { useAppForeground } from "../../lib/appState";

import { previewEnvironment, useThreadServerBrowserTabs } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { BrowserTabMenu } from "./BrowserTabMenu";
import { browserTabTitle, browserTabUrl, latestBrowserTab } from "./browserTabs";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "./PreviewStreamWebView";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useBrowserSearchSettings } from "./useBrowserSearchSettings";
import { BrowserStartPage } from "./BrowserStartPage";
import { browserAddress } from "./browserAddress";
import { useBrowserHistory } from "./browserHistory";
import { shareGeneratedAttachment } from "../../lib/attachmentDownload";
import { estimateBase64ByteSize } from "../../lib/base64";
import { uuidv4 } from "../../lib/uuid";
import {
  appendComposerDraftAttachments,
  appendComposerDraftText,
  insertComposerDraftContext,
} from "../../state/use-composer-drafts";
import { browserPickedElementContext } from "./browserPickedElementContext";
import type { PreviewStreamMessage } from "./preview-stream-document";

const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

function attachBrowserElementScreenshot(
  draftKey: string,
  picked: NonNullable<PreviewPickElementResult>,
  dataUrl: string,
): boolean {
  const base64 = dataUrl.match(/^data:image\/png;base64,(.+)$/)?.[1];
  if (!base64 || estimateBase64ByteSize(base64) > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return false;
  const screenshot = {
    type: "image" as const,
    id: uuidv4(),
    name: "browser-element.png",
    mimeType: "image/png" as const,
    sizeBytes: estimateBase64ByteSize(base64),
    dataUrl,
    previewUri: dataUrl,
  };
  const content = browserPickedElementContext(picked, screenshot, uuidv4());
  return insertComposerDraftContext(draftKey, { ...content, attachments: [screenshot] });
}

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
}>;

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  return (
    <BrowserPreviewScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialTabId={route.params.tabId ?? null}
      onClose={onClose}
    />
  );
}

export function BrowserPreviewPane(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string | null | undefined;
  readonly onSelectTab: (tabId: string) => void;
  readonly active: boolean;
}) {
  const close = use(InspectorCloseContext);
  if (!close) return null;
  return (
    <BrowserPreviewScreen
      environmentId={EnvironmentId.make(props.environmentId)}
      threadId={ThreadId.make(props.threadId)}
      initialTabId={props.tabId ?? null}
      onSelectTab={props.onSelectTab}
      active={props.active}
      onClose={close}
    />
  );
}

function BrowserUnavailableScreen({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader
        title={gt({ context: "screen title" })`Browser`}
        onClose={onClose}
        accessibilityLabel={gt`Close browser`}
      />
    </View>
  );
}

function BrowserPreviewScreen({
  environmentId,
  threadId,
  initialTabId,
  onSelectTab,
  active = true,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTabId: string | null;
  readonly onSelectTab?: (tabId: string) => void;
  readonly active?: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const translator = useMobileInterfaceTranslator();
  const search = useBrowserSearchSettings();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const focused = useIsFocused() && active;
  const foreground = useAppForeground();
  const [selectedTabId, setSelectedTabId] = useState(initialTabId);
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [streaming, setStreaming] = useState(false);
  const [canControl, setCanControl] = useState(false);
  const [newTab, setNewTab] = useState(false);
  const [recording, setRecording] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [elementPicking, setElementPicking] = useState(false);
  const [pickPending, setPickPending] = useState(false);
  const [picked, setPicked] = useState<{ id: number; result: PreviewPickElementResult } | null>(
    null,
  );
  const pickRequest = useRef(0);
  const canPick = useAtomValue(previewEnvironment.pickElementAt.permissionAtom(environmentId));
  const pickElementAt = useAtomCommand(previewEnvironment.pickElementAt, {
    reportFailure: false,
    reportDefect: false,
  });
  const streamRef = useRef<PreviewStreamRef>(null);
  const { tabs } = useThreadServerBrowserTabs({ environmentId, threadId, enabled: true });
  const tab = tabs.find((entry) => entry.tabId === selectedTabId) ?? latestBrowserTab(tabs);
  const pdfUri =
    tab?.navStatus._tag === "Success" ? previewPdfAssetUrl(tab.navStatus.url, httpBaseUrl) : null;
  const tabId = tab?.tabId ?? null;
  const [previousTabId, setPreviousTabId] = useState(tabId);
  if (tabId !== previousTabId) {
    setPreviousTabId(tabId);
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setRecording(false);
    setAnnotating(false);
    setElementPicking(false);
    setPicked(null);
    setPickPending(false);
  }
  const history = useBrowserHistory(environmentId);
  const visitedUrl = tab?.navStatus._tag === "Success" ? tab.navStatus.url : null;
  const rememberVisit = useEffectEvent(history.remember);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists completed browser navigations so links and redirects also appear in recent URLs
  useEffect(() => {
    if (visitedUrl !== null) rememberVisit(visitedUrl);
  }, [visitedUrl]);
  const elementPickingChanged = (active: boolean) => {
    pickRequest.current++;
    setElementPicking(active);
    setPicked(null);
    setPickPending(false);
  };
  const pickElement = async (pick: Extract<PreviewStreamMessage, { type: "elementPick" }>) => {
    if (!tabId || !canPick) return;
    const request = ++pickRequest.current;
    setPickPending(true);
    setPicked(null);
    const result = await pickElementAt({
      environmentId,
      input: { threadId, tabId, ...pick.point },
    });
    if (request !== pickRequest.current) return;
    const selection = result._tag === "Success" ? result.value : null;
    setPickPending(false);
    setPicked({ id: pick.id, result: selection });
    streamRef.current?.resolveElementPick(pick.id, selection?.rect ?? null);
  };
  const attachPickedElement = (
    capture: Extract<PreviewStreamMessage, { type: "elementCapture" }>,
  ) => {
    if (!picked || capture.id !== picked.id) return;
    if (!picked.result) {
      const stream = streamRef.current;
      void captureScreenshot(capture.dataUrl, true).finally(() =>
        stream?.resolveElementPick(capture.id, null),
      );
      return;
    }
    const failed = (detail?: string) => {
      streamRef.current?.resolveElementPick(capture.id, picked.result?.rect ?? null);
      Dialog.alert(translator.message("mobile.panels.failed"), detail);
    };
    try {
      if (
        !attachBrowserElementScreenshot(
          scopedThreadKey({ environmentId, threadId }),
          picked.result,
          capture.dataUrl,
        )
      )
        return failed();
      onClose();
    } catch (error) {
      failed(error instanceof Error ? error.message : undefined);
    }
  };
  const captureScreenshot = async (dataUrl: string, annotation: boolean) => {
    await (async () => {
      const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/.exec(dataUrl);
      if (!match) throw new Error(translator.message("mobile.panels.failed"));
      const mimeType = match[1]!;
      const base64 = match[2]!;
      if (annotation) {
        if (estimateBase64ByteSize(base64) > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)
          throw new Error(translator.message("mobile.panels.failed"));
        const draftKey = scopedThreadKey({ environmentId, threadId });
        const rejected = appendComposerDraftAttachments(draftKey, [
          {
            type: "image",
            id: uuidv4(),
            name: "browser-annotation.png",
            mimeType: "image/png",
            sizeBytes: estimateBase64ByteSize(base64),
            dataUrl,
            previewUri: dataUrl,
          },
        ]);
        if (rejected) throw new Error(translator.message("mobile.panels.failed"));
        appendComposerDraftText(
          draftKey,
          `\n${translator.message("mobile.panels.annotationPrompt")}\n${tab ? browserTabUrl(tab) : ""}\n`,
        );
        onClose();
      } else {
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const shared = await shareGeneratedAttachment({
          bytes,
          attachment: {
            name: mimeType.startsWith("video/")
              ? `browser-recording.${mimeType.includes("mp4") ? "mp4" : "webm"}`
              : "browser-screenshot.png",
            mimeType,
          },
          signal: new AbortController().signal,
        });
        if (!shared) Dialog.alert(translator.message("mobile.panels.failed"));
      }
    })().catch((error) => {
      Dialog.alert(
        translator.message("mobile.panels.failed"),
        error instanceof Error ? error.message : undefined,
      );
    });
  };
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert(m(msg("Picture in picture is unavailable")), detail);
  };
  const selectTab = (next: string) => {
    if (next === tabId && !newTab) return;
    setNewTab(false);
    setRecording(false);
    setStreaming(false);
    setCanControl(false);
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(next);
    onSelectTab?.(next);
  };
  const live = (focused && foreground) || pictureInPicture.active;

  const ready = streaming && canControl && !elementPicking;
  const command: PreviewStreamRef["command"] = (input) => streamRef.current?.command(input);
  const showPictureInPicture =
    // Android WebView cannot play video in picture in picture.
    Platform.OS === "ios" &&
    pictureInPicture.supported &&
    (pictureInPicture.active || pdfUri === null);

  return (
    // The route spans the Duo's rail, so the screen insets its own sides.
    <SafeAreaView
      edges={["left", "right"]}
      style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        key={tab ? `address:${tab.tabId}` : "address"}
        scrollsUnderBar={false}
        bar={{
          url: tab && !newTab ? browserTabUrl(tab) : "",
          editable: ready && !newTab,
          canGoBack: ready && (tab?.canGoBack ?? false),
          onClose,
          onBack: () => command({ type: "history", delta: -1 }),
          onReload: () => command({ type: "reload" }),
          onSubmit: (value) => {
            const url = browserAddress(value, search);
            if (url === null)
              Dialog.alert(
                m(msg("Could not open this address")),
                m(msg("Enter an http or https URL.")),
              );
            else command({ type: "navigate", url });
          },
          trailing: (
            <>
              <ControlPill
                icon="plus"
                accessibilityLabel={translator.message("mobile.panels.newTab")}
                disabled={recording}
                onPress={() => setNewTab(true)}
              />
              {showPictureInPicture && !newTab ? (
                <ControlPill
                  icon={{
                    ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
                    android: "visibility",
                  }}
                  accessibilityLabel={
                    pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`
                  }
                  onPress={() => streamRef.current?.togglePictureInPicture()}
                />
              ) : null}
              {tabs.length > 1 ? (
                <Menu
                  accessible
                  accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  accessibilityRole="button"
                  actions={tabs.map((entry) => ({
                    id: entry.tabId,
                    title: browserTabTitle(entry, resolveMessage),
                    subtitle: browserTabUrl(entry),
                    state: !newTab && entry.tabId === tabId ? "on" : "off",
                    attributes: { disabled: recording },
                  }))}
                  onPressAction={({ nativeEvent }) => selectTab(nativeEvent.event)}
                >
                  <ControlPill
                    icon="square.on.square"
                    accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  />
                </Menu>
              ) : null}
              {tab && !newTab ? (
                <BrowserTabMenu
                  environmentId={environmentId}
                  tab={tab}
                  streaming={streaming}
                  recording={recording}
                  onCapture={() => streamRef.current?.capture()}
                  onAnnotate={ready ? () => streamRef.current?.annotate() : undefined}
                  onPickElement={
                    ready && canPick && !recording && pdfUri === null
                      ? () => streamRef.current?.pickElement()
                      : undefined
                  }
                  onRecording={() => streamRef.current?.toggleRecording()}
                  onPaste={ready ? () => streamRef.current?.paste() : undefined}
                  onReleaseControl={ready ? () => command({ type: "releaseControl" }) : undefined}
                />
              ) : null}
            </>
          ),
        }}
      >
        {({ onScrollDirection }) =>
          newTab || (!tab && !initialTabId) ? (
            <BrowserStartPage
              environmentId={environmentId}
              threadId={threadId}
              onOpen={selectTab}
            />
          ) : tab ? (
            <View className="flex-1">
              {annotating ? (
                <View className="flex-row items-center gap-2 px-4 py-2">
                  <AppText className="flex-1 text-xs text-foreground-muted">
                    {translator.message("mobile.panels.pickHint")}
                  </AppText>
                  <Button
                    label={translator.message("settings.common.cancel")}
                    tone="text"
                    onPress={() => streamRef.current?.annotate()}
                  />
                </View>
              ) : null}
              {elementPicking ? (
                <View
                  className="absolute inset-x-3 z-10 flex-row items-center gap-2 rounded-xl border border-secondary-border bg-secondary p-3"
                  style={{ bottom: insets.bottom + 12 }}
                >
                  <AppText
                    className="min-w-0 flex-1 text-xs text-foreground-muted"
                    numberOfLines={2}
                  >
                    {pickPending
                      ? translator.message("mobile.panels.pickingElement")
                      : picked
                        ? picked.result?.element.componentName ||
                          picked.result?.element.selector ||
                          translator.message("mobile.panels.pickElementFallback")
                        : translator.message("mobile.panels.pickElementHint")}
                  </AppText>
                  <Button
                    label={translator.message("settings.common.cancel")}
                    tone="text"
                    onPress={() => {
                      elementPickingChanged(false);
                      streamRef.current?.pickElement();
                    }}
                  />
                  <Button
                    label={translator.message("mobile.panels.attachElement")}
                    disabled={!picked || pickPending}
                    onPress={() => streamRef.current?.confirmElementPick()}
                  />
                </View>
              ) : null}
              {live ? (
                <PreviewStreamWebView
                  key={`stream:${tab.tabId}`}
                  environmentId={environmentId}
                  threadId={threadId}
                  tabId={tab.tabId}
                  pdfUri={pdfUri}
                  ref={streamRef}
                  interactive
                  background={themeVariables["--color-sheet-solid"]}
                  onPictureInPicture={onPictureInPicture}
                  onStreamingChange={(active) => {
                    setStreaming(active);
                    if (!active) {
                      setRecording(false);
                      setCanControl(false);
                    }
                  }}
                  onCapture={(dataUrl, annotation) => void captureScreenshot(dataUrl, annotation)}
                  onRecordingChange={setRecording}
                  onAnnotationChange={setAnnotating}
                  onElementPickingChange={elementPickingChanged}
                  onElementPick={(pick) => void pickElement(pick)}
                  onElementCapture={attachPickedElement}
                  onScrollDirection={onScrollDirection}
                  onControl={(control) => setCanControl(control?.controller === "you")}
                />
              ) : (
                <View className="flex-1" />
              )}
            </View>
          ) : (
            <View className="flex-1 items-center justify-center">
              {focused && foreground ? (
                <AppActivityIndicator color={themeVariables["--color-icon"]} />
              ) : null}
            </View>
          )
        }
      </BrowserChrome>
    </SafeAreaView>
  );
}
