import { msg, plural, part } from "gt-react-native";
import { m, type MessageResolver } from "../../betterT3/messages";
import {
  AuthOrchestrationOperateScope,
  defaultInstanceIdForDriver,
  type AuthSessionState,
  type ExecutionEnvironmentCapabilities,
  type ProviderAuthConnectEvent,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderRateLimit,
  type ServerSettings,
  type ServerSettingsPatch,
  type SkillDescriptor,
  type SkillTarget,
} from "@t3tools/contracts";
import { currentInterfaceTranslator } from "../../localization/currentInterfaceTranslator";

export function supportsEnvironmentAgentSettings(
  capabilities: ExecutionEnvironmentCapabilities | null | undefined,
): boolean {
  return (capabilities?.environmentSettingsVersion ?? 0) >= 1;
}

export function providerEnabledSettingsPatch(input: {
  readonly provider: ServerProvider;
  readonly settings: ServerSettings;
  readonly enabled: boolean;
}): ServerSettingsPatch | null {
  const configuredInstance = input.settings.providerInstances[input.provider.instanceId];
  if (configuredInstance !== undefined) {
    return {
      providerInstances: {
        ...input.settings.providerInstances,
        [input.provider.instanceId]: { ...configuredInstance, enabled: input.enabled },
      },
    };
  }

  if (
    !Object.hasOwn(input.settings.providers, input.provider.driver) ||
    input.provider.instanceId !== defaultInstanceIdForDriver(input.provider.driver)
  ) {
    return null;
  }
  return { providers: { [input.provider.driver]: { enabled: input.enabled } } };
}

export function skillMutationTarget(skill: SkillDescriptor): SkillTarget {
  return {
    scope: skill.scope,
    path: skill.path,
    ...(skill.name ? { name: skill.name } : {}),
    ...(skill.providerInstanceId ? { providerInstanceId: skill.providerInstanceId } : {}),
    ...(skill.projectId ? { projectId: skill.projectId } : {}),
    ...(skill.projectCwd ? { projectCwd: skill.projectCwd } : {}),
  };
}

export function providerStatusLabel(
  provider: ServerProvider,
  resolve: MessageResolver = m,
): string {
  if (provider.availability === "unavailable") return resolve(msg("Unavailable"));
  if (!provider.enabled) return resolve(msg("Disabled"));
  if (!provider.installed) return resolve(msg("Not installed"));
  if (provider.auth.status === "unauthenticated") {
    if (provider.auth.type === "api-key-optional") return resolve(msg("API key required"));
    return resolve(msg("Sign-in required"));
  }
  return provider.status === "ready"
    ? provider.version
      ? resolve(msg`Ready · ${{ version: provider.version }}`)
      : currentInterfaceTranslator().message("settings.projects.memory.status.ready")
    : (provider.message ?? provider.status);
}

export function providerRateLimitLabel(
  rateLimit: ServerProviderRateLimit | undefined,
  resolve: MessageResolver = m,
): string | null {
  if (rateLimit?.status !== "limited" && rateLimit?.status !== "exhausted") return null;
  if (rateLimit.message) return rateLimit.message;
  if (rateLimit.retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    return resolve(
      msg`Rate limited · Retry in ${plural({ count: minutes }, { one: part`${{ count: minutes }} minute`, other: part`${{ count: minutes }} minutes` })}`,
    );
  }
  return rateLimit.status === "exhausted"
    ? currentInterfaceTranslator().message("mobile.ui.rateLimitExhausted")
    : currentInterfaceTranslator().message("mobile.ui.rateLimited");
}

export function providerAuthMutationAccess(
  session: Pick<AuthSessionState, "authenticated" | "scopes"> | null,
): "editable" | "read-only" {
  if (session === null || session.scopes === undefined) return "editable";
  if (!session.authenticated) return "read-only";
  return session.scopes.includes(AuthOrchestrationOperateScope) ? "editable" : "read-only";
}

export type MobileProviderAuthEventPresentation =
  | {
      readonly kind: "browser";
      readonly message: string;
      readonly authorizationUrl: string;
    }
  | {
      readonly kind: "device-code";
      readonly message: string;
      readonly verificationUrl: string;
      readonly userCode: string;
    }
  | { readonly kind: "progress" | "success" | "error"; readonly message: string };

export function mobileProviderAuthEventPresentation(
  event: ProviderAuthConnectEvent,
  providerLabel: string,
  resolve: MessageResolver = m,
): MobileProviderAuthEventPresentation {
  switch (event.type) {
    case "starting":
      return {
        kind: "progress",
        message: resolve(msg`Preparing secure ${{ provider: providerLabel }} sign-in…`),
      };
    case "browserChallenge":
      return {
        kind: "browser",
        message: resolve(msg`Continue ${{ provider: providerLabel }} sign-in in your browser.`),
        authorizationUrl: event.authorizationUrl,
      };
    case "deviceCodeChallenge":
      return {
        kind: "device-code",
        message: resolve(
          msg`Enter ${{ code: event.userCode }} at ${{ url: event.verificationUrl }}`,
        ),
        verificationUrl: event.verificationUrl,
        userCode: event.userCode,
      };
    case "connected":
      return { kind: "success", message: resolve(msg`${{ provider: providerLabel }} connected.`) };
    case "failed":
      return { kind: "error", message: event.failure.reason };
    case "cancelled":
      return {
        kind: "error",
        message:
          event.reason ?? currentInterfaceTranslator().message("mobile.ui.signInWasCancelled"),
      };
  }
}

