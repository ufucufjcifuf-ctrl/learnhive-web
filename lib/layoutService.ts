import { apiFetch } from "@/lib/apiClient";
import { seedAssetImagesCache } from "@/lib/imageService";
import {
  computeDeterministicHash,
  createExamSlug,
  createFolderSlug,
  createNoteSlug,
  extractLegacyShortHash,
} from "@/lib/slugUtils";
import { AppMainConfig, DashboardItem, PremiumConfig } from "@/types";

export interface AppBundleResponse {
  success: boolean;
  upToDate?: boolean;
  contentVersion: number;
  mainConfig: AppMainConfig;
  premiumConfig: PremiumConfig;
  homeItems: DashboardItem[];
  linkedFolders: Record<string, DashboardItem[]>;
  searchIndex?: DashboardItem[];
  assetMap: Record<string, string>;
}

interface RawAppBundleWireResponse {
  success: boolean;
  upToDate?: boolean;
  contentVersion: number;
  mainConfig?: AppMainConfig;
  premiumConfig?: PremiumConfig;
  homeItems?: DashboardItem[];
  linkedFolders?: Record<string, DashboardItem[]>;
  searchIndex?: DashboardItem[];
  assetMap?: Record<string, string>;
}

const DEFAULT_PREMIUM_CONFIG: PremiumConfig = {
  instructions: "",
  whatsappNumber: "",
  facebookLink: "",
  packages: [],
};

const BUNDLE_CACHE_KEY = "learnhive_app_bundle_v2";
let inflightBundle: Promise<AppBundleResponse | null> | null = null;
let lastBundleFetchMs = 0;

let inflightPublicConfigs: Promise<{ main: AppMainConfig; premium: PremiumConfig }> | null = null;
let cachedPublicConfigs: { main: AppMainConfig; premium: PremiumConfig } | null = null;
let lastPublicConfigFetchMs = 0;

export function cacheEmbeddedTree(_items?: DashboardItem[]): void {
  // Handled centrally by /api/app-bundle cache
}

function readCachedBundle(): AppBundleResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(BUNDLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppBundleResponse>;
    if (!parsed || !Array.isArray(parsed.homeItems)) {
      return null;
    }
    return {
      success: true,
      upToDate: parsed.upToDate,
      contentVersion: Number(parsed.contentVersion || 0),
      mainConfig: parsed.mainConfig || {},
      premiumConfig: parsed.premiumConfig || DEFAULT_PREMIUM_CONFIG,
      homeItems: parsed.homeItems,
      linkedFolders: parsed.linkedFolders || {},
      searchIndex: parsed.searchIndex,
      assetMap: parsed.assetMap || {},
    };
  } catch {
    return null;
  }
}

function writeCachedBundle(bundle: AppBundleResponse): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(BUNDLE_CACHE_KEY, JSON.stringify(bundle));
  } catch {
    // Ignore storage quota errors
  }
  if (bundle.assetMap && Object.keys(bundle.assetMap).length > 0) {
    seedAssetImagesCache(bundle.assetMap);
  }
}

function flattenSearchableTree(
  homeItems: DashboardItem[],
  linkedFolders: Record<string, DashboardItem[]>
): DashboardItem[] {
  const seen = new Set<string>();
  const flat: DashboardItem[] = [];

  const walk = (list: DashboardItem[]) => {
    for (const item of list) {
      if (item.isHidden || seen.has(item.id)) continue;
      seen.add(item.id);
      flat.push(item);
      if (item.embeddedItems && item.embeddedItems.length > 0) {
        walk(item.embeddedItems);
      }
    }
  };

  walk(homeItems);
  for (const [scope, items] of Object.entries(linkedFolders)) {
    if (scope !== "contact") {
      walk(items);
    }
  }

  return flat;
}

