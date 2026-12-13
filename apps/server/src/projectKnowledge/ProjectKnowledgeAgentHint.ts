const MAX_LISTED_NOTES = 12;

export interface ProjectKnowledgeAgentHintInput {
  readonly notes: ReadonlyArray<{ readonly key: string; readonly paths: ReadonlyArray<string> }>;
  /** False when project memory is off or refuses agent writes. */
  readonly canSaveNotes: boolean;
}

/**
 * What a root agent is told with the first prompt of a conversation. Tool descriptions alone do
 * not reach an agent whose tools load on demand, so without this it neither searches nor keeps
 * notes unless the user asks.
 */
export function projectKnowledgeAgentHint(input: ProjectKnowledgeAgentHintInput): string {
  const lines = [
    'T3 Code can tell you where things live in this project. When you do not know where something is, ask the T3 tool `project_knowledge` before you search the code by hand, and ask it before you create a file. action "find" returns the files that handle a topic, "place" returns the folder something new belongs in, "map" lists the folders. To trace how concepts connect, use action "graph" with a `query` or `file`. Check shared files and imports against the cited source lines.',
  ];
  if (input.canSaveNotes) {
    lines.push(
      'Keep notes while you work, without being asked: each time you find out where something lives and it was not obvious, save it right away with the T3 tool `project_memory` (action "remember", section "code-map", a short `key` and `content`, and `paths`). Use #keywords in the note to link concepts to the same files, or two #keywords with no paths to connect them directly. Later searches return these notes first.',
    );
  }
  if (input.notes.length > 0) {
    const listed = input.notes
      .slice(0, MAX_LISTED_NOTES)
      .map((note) => (note.paths[0] === undefined ? note.key : `${note.key} (${note.paths[0]})`));
    const more = input.notes.length - listed.length;
    lines.push(`Notes so far: ${listed.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`);
  } else if (input.canSaveNotes) {
    lines.push("No notes saved yet.");
  }
  return `<t3code_project_knowledge>\n${lines.join("\n")}\n</t3code_project_knowledge>`;
}
