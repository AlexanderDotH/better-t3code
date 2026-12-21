import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { reviewFileParts } from "@t3tools/client-runtime/mobile-review-files";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useGT } from "gt-react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useMemo, useRef, useEffect } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import type { ReviewRenderableFile, ReviewRenderableLineRow } from "./reviewModel";
import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter";
import { filterWhitespaceRows, splitReviewRows } from "./review-preferences";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";

const HUNK_HEADER_HEIGHT = 32;

function createFileSwipe(onNavigate: (direction: -1 | 1) => void) {
  return Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-18, 18])
    .failOffsetY([-12, 12])
    .onEnd(({ translationX }, success) => {
      if (success && Math.abs(translationX) >= 48) onNavigate(translationX < 0 ? 1 : -1);
    });
}

function FileHeader(props: {
  file: ReviewRenderableFile;
  viewed: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onViewed: (() => void) | undefined;
  onNavigate: (direction: -1 | 1) => void;
}) {
  const gt = useGT();
  const { file } = props;
  const { name, folder } = reviewFileParts(file.path);
  const swipe = createFileSwipe(props.onNavigate);
  return (
    <GestureDetector gesture={swipe}>
      <View className="flex-row items-center border-b border-border bg-card pl-4 pr-1">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !props.collapsed }}
          accessibilityLabel={file.path}
          className="min-h-12 min-w-0 flex-1 flex-row items-center gap-2 py-2"
          onPress={props.onToggle}
        >
          <SymbolView
            name={props.collapsed ? "chevron.right" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon"
          />
          <View className="min-w-0 flex-1">
            <AppText
              numberOfLines={1}
              ellipsizeMode="middle"
              className="text-sm font-t3-semibold text-foreground"
            >
              {name}
            </AppText>
            {folder || file.previousPath ? (
              <AppText
                numberOfLines={1}
                ellipsizeMode="head"
                className="text-xs text-foreground-muted"
              >
                {file.previousPath && file.previousPath !== file.path
                  ? `${file.previousPath} → ${file.path}`
                  : folder}
              </AppText>
            ) : null}
            {file.notice ? (
              <AppText className="text-xs text-foreground-muted">{file.notice}</AppText>
            ) : null}
          </View>
          <AppText className="text-xs text-foreground-muted">
            +{file.additions} −{file.deletions}
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={gt`Reviewed`}
          accessibilityState={{ checked: props.viewed }}
          className="size-12 items-center justify-center"
          disabled={!props.onViewed}
          onPress={props.onViewed}
        >
          {props.viewed ? (
            <SymbolView name="checkmark.circle.fill" size={20} tintColorClassName="accent-icon" />
          ) : (
            <View className="size-5 rounded-full border border-foreground-muted" />
          )}
        </Pressable>
      </View>
    </GestureDetector>
  );
}

