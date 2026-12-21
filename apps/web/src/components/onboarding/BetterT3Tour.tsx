import { useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogAction, DialogClose, DialogFooter } from "../ui/dialog";
import { WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import {
  AppScene,
  DeepPlanScene,
  ExtensionScene,
  FetchScene,
  GitScene,
  KnowledgeScene,
  MemoryScene,
  VaultScene,
} from "./BetterT3TourScenes";
import "./BetterT3Tour.css";

const PRODUCT_NAME = "Better T3 Code";

export default function BetterT3Tour({
  onDismiss,
  onClosed,
}: {
  onDismiss: () => void;
  onClosed: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  const [replay, setReplay] = useState(0);
  const pages = [
    {
      title: gt`Your own extensions in every chat of a project`,
      description: gt`Build your own extension or install one from Git, npm or a local package. Once you switch it on for a project, every chat there can use it.`,
      Scene: ExtensionScene,
    },
    {
      title: gt`Fetch agents explore the code in parallel`,
      description: gt`Before the main agent starts, Fetch agents read the code and report what they find. They never change files. Switch off parallel searches to compare the sample times.`,
      Scene: FetchScene,
    },
    {
      title: gt`From a keyword to the line of code`,
      description: gt`Project knowledge connects concepts to lines of code. Pick a keyword to explore the same map your agent uses. No model needed.`,
      Scene: KnowledgeScene,
    },
    {
      title: gt`An independent agent reviews every step`,
      description: gt`You approve the plan. Agents work on the steps in parallel. A step that fails the review goes back, the others stay done.`,
      Scene: DeepPlanScene,
    },
    {
      title: gt`The agent signs in without seeing your password`,
      description: gt`With your permission, the agent can fill a 1Password login in the preview browser. Try a different domain to see what gets blocked.`,
      Scene: VaultScene,
    },
    {
      title: gt`Small apps, built right in the chat`,
      description: gt`Ask the agent for a small tool and it appears in the chat, ready to use. Tick the items below, then save the list as an app to open it again later.`,
      Scene: AppScene,
    },
    {
      title: gt`You choose the lines that go into the commit`,
      description: gt`Open the Git card under the chat to stage individual lines. Change the selection below to see exactly what goes into the commit.`,
      Scene: GitScene,
    },
    {
      title: gt`The next chat knows what you decided`,
      description: gt`Ask your agent to remember a decision. New chats in this project get the note when it matters. Switch it off below to compare.`,
      Scene: MemoryScene,
    },
  ];
  const { title, description, Scene } = pages[step]!;
  const last = step === pages.length - 1;
  function goTo(next: number) {
    setReplay(0);
    setStep(next);
  }
  function dismiss() {
    onDismiss();
    setOpen(false);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
    >
      <WizardPopup
        size="wide"
        onKeyDown={(event) => {
          if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          goTo(
            Math.max(0, Math.min(pages.length - 1, step + (event.key === "ArrowLeft" ? -1 : 1))),
          );
        }}
      >
        <WizardHeader
          title={
            <span className="block pe-6 text-balance">
              <span className="max-sm:sr-only">{gt`Welcome to Better T3 Code`}</span>
              <span className="sm:hidden" aria-hidden>
                {PRODUCT_NAME}
              </span>
            </span>
          }
        />
        <WizardPanel step={step}>
          <div className="mb-4 sm:min-h-20" aria-live="polite" aria-atomic="true">
            <span className="sr-only">{gt`Step ${{ step: step + 1 }} of ${{ total: pages.length }}`}</span>
            <h2 className="text-xl font-semibold text-balance tracking-tight sm:text-2xl">
              {title}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-muted-foreground">
              {description}
            </p>
          </div>
          <div
            data-better-t3-tour=""
            data-replay={replay > 0}
            className="@container/tour overflow-hidden rounded-xl border border-border/80 bg-background text-foreground shadow-xs"
          >
            <div className="flex min-h-10 items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1">
              <Badge variant="outline" size="sm">{gt`Demo`}</Badge>
              <span className="motion-reduce:hidden">
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={gt`Replay demo`}
                  title={gt`Replay demo`}
                  onClick={() => setReplay(replay + 1)}
                >
                  <RotateCcwIcon />
                </Button>
              </span>
            </div>
            <Scene key={replay} />
          </div>
        </WizardPanel>
        <DialogFooter variant="bare">
          <div className="flex w-full items-center justify-between gap-2">
            {step === 0 ? (
              <DialogClose
                render={<Button size="sm" variant="ghost-muted" />}
              >{gt`Skip`}</DialogClose>
            ) : (
              <Button variant="outline" aria-label={gt`Back`} onClick={() => goTo(step - 1)}>
                <ArrowLeftIcon />
                <span className="max-sm:sr-only">{gt`Back`}</span>
              </Button>
            )}
            <DialogAction onClick={() => (last ? dismiss() : goTo(step + 1))}>
              {last ? gt`Get started` : gt`Next`}
              {last ? <CheckIcon /> : <ArrowRightIcon />}
            </DialogAction>
          </div>
        </DialogFooter>
      </WizardPopup>
    </Dialog>
  );
}
