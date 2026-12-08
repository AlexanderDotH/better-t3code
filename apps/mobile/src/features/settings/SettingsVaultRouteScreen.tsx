import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  mergeOnePasswordSearchPages,
  onePasswordOtpField,
  onePasswordPasswordField,
  onePasswordReadItem,
  vaultItemFaviconUrl,
} from "@t3tools/client-runtime/one-password-vault";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT,
  type EnvironmentId,
  type OnePasswordItem,
  type OnePasswordItemField,
  type OnePasswordItemSummary,
  type OnePasswordVaultRevealResult,
  type OnePasswordVaultSearchResult,
} from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { AsyncResult, Atom } from "effect/reactivity";
import { use, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  ScrollView,
  type TextInputInstance,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { IconButton } from "../../components/ui/IconButton";
import { SearchField } from "../../components/ui/SearchField";
import { Toolbar } from "../../components/ui/Toolbar";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useNativeMailSearchToolbar } from "../../native/use-native-mail-search-toolbar";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { onePasswordVaultEnvironment } from "../../state/onePasswordVault";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNativeMailSearchToolbarItem,
  NATIVE_MAIL_SEARCH_TOOLBAR_CONTENT_INSET,
} from "../layout/native-mail-search-toolbar";
import { SettingsScreen } from "./components/SettingsScreen";

const PAGE_SIZE = ONE_PASSWORD_VAULT_SEARCH_DEFAULT_LIMIT;
const REVEAL_VISIBLE_MS = 30_000;
const COPIED_VISIBLE_MS = 2_000;
const SEARCH_DEBOUNCE_MS = 150;

const CATEGORY_ICONS: Readonly<Record<string, AppSymbolName>> = {
  LOGIN: "globe",
  SECURE_NOTE: "doc.text",
  API_CREDENTIAL: "terminal",
  SSH_KEY: "terminal",
};

type SettingsVaultRouteProps = StaticScreenProps<
  { readonly environmentId?: EnvironmentId } | undefined
>;

/**
 * A value shown for `visibleMs`; one timer hides it, and unmounting drops it. Revealed secrets
 * live only here, never in atoms, params, toasts or logs.
 */
function useTimedValue<T>() {
  const [entry, setEntry] = useState<{ readonly value: T; readonly visibleMs: number } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer per shown value hides it when its display time ends
  useEffect(() => {
    if (entry === null) return;
    const timer = setTimeout(() => setEntry(null), entry.visibleMs);
    return () => clearTimeout(timer);
  }, [entry]);
  return [
    entry?.value ?? null,
    (value: T, visibleMs: number) => setEntry({ value, visibleMs }),
    () => setEntry(null),
  ] as const;
}

/** Search pages loaded so far; the next page loads when the list reaches its end. */
function useVaultSearchPages(target: {
  readonly environmentId: EnvironmentId | null;
  readonly query: string;
  readonly vaultId: string | null;
}) {
  const { environmentId, query, vaultId } = target;
  const registry = use(RegistryContext);
  const targetKey = environmentId === null ? null : JSON.stringify([environmentId, query, vaultId]);
  const [paging, setPaging] = useState({ targetKey, pages: 1 });
  const pages = paging.targetKey === targetKey ? paging.pages : 1;
  const pageAtoms = useMemo(
    () =>
      environmentId === null
        ? []
        : Array.from({ length: pages }, (_, page) =>
            onePasswordVaultEnvironment.search({
              environmentId,
              input: {
                ...(query.length > 0 ? { query } : {}),
                ...(vaultId === null ? {} : { vaultId }),
                offset: page * PAGE_SIZE,
                limit: PAGE_SIZE,
              },
            }),
          ),
    [environmentId, query, vaultId, pages],
  );
  const pagesAtom = useMemo(
    () =>
      Atom.make((get) => pageAtoms.map((atom) => get(atom))).pipe(
        Atom.withLabel("mobile:one-password-vault-pages"),
      ),
    [pageAtoms],
  );
  const results = useAtomValue(pagesAtom);
  const loaded: OnePasswordVaultSearchResult[] = [];
  for (const result of results) {
    const value = AsyncResult.getOrElse(result, () => null);
    if (value === null) break;
    loaded.push(value);
  }
  const { items, total } = mergeOnePasswordSearchPages(loaded);
  const failedAtom = pageAtoms[results.findIndex((result) => result._tag === "Failure")];
  const allLoaded = results.length > 0 && loaded.length === results.length;
  const hasMore = allLoaded && pages * PAGE_SIZE < total;
  return {
    items,
    total,
    loaded: loaded.length > 0,
    pending: failedAtom === undefined && !allLoaded,
    failed: failedAtom !== undefined,
    retry: () => {
      if (failedAtom !== undefined) registry.refresh(failedAtom);
    },
    loadMore: () => {
      if (!hasMore) return;
      // A second end-reached before the re-render must not skip a page.
      setPaging((current) =>
        current.targetKey === targetKey && current.pages !== pages
          ? current
          : { targetKey, pages: pages + 1 },
      );
    },
  };
}