export async function getAppBundle(forceRefresh = false): Promise<AppBundleResponse | null> {
  const cached = readCachedBundle();

  if (
    typeof window !== "undefined" &&
    !forceRefresh &&
    cached &&
    cached.homeItems.length > 0 &&
    Date.now() - lastBundleFetchMs < 60_000
  ) {
    if (cached.assetMap && Object.keys(cached.assetMap).length > 0) {
      seedAssetImagesCache(cached.assetMap);
    }
    return cached;
  }

  if (inflightBundle && !forceRefresh) return inflightBundle;

  const canSendVersion = Boolean(!forceRefresh && cached && cached.contentVersion > 0 && cached.homeItems.length > 0);
  const path = canSendVersion
    ? `/api/app-bundle?v=${encodeURIComponent(String(cached!.contentVersion))}`
    : "/api/app-bundle";

  inflightBundle = (async () => {
    try {
      let wire = await apiFetch<RawAppBundleWireResponse>(path);

      if (wire?.success && wire.upToDate && cached && cached.homeItems.length > 0) {
        const merged: AppBundleResponse = {
          success: true,
          upToDate: true,
          contentVersion: wire.contentVersion || cached.contentVersion,
          mainConfig: wire.mainConfig || cached.mainConfig || {},
          premiumConfig: wire.premiumConfig || cached.premiumConfig || DEFAULT_PREMIUM_CONFIG,
          homeItems: cached.homeItems,
          linkedFolders: cached.linkedFolders || {},
          searchIndex: cached.searchIndex,
          assetMap: cached.assetMap || {},
        };
        lastBundleFetchMs = Date.now();
        writeCachedBundle(merged);
        return merged;
      }

      // Safety fallback if server returned upToDate=true but local cache lacked homeItems
      if (wire?.success && !Array.isArray(wire.homeItems)) {
        wire = await apiFetch<RawAppBundleWireResponse>("/api/app-bundle");
      }

      if (wire && wire.success && Array.isArray(wire.homeItems)) {
        const full: AppBundleResponse = {
          success: true,
          upToDate: false,
          contentVersion: Number(wire.contentVersion || 1),
          mainConfig: wire.mainConfig || {},
          premiumConfig: wire.premiumConfig || DEFAULT_PREMIUM_CONFIG,
          homeItems: wire.homeItems,
          linkedFolders: wire.linkedFolders || {},
          searchIndex: wire.searchIndex,
          assetMap: wire.assetMap || {},
        };
        lastBundleFetchMs = Date.now();
        writeCachedBundle(full);
        return full;
      }

      return cached;
    } catch (err) {
      console.error("Failed to fetch app bundle:", err);
      return cached;
    }
  })().finally(() => {
    inflightBundle = null;
  });

  return inflightBundle;
}

export async function getCachedHomeLayout(): Promise<DashboardItem[]> {
  const bundle = await getAppBundle();
  if (bundle?.homeItems) {
    return bundle.homeItems.filter((it) => !it.isHidden);
  }
  try {
    const res = await apiFetch<{ success: boolean; items: DashboardItem[] }>("/api/layout?docId=layout");
    return (res.items || []).filter((it) => !it.isHidden);
  } catch {
    return [];
  }
}

export async function getAllSearchableItems(): Promise<DashboardItem[]> {
  const bundle = await getAppBundle();
  if (bundle) {
    if (bundle.searchIndex && bundle.searchIndex.length > 0) {
      return bundle.searchIndex.filter((it) => !it.isHidden);
    }
    return flattenSearchableTree(bundle.homeItems || [], bundle.linkedFolders || {});
  }
  return getCachedHomeLayout();
}

