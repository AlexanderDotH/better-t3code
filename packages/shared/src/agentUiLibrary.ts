import {
  action,
  createLibrary,
  createParser,
  defineAction,
  defineComponent,
  markReactive,
} from "@openuidev/lang-core";
import * as z from "zod";

import { parseAgentAppBlock } from "./agentUi.ts";
import { AGENT_UI_FUNCTIONS } from "./agentUiFunctions.ts";
import { AGENT_UI_OPEN_THREAD_ACTION } from "./agentUiTools.ts";

export { AGENT_UI_FUNCTIONS };

// One definition of the Agent UI components (names, descriptions, props). The web app attaches
// renderers to these; the server builds the model reference from the same objects.

const nodes = z.array(z.any());
const field = <T extends z.ZodType>(schema: T) => {
  markReactive(schema);
  return schema;
};
const gap = z.enum(["s", "m", "l"]).optional();

const define = <T extends z.ZodObject>(name: string, description: string, props: T) =>
  defineComponent({ name, description, props, component: null });

const Section = define(
  "Section",
  "A titled part of Tabs or Accordion",
  z.object({ title: z.string(), children: nodes }),
);

export const AGENT_UI_COMPONENTS = {
  Stack: define("Stack", "Vertical layout", z.object({ children: nodes, gap })),
  Row: define("Row", "Horizontal layout that wraps", z.object({ children: nodes, gap })),
  Grid: define(
    "Grid",
    "Equal-width columns",
    z.object({ children: nodes, columns: z.number().optional() }),
  ),
  Card: define(
    "Card",
    "Bordered group",
    z.object({ children: nodes, title: z.string().optional(), description: z.string().optional() }),
  ),
  Heading: define(
    "Heading",
    "Title text",
    z.object({ text: z.string(), level: z.enum(["1", "2", "3"]).optional() }),
  ),
  Text: define(
    "Text",
    "Plain paragraph",
    z.object({ text: z.string(), tone: z.enum(["default", "muted"]).optional() }),
  ),
  Markdown: define("Markdown", "Markdown text", z.object({ text: z.string() })),
  Badge: define(
    "Badge",
    "Short status label",
    z.object({
      text: z.string(),
      variant: z.enum(["default", "success", "warning", "error", "info"]).optional(),
    }),
  ),
  Divider: define("Divider", "Horizontal rule", z.object({})),
  Stat: define(
    "Stat",
    "Key figure",
    z.object({ label: z.string(), value: z.string(), hint: z.string().optional() }),
  ),
  Table: define(
    "Table",
    "Rows of cells; a cell is text, a number or a component",
    z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.any())) }),
  ),
  List: define(
    "List",
    "Bulleted or numbered list",
    z.object({ items: nodes, ordered: z.boolean().optional() }),
  ),
  Image: define("Image", "https or data: image", z.object({ src: z.string(), alt: z.string() })),
  Button: define(
    "Button",
    "Runs an action; inside a Form it sends the form values too",
    z.object({
      label: z.string(),
      action: action().optional(),
      variant: z.enum(["primary", "secondary", "destructive"]).optional(),
    }),
  ),
  Link: define(
    "Link",
    "Opens a URL in the browser",
    z.object({ label: z.string(), url: z.string() }),
  ),
  Section,
  Tabs: define(
    "Tabs",
    "One Section visible at a time",
    z.object({ sections: z.array(Section.ref) }),
  ),
  Accordion: define(
    "Accordion",
    "Collapsible Sections",
    z.object({ sections: z.array(Section.ref) }),
  ),
  Form: define(
    "Form",
    "Named group of fields with its buttons",
    z.object({ name: z.string(), fields: nodes, buttons: nodes }),
  ),
  Input: define(
    "Input",
    "Single-line field",
    z.object({
      name: z.string(),
      label: z.string().optional(),
      placeholder: z.string().optional(),
      type: z.enum(["text", "number", "email", "url", "date"]).optional(),
      value: field(z.string().optional()),
    }),
  ),
  Textarea: define(
    "Textarea",
    "Multi-line field",
    z.object({
      name: z.string(),
      label: z.string().optional(),
      placeholder: z.string().optional(),
      value: field(z.string().optional()),
    }),
  ),
  Select: define(
    "Select",
    "Pick one option",
    z.object({
      name: z.string(),
      options: z.array(z.string()),
      label: z.string().optional(),
      value: field(z.string().optional()),
    }),
  ),
  Checkbox: define(
    "Checkbox",
    "Yes/no field",
    z.object({ name: z.string(), label: z.string(), value: field(z.boolean().optional()) }),
  ),
  Switch: define(
    "Switch",
    "On/off field",
    z.object({ name: z.string(), label: z.string(), value: field(z.boolean().optional()) }),
  ),
  Progress: define(
    "Progress",
    "Bar from 0 to 100",
    z.object({ value: z.number(), label: z.string().optional() }),
  ),
  Alert: define(
    "Alert",
    "Notice",
    z.object({
      text: z.string(),
      title: z.string().optional(),
      variant: z.enum(["info", "success", "warning", "error"]).optional(),
    }),
  ),
  Chart: define("Chart", "Vega-Lite chart; spec is the JSON spec", z.object({ spec: z.any() })),
  FileUpload: define(
    "FileUpload",
    "Lets the user attach a file; read it with the files and file_text tools",
    z.object({ label: z.string(), accept: z.string().optional() }),
  ),
  Empty: define(
    "Empty",
    "Placeholder when there is nothing to show",
    z.object({ title: z.string(), description: z.string().optional() }),
  ),
};