export function SettingsVaultRouteScreen({ route }: SettingsVaultRouteProps) {
  const translator = useMobileInterfaceTranslator();
  const translate = translator.message;
  const insets = useSafeAreaInsets();
  const searchRef = useRef<TextInputInstance>(null);
  const usesNativeMailSearchToolbar = useNativeMailSearchToolbar();
  const { environments } = useEnvironments();
  // A bare `settings/vault` link names no environment, so take the first that offers the vault.
  const environmentId =
    route.params?.environmentId ??
    environments.find((environment) => environment.serverConfig?.onePasswordVault === true)
      ?.environmentId ??
    null;
  const config = useEnvironmentServerConfig(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const mayReveal = useAtomValue(onePasswordVaultEnvironment.reveal.permissionAtom(environmentId));
  const supported = config?.onePasswordVault === true;
  const enabled = supported && config.settings.onePasswordVault.enabled;
  const status = useEnvironmentQuery(
    environmentId !== null && enabled && canManage
      ? onePasswordVaultEnvironment.status({ environmentId, input: {} })
      : null,
  );
  const ready = status.data?.state === "ready" ? status.data : null;
  const [query, setQuery] = useState("");
  const [requestedVaultId, setVaultId] = useState<string | null>(null);
  const vaultId =
    ready?.vaults.some((vault) => vault.id === requestedVaultId) === true ? requestedVaultId : null;
  const debouncedQuery = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const search = useVaultSearchPages({
    environmentId: ready === null ? null : environmentId,
    query: debouncedQuery,
    vaultId,
  });
  const title = translate("onePasswordVault.browser.title");
  const searchPlaceholder = translate("onePasswordVault.search.placeholder");

  // Null while the list can show: items are loaded, or the status is still on its way.
  const unavailableMessage = !supported
    ? translate("onePasswordVault.unavailable")
    : !canManage
      ? translate("onePasswordVault.readOnly")
      : ready !== null || (enabled && status.data === null && status.error === null)
        ? null
        : status.data?.state === "loading"
          ? translate("onePasswordVault.status.loading")
          : translate("onePasswordVault.empty.notLoaded");

  const header = (
    <View className="gap-3 px-5 pt-4 pb-3">
      {Platform.OS !== "ios" ? (
        <SearchField
          inputRef={searchRef}
          autoFocus={false}
          accessibilityLabel={searchPlaceholder}
          clearAccessibilityLabel={translate("common.clear")}
          onChangeText={setQuery}
          placeholder={searchPlaceholder}
          value={query}
        />
      ) : null}
      {ready !== null && ready.vaults.length > 1 ? (
        <ScrollView
          horizontal
          contentContainerClassName="gap-2"
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
        >
          <Chip
            label={translate("onePasswordVault.vault.all")}
            selected={vaultId === null}
            onPress={() => setVaultId(null)}
          />
          {ready.vaults.map((vault) => (
            <Chip
              key={vault.id}
              label={translate("onePasswordVault.vault.option", {
                name: vault.name,
                count: translator.number(vault.itemCount),
              })}
              selected={vault.id === vaultId}
              onPress={() => setVaultId(vault.id)}
            />
          ))}
        </ScrollView>
      ) : null}
      {search.loaded ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {translate("onePasswordVault.items", { count: search.total })}
        </Text>
      ) : null}
    </View>
  );

  const empty = search.failed ? (
    <View className="items-center gap-4 px-6 py-12">
      <Text className="text-center text-base text-foreground-muted">
        {translate("onePasswordVault.searchFailed")}
      </Text>
      <Button label={translate("common.retry")} onPress={search.retry} />
    </View>
  ) : search.pending ? (
    <View className="items-center py-12">
      <AppActivityIndicator />
    </View>
  ) : (
    <View className="items-center px-6 py-12">
      <Text className="text-center text-base text-foreground-muted">
        {translate("onePasswordVault.empty.noMatches")}
      </Text>
    </View>
  );

  return (
    <SettingsScreen title={title}>
      {Platform.OS === "ios" && unavailableMessage === null ? (
        <NativeStackScreenOptions
          options={{
            unstable_headerToolbarItems: usesNativeMailSearchToolbar
              ? () => [
                  createNativeMailSearchToolbarItem({
                    onSearchTextChange: setQuery,
                    placeholder: searchPlaceholder,
                    searchTextChangeId: "one-password-vault-search-text",
                    showsSearchDismissButton: true,
                  }),
                ]
              : undefined,
            headerSearchBarOptions: usesNativeMailSearchToolbar
              ? undefined
              : {
                  allowToolbarIntegration: true,
                  autoCapitalize: "none",
                  hideNavigationBar: false,
                  hideWhenScrolling: false,
                  obscureBackground: false,
                  onCancelButtonPress: () => setQuery(""),
                  onChangeText: (event) => setQuery(event.nativeEvent.text),
                  placeholder: searchPlaceholder,
                },
          }}
        />
      ) : null}
      {Platform.OS === "ios" && unavailableMessage === null && !usesNativeMailSearchToolbar ? (
        <Toolbar placement="bottom">
          <Toolbar.SearchBarSlot />
        </Toolbar>
      ) : null}

      {unavailableMessage !== null || environmentId === null ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-base text-foreground-muted">{unavailableMessage}</Text>
        </View>
      ) : (
        <LegendList
          renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
          className="flex-1"
          contentContainerStyle={{
            paddingBottom: usesNativeMailSearchToolbar
              ? NATIVE_MAIL_SEARCH_TOOLBAR_CONTENT_INSET + 18
              : Platform.OS === "ios"
                ? 18
                : Math.max(insets.bottom, 18) + 18,
          }}
          contentInsetAdjustmentBehavior="automatic"
          data={search.items}
          estimatedItemSize={128}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          ListEmptyComponent={empty}
          ListHeaderComponent={header}
          ListFooterComponent={
            search.items.length > 0 && search.pending ? (
              <View className="items-center py-4">
                <AppActivityIndicator />
              </View>
            ) : search.items.length > 0 && search.failed ? (
              <View className="items-center gap-3 py-4">
                <Text className="text-center text-sm text-foreground-muted">
                  {translate("onePasswordVault.searchFailed")}
                </Text>
                <Button label={translate("common.retry")} onPress={search.retry} />
              </View>
            ) : null
          }
          onEndReached={search.loadMore}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => (
            <VaultItemRow environmentId={environmentId} item={item} mayReveal={mayReveal} />
          )}
          showsVerticalScrollIndicator={false}
        />
      )}
    </SettingsScreen>
  );
}

