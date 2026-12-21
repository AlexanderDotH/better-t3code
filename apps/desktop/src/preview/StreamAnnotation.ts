import {
  ANNOTATION_SEND_ENABLED_CHANNEL,
  ANNOTATION_VOICE_EVENT_CHANNEL,
  ANNOTATION_VOICE_STATE_CHANNEL,
  CANCEL_PICK_CHANNEL,
  ELEMENT_PICKED_CHANNEL,
  START_PICK_CHANNEL,
} from "./GuestProtocol.ts";

// This module and PickPreload run entirely in a CDP isolated world. No DOM events,
// page globals or Runtime bindings carry privileged messages across worlds.
type Listener = (...args: unknown[]) => void;
const listeners = new Map<string, Set<Listener>>();
const emit = (channel: string, ...args: unknown[]) => {
  listeners.get(channel)?.forEach((listener) => listener(null, ...args));
};
let send: ((value: unknown) => void) | null = null;

export const ipcRenderer = {
  on(channel: string, listener: Listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)?.add(listener);
  },
  off(channel: string, listener: Listener) {
    listeners.get(channel)?.delete(listener);
  },
  sendToHost() {},
  send(channel: string, ...args: unknown[]) {
    if (channel === ANNOTATION_VOICE_EVENT_CHANNEL) send?.({ event: args[0] });
    if (channel === ELEMENT_PICKED_CHANNEL) {
      const [annotation, rect, submission] = args;
      send?.(annotation ? { annotation, rect, submission } : null);
    }
  },
};

export function start(theme: unknown, enabled: boolean, voice: unknown) {
  const pending: unknown[] = [];
  let waiting: ((value: unknown) => void) | null = null;
  const push = (value: unknown) => {
    const receive = waiting;
    waiting = null;
    if (receive) receive(value);
    else pending.push(value);
  };

  send?.(null);
  send = push;
  emit(START_PICK_CHANNEL, theme, enabled, voice);
  return {
    next: () =>
      send !== push
        ? null
        : pending.length
          ? pending.shift()
          : new Promise((resolve) => {
              waiting = resolve;
            }),
    voice: (state: unknown) => emit(ANNOTATION_VOICE_STATE_CHANNEL, state),
    enabled: (value: boolean) => emit(ANNOTATION_SEND_ENABLED_CHANNEL, value),
    close() {
      if (send !== push) return;
      send = null;
      emit(CANCEL_PICK_CHANNEL);
      push(null);
    },
  };
}

export const pageWorld = {
  streamed: true,
  elementContext(element: Element) {
    const selector = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (node.id) {
        selector.unshift("#" + CSS.escape(node.id));
        break;
      }
      const siblings =
        node.parentElement &&
        Array.from(node.parentElement.children).filter(
          (child) => child.localName === node?.localName,
        );
      selector.unshift(
        node.localName +
          (siblings && siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : ""),
      );
    }
    const computed = getComputedStyle(element);
    return {
      selector: selector.join(" > "),
      htmlPreview: element.outerHTML.slice(0, 4000),
      styles: [
        "display",
        "position",
        "width",
        "height",
        "color",
        "background-color",
        "font-family",
        "font-size",
        "font-weight",
        "line-height",
        "margin",
        "padding",
        "border",
        "border-radius",
        "box-shadow",
        "opacity",
      ]
        .map((key) => key + ": " + computed.getPropertyValue(key) + ";")
        .join("\n"),
    };
  },
};