const AGENT_UI_COMPONENT_DEFINITIONS = Object.values(AGENT_UI_COMPONENTS);

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
});

const AGENT_UI_TOOLS = [
  {
    name: "http",
    description:
      "HTTP request to a declared host; {{NAME}} in headers or body inserts a credential. bodyFile sends an app file as the body; saveAs stores the response as an app file; timeoutMs up to 300000 with either",
    inputSchema: object(
      {
        method: { type: "string" },
        url: { type: "string" },
        headers: { type: "object" },
        body: { type: "string" },
        bodyFile: { type: "string" },
        saveAs: { type: "string" },
        timeoutMs: { type: "number" },
      },
      ["method", "url"],
    ),
    outputSchema: object({
      status: { type: "number" },
      json: {},
      text: { type: "string" },
      savedFile: { type: "object" },
    }),
  },
  {
    name: "records",
    description:
      "The app's stored records in a collection, oldest first; where matches fields exactly",
    inputSchema: object(
      {
        collection: { type: "string" },
        where: { type: "object" },
        orderBy: { type: "string" },
        descending: { type: "boolean" },
        limit: { type: "number" },
        offset: { type: "number" },
      },
      ["collection"],
    ),
    outputSchema: { type: "array", items: { type: "object" } },
  },
  {
    name: "record_save",
    description:
      "Creates a record when id is missing or empty; otherwise changes only the given fields",
    inputSchema: object(
      { collection: { type: "string" }, id: { type: "string" }, data: { type: "object" } },
      ["collection", "data"],
    ),
    outputSchema: { type: "object" },
  },
  {
    name: "record_delete",
    description: "Deletes a record",
    inputSchema: object({ collection: { type: "string" }, id: { type: "string" } }, [
      "collection",
      "id",
    ]),
    outputSchema: object({ deleted: { type: "boolean" } }),
  },
  {
    name: "files",
    description: "The app's files",
    inputSchema: object({}),
    outputSchema: { type: "array", items: { type: "object" } },
  },
  {
    name: "file_text",
    description:
      "Text of an app file; with offset or maxChars returns {text, nextOffset} to read on from",
    inputSchema: object(
      { name: { type: "string" }, offset: { type: "number" }, maxChars: { type: "number" } },
      ["name"],
    ),
    outputSchema: { type: "string" },
  },
  {
    name: "agent_start",
    description: "Starts an AI agent with this prompt (needs agents: yes)",
    inputSchema: object({ prompt: { type: "string" }, title: { type: "string" } }, ["prompt"]),
    outputSchema: object({ threadId: { type: "string" } }),
  },
  {
    name: "agent_status",
    description:
      "An agent's progress; status is idle (empty threadId), running, waiting, completed, failed, cancelled or unknown; text is its last answer",
    inputSchema: object({ threadId: { type: "string" } }, ["threadId"]),
    outputSchema: object({
      status: { type: "string" },
      title: { type: "string" },
      text: { type: "string" },
      updatedAt: { type: "string" },
    }),
  },
];

