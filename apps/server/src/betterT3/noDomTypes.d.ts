// Vitest's optional types import jsdom, which another workspace installs. Its types would bring the
// browser's globals into this Node program, so `jsdom` resolves here instead (see tsconfig.json).
export type JsdomTypes = never;
