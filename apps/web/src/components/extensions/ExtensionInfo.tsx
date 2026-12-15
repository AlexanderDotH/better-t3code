import type { ExtensionPackage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, BlocksIcon, ShieldAlertIcon } from "lucide-react";
import { ensureLocalApi } from "~/localApi";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";

export function extensionSourceName(pkg: ExtensionPackage) {
  return pkg.git ? "Git · " + pkg.git.label : pkg.source;
}

export function ExtensionIcon({ pkg }: { pkg: ExtensionPackage }) {
  const icon = pkg.git?.icon;
  return (
    <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border border-border/70 bg-muted/60 text-icon-muted">
      {icon && /^data:image\/(png|webp|jpeg|gif);base64,/.test(icon) ? (
        <img src={icon} alt="" className="size-full object-contain" />
      ) : (
        <BlocksIcon className="size-5" />
      )}
    </div>
  );
}
export function usePackageSource(source: string) {
  const gt = useGT();
  return source === "bundled"
    ? gt`Included with Better T3 Code`
    : source === "local"
      ? gt`Local archive`
      : source;
}

export function ExtensionInfo({
  pkg,
  environment,
  trust = false,
  projectScoped = false,
}: {
  pkg: ExtensionPackage;
  environment: string;
  trust?: boolean;
  projectScoped?: boolean;
}) {
  const gt = useGT();
  const source = usePackageSource(extensionSourceName(pkg));
  const homepage = pkg.git?.homepage ? URL.parse(pkg.git.homepage) : null;
  return (
    <>
      <div className="flex items-start gap-3">
        <ExtensionIcon pkg={pkg} />
        <div className="min-w-0 text-sm wrap-anywhere">
          <div className="font-medium">
            {pkg.name} · {pkg.version}
          </div>
          <div className="text-muted-foreground">
            {[pkg.git?.publisher || pkg.publisher, source].filter(Boolean).join(" · ")}
          </div>
          {pkg.git && (
            <div className="text-xs text-muted-foreground">
              <p>{pkg.git.url}</p>
              <p className="select-text font-mono">
                {pkg.git.path} · {pkg.git.commit}
              </p>
            </div>
          )}
          {homepage?.protocol === "https:" && !homepage.username && !homepage.password && (
            <Button
              size="xs"
              variant="link"
              onClick={() => void ensureLocalApi().shell.openExternal(homepage.href)}
            >
              <ArrowUpRightIcon />
              {homepage.host}
            </Button>
          )}
          {(pkg.git?.description || pkg.description) && (
            <p className="mt-1.5">{pkg.git?.description || pkg.description}</p>
          )}
        </div>
      </div>
      {trust && (
        <div className="flex gap-2 rounded-xl border border-warning/30 bg-warning/5 p-3 text-sm">
          <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium">{gt`System access on ${{ environment }}`}</p>
            <p className="mt-1">{gt`This package runs with the server user’s permissions. It can access files, run programs and contact other services beyond the declared uses below.`}</p>
            <p className="mt-2 text-xs">
              {projectScoped
                ? gt`Only trust a package if you know its source. Other projects stay inactive until you enable it there.`
                : gt`Only trust a package if you know its source. Other chats stay inactive until you enable it there.`}
            </p>
          </div>
        </div>
      )}
      <div className="space-y-2 text-sm">
        <h3 className="font-medium">{gt`Declared permissions`}</h3>
        {pkg.manifest.permissions.length ? (
          <ul className="list-disc space-y-1 ps-4 text-muted-foreground">
            {pkg.manifest.permissions.map((permission) => (
              <li className="wrap-anywhere" key={permission}>
                {permission}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {pkg.manifest.entry
              ? gt`No permissions declared`
              : gt`Install this package to inspect permissions before activation.`}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {pkg.manifest.contributes.map((slot) => (
          <Badge key={slot} variant="secondary">
            {slot}
          </Badge>
        ))}
      </div>
      {pkg.digest && (
        <div className="space-y-1 text-xs">
          <h3 className="font-medium">{gt`Package checksum`}</h3>
          <code className="select-text break-all text-muted-foreground">{pkg.digest}</code>
        </div>
      )}
    </>
  );
}