/** Library actions, beside the built-in steps. Clients handle them in `onAction`. */
export const AGENT_UI_ACTIONS = [
  defineAction({
    name: AGENT_UI_OPEN_THREAD_ACTION,
    description: "Legacy action. Omit it. App jobs have no chat.",
    params: z.object({ threadId: z.string() }),
  }),
];

const library = createLibrary({
  components: AGENT_UI_COMPONENT_DEFINITIONS,
  functions: AGENT_UI_FUNCTIONS,
  actions: AGENT_UI_ACTIONS,
  root: "Stack",
});
const generatedLines = library
  .prompt({ tools: AGENT_UI_TOOLS, builtinFunctions: true })
  .split("\n");
const functionSignatures = generatedLines.filter((line) => /^@[A-Z]\w*\(/.test(line));
const componentSignatures = generatedLines.filter((line) =>
  AGENT_UI_COMPONENT_DEFINITIONS.some(({ name }) => line.startsWith(`${name}(`)),
);
const toolSignatures = AGENT_UI_TOOLS.map(({ name }) =>
  generatedLines.find((line) => line.startsWith(`- ${name}(`))?.slice(2),
).filter((line) => line !== undefined);

const INTRO =
  "The chat renders an `openui` fenced block as live UI written in OpenUI Lang. Write one when a small interactive UI helps: forms, option pickers, dashboards, tables with actions. Plain answers need no UI.";
const APP_ROUTING =
  "A generative app, dynamic app or reusable in-chat app means a savable T3 app. Return one complete `openui-app` fenced block in the reply. If a feature is missing, deliver the smallest useful T3 version and explain the limitation. Never substitute Claude Artifacts, HTML previews, a separate project or a hosted service without an explicit request. Respect requests to work on repository code or use another format.";
const APP_HEADER = `Use a header, a \`---\` line and an OpenUI program. Start with \`name: Short name\` and \`description: One line\`. Keep the name when updating a saved app.
Include only the optional headers you use. List HTTP hosts under \`hosts:\` and credentials as \`credentials: NAME (label)\`, comma-separated. Use {{NAME}} in HTTP headers or body. Never put secrets in a document. Declare \`agents: yes\` for agent_start or agent_status.
Every saved app has its own database. Keep notes, lists, settings and other durable data there with records, record_save and record_delete. Do not ask for an account, repository or outside service just to store data. $state and form values are temporary until saved as a record. When updating an app keep its collection and field names, as its stored records stay. For rich text use Textarea with a Markdown preview. FileUpload attaches files to a saved app.
Example of a savable app with stored notes and a user-triggered AI action:
\`\`\`openui-app
name: Notes
description: Keep Markdown notes and ask for a shorter version
agents: yes
---
root = Stack([list, editor, preview, shorten, answer])
$id = ""
$title = ""
$body = ""
$job = ""
notes = Query("records", {collection: "notes", orderBy: "updatedAt", descending: true}, [])
save = Mutation("record_save", {collection: "notes", id: $id, data: {title: $title, body: $body}})
remove = Mutation("record_delete", {collection: "notes", id: $id})
list = Table(["Note", "", ""], @Each(notes, "n", [n.title, Button("Open", Action([@Set($id, n.id), @Set($title, n.title), @Set($body, n.body)]), "secondary"), Button("Delete", Action([@Set($id, n.id), @Run(remove), @Reset($id, $title, $body), @Run(notes)]), "destructive")]))
editor = Form("note", [Input("title", "Title", "", "text", $title), Textarea("body", "Note", "Write Markdown", $body)], [Button($id == "" ? "Add note" : "Save note", Action([@Run(save), @Reset($id, $title, $body), @Run(notes)]))])
preview = Markdown($body)
run = Mutation("agent_start", {prompt: "Shorten this note: " + $body})
shorten = Button("Shorten", Action([@Run(run), @Set($job, run.data.threadId)]), "secondary")
status = Query("agent_status", {threadId: $job}, {status: "idle", text: ""}, 5)
answer = status.status == "completed" ? Markdown(status.text) : Text(status.status, "muted")
\`\`\``;
const SYNTAX = `Syntax: one statement per line, \`name = Expression\`; start with \`root = Stack([...])\`. Arguments are positional in the order shown, trailing optional ones may be omitted, named arguments do not exist. A name may be used before its line; every name must be reachable from root. Strings use double quotes. \`$name = "value"\` declares state; a field's value argument binds it, and expressions may read it ("Hi " + $name, $n > 3 ? a : b).`;
const ACTIONS = `Actions: @ToAssistant("message") sends that message to you as the user's next message, with the form values when inside a Form. @OpenUrl("https://...") opens a link. Action([step, ...]) runs several. @Set($x, value) and @Reset($x) change state. @Run(ref) runs a Mutation or refreshes a Query.`;
const DATA = `Data: \`data = Query("tool", {args}, defaults)\` shows defaults until the tool answers; \`saved = Mutation("tool", {args})\` runs on @Run(saved). Read fields with dots (data.json.items). Tools work only in a saved app; in chat a Query shows its defaults.`;
const TOOLS = `Tools:\n${toolSignatures.join("\n")}`;
const TOOL_RESULTS = `records returns [{id, createdAt, updatedAt, ...fields}], at most 1000; page with limit and offset. where is {field: value} for equal values only; filter further with @Filter and @Search. record_save({collection, id, data}) returns the record, so a new one's id is save.data.id; use a fixed id such as "settings" for a single record. Values are any JSON up to 1 MB per record; put large content in files. Run the Query again after a change: Action([@Run(save), @Run(notes)]).
http returns {status, json, text}: json is the parsed body or null. bodyFile sends an app file as the body; saveAs stores the response as an app file and returns savedFile {name, sizeBytes, mimeType} instead of a body. Files may be large (up to 2 GB): move them with bodyFile and saveAs, and read text in ranges with file_text({name, offset, maxChars}) → {text, nextOffset}, nextOffset null at the end; file_text({name}) alone returns the text. files() returns [{name, sizeBytes, mimeType, uploadedAt}]; FileUpload adds to them.
agent_start({prompt, title?}) → {threadId} starts a background job with web search and no project file access. threadId is an opaque job key. Use this only in apps with \`agents: yes\`, which the user approves. agent_status({threadId}) → {status, title, text, updatedAt}; text is the complete answer. Show it inside the app. Never add a chat link.`;
const functionNames = functionSignatures.map((line) => {
  const name = /^@(\w+)\(/.exec(line)?.[1] ?? "";
  const head = line.slice(0, line.search(/\) (?:→|—)/) + 1);
  const params = [...head.matchAll(/(\w+\??):/g)].map((match) => match[1]).join(", ");
  return `@${name}(${params})`;
});
const FUNCTIONS_SHORT = `Functions, nestable, on values and Query results: ${functionNames.join(" ")}. @Each(list, "x", Comp(x.field)) repeats; $state is text, number or boolean; cond ? a : null shows conditionally.`;
const COMPONENTS = `Components:\n${componentSignatures.join("\n")}`;

/**
 * The full Agent UI policy, inlined per turn for sessions that cannot reach the `agent_ui` tool.
 * Signatures come from OpenUI's own prompt generator for the library above; the full generated
 * prompt assumes the whole reply is OpenUI.
 */
export const AGENT_UI_PROMPT_SECTION = [
  `### Agent UI\n${APP_ROUTING}\n${INTRO}`,
  APP_HEADER,
  SYNTAX,
  ACTIONS,
  DATA,
  FUNCTIONS_SHORT,
  TOOLS,
  TOOL_RESULTS,
  COMPONENTS,
].join("\n");

export const AGENT_UI_TOOL_NAME = "agent_ui";
export const AGENT_UI_MANUAL_ACTIONS = ["help", "components", "apps", "logic", "validate"] as const;
export type AgentUiManualAction = (typeof AGENT_UI_MANUAL_ACTIONS)[number];

/** The per-turn pointer for sessions that can call `agent_ui`; `reach` says how to load it. */
export const agentUiPromptPointer = (reach: string) =>
  `### Agent UI\n${APP_ROUTING}
Use \`openui\` for one-off interactive replies. Before your first block in this thread, call T3 tool \`${AGENT_UI_TOOL_NAME}\` with action "help"${reach}. For apps read action "apps", then use "validate" on the complete body including the header without the fences. Fix errors before replying.`;

const EXAMPLE = `Example:
\`\`\`openui
root = Stack([title, form])
title = Heading("Book a table")
form = Form("booking", [day, people], [book])
day = Select("day", ["Fri", "Sat"], "Day")
people = Input("people", "People", "2", "number")
book = Button("Book", @ToAssistant("Book this table"))
\`\`\``;

const LOGIC = `State: \`$name = default\` holds a string, number or boolean (not lists or objects). A field's value argument binds it both ways; @Set($x, value) and @Reset($x) change it from a button.
Expressions: + - * / % (+ joins text), == != > < >= <=, && || !, cond ? a : b, (grouping), obj.field, list.field (that field of every item), list.length, list[0], obj["key"]. A null branch renders nothing: \`$q != "" ? Alert(...) : null\`.
Functions: call with @ and nest them; bad arguments give null. Only these exist:
${functionSignatures.join("\n")}
Lists: \`@Each(list, "row", Comp(row.field))\` renders one per item; use the loop name only inside that call. Table rows: \`@Each(list, "r", [r.name, r.qty])\`.
Data flow: a Query fetches again when a $state or another Query it reads in its args changes. Query(tool, args, defaults, seconds) also refreshes every N seconds. A Mutation runs only on @Run; \`m.status\` is "idle" | "loading" | "success" | "error", with \`m.data\` and \`m.error\`. Action([@Run(save), @Run(list), @Reset($title)]) runs in order and stops when a Mutation fails.
Agent from a form: keep its job key in $state and poll it.
\`\`\`openui
root = Stack([ask, answer])
$topic = ""
$thread = ""
run = Mutation("agent_start", {prompt: "Research " + $topic})
ask = Form("ask", [Input("topic", "Topic", "", "text", $topic)], [Button("Start", Action([@Run(run), @Set($thread, run.data.threadId)]))])
status = Query("agent_status", {threadId: $thread}, {status: "idle", text: ""}, 5)
answer = status.status == "completed" ? Markdown(status.text) : Text("Agent: " + status.status, "muted")
\`\`\`
Not possible: timers other than Query refresh, loops with side effects, your own code or functions, state that holds a list, reading the clock.
Example (filter, total, conditional alert, save then refetch):
\`\`\`openui
root = Stack([search, list, total, warn, form])
$q = ""
$title = ""
items = Query("http", {method: "GET", url: "https://api.example.com/items"}, {json: []})
shown = @Search(items.json, $q, ["title"])
search = Input("q", "Filter", "Type to filter", "text", $q)
list = Table(["Item", "Price"], @Each(shown, "i", [i.title, @FormatNumber(i.price, 2)]))
total = Stat("Total", @FormatNumber(@Sum(shown.price), 2), @Count(shown) + " items")
warn = $q != "" && @Count(shown) == 0 ? Alert("Nothing matches " + $q, null, "warning") : null
add = Mutation("http", {method: "POST", url: "https://api.example.com/items", body: {title: $title}})
form = Form("add", [Input("title", "Title", "", "text", $title)], [Button("Add", Action([@Run(add), @Run(items), @Reset($title)]))])
\`\`\``;

const MANUAL: Record<Exclude<AgentUiManualAction, "validate">, string> = {
  help: [
    APP_ROUTING,
    INTRO,
    SYNTAX,
    ACTIONS,
    EXAMPLE,
    'More: action "components" lists every component; "apps" explains savable `openui-app` blocks and their data tools; "logic" covers state, expressions, functions, lists and data flow; "validate" with `document` checks a block before you send it.',
  ].join("\n"),
  components: `${COMPONENTS}\nArguments are positional in this order; ? marks optional ones.`,
  logic: LOGIC,
  apps: [APP_ROUTING, APP_HEADER, DATA, TOOLS, TOOL_RESULTS].join("\n"),
};

const parser = createParser(library.toJSONSchema(), "Stack");
const CREDENTIAL_REFERENCE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const URL_HOST = /https?:\/\/([^/\s"'`?#:]+)/gi;

function validateAgentUiDocument(text: string): string {
  const errors: string[] = [];
  const warnings: string[] = [];
  let document = text;
  if (/^\s*---\s*$/m.test(text)) {
    const app = parseAgentAppBlock(text);
    if (app === null) {
      errors.push(
        "app header: use `key: value` lines (name, description, hosts, credentials) before `---`; name is required",
      );
    } else {
      document = app.document;
      if (app.description === "") warnings.push("app header: description is empty");
      const declared = new Set(app.credentials.map((credential) => credential.name));
      for (const [, name] of document.matchAll(CREDENTIAL_REFERENCE)) {
        if (!declared.has(name!))
          errors.push(`app header: {{${name}}} is not declared under credentials`);
      }
      if (!app.agents && /\b(?:Query|Mutation)\(\s*"agent_(?:start|status)"/.test(document)) {
        errors.push("app header: agent_start and agent_status need the line `agents: yes`");
      }
      for (const [, host] of document.matchAll(URL_HOST)) {
        if (!app.hosts.includes(host!.toLowerCase())) {
          errors.push(`app header: ${host} is not declared under hosts`);
        }
      }
    }
  }
  if (document.trim() === "") errors.push("document is empty");
  else {
    const result = parser.parse(document);
    if (result.meta.incomplete) errors.push("incomplete: an unclosed bracket, call or string");
    if (result.root === null) errors.push("no root: start with `root = Stack([...])`");
    for (const error of result.meta.errors) {
      const where = error.statementId ? `${error.statementId}: ` : "";
      (error.severity === "warning" ? warnings : errors).push(`${where}${error.message}`);
    }
    for (const name of result.meta.unresolved) errors.push(`${name} is used but never defined`);
    for (const name of result.meta.orphaned) warnings.push(`${name} is not reachable from root`);
  }
  if (errors.length === 0 && warnings.length === 0) return "Valid.";
  return [
    ...[...new Set(errors)].map((message) => `error: ${message}`),
    ...[...new Set(warnings)].map((message) => `warning: ${message}`),
  ].join("\n");
}

/** What the `agent_ui` tool answers. `validate` parses the document; nothing is rendered. */
export function answerAgentUiManual(input: {
  readonly action: AgentUiManualAction;
  readonly document?: string | undefined;
}): string {
  if (input.action !== "validate") return MANUAL[input.action];
  return input.document === undefined
    ? "Pass the block body as `document` (for `openui-app`, with its header and `---`)."
    : validateAgentUiDocument(input.document);
}