export async function getPublicConfigs(): Promise<{
  main: AppMainConfig;
  premium: PremiumConfig;
}> {
  if (cachedPublicConfigs && Date.now() - lastPublicConfigFetchMs < 60_000) {
    return cachedPublicConfigs;
  }

  const cachedBundle = readCachedBundle();
  if (cachedBundle && Date.now() - lastBundleFetchMs < 60_000) {
    const fromBundle = {
      main: cachedBundle.mainConfig || {},
      premium: cachedBundle.premiumConfig || DEFAULT_PREMIUM_CONFIG,
    };
    cachedPublicConfigs = fromBundle;
    lastPublicConfigFetchMs = lastBundleFetchMs;
    return fromBundle;
  }

  if (inflightPublicConfigs) return inflightPublicConfigs;

  inflightPublicConfigs = (async () => {
    try {
      const res = await apiFetch<{ success: boolean; main: AppMainConfig; premium: PremiumConfig }>(
        "/api/config/public"
      );
      const parsed = {
        main: res.main || {},
        premium: res.premium || DEFAULT_PREMIUM_CONFIG,
      };
      cachedPublicConfigs = parsed;
      lastPublicConfigFetchMs = Date.now();
      return parsed;
    } catch {
      const bundle = await getAppBundle();
      return {
        main: bundle?.mainConfig || {},
        premium: bundle?.premiumConfig || DEFAULT_PREMIUM_CONFIG,
      };
    }
  })().finally(() => {
    inflightPublicConfigs = null;
  });

  return inflightPublicConfigs;
}

function findFolderInList(items: DashboardItem[], folderId: string): DashboardItem[] | null {
  for (const item of items) {
    const target = (item.command || item.id || "").trim();
    if (target === folderId || item.id === folderId || item.command === folderId) {
      if (item.embeddedItems && item.embeddedItems.length > 0) {
        return item.embeddedItems.filter((it) => !it.isHidden);
      }
    }
    if (item.embeddedItems && item.embeddedItems.length > 0) {
      const found = findFolderInList(item.embeddedItems, folderId);
      if (found) return found;
    }
  }
  return null;
}

export async function getFolderItems(folderId: string): Promise<DashboardItem[]> {
  if (!folderId) return [];
  const cleanId = folderId.trim();

  const bundle = await getAppBundle();
  if (bundle) {
    if (bundle.linkedFolders?.[cleanId]) {
      return bundle.linkedFolders[cleanId].filter((it) => !it.isHidden);
    }
    const inHome = findFolderInList(bundle.homeItems || [], cleanId);
    if (inHome) return inHome;
    for (const list of Object.values(bundle.linkedFolders || {})) {
      const found = findFolderInList(list, cleanId);
      if (found) return found;
    }
  }

  try {
    const res = await apiFetch<{ success: boolean; items: DashboardItem[] }>(
      `/api/layout?docId=${encodeURIComponent(cleanId)}`
    );
    return (res.items || []).filter((it) => !it.isHidden);
  } catch {
    return [];
  }
}

export async function findItemDeeply(identifier: string): Promise<DashboardItem | null> {
  const target = decodeURIComponent(identifier).trim().toLowerCase();
  if (!target) return null;

  const bundle = await getAppBundle();
  if (bundle) {
    const matchInList = (list: DashboardItem[]): DashboardItem | null => {
      for (const it of list) {
        const rawId = (it.command || it.id || "").trim();
        const customSlug = (it.slug || "").trim().toLowerCase();
        const folderSlug = createFolderSlug(it.title, rawId, it.slug).toLowerCase();
        const examSlug = createExamSlug(it.title, rawId, it.slug).toLowerCase();
        const noteSlug = createNoteSlug(it.title, rawId, it.slug).toLowerCase();
        const detHash = computeDeterministicHash(rawId);
        const legHash = extractLegacyShortHash(rawId);

        if (
          rawId.toLowerCase() === target ||
          it.id.toLowerCase() === target ||
          (it.command && it.command.toLowerCase() === target) ||
          customSlug === target ||
          folderSlug === target ||
          examSlug === target ||
          noteSlug === target ||
          (target.includes("-") && (target.endsWith(`-${detHash}`) || target.endsWith(`-${legHash}`)))
        ) {
          return it;
        }
      }
      return null;
    };

    const flattened = flattenSearchableTree(bundle.homeItems || [], bundle.linkedFolders || {});
    const hit = matchInList(flattened);
    if (hit) return hit;

    if (bundle.linkedFolders?.contact) {
      const hitContact = matchInList(bundle.linkedFolders.contact);
      if (hitContact) return hitContact;
    }
  }

  try {
    const res = await apiFetch<{ success: boolean; item: DashboardItem }>(
      `/api/resolve/${encodeURIComponent(identifier)}`
    );
    return res.item || null;
  } catch {
    return null;
  }
}