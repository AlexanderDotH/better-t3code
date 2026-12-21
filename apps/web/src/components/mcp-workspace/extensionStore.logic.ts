import {
  suggestMcpServerName,
  type CatalogMcpConnection,
  type ExtensionCatalogEntry,
  type McpServerConfig,
} from "@t3tools/contracts";

export function catalogServerName(entry: ExtensionCatalogEntry) {
  return suggestMcpServerName(entry.name, new Set());
}

export function catalogSourceUrl(source: string): string | null {
  try {
    const url = new URL(source);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function catalogMcpServer(input: {
  connection: CatalogMcpConnection;
  values: Readonly<Record<string, string>>;
}): McpServerConfig {
  const { connection, values } = input;
  for (const field of connection.inputs) {
    if (field.required && !(values[field.key] ?? field.defaultValue).trim()) {
      throw new Error(`${field.label} is required.`);
    }
  }
  const interpolate = (template: string) =>
    template.replace(
      /\{([^{}]+)\}/g,
      (_, key: string) =>
        values[key] ?? connection.inputs.find((field) => field.key === key)?.defaultValue ?? "",
    );
  const fields = (templates: Readonly<Record<string, string>>) =>
    Object.entries(templates).flatMap(([name, template]) => {
      const value = interpolate(template);
      return value
        ? [
            {
              name,
              value,
              sensitive: connection.inputs.some(
                (field) => field.secret && template.includes(`{${field.key}}`),
              ),
            },
          ]
        : [];
    });
  if (connection.transport === "sse") throw new Error("SSE is unsupported.");
  const exposed =
    connection.transport === "http" ? [connection.url] : connection.args.map((arg) => arg.value);
  if (
    connection.inputs.some(
      (field) => field.secret && exposed.some((value) => value.includes(`{${field.key}}`)),
    )
  )
    throw new Error("Secrets must be passed in a header or environment variable.");
  return {
    enabled: true,
    transport:
      connection.transport === "stdio"
        ? {
            type: "stdio",
            command: connection.command,
            args: connection.args.flatMap((arg) => {
              const value = interpolate(arg.value);
              return value ? [...(arg.name ? [arg.name] : []), value] : [];
            }),
            env: fields(connection.env),
          }
        : { type: "http", url: interpolate(connection.url), headers: fields(connection.headers) },
  };
}
