# Maintaining provider presets and icons

Run these read-only checks from the repository root with Bun. They use the committed data offline.

```sh
bun --no-install scripts/check-provider-data.ts --check
bun test ./client/tests/unit/provider-presets.test.ts ./client/tests/unit/provider-data.test.ts
```

## Sources and attribution

- [Catalog](../client/shared/provider-presets.data.ts) · `dsh-unified-provider`, `model-bank` and [LobeHub](https://github.com/lobehub/lobehub/tree/93383707733ffaa22c06ea45fe5288c7cd188776). Preserve the [source pins, MIT and LobeHub Community License terms](../client/shared/provider-presets.ts).
- [Brand assets](../client/app/features/providers/brand-assets.ts) · provider mapping, ordered rules and NearToken PNG from `dsh-unified-provider/src/client`, SVGs from `@lobehub/icons@6.21.0`. Preserve [MIT notices and brand ownership](../client/app/features/providers/brand-NOTICES.txt). Original snapshot `cab8f321464ee30ca40d7dbd8422cc3d09c16a4a`.

## Reviewing an update

1. Pin a public revision and check its license. Compare static data without executing upstream code or exporting user settings. Keep private endpoints, headers, tokens, credentials and user state out of the catalog. Public OAuth device-flow client IDs confer no access.
2. Edit one model per line, enabled providers first, preserving upstream order, localization, protocol, endpoint, auth and capabilities. Map `contextWindowTokens` to `contextWindow` and `maxOutput` to `maxTokens`. Use `deepseek-custom` and `xai-custom` for API keys, preserving the brand in `icon` and `model.providerId`. Retain NearToken even with no static models.
3. Update icons and model rules together. First match wins. Use stateless regexes and reviewed embedded images. Keep `DeepSeekColor` for the connection screen.
4. Review new data, artwork and attribution manually. Update intentional count and behavior changes in the [preset](../client/tests/unit/provider-presets.test.ts) and [data](../client/tests/unit/provider-data.test.ts) tests, then run both checks.
