export function betterT3ComposerTextMetrics(baseFontSize: number, button: number) {
  const fontSize = baseFontSize;
  const lineHeight = Math.round(fontSize * 1.44);
  return {
    fontSize,
    lineHeight,
    textInset: (button - lineHeight) / 2,
    minMeasurableWidth: 3 * fontSize,
  };
}

export function betterT3ComposerRowPadding(input: {
  readonly android: boolean;
  readonly usesLargeControls: boolean;
  readonly focused: boolean;
}) {
  const rest = input.usesLargeControls ? 9 : input.android ? 6 : 0;
  return {
    rowPadding: rest,
    rowPaddingVertical: input.focused ? 2 : input.usesLargeControls ? 9 : input.android ? 6 : 2,
  };
}

/** Reserves the toolbar targets before deciding whether the editor can share their row. */
export function betterT3ComposerLayout<Attachment>(input: {
  readonly android: boolean;
  readonly button: number;
  readonly contentWidth: number;
  readonly rowPadding: number;
  readonly usesLargeControls: boolean;
  readonly minMeasurableWidth: number;
  readonly lineHeight: number;
  readonly textInset: number;
  readonly maxInputHeight: number;
  readonly expandedTextInset: number;
  readonly attachments: ReadonlyArray<Attachment>;
  readonly keptAttachmentCount: number;
  readonly textExpanded: boolean;
  readonly textHeight: number;
  readonly dictating: boolean;
  readonly showTools: boolean;
  readonly focused: boolean;
}) {
  const { button, attachments, showTools } = input;
  const rowWidth = input.contentWidth - 24 - 2 * input.rowPadding;
  const inlineMinimum = button * 4 + input.minMeasurableWidth + (input.usesLargeControls ? 20 : 12);
  const inlineAttachment =
    attachments.length === 1 && rowWidth >= inlineMinimum + 2 * button + 8
      ? attachments[0]
      : undefined;
  const expanded =
    !input.dictating &&
    (showTools ||
      (attachments.length > 0 && !inlineAttachment) ||
      input.keptAttachmentCount > 0 ||
      input.textExpanded ||
      (!input.focused && input.android) ||
      rowWidth < inlineMinimum);
  const maxEditorHeight = input.focused
    ? 3 * input.lineHeight + 2 * input.textInset
    : input.maxInputHeight;
  return {
    inlineAttachment,
    expanded,
    editorInset: input.android ? 22 : input.expandedTextInset,
    editorHeight: Math.min(
      maxEditorHeight,
      Math.max(button, input.textHeight + 2 * input.textInset),
    ),
    editorScrolls: input.textHeight + 2 * input.textInset > maxEditorHeight,
    attachInline:
      !showTools &&
      rowWidth >= (expanded ? button * 5 + 16 : inlineMinimum + button + 4) &&
      !inlineAttachment,
    micInline: expanded && !showTools && rowWidth >= 6 * button + 20,
    compactModel: !expanded || (!showTools && rowWidth < 7 * button),
  };
}
