# @topka/plugin-sdk

The one package a Topka plugin depends on.

- `definePlugin`, the plugin contract types, `ProviderRejectedError` and `z` (zod) from `@topka/plugin-sdk`
- `createKernel` from `@topka/plugin-sdk/kernel`, to load plugins in tests
- `checkManifest` from `@topka/plugin-sdk/manifest`, the `package.json` check Topka runs before loading a plugin package

How to write a plugin: [docs/plugins.md](../../docs/plugins.md).