function VaultItemIcon(props: { readonly item: OnePasswordItemSummary }) {
  const faviconUrl = vaultItemFaviconUrl(props.item.urls);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <View className="size-8 items-center justify-center overflow-hidden rounded-lg bg-subtle">
      {faviconUrl !== null && failedUrl !== faviconUrl ? (
        <Image
          source={{ uri: faviconUrl }}
          // Memory only: a disk cache would keep a list of every site the user has a login for.
          cachePolicy="memory"
          contentFit="contain"
          style={{ width: 20, height: 20 }}
          onError={() => setFailedUrl(faviconUrl)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <SymbolView
          name={CATEGORY_ICONS[props.item.category] ?? "lock"}
          size={18}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      )}
    </View>
  );
}

type CopyTarget = "username" | "password" | "otp";

function VaultItemRow(props: {
  readonly environmentId: EnvironmentId;
  readonly item: OnePasswordItemSummary;
  readonly mayReveal: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  const translate = translator.message;
  const { item } = props;
  // Never reported: a failed decode of a revealed value would carry the value into the log.
  const revealCommand = useAtomCommand(onePasswordVaultEnvironment.reveal, {
    reportFailure: false,
    reportDefect: false,
  });
  const readItemCommand = useAtomCommand(onePasswordVaultEnvironment.readItem, {
    reportFailure: false,
  });
  // The item list names no fields: an item the server has not read yet is read on request.
  const [read, setRead] = useState<OnePasswordItem | null>(null);
  const known = read ?? onePasswordReadItem(item);
  const passwordField = known === null ? null : onePasswordPasswordField(known);
  const otpField = known === null ? null : onePasswordOtpField(known);
  const [password, showPassword, hidePassword] = useTimedValue<string>();
  const [otp, showOtp] = useTimedValue<{ readonly code: string; readonly seconds: number }>();
  const [copied, showCopied] = useTimedValue<CopyTarget>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"item" | "value" | null>(null);

  const readFields = async () => {
    setBusy(true);
    setFailed(null);
    const result = await readItemCommand({
      environmentId: props.environmentId,
      input: { itemId: item.id },
    });
    setBusy(false);
    if (result._tag === "Success") setRead(result.value);
    else if (!isAtomCommandInterrupted(result)) setFailed("item");
  };

  const reveal = async (
    field: OnePasswordItemField,
  ): Promise<OnePasswordVaultRevealResult | null> => {
    setBusy(true);
    setFailed(null);
    const result = await revealCommand({
      environmentId: props.environmentId,
      input: { itemId: item.id, fieldId: field.id },
    });
    setBusy(false);
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) setFailed("value");
    return null;
  };

  const copy = async (target: CopyTarget, value: string) => {
    try {
      await Clipboard.setStringAsync(value);
    } catch {
      setFailed("value");
      return;
    }
    showCopied(target, COPIED_VISIBLE_MS);
    AccessibilityInfo.announceForAccessibility(translate("onePasswordVault.action.copied"));
  };

  const revealPassword = async () => {
    if (passwordField === null) return null;
    const result = await reveal(passwordField);
    return result?.kind === "value" ? result.value : null;
  };

  const revealOtp = async () => {
    if (otpField === null) return null;
    const result = await reveal(otpField);
    if (result?.kind !== "otp") return null;
    // The expiry is read once; the code hides when it runs out instead of counting down.
    if (result.expiresInSeconds > 0) {
      showOtp(
        { code: result.code, seconds: result.expiresInSeconds },
        Math.min(result.expiresInSeconds * 1000, REVEAL_VISIBLE_MS),
      );
    }
    return result.code;
  };

  const togglePassword = async () => {
    if (password !== null) {
      hidePassword();
      return;
    }
    const value = await revealPassword();
    if (value !== null) showPassword(value, REVEAL_VISIBLE_MS);
  };

  const copyPassword = async () => {
    const value = password ?? (await revealPassword());
    if (value !== null) await copy("password", value);
  };

  const copyOtp = async () => {
    const code = otp?.code ?? (await revealOtp());
    if (code !== null) await copy("otp", code);
  };

  const revealDisabled = busy || !props.mayReveal;
  const username = item.username;
  const detail = [username ?? translate("onePasswordVault.item.noUsername"), item.vaultName].join(
    " · ",
  );

  return (
    <View className="gap-1 border-b border-border px-5 py-3">
      <View className="flex-row items-center gap-3">
        <VaultItemIcon item={item} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="text-foreground" numberOfLines={1}>
            {item.title}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {detail}
          </Text>
        </View>
        {known?.hasOtp === true ? (
          <View className="rounded-md bg-subtle px-1.5 py-0.5">
            <Text textRole="caption" className="font-t3-semibold text-foreground-muted">
              {translate("onePasswordVault.item.otp")}
            </Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row flex-wrap items-center pl-9">
        {username ? (
          <IconButton
            icon={copied === "username" ? "checkmark" : "person.crop.circle"}
            accessibilityLabel={translate("onePasswordVault.action.copyUsername")}
            onPress={() => void copy("username", username)}
          />
        ) : null}
        {known === null ? (
          <IconButton
            icon="lock"
            accessibilityLabel={translate("onePasswordVault.action.readItem")}
            disabled={revealDisabled}
            onPress={() => void readFields()}
          />
        ) : null}
        {passwordField !== null ? (
          <>
            <IconButton
              icon={password === null ? "eye" : "eye.slash"}
              accessibilityLabel={translate(
                password === null
                  ? "onePasswordVault.action.showPassword"
                  : "onePasswordVault.action.hidePassword",
              )}
              disabled={password === null && revealDisabled}
              selected={password !== null}
              onPress={() => void togglePassword()}
            />
            <IconButton
              icon={copied === "password" ? "checkmark" : "doc.on.doc"}
              accessibilityLabel={translate("onePasswordVault.action.copyPassword")}
              disabled={password === null && revealDisabled}
              onPress={() => void copyPassword()}
            />
          </>
        ) : null}
        {otpField !== null ? (
          <>
            <IconButton
              icon="timer"
              accessibilityLabel={translate("onePasswordVault.action.showOtp")}
              disabled={revealDisabled}
              selected={otp !== null}
              onPress={() => void revealOtp()}
            />
            <IconButton
              icon={copied === "otp" ? "checkmark" : "doc.on.doc"}
              accessibilityLabel={translate("onePasswordVault.action.copyOtp")}
              disabled={otp === null && revealDisabled}
              onPress={() => void copyOtp()}
            />
          </>
        ) : null}
        {busy ? <AppActivityIndicator /> : null}
      </View>
      {password !== null ? (
        <Text className="pl-11 font-mono text-sm text-foreground">{password}</Text>
      ) : null}
      {otp !== null ? (
        <Text className="pl-11 text-sm text-foreground">
          <Text className="font-mono text-foreground">{otp.code}</Text>
          <Text className="text-foreground-muted">
            {"  "}
            {translate("onePasswordVault.otp.expires", { seconds: otp.seconds })}
          </Text>
        </Text>
      ) : null}
      {copied !== null ? (
        <Text textRole="footnote" className="pl-11 text-foreground-muted">
          {translate("onePasswordVault.action.copied")}
        </Text>
      ) : null}
      {failed !== null ? (
        <Text textRole="footnote" className="pl-11 text-danger-foreground">
          {translate(
            failed === "item"
              ? "onePasswordVault.item.readFailed"
              : "onePasswordVault.revealFailed",
          )}
        </Text>
      ) : null}
    </View>
  );
}
