type NotebookPreviewModule = typeof import("../../components/files/NotebookPreview");

let loader: (() => Promise<NotebookPreviewModule>) | null = null;

/**
 * The notebook preview renders chat markdown, and with it most of the app. The EPUB preview page
 * shares the office viewer but never shows a notebook, so the `import()` must sit in code only the
 * main app reaches: otherwise the bundler has to split every module the two pages could share
 * into chunks of their own, and the main app downloads all of them before it renders.
 */
export function registerBetterT3NotebookPreview(load: () => Promise<NotebookPreviewModule>): void {
  loader = load;
}

export function loadBetterT3NotebookPreview(): Promise<NotebookPreviewModule> {
  return loader
    ? loader()
    : Promise.reject(new Error("The notebook preview is not part of this page."));
}
