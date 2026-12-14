import { animationDuration } from "~/animationSpeed";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useRef, type ComponentProps, type ReactNode } from "react";

import { isMicroMotionActive } from "~/microMotion";

import { cn } from "../../lib/utils";
import { AnimatedHeight } from "../AnimatedHeight";
import { DialogPopup, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "./dialog";
import { ScrollArea } from "./scroll-area";

export function WizardPopup({
  children,
  size = "default",
  ...props
}: Omit<ComponentProps<typeof DialogPopup>, "className" | "style"> & {
  readonly size?: "default" | "wide";
}) {
  return (
    <DialogPopup {...props} className={size === "wide" ? "max-w-3xl" : "max-w-xl"}>
      <div className="flex min-h-0 flex-col overflow-x-clip">{children}</div>
    </DialogPopup>
  );
}

export function WizardHeader({
  title,
  description,
  identity,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly identity?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <DialogHeader>
      <DialogTitle className={identity ? "sr-only" : undefined}>{title}</DialogTitle>
      {identity}
      {description ? <DialogDescription>{description}</DialogDescription> : null}
      {children}
    </DialogHeader>
  );
}

export function WizardFooter({
  children,
  leading,
}: {
  readonly children: ReactNode;
  readonly leading?: ReactNode;
}) {
  return (
    <DialogFooter variant="bare" className={leading ? "sm:justify-between" : undefined}>
      {leading}
      {leading ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row">{children}</div>
      ) : (
        children
      )}
    </DialogFooter>
  );
}

export function WizardSteps({
  steps,
  currentStep,
  summaries,
  showSummaries = false,
  onStepChange,
  isStepDisabled,
}: {
  readonly steps: readonly string[];
  readonly currentStep: number;
  readonly summaries?: readonly (string | null)[];
  readonly showSummaries?: boolean;
  readonly isStepDisabled?: (step: number) => boolean;
  readonly onStepChange?: (step: number) => void;
}) {
  const gt = useGT();
  const Step = onStepChange ? "button" : "div";
  return (
    <ol
      className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-background p-1 ring-1 ring-black/5 dark:bg-white/4 dark:ring-white/5"
      role="list"
      aria-label={gt`Setup progress`}
    >
      {steps.map((step, index) => (
        <li key={step} className="min-w-0">
          <Step
            {...(onStepChange
              ? { type: "button" as const, disabled: isStepDisabled?.(index) }
              : {})}
            className={cn(
              "flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:justify-center max-sm:px-2",
              onStepChange &&
                "cursor-pointer hover:bg-card disabled:cursor-default disabled:hover:bg-transparent",
              index === currentStep &&
                "bg-card text-foreground shadow-xs ring-1 ring-inset ring-black/5 hover:bg-card dark:shadow-none dark:ring-white/5",
            )}
            aria-current={index === currentStep ? "step" : undefined}
            aria-label={
              index < currentStep && summaries?.[index]
                ? gt`${{ step }}, step ${{ number: index + 1 }}, ${{ summary: summaries[index] }}`
                : gt`${{ step }}, step ${{ number: index + 1 }}`
            }
            onClick={onStepChange ? () => onStepChange(index) : undefined}
          >
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full text-sm font-medium ring-1",
                index < currentStep
                  ? "bg-primary text-primary-foreground ring-primary"
                  : index === currentStep
                    ? "bg-primary/10 text-primary ring-primary/30"
                    : "bg-card text-muted-foreground ring-black/10 dark:bg-white/5 dark:ring-white/10",
              )}
              aria-hidden
            >
              {index < currentStep ? <CheckIcon className="size-4 shrink-0" /> : index + 1}
            </span>
            <span
              className={cn(
                "min-w-0 truncate text-sm font-medium max-sm:hidden",
                index === currentStep ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {step}
              {showSummaries && index < currentStep && summaries?.[index]
                ? `: ${summaries[index]}`
                : null}
            </span>
          </Step>
        </li>
      ))}
    </ol>
  );
}

export function WizardPanel({
  children,
  holdHeight = false,
  step,
  className,
}: {
  readonly children: ReactNode;
  readonly holdHeight?: boolean;
  /** The step on show; a change glides the new content in. */
  readonly step?: number | string;
  readonly className?: string;
}) {
  const shownStepRef = useRef<number | string | undefined>(undefined);
  const glideStep = (node: HTMLDivElement | null) => {
    if (node === null) return;
    const previousStep = shownStepRef.current;
    shownStepRef.current = step;
    const content = node.firstElementChild;
    if (
      previousStep === undefined ||
      step === undefined ||
      previousStep === step ||
      !(content instanceof HTMLElement) ||
      !isMicroMotionActive()
    ) {
      return;
    }
    const from =
      typeof step === "number" && typeof previousStep === "number"
        ? `${step > previousStep ? 16 : -16}px 0`
        : "0 8px";
    // The slide stays inside the padding; clipping keeps it from adding a horizontal scroll range.
    node.style.overflowX = "clip";
    const glide = content.animate(
      [
        { opacity: 0, translate: from },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: animationDuration("micro", 200), easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
    );
    const unclip = () => {
      if (content.getAnimations().length === 0) node.style.overflowX = "";
    };
    glide.addEventListener("finish", unclip, { once: true });
    glide.addEventListener("cancel", unclip, { once: true });
  };
  return (
    <div
      data-slot="dialog-panel"
      className="flex min-h-0 min-w-0 flex-col bg-background/80 ring-1 ring-black/5 dark:bg-white/2 dark:ring-white/5"
    >
      <ScrollArea>
        <div ref={glideStep} className={cn("px-6 py-5", className)}>
          <AnimatedHeight holdHeight={holdHeight} motionCategory="micro">
            {children}
          </AnimatedHeight>
        </div>
      </ScrollArea>
    </div>
  );
}
