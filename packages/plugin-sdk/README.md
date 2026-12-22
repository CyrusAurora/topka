# @topka/plugin-sdk

The one package a Topka plugin depends on.

> **Not yet published to npm**: this package is currently `private: true` inside the Topka monorepo.
> An external plugin directory on the same machine can reference it locally with
> `"@topka/plugin-sdk": "file:../topka/packages/plugin-sdk"` in its `package.json`.

- `definePlugin`, the plugin contract types, `ProviderRejectedError` and `z` (zod) from `@topka/plugin-sdk`
- `createKernel` from `@topka/plugin-sdk/kernel`, to load plugins in tests
- `checkManifest` from `@topka/plugin-sdk/manifest`, the `package.json` check Topka runs before loading a plugin package

How to write a plugin: [docs/plugins.md](../../docs/plugins.md).
