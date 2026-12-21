import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef } from "react";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";

export function SettingReset(props: {
  readonly label: string;
  readonly showLabel?: boolean;
  readonly disabled?: boolean;
  readonly scope?: { readonly id: string; readonly environment: string };
  readonly onReset: () => void;
}) {
  const gt = useGT();
  const title = gt`Reset to default`;
  const current = useRef<typeof props | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A native confirmation can outlive its page, write permission or environment selection.
  useLayoutEffect(() => {
    current.current = props;
    return () => {
      current.current = null;
    };
  });
  const reset = () => {
    if (props.disabled) return;
    if (!props.scope) {
      props.onReset();
      return;
    }
    Dialog.confirm({
      title: gt`Reset ${{ setting: props.label }} to default?`,
      message: gt`This changes settings for ${{ environment: props.scope.environment }}.`,
      confirmText: title,
      onConfirm: () => {
        const latest = current.current;
        if (
          latest?.scope &&
          !latest.disabled &&
          latest.scope.id === props.scope?.id &&
          latest.label === props.label
        )
          latest.onReset();
      },
    });
  };
  return (
    <Button
      label={props.showLabel ? gt`Reset ${{ setting: props.label }} to default` : title}
      tone="text"
      accessibilityLabel={gt`Reset ${{ setting: props.label }} to default`}
      disabled={props.disabled === true}
      onPress={reset}
    />
  );
}
