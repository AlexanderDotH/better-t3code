import { defineLocalizedInterfaceCatalog } from "./interfaceLanguageCatalog.types.ts";

/** Web-only copy lives here. Shared settings copy stays in its domain catalogs. */
export const webInterfaceCatalog = defineLocalizedInterfaceCatalog({});

export type WebInterfaceMessageKey = (typeof webInterfaceCatalog.keys)[number];
