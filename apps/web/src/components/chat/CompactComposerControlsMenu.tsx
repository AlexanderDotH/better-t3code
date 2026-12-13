import { ComposerModeMenuItems } from "./ComposerInteractionModeButton";
import type { ComposerMode, ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { memo, useRef } from "react";
import { EllipsisIcon } from "lucide-react";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { focusRequestedPermission, useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";

export const CompactComposerControlsMenu = memo(function CompactComposerControlsMenu(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  showPermissions?: boolean | undefined;
  composerMode?: ComposerMode | undefined;
  interactionMode?: ProviderInteractionMode | undefined;
  showInteractionModeToggle?: boolean | undefined;
  planningEnabled?: boolean | undefined;
  planningDisabledReason?: string | null | undefined;
  deepPlanningDisabledReason?: string | null | undefined;
  onComposerModeChange?: ((mode: ComposerMode) => void) | undefined;
  onToggleInteractionMode?: (() => void) | undefined;
  size?: "sm" | "xs";
  /** Close the portaled popup when its trigger hides. */
  hidden?: boolean;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const size = props.size ?? "sm";
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => focusRequestedPermission(isOpen, triggerRef.current)}
    >
      <MenuTrigger
        render={
          <ComposerControl
            ref={triggerRef}
            size={size}
            className="shrink-0"
            aria-label={gt`More composer controls`}
            data-composer-shortcut={props.showPermissions ? "composer.mode" : undefined}
          />
        }
      >
        <ComposerControlIcon icon={EllipsisIcon} size={size} />
      </MenuTrigger>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        {props.showInteractionModeToggle ? (
          <ComposerModeMenuItems
            mode={props.composerMode ?? props.interactionMode ?? "default"}
            planningEnabled={props.planningEnabled}
            planningDisabledReason={props.planningDisabledReason}
            deepPlanningDisabledReason={props.deepPlanningDisabledReason}
            onModeChange={props.onComposerModeChange ?? (() => props.onToggleInteractionMode?.())}
          />
        ) : null}
        {props.showPermissions ? (
          <ComposerPermissionsSection
            runtimeMode={props.runtimeMode}
            runtimeModeOptions={props.runtimeModeOptions}
            onRuntimeModeChange={props.onRuntimeModeChange}
          />
        ) : null}
      </MenuPopup>
    </Menu>
  );
});
