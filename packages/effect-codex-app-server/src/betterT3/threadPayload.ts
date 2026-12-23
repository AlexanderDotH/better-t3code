const threadPayloadMethods = new Set([
  "thread/start",
  "thread/resume",
  "thread/fork",
  "thread/metadata/update",
  "thread/unarchive",
  "thread/revert",
  "thread/read",
  "thread/started",
]);

function withLegacyThreadProjectId(thread: unknown): unknown {
  if (
    typeof thread !== "object" ||
    thread === null ||
    Array.isArray(thread) ||
    Object.hasOwn(thread, "projectId")
  ) {
    return thread;
  }
  // Native CLIs before 0.159 omit this nullable assignment field.
  return { ...thread, projectId: null };
}

export function normalizeBetterT3ThreadPayload(method: string, raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return raw;
  if (method === "thread/list") {
    const data = Reflect.get(raw, "data");
    return Array.isArray(data) ? { ...raw, data: data.map(withLegacyThreadProjectId) } : raw;
  }
  if (!threadPayloadMethods.has(method)) return raw;
  return { ...raw, thread: withLegacyThreadProjectId(Reflect.get(raw, "thread")) };
}
