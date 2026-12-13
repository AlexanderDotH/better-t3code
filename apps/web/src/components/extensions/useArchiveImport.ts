import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState, type DragEvent } from "react";
import { toastManager } from "../ui/toast";
import type { previewExtensionArchive } from "./extensionArchive";

type Review = NonNullable<Awaited<ReturnType<typeof previewExtensionArchive>>>;
type ImportState = { target: EnvironmentId; filename: string; review?: Review };

const loadArchivePreview = () => import("./extensionArchive");

export function useArchiveImport(target: EnvironmentId | undefined) {
  const gt = useGT();
  const [dragging, setDragging] = useState(false);
  const [state, setState] = useState<ImportState | null>(null);
  const sequence = useRef(0);
  const cancel = () => {
    sequence.current++;
    setState(null);
  };
  const select = async (files: FileList) => {
    if (!target || state?.target === target) return;
    const file = files[0];
    if (files.length !== 1 || !file || !file.name.toLowerCase().endsWith(".tgz")) {
      toastManager.add({ type: "error", title: gt`Choose a single .tgz extension package.` });
      return;
    }
    const request = ++sequence.current;
    setState({ target, filename: file.name });
    try {
      const { previewExtensionArchive } = await loadArchivePreview();
      const review = await previewExtensionArchive(file);
      if (request !== sequence.current) return;
      if (!review) {
        setState(null);
        toastManager.add({ type: "error", title: gt`Choose a package of 7.5 MB or less.` });
        return;
      }
      setState({ target, filename: file.name, review });
    } catch {
      if (request !== sequence.current) return;
      setState(null);
      toastManager.add({
        type: "error",
        title: gt`This file is not a valid Better T3 extension package.`,
      });
    }
  };
  const accept = (event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return false;
    event.preventDefault();
    event.stopPropagation();
    const allowed =
      !!target &&
      state?.target !== target &&
      !(
        event.target instanceof Element &&
        event.target.closest('[data-slot="dialog-popup"]:not([data-extension-import])')
      );
    event.dataTransfer.dropEffect = allowed ? "copy" : "none";
    return allowed;
  };
  const drag = (event: DragEvent<HTMLElement>) => {
    if (accept(event)) setDragging(true);
  };
  return {
    state: state?.target === target ? state : null,
    select,
    cancel,
    dragging: dragging && !!target,
    handlers: {
      onDragEnter: drag,
      onDragOver: drag,
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setDragging(false);
      },
      onDragEnd: () => setDragging(false),
      onDrop: (event: DragEvent<HTMLElement>) => {
        setDragging(false);
        if (accept(event)) void select(event.dataTransfer.files);
      },
    },
  };
}
