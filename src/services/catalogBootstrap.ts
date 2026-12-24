import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import {
  getCatalogMeta,
  importCatalogEntries,
  listAllCatalogEntries,
} from '../db/catalog';
import { getSetting, setSetting } from '../db/database';
import { buildWikiFiles, parseCatalogJsonl } from './wikiExport';

const BUNDLED_VERSION_SETTING = 'bundled_catalog_version';

/** The bundled assets/catalog.jsonl, or null when the build has none. */
function bundledCatalogAsset(): Asset | null {
  try {
    // Git-ignored (AniTube's terms), so GitHub builds and fresh clones have none.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return Asset.fromModule(require('../../assets/catalog.jsonl'));
  } catch {
    return null;
  }
}

async function readBundledCatalogJsonl(
  asset: Asset,
): Promise<{ text: string; version: string } | null> {
  try {
    await asset.downloadAsync();
    if (!asset.localUri) return null;
    const text = await FileSystem.readAsStringAsync(asset.localUri);
    if (!text.trim()) return null;
    const version = asset.hash ?? String(text.length);
    return { text, version };
  } catch {
    return null;
  }
}

/**
 * Import bundled assets/catalog.jsonl once when DB catalog is empty
 * or when the bundled asset version changes.
 */
export async function ensureBundledCatalogImported(): Promise<{
  imported: boolean;
  count: number;
  reason: string;
}> {
  const meta = await getCatalogMeta();
  const asset = bundledCatalogAsset();
  const prevVersion = await getSetting(BUNDLED_VERSION_SETTING);
  // The asset's hash is known without reading the file (~5 MB): this is the usual path.
  if (meta.entry_count > 0 && asset?.hash && prevVersion === asset.hash) {
    return { imported: false, count: meta.entry_count, reason: 'Каталог уже імпортовано' };
  }

  const bundled = asset ? await readBundledCatalogJsonl(asset) : null;
  if (!bundled) {
    return {
      imported: false,
      count: meta.entry_count,
      reason: 'У збірці немає каталогу — натисніть «Оновити каталог»',
    };
  }

  if (meta.entry_count > 0 && prevVersion === bundled.version) {
    return { imported: false, count: meta.entry_count, reason: 'Каталог уже імпортовано' };
  }

  const entries = parseCatalogJsonl(bundled.text);
  if (!entries.length) {
    return { imported: false, count: meta.entry_count, reason: 'Порожній catalog.jsonl' };
  }

  const count = await importCatalogEntries(entries, bundled.version);
  await setSetting(BUNDLED_VERSION_SETTING, bundled.version);
  return { imported: true, count, reason: `Імпортовано ${count} тайтлів` };
}

/** Write facet wiki Markdown into documentDirectory/wiki. */
export async function exportWikiToDocuments(): Promise<{
  dir: string;
  files: number;
}> {
  const entries = await listAllCatalogEntries();
  const files = buildWikiFiles(entries);
  const base = FileSystem.documentDirectory;
  if (!base) throw new Error('documentDirectory unavailable');
  const dir = `${base}wiki/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  // Each folder once, not once per file (hundreds of files, a handful of folders).
  const made = new Set([dir]);

  let n = 0;
  for (const [rel, content] of Object.entries(files)) {
    const path = `${dir}${rel}`;
    const parent = path.slice(0, path.lastIndexOf('/') + 1);
    if (!made.has(parent)) {
      await FileSystem.makeDirectoryAsync(parent, { intermediates: true });
      made.add(parent);
    }
    await FileSystem.writeAsStringAsync(path, content);
    n += 1;
  }
  return { dir, files: n };
}