export function ReviewDiffList(props: {
  readonly files: ReadonlyArray<ReviewRenderableFile>;
  readonly data: NativeReviewDiffData;
  readonly split: boolean;
  readonly ignoreWhitespace: boolean;
  readonly blueOrange: boolean;
  readonly collapsedFileIds: ReadonlyArray<string>;
  readonly targetFile?: string;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly onToggleFile: (id: string) => void;
  readonly onPressLine: (rowId: string, gesture: "tap" | "longPress") => void;
  readonly onVisibleFile: (id: string) => void;
  readonly onNavigateFile: (id: string, direction: -1 | 1) => void;
  readonly viewedFileIds: readonly string[];
  readonly onToggleViewedFile: ((id: string) => void) | undefined;
  readonly onEndReached?: () => void;
  readonly onComment?: (id: string) => void;
  readonly onLoadFile?: (path: string) => void;
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
  readonly wrap?: boolean;
  readonly targetRowId?: string;
  readonly requestKey?: unknown;
  readonly selectedRowIds: readonly string[];
}) {
  const gt = useGT();
  const list = useRef<LegendListRef>(null);
  const { codeSurface } = useAppearanceCodeSurface();
  const lineHeight = codeSurface.rowHeight + 8;
  const comments = useMemo(() => {
    const byLine = new Map<string, Array<{ id: string; text: string }>>();
    let lineId: string | undefined;
    for (const row of props.data.rows) {
      if (row.kind !== "comment") {
        lineId = row.kind === "line" || row.kind === "file" ? row.id : undefined;
      } else if (lineId && row.commentText) {
        const values = byLine.get(lineId) ?? [];
        values.push({
          id: row.id,
          text: [row.commentRangeLabel, row.commentText].filter(Boolean).join(" · "),
        });
        byLine.set(lineId, values);
      }
    }
    return byLine;
  }, [props.data.rows]);
  const renderComments = (id: string) =>
    comments.get(id)?.map((comment) => (
      <Pressable
        key={comment.id}
        accessibilityRole={props.onComment ? "button" : undefined}
        disabled={!props.onComment}
        onPress={() => props.onComment?.(comment.id)}
        className="min-h-12 justify-center bg-card px-4 py-2"
      >
        <AppText className="text-sm text-foreground">{comment.text}</AppText>
      </Pressable>
    ));
  const rows = useMemo(
    () =>
      props.files.flatMap((file) => {
        const header = {
          id: `${file.id}:header`,
          file,
          header: file.path,
          left: null,
          right: null,
          isFile: true,
        };
        if (props.collapsedFileIds.includes(file.id)) return [header];
        const visible = filterWhitespaceRows(file.rows, props.ignoreWhitespace);
        const body = props.split
          ? splitReviewRows(visible)
          : visible.map((row) => ({
              id: row.id,
              ...(row.kind === "hunk" ? { header: row.header } : {}),
              left: row.kind === "line" ? row : null,
              right: null,
            }));
        return [header, ...body.map((row) => ({ ...row, file, isFile: false }))];
      }),
    [props.files, props.collapsedFileIds, props.split, props.ignoreWhitespace],
  );
  const focusedRow = props.targetRowId;
  const targetIndex = useMemo(() => {
    if (focusedRow) {
      const index = rows.findIndex((row) =>
        [row.left, row.right].some(
          (line) => line && props.data.rowIdByCommentLineId.get(line.id) === focusedRow,
        ),
      );
      if (index >= 0) return index;
    }
    return props.targetFile
      ? rows.findIndex(
          (row) =>
            row.isFile &&
            (row.file.id === props.targetFile ||
              row.file.path === props.targetFile ||
              row.file.previousPath === props.targetFile),
        )
      : -1;
  }, [rows, focusedRow, props.targetFile, props.data.rowIdByCommentLineId]);
  const lastJump = useRef<{
    key: unknown;
    file: string | undefined;
    row: string | undefined;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal a requested file once, including a second jump to the same file after scrolling.
  useEffect(() => {
    const previous = lastJump.current;
    if (targetIndex < 0 || !list.current) return;
    if (
      previous &&
      previous.key === props.requestKey &&
      previous.file === props.targetFile &&
      previous.row === focusedRow
    )
      return;
    lastJump.current = { key: props.requestKey, file: props.targetFile, row: focusedRow };
    list.current.scrollToIndex({ index: targetIndex, animated: false, viewPosition: 0 });
  }, [targetIndex, props.requestKey, props.targetFile, focusedRow]);
  const renderLine = (line: ReviewRenderableLineRow | null, side: "left" | "right") => {
    const rowId = line ? props.data.rowIdByCommentLineId.get(line.id) : undefined;
    const tint =
      rowId && props.selectedRowIds.includes(rowId)
        ? "bg-accent"
        : line?.change === "add"
          ? props.blueOrange
            ? "bg-blue-500/10"
            : "bg-emerald-500/10"
          : line?.change === "delete"
            ? props.blueOrange
              ? "bg-orange-500/10"
              : "bg-rose-500/10"
            : "";
    const code = (
      <AppText
        className="font-mono text-foreground"
        style={{ fontSize: codeSurface.fontSize, lineHeight: codeSurface.rowHeight }}
      >
        {line?.content ?? " "}
      </AppText>
    );
    return (
      <Pressable
        accessibilityRole="button"
        disabled={!rowId}
        onPress={() => rowId && props.onPressLine(rowId, "tap")}
        onLongPress={() => rowId && props.onPressLine(rowId, "longPress")}
        className={`min-w-0 flex-1 flex-row gap-2 px-2 py-1 ${tint}`}
      >
        <AppText className="w-10 text-right font-mono text-xs text-foreground-muted">
          {side === "left"
            ? (line?.oldLineNumber ?? line?.newLineNumber ?? "")
            : (line?.newLineNumber ?? "")}
        </AppText>
        {props.wrap ? (
          <View className="min-w-0 flex-1">{code}</View>
        ) : (
          <ScrollView horizontal bounces={false} className="min-w-0 flex-1">
            {code}
          </ScrollView>
        )}
      </Pressable>
    );
  };
  return (
    <LegendList
      ref={list}
      data={rows}
      onEndReached={props.onEndReached}
      refreshing={props.refreshing}
      onRefresh={props.onRefresh}
      keyExtractor={(row) => row.id}
      renderScrollComponent={NativeScrollView}
      estimatedItemSize={lineHeight}
      extraData={{
        split: props.split,
        blueOrange: props.blueOrange,
        data: props.data,
        lineHeight,
        fontSize: codeSurface.fontSize,
        onToggleFile: props.onToggleFile,
        onToggleViewedFile: props.onToggleViewedFile,
        onNavigateFile: props.onNavigateFile,
        viewedFileIds: props.viewedFileIds,
        selectedRowIds: props.selectedRowIds,
        onPressLine: props.onPressLine,
        wrap: props.wrap,
        onComment: props.onComment,
        onLoadFile: props.onLoadFile,
      }}
      contentContainerStyle={{ paddingTop: props.insetTop, paddingBottom: props.insetBottom }}
      onViewableItemsChanged={({ viewableItems }) => {
        const first = viewableItems[0]?.item;
        if (first) props.onVisibleFile(first.file.id);
      }}
      renderItem={({ item }) =>
        item.isFile ? (
          <View>
            <FileHeader
              file={item.file}
              collapsed={props.collapsedFileIds.includes(item.file.id)}
              viewed={props.viewedFileIds.includes(item.file.id)}
              onToggle={() => props.onToggleFile(item.file.id)}
              onViewed={
                props.onToggleViewedFile
                  ? () => props.onToggleViewedFile?.(item.file.id)
                  : undefined
              }
              onNavigate={(direction) => props.onNavigateFile(item.file.id, direction)}
            />
            {item.file.noticeActionable && props.onLoadFile ? (
              <Pressable
                accessibilityRole="button"
                className="min-h-12 justify-center px-4"
                onPress={() => props.onLoadFile?.(item.file.path)}
              >
                <AppText className="text-sm text-foreground">{gt`Load file`}</AppText>
              </Pressable>
            ) : null}
            {renderComments(item.id)}
          </View>
        ) : item.header ? (
          <View className="bg-subtle px-3 py-2" style={{ height: HUNK_HEADER_HEIGHT }}>
            <AppText numberOfLines={1} className="font-mono text-xs text-foreground-muted">
              {item.header}
            </AppText>
          </View>
        ) : (
          <View>
            <View className="flex-row" style={{ minHeight: lineHeight }}>
              {renderLine(item.left, "left")}
              {props.split ? renderLine(item.right, "right") : null}
            </View>
            {comments.size > 0
              ? [item.left, item.right !== item.left ? item.right : null].map((line) => {
                  const id = line && props.data.rowIdByCommentLineId.get(line.id);
                  return id ? renderComments(id) : null;
                })
              : null}
          </View>
        )
      }
    />
  );
}
