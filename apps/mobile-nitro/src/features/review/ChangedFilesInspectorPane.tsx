import { reviewFileParts } from "@t3tools/client-runtime/mobile-review-files";
import { msg, part, plural } from "gt-i18n";
import { createContext, useContext, useEffect, useState } from "react";
import {
  createListDataSource,
  List,
  type ListItem,
  type ListRenderers,
  Text,
  View,
} from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { fileIconName, Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";

export interface ChangedInspectorFile {
  readonly id: string;
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

type Rows = {
  folder: { readonly title: string; readonly id: string; readonly folded: boolean };
  file: {
    readonly file: ChangedInspectorFile;
    readonly viewed: boolean;
    readonly selected: boolean;
  };
};

const ToggleFolderContext = createContext<(id: string) => void>(() => {});
const SelectFileContext = createContext<(fileId: string) => void>(() => {});

function ChangedFileRow(props: Rows["file"]) {
  const theme = useTheme();
  const selectFile = useContext(SelectFileContext);
  const { file } = props;
  const { name, folder: dir } = reviewFileParts(file.path);
  return (
    <View layout={{ paddingHorizontal: 8, paddingVertical: 1 }}>
      <Pressable
        onPress={() => selectFile(file.id)}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 48,
          paddingLeft: 12,
          paddingRight: 12,
          paddingTop: 6,
          paddingBottom: 6,
        }}
        style={{
          background: props.selected ? theme.splitSelection : theme.screenClear,
          cornerRadius: 12,
          cornerCurve: "continuous",
        }}
      >
        <Icon name={fileIconName(file.path)} size={17} color={theme.iconMuted} />
        <View layout={{ flex: 1, gap: 1 }}>
          <Text
            fontSize={15}
            fontWeight="medium"
            color={theme.foreground}
            numberOfLines={1}
            iosRenderer="core-text"
          >
            {name}
          </Text>
          {dir !== "" ? (
            <Text fontSize={12} color={theme.secondary} numberOfLines={1} iosRenderer="core-text">
              {dir}
            </Text>
          ) : null}
        </View>
        <Text fontSize={12} fontWeight="semibold" color={theme.done}>{`+${file.additions}`}</Text>
        <Text fontSize={12} fontWeight="semibold" color={theme.danger}>{`−${file.deletions}`}</Text>
        {props.viewed ? <Icon name="checkmark.circle.fill" size={16} color={theme.done} /> : null}
      </Pressable>
    </View>
  );
}

function FolderRow(props: Rows["folder"]) {
  const toggle = useContext(ToggleFolderContext);
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => toggle(props.id)}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: 48,
        gap: 8,
        paddingHorizontal: 16,
      }}
    >
      <Icon
        name={props.folded ? "chevron.right" : "chevron.down"}
        size={14}
        color={theme.secondary}
      />
      <Text
        layout={{ flex: 1 }}
        fontSize={14}
        fontWeight="semibold"
        color={theme.foreground}
        numberOfLines={1}
      >
        {props.title}
      </Text>
    </Pressable>
  );
}

const renderers: ListRenderers<Rows> = {
  folder: ({ item }) => <FolderRow {...item.data} />,
  file: ({ item }) => <ChangedFileRow {...item.data} />,
};

/**
 * Changed-files list shown in the native 3rd Inspector column beside ThreadReviewScreen and
 * PullRequestDiffScreen. Tapping a row expands and scrolls directly to that file in the diff.
 */
export function ChangedFilesInspectorPane(props: {
  readonly groups: readonly (Rows["folder"] & {
    readonly files: readonly ChangedInspectorFile[];
  })[];
  readonly onToggleFolder: (id: string) => void;
  readonly viewedIds: ReadonlySet<string>;
  readonly selectedFileId?: string | null;
  readonly onSelectFile: (fileId: string) => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const insets = useSafeArea("left", "right", "bottom");
  const [rows] = useState(() => createListDataSource<Rows>());

  useEffect(() => {
    const items: Array<ListItem<Rows>> = [];
    for (const { id, title, folded, files } of props.groups) {
      if (props.groups.length > 1)
        items.push({ type: "folder", key: id, data: { id, title, folded } });
      if (folded) continue;
      for (const file of files)
        items.push({
          type: "file",
          key: file.id,
          data: {
            file,
            viewed: props.viewedIds.has(file.id),
            selected: props.selectedFileId === file.id,
          },
        });
    }
    rows.replaceData(items);
  }, [props.groups, props.viewedIds, props.selectedFileId, rows]);

  const count = props.groups.reduce((sum, group) => sum + group.files.length, 0);
  const subtitle = m(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} file`,
        other: part`${{ count }} files`,
      },
    )}`,
  );

  return (
    <ToggleFolderContext.Provider value={props.onToggleFolder}>
      <SelectFileContext.Provider value={props.onSelectFile}>
        <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
          <NavigationBar title={{ text: m(msg("Changed files")), subtitle }} />
          <List
            dataSource={rows}
            renderers={renderers}
            estimatedItemSize={50}
            contentPadding={{
              left: insets.left,
              right: insets.right,
              top: 6,
              bottom: insets.bottom + 16,
            }}
            layout={{ flex: 1 }}
          />
        </View>
      </SelectFileContext.Provider>
    </ToggleFolderContext.Provider>
  );
}
