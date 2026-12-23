import type { ServerSettings } from "@t3tools/contracts";

/** Adds the providers each of the environment's MCP servers goes to. */
export const withProviders = <Entry extends object>(
  view: { readonly servers: { readonly [name: string]: Entry } },
  { mcpServerProviders: routes }: Pick<ServerSettings, "mcpServerProviders">,
) => ({
  servers: Object.fromEntries(
    Object.entries(view.servers).map(([name, entry]) => [
      name,
      { ...entry, providers: Object.hasOwn(routes, name) ? routes[name]! : ("all" as const) },
    ]),
  ),
});
