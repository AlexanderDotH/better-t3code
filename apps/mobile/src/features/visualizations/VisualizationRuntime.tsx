import { msg } from "gt-react-native";
import { m } from "../../betterT3/messages";
import { Asset } from "expo-asset";
import { File } from "expo-file-system";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import {
  isVisualizationResponse,
  VISUALIZATION_CHANNEL,
  type VisualizationRenderRequest,
} from "@t3tools/client-runtime/visualizations/model";

import { uuidv4 } from "../../lib/uuid";
import { MOBILE_FONT_FAMILIES } from "../../lib/fontFamilies";
import { createPreviewQueue } from "./previewQueue";

const RENDER_TIMEOUT_MS = 30_000;
const rendererAssets = {
  mermaid: () => require("../../../assets/visualizations/mermaid.html"),
  plantuml: () => require("../../../assets/visualizations/plantuml.html"),
  dot: () => require("../../../assets/visualizations/dot.html"),
  vega: () => require("../../../assets/visualizations/vega.html"),
};
let rendererFont: Promise<string> | null = null;

function loadRendererFont() {
  if (!rendererFont) {
    rendererFont = (async () => {
      const asset = await Asset.fromModule(
        require("@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf"),
      ).downloadAsync();
      if (!asset.localUri) throw new Error("The bundled diagram font could not be loaded.");
      return new File(asset.localUri).base64();
    })().catch((error: unknown) => {
      rendererFont = null;
      throw error;
    });
  }
  return rendererFont;
}

export interface VisualizationRuntimeHandle {
  exportPng(): void;
  exportSvg(): void;
  view(action: "zoom-in" | "zoom-out" | "fit" | "pan" | "select"): void;
}

export const VisualizationRuntime = forwardRef<
  VisualizationRuntimeHandle,
  {
    request: VisualizationRenderRequest;
    onResult: (svg: string) => void;
    onError: (error: string) => void;
    onExportError?: (error: string) => void;
    onPng?: (dataUrl: string) => void;
    onSvg?: (svg: string) => void;
  }