export interface ProviderAuthenticationPresentation {
  readonly action: "connect" | "reconnect" | "disconnect" | "none";
  readonly actionLabel: string;
  readonly credentialActionLabel?: string | undefined;
  readonly credentialLabel?: string | undefined;
  readonly credentialPlaceholder?: string | undefined;
  readonly detail: string;
  readonly providerLabel: string;
  readonly method: "api-key" | "browser" | "device-code";
}

export function providerAuthenticationPresentation(
  provider: ServerProvider,
  resolve: MessageResolver = m,
): ProviderAuthenticationPresentation | null {
  const capabilities = provider.auth.capabilities;
  if (!capabilities) return null;
  const credential = capabilities.credential;
  const method = credential
    ? "api-key"
    : capabilities.flows.includes("device-code")
      ? "device-code"
      : capabilities.flows.includes("browser")
        ? "browser"
        : null;
  if (method === null) return null;

  const providerLabel = provider.displayName ?? String(provider.instanceId);
  if (provider.auth.type === "api-key-optional" && credential) {
    const hasSavedKey = capabilities.canDisconnect;
    const requiresKey = provider.auth.status === "unauthenticated";
    const actionLabel = hasSavedKey ? "Remove API key" : "Save API key";
    return {
      action: hasSavedKey ? "disconnect" : requiresKey ? "connect" : "none",
      actionLabel,
      credentialActionLabel: hasSavedKey
        ? currentInterfaceTranslator().message("mobile.ui.replaceApiKey")
        : currentInterfaceTranslator().message("mobile.ui.saveApiKey"),
      credentialLabel: resolve(msg("API key (optional)")),
      ...(credential.placeholder ? { credentialPlaceholder: credential.placeholder } : {}),
      detail:
        provider.message ??
        provider.auth.label ??
        (requiresKey
          ? currentInterfaceTranslator().message("mobile.ui.thisEndpointRequiresAnApiKey")
          : currentInterfaceTranslator().message("mobile.ui.noApiKeyRequired")),
      providerLabel,
      method,
    };
  }
  const authenticated = provider.auth.status === "authenticated";
  if (authenticated) {
    const accountDetail = [provider.auth.email, provider.auth.label, provider.auth.plan?.label]
      .filter(Boolean)
      .join(" · ");
    return {
      action: capabilities.canDisconnect ? "disconnect" : "none",
      actionLabel: capabilities.canDisconnect
        ? currentInterfaceTranslator().message("mobile.settings.agents.disconnect")
        : "",
      ...(credential
        ? {
            credentialActionLabel: resolve(msg`Replace ${{ credential: credential.label }}`),
            credentialLabel: credential.label,
            ...(credential.placeholder ? { credentialPlaceholder: credential.placeholder } : {}),
          }
        : {}),
      detail:
        provider.message ??
        (accountDetail || resolve(msg`${{ provider: providerLabel }} connected`)),
      providerLabel,
      method,
    };
  }

  const reconnect = provider.auth.status === "expired" || provider.auth.status === "error";
  const credentialLabel = credential?.label;
  const credentialActionLabel = credential
    ? reconnect
      ? resolve(msg`Replace ${{ credential: credential.label }}`)
      : resolve(msg`Save ${{ credential: credential.label }}`)
    : undefined;
  return {
    action: reconnect ? "reconnect" : "connect",
    actionLabel:
      credentialActionLabel ??
      (reconnect
        ? currentInterfaceTranslator().message("chat.environment.reconnect")
        : currentInterfaceTranslator().message("mobile.settings.agents.connect")),
    ...(credentialActionLabel ? { credentialActionLabel } : {}),
    ...(credentialLabel ? { credentialLabel } : {}),
    ...(credential?.placeholder ? { credentialPlaceholder: credential.placeholder } : {}),
    detail:
      provider.message ??
      (credential
        ? resolve(msg`${{ provider: providerLabel }} ${{ credential: credential.label }} required`)
        : resolve(msg`${{ provider: providerLabel }} sign-in required`)),
    providerLabel,
    method,
  };
}

export function providerConfigSettingsPatch(input: {
  readonly instanceId: ProviderInstanceId;
  readonly settings: ServerSettings;
  readonly config: Record<string, unknown> | undefined;
}): ServerSettingsPatch | null {
  const instance = input.settings.providerInstances[input.instanceId];
  if (!instance) return null;
  return {
    providerInstances: {
      ...input.settings.providerInstances,
      [input.instanceId]: {
        ...instance,
        ...(input.config === undefined ? { config: undefined } : { config: input.config }),
      },
    },
  };
}
