import type { Bundle, PluginRow } from "../../../../client/shared/contracts/management";

// Match cordis.patch.yml and the two independent pluginManager list responses.
export function modeInventory(enabled: boolean, installed = false) {
  const rows = [
    { rowId: 'bot', moduleName: 'ds-bot' },
    { rowId: 'web-search-auto', moduleName: 'ds-bot/web-search' },
    { rowId: 'web-fetch-auto', moduleName: 'ds-bot/web-fetch' },
  ].map(row => ({ ...row, entryId: enabled ? `include:${row.rowId}` : undefined }));
  const bundles: Bundle[] = [
    {
      name: "ds-bot",
      installed,
      enabled,
      availability: installed ? "profile" : "installation",
      optional: true,
      removable: installed,
      official: false,
      version: "0.5.0-alpha.1",
      rows,
    },
  ];
  const plugins: (PluginRow & { patchId: string; diagnostic?: string })[] = rows.flatMap(row => row.entryId ? [{
    entryId: row.entryId, patchId: row.rowId, moduleName: row.moduleName, enabled: true, fiberPhase: 'active',
  }] : []);
  return { bundles, plugins };
}
