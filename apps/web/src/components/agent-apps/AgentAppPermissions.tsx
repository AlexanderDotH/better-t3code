import type { AgentAppCredentialSpec, AgentAppPermission } from "@t3tools/contracts";
import { agentAppPermissionText } from "@t3tools/shared/agentAppPermissionsCopy";
import { T, useGT, useMessages, Var } from "gt-react";
import { GlobeIcon, KeyRoundIcon, ShieldCheckIcon } from "lucide-react";

import { Badge } from "../ui/badge";

/** What an app asks to read and send, in plain words, for the user to approve. */
export function AgentAppPermissionList({
  permissions,
  added,
  models,
}: {
  readonly permissions: ReadonlyArray<AgentAppPermission>;
  /** The ones an update asks for on top of what the saved app may do. */
  readonly added: ReadonlyArray<AgentAppPermission>;
  readonly models: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex w-full flex-col gap-1.5 rounded-md border border-warning/40 px-2.5 py-2 text-xs">
      <span className="text-muted-foreground">
        <T>It asks for permission to:</T>
      </span>
      <ul className="flex flex-col gap-1.5" aria-label={gt`Permissions`}>
        {permissions.map((permission) => {
          const { title, detail } = agentAppPermissionText(permission, m);
          return (
            <li key={permission} className="flex items-start gap-1.5">
              <ShieldCheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5 font-medium">
                  {title}
                  {added.includes(permission) ? (
                    <Badge size="sm" variant="warning">
                      <T context="badge, a permission the saved app did not have">New</T>
                    </Badge>
                  ) : null}
                </span>
                <span className="text-muted-foreground">{detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {models.length > 0 && permissions.some((permission) => permission !== "archive") ? (
        <span className="text-muted-foreground">
          <T>
            AI model: <Var>{models.join(", ")}</Var>
          </T>
        </span>
      ) : null}
    </div>
  );
}

/** Where an app may send requests, for the user to approve. */
export function AgentAppHostList({ hosts }: { readonly hosts: ReadonlyArray<string> }) {
  const gt = useGT();
  return (
    <div className="flex w-full flex-col gap-1">
      <span className="text-muted-foreground text-xs">
        <T>It may send requests, with your credentials, only to:</T>
      </span>
      <ul className="flex flex-wrap gap-1.5" aria-label={gt`Allowed hosts`}>
        {hosts.map((host) => (
          <li
            key={host}
            className="flex items-center gap-1.5 rounded-md border border-border px-2 py-0.5 font-medium font-mono text-foreground text-sm"
          >
            <GlobeIcon aria-hidden className="size-3.5 text-muted-foreground" />
            {host}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AgentAppCredentialList({
  credentials,
}: {
  readonly credentials: ReadonlyArray<AgentAppCredentialSpec>;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground text-xs">
        <T>Credentials it asks for, stored on the environment:</T>
      </span>
      <ul className="flex flex-col gap-0.5">
        {credentials.map((credential) => (
          <li key={credential.name} className="flex items-center gap-1.5 text-sm">
            <KeyRoundIcon aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="font-mono text-xs">{credential.name}</span>
            {credential.label !== credential.name ? (
              <span className="text-muted-foreground">{credential.label}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
