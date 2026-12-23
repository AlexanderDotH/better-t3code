import type { ProviderInstanceConfig, ServerSettings } from "@t3tools/contracts";

import type { SettingsSecret } from "../settingsSecrets.ts";

const encode = (value: string) => Buffer.from(value, "utf8").toString("base64url");

type FlaggedValue = {
  readonly value: string;
  readonly sensitive?: boolean;
  readonly valueRedacted?: boolean | undefined;
};

/** Maps the AssemblyAI key and the values of saved MCP servers on top of upstream's mapped settings. */
export function mapSecrets(
  settings: ServerSettings,
  mappedSettings: ServerSettings,
  map: (secret: SettingsSecret) => Pick<SettingsSecret, "value" | "redacted">,
): ServerSettings {
  const mapValue = <Value extends FlaggedValue>(value: Value, secretName: string) => {
    const mapped = map({
      secretName,
      kind: "field",
      value: value.value,
      redacted: value.valueRedacted === true,
      sensitive: value.sensitive ?? true,
      carriesRedactionFlag: true,
    });
    const { valueRedacted: _omit, ...rest } = value;
    return { ...rest, value: mapped.value, ...(mapped.redacted ? { valueRedacted: true } : {}) };
  };
  const apiKey = mapValue(
    settings.speechTranscription.assemblyAi.apiKey,
    "speech-transcription-assembly-ai-api-key",
  );
  const servers = settings.mcp.servers.map((server) => {
    const kind = server.transport === "stdio" ? "env" : "header";
    const values = server.transport === "stdio" ? server.env : server.headers;
    const mapped = Object.fromEntries(
      Object.entries(values).map(([name, value]) => [
        name,
        mapValue(value, "mcp-" + kind + "-" + encode(server.id) + "-" + encode(name)),
      ]),
    );
    return server.transport === "stdio"
      ? { ...server, env: mapped }
      : { ...server, headers: mapped };
  });
  return {
    ...mappedSettings,
    speechTranscription: {
      ...mappedSettings.speechTranscription,
      assemblyAi: { ...mappedSettings.speechTranscription.assemblyAi, apiKey },
    },
    mcp: { ...mappedSettings.mcp, servers },
  };
}

/** OpenRouter keys live in the secret store, so one still written in a config goes no further. */
export function configWithoutInlineKey({ driver, config }: ProviderInstanceConfig) {
  return driver === "openrouter" &&
    config !== null &&
    typeof config === "object" &&
    !Array.isArray(config)
    ? Object.fromEntries(Object.entries(config).filter(([key]) => key !== "apiKey"))
    : config;
}

/** The retired `bitbucket` settings repeat the host credentials that replaced them. */
export function legacyBitbucketFields(
  settings: ServerSettings,
  sourceControlHosts: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>,
): ServerSettings["bitbucket"] {
  const { email, accessToken, apiToken } = sourceControlHosts.bitbucket ?? {};
  return {
    email: typeof email === "string" ? email : settings.bitbucket.email,
    accessToken: typeof accessToken === "string" ? accessToken : settings.bitbucket.accessToken,
    apiToken: typeof apiToken === "string" ? apiToken : settings.bitbucket.apiToken,
  };
}
