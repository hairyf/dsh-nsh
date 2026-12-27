# Maintaining provider presets and icons

A checkout of this repository contains the data the client uses. No generator, second checkout, local profile, API key, install or network access is needed to inspect or check it. With Bun, run from the repository root:

```sh
bun --no-install scripts/check-provider-data.ts --check
bun test ./client/tests/unit/provider-presets.test.ts ./client/tests/unit/provider-data.test.ts
```

The check is read-only (also without `--check`). It checks the committed data, not whether a newer upstream release exists. The tests include a minimal checkout with no dependencies and a separate working directory.

## Sources and attribution

- [Provider data](../client/shared/provider-presets.data.ts) is the editable catalog. [The public API and license notices](../client/shared/provider-presets.ts) record `dsh-unified-provider` at `7ec0bee95da29f671f8f1bfecf75b1fa8017bd64`, `model-bank@1.0.20261217035847` and [LobeHub localized descriptions and runtime metadata](https://github.com/lobehub/lobehub/tree/93383707733ffaa22c06ea45fe5288c7cd188776). Keep the MIT and LobeHub Community License terms with the data.
- [Brand assets](../client/app/features/providers/brand-assets.ts) contains the provider mapping, ordered model rules and embedded images. The mapping, rules and NearToken PNG come from `dsh-unified-provider/src/client`; the SVGs were rendered from `@lobehub/icons@6.21.0`. Preserve [both MIT notices and brand ownership](../client/app/features/providers/brand-NOTICES.txt). The original snapshot in this repository is commit `cab8f321464ee30ca40d7dbd8422cc3d09c16a4a`.

## Reviewing an update

1. Select a fixed public revision or package version and check its license. Compare only the relevant public data; do not execute upstream code or export a running instance's settings. Record the revision and any changes to attribution alongside the edit. Never include private endpoints, headers, tokens, secrets or user state. Public OAuth device-flow client IDs are not grants.
2. Edit the catalog directly, one model per line. Keep enabled providers first and the upstream order within each group. Use `deepseek-custom` and `xai-custom` for API keys, retaining the original brand ID in `icon` and `model.providerId`. Keep the original display names, localized descriptions, protocol, endpoint, auth availability and capability flags. Use `contextWindowTokens`/`maxOutput` for `contextWindow`/`maxTokens`; ASR takes audio, chat takes text and vision models also take images. Keep the NearToken entry even without static models.
3. Edit brand mappings and model rules in the same change. The first matching rule wins. Use stateless regular expressions and existing asset keys where possible. Embed reviewed static SVGs or the NearToken PNG, not references to a website, filesystem or package. The connection screen also uses `DeepSeekColor` directly.
4. Review the diff, update the expected counts and behavioral cases in the [preset](../client/tests/unit/provider-presets.test.ts) and [data](../client/tests/unit/provider-data.test.ts) tests for intentional changes, then run both commands above. The checks catch common credential fields and broken references but do not replace review of new data, artwork or licenses.