>(function VisualizationRuntime({ request, onResult, onError, onExportError, onPng, onSvg }, ref) {
  const webView = useRef<WebView<object>>(null);
  const [html, setHtml] = useState<{ family: string; text: string } | null>(null);
  const [ready, setReady] = useState(false);
  const family = request.format === "vega-lite" ? "vega" : request.format;
  const fontFamily = MOBILE_FONT_FAMILIES["dm-sans"].regular;
  const callbacks = useRef({ onResult, onError, onExportError, onPng, onSvg });
  const pending = useRef(request.requestId);
  const pendingExports = useRef(new Map<string, "svg" | "png">());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webSource = useMemo(() => ({ html: html?.text ?? "" }), [html]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind native WebView responses to the committed request and clear superseded export handles.
  useLayoutEffect(() => {
    callbacks.current = { onResult, onError, onExportError, onPng, onSvg };
    if (pending.current !== request.requestId) pendingExports.current.clear();
    pending.current = request.requestId;
  }, [onResult, onError, onExportError, onPng, onSvg, request.requestId]);
  const finish = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load the bundled WebView renderer and font assets for this diagram family.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const asset = await Asset.fromModule(rendererAssets[family]()).downloadAsync();
      if (!asset.localUri) throw new Error("The bundled diagram renderer could not be loaded.");
      const [text, font] = await Promise.all([
        new File(asset.localUri).text(),
        loadRendererFont().catch(() => null),
      ]);
      const fontStyle = font
        ? `<style>@font-face{font-family:${JSON.stringify(fontFamily)};src:url(data:font/ttf;base64,${font}) format("truetype")}html,body{font-family:${JSON.stringify(fontFamily)},sans-serif}</style>`
        : "";
      if (!cancelled) {
        setReady(false);
        setHtml({ family, text: text.replace("</head>", `${fontStyle}</head>`) });
      }
    })().catch((error: unknown) => {
      if (!cancelled)
        callbacks.current.onError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      cancelled = true;
    };
  }, [family, fontFamily]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Send the current request to the native WebView and own its completion timeout.
  useEffect(() => {
    pendingExports.current.clear();
    if (ready && html?.family === family) webView.current?.postMessage(JSON.stringify(request));
    timer.current = setTimeout(() => {
      callbacks.current.onError(
        m(msg("The diagram took too long to render. Simplify it and try again.")),
      );
    }, RENDER_TIMEOUT_MS);
    return finish;
  }, [request, ready, html, family, finish]);

  useImperativeHandle(ref, () => {
    const exportImage = (format: "svg" | "png") => {
      if (pendingExports.current.size) return;
      const requestId = uuidv4();
      pendingExports.current.set(requestId, format);
      finish();
      timer.current = setTimeout(() => {
        pendingExports.current.clear();
        (callbacks.current.onExportError ?? callbacks.current.onError)(
          "The diagram export took too long. Try again.",
        );
      }, RENDER_TIMEOUT_MS);
      webView.current?.postMessage(
        JSON.stringify({ channel: VISUALIZATION_CHANNEL, type: `export-${format}`, requestId }),
      );
    };
    return {
      exportPng: () => exportImage("png"),
      exportSvg: () => exportImage("svg"),
      view(action) {
        webView.current?.postMessage(
          JSON.stringify({
            channel: VISUALIZATION_CHANNEL,
            type: "view",
            requestId: pending.current,
            action,
          }),
        );
      },
    };
  }, [finish]);

  if (!html || html.family !== family) return null;
  return (
    <WebView<object>
      key={family}
      ref={webView}
      source={webSource}
      originWhitelist={["about:blank"]}
      onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      bounces={false}
      scrollEnabled={false}
      onMessage={({ nativeEvent }) => {
        let response: unknown;
        try {
          response = JSON.parse(nativeEvent.data);
        } catch {
          return;
        }
        if (!isVisualizationResponse(response)) return;
        if (response.type === "ready") {
          setReady(true);
          return;
        }
        if (pendingExports.current.has(response.requestId)) {
          finish();
          const kind = pendingExports.current.get(response.requestId);
          pendingExports.current.delete(response.requestId);
          if (response.type === "error")
            (callbacks.current.onExportError ?? callbacks.current.onError)(response.error);
          if (kind === "svg" && response.type === "result") callbacks.current.onSvg?.(response.svg);
          if (kind === "png" && response.type === "png")
            callbacks.current.onPng?.(response.dataUrl);
          return;
        }
        if (response.requestId !== pending.current) return;
        finish();
        if (response.type === "result") callbacks.current.onResult(response.svg);
        if (response.type === "error") callbacks.current.onError(response.error);
        if (response.type === "png") callbacks.current.onPng?.(response.dataUrl);
      }}
      onError={({ nativeEvent }) => {
        finish();
        callbacks.current.onError(nativeEvent.description);
      }}
      onContentProcessDidTerminate={() => {
        finish();
        callbacks.current.onError(
          m(msg("The diagram renderer stopped. Reopen the preview to retry.")),
        );
      }}
      onRenderProcessGone={() => {
        finish();
        callbacks.current.onError(
          m(msg("The diagram renderer stopped. Reopen the preview to retry.")),
        );
      }}
      style={{ flex: 1, backgroundColor: "transparent" }}
    />
  );
});

type RequestPreview = (request: VisualizationRenderRequest, signal: AbortSignal) => Promise<string>;
const PreviewContext = createContext<RequestPreview | null>(null);

/** One mounted provider owns the serialized preview WebView for the mobile client. */
export function VisualizationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<VisualizationRenderRequest | null>(null);
  const [queue] = useState(() => createPreviewQueue(setRequest));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Dispose the external preview queue when its native renderer unmounts.
  useEffect(() => () => queue.dispose(), [queue]);
  return (
    <PreviewContext.Provider value={queue.request}>
      {children}
      {request ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            left: -10000,
            width: 1000,
            height: 720,
            opacity: 0,
            overflow: "hidden",
          }}
        >
          <VisualizationRuntime
            request={request}
            onResult={(svg) => queue.result(request.requestId, svg)}
            onError={(error) => queue.result(request.requestId, new Error(error))}
          />
        </View>
      ) : null}
    </PreviewContext.Provider>
  );
}

export function useVisualizationPreview() {
  const context = useContext(PreviewContext);
  if (!context) throw new Error("VisualizationBlock requires VisualizationProvider.");
  return context;
}
