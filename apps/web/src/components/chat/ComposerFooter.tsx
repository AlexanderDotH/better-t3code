import { Component, createRef, type ReactNode } from "react";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { animationDuration } from "~/animationSpeed";
import { isMicroMotionActive } from "~/microMotion";

const SPRING = `linear(${Array.from({ length: 31 }, (_, i) => {
  const t = i / 30;
  if (t === 1) return 1;
  const wave = Math.cos(8.1 * t) + (8.6 / 8.1) * Math.sin(8.1 * t);
  return (1 - Math.exp(-8.6 * t) * wave).toFixed(4);
}).join(",")})`;

const selectors = {
  attach: '[data-footer-action="attach"]',
  extensions: '[data-footer-action="extensions"]',
  mode: '[data-footer-action="mode"]',
  model: '[data-footer-action="model-group"], [data-chat-provider-model-picker]',
  context: "[data-chat-context-window-picker]",
  traits: '[data-footer-action="traits"] button',
  permissions:
    '[data-resting-block="mode"]:not([inert]), [data-resting-controls-overflow]:not([inert])',
  voice: '[data-footer-action="voice"]',
  mic: '[data-footer-action="mic"]',
  dictation: '[data-slot="voice-input-pill"], [data-voice-dictation-active]',
};

type Props = {
  className: string;
  compact: boolean;
  phase: VoiceInputState["phase"];
  session: string;
  children: ReactNode;
};

function measure(footer: HTMLElement) {
  const bounds = footer.getBoundingClientRect();
  const parts = new Map<string, { node: HTMLElement; x: number; y: number; width: number }>();
  for (const [name, selector] of Object.entries(selectors)) {
    const node = footer.querySelector<HTMLElement>(selector);
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    parts.set(name, {
      node,
      x: rect.left - bounds.left,
      y: rect.bottom - bounds.bottom,
      width: rect.width,
    });
  }
  return parts;
}

type Snapshot = ReturnType<typeof measure>;

// React moves controls between parents. Only getSnapshotBeforeUpdate can read their
// on-screen positions before the old nodes disappear, including an interrupted spring.
export class ComposerFooter extends Component<Props, unknown, Snapshot | null> {
  private readonly root = createRef<HTMLDivElement>();
  private readonly running = new Set<Animation>();
  private firstFrame: number | null = null;

  override componentDidMount() {
    this.firstFrame = requestAnimationFrame(() => {
      this.firstFrame = null;
    });
  }

  override getSnapshotBeforeUpdate(previous: Props) {
    const footer = this.root.current;
    if (
      !footer ||
      this.firstFrame !== null ||
      previous.session !== this.props.session ||
      (previous.compact === this.props.compact && previous.phase === this.props.phase) ||
      !isMicroMotionActive() ||
      document.visibilityState !== "visible" ||
      !footer.offsetWidth
    )
      return null;
    return measure(footer);
  }

  private cancel() {
    for (const animation of this.running) animation.cancel();
    this.running.clear();
  }

  override componentWillUnmount() {
    if (this.firstFrame !== null) cancelAnimationFrame(this.firstFrame);
    this.cancel();
  }

  override componentDidUpdate(previous: Props, _state: unknown, before?: Snapshot | null) {
    const changed = previous.compact !== this.props.compact;
    if (changed || previous.phase !== this.props.phase || previous.session !== this.props.session)
      this.cancel();
    const footer = this.root.current;
    if (!footer || !before) return;
    const after = measure(footer);
    const duration = animationDuration("micro", 300);
    const easing = CSS.supports("animation-timing-function", SPRING) ? SPRING : "ease-out";
    const play = (node: HTMLElement, frames: Keyframe[], delay = 0) => {
      const animation = node.animate(frames, {
        id: "composer-footer",
        duration: duration * (1 - delay),
        delay: duration * delay,
        fill: "backwards",
        easing,
      });
      this.running.add(animation);
      animation.onfinish = animation.oncancel = () => this.running.delete(animation);
    };

    const context = after.get("context");
    const previousContext = before.get("context");
    const grouped = after.get("model")?.node.dataset.footerAction === "model-group";
    for (const [name, { node, x, y, width }] of after) {
      if (name === "context" && grouped) continue;
      const old = before.get(name);
      if (name === "dictation") {
        const neighbor = previousContext ?? before.get("model");
        const reveal = Math.max(
          width - (old?.width ?? 28),
          neighbor ? neighbor.x + neighbor.width + 8 - x : 0,
        );
        if (reveal > 1) {
          play(node, [
            {
              transformOrigin: "right center",
              scale: Math.max(0.75, 1 - reveal / width),
              opacity: 0,
            },
            { transformOrigin: "right center", scale: 1, opacity: 1 },
          ]);
        }
      } else if (name === "attach" && changed) {
        play(node, [
          { scale: 0.55, rotate: this.props.compact ? "-35deg" : "35deg", opacity: 0 },
          { scale: 1, rotate: "0deg", opacity: 1 },
        ]);
      } else if (
        !old ||
        (changed && (name === "voice" || name === "traits" || name === "permissions"))
      ) {
        // Controls that change order enter once their neighbors have moved past them.
        play(
          node,
          [
            { scale: 0.72, opacity: 0 },
            { scale: 1, opacity: 1 },
          ],
          0.24,
        );
      } else {
        // The narrow model may have lost several labels. Keep the context edge
        // aligned and never spring in from a position already outside the footer.
        const dx =
          name === "model" && grouped && !after.has("traits") && context && previousContext
            ? previousContext.x - context.x
            : old.x - x;
        const dy = old.y - y;
        if (x + dx < 0 || Math.abs(dy) > 24) {
          play(node, [
            { translate: "0 6px", opacity: 0 },
            { translate: "0 0", opacity: 1 },
          ]);
        } else if (Math.abs(dx) + Math.abs(dy) >= 0.5) {
          play(node, [{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }]);
        }
      }
    }
  }

  override render() {
    return (
      <div ref={this.root} data-chat-composer-footer="true" className={this.props.className}>
        {this.props.children}
      </div>
    );
  }
}
