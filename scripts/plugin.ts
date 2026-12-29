// Manage third-party plugins from the command line (the same checks as the admin API).
//   npm run plugin -- list
//   npm run plugin -- index
//   npm run plugin -- inspect <npm name[@version] | git+https://…[#ref]>
//   npm run plugin -- install <plan id>          (installs exactly what "inspect" showed)
//   npm run plugin -- enable|disable|remove <plugin name>
// Installed plugins load when the api and worker start.
import { confirmInstall, listInstalledPlugins, planInstall, pluginIndex, PluginInstallError, removeInstalledPlugin, setInstalledPluginEnabled } from "../packages/backend/src/plugin-install/index.ts";

const [cmd, arg] = process.argv.slice(2);
const out = (v: unknown) => console.log(JSON.stringify(v, null, 2));

try {
  if (cmd === "list") out(await listInstalledPlugins());
  else if (cmd === "index") out(await pluginIndex());
  else if (cmd === "inspect" && arg) {
    const plan = await planInstall(arg);
    out(plan);
    console.error("Nothing is installed yet. A plugin runs inside the Topka process with its permissions. To install exactly this, run:\n  npm run plugin -- install " + plan.id);
  } else if (cmd === "install" && arg) {
    out(await confirmInstall(arg));
    console.error("Installed. Restart the api and worker to load it.");
  } else if ((cmd === "enable" || cmd === "disable") && arg) {
    out(await setInstalledPluginEnabled(arg, cmd === "enable"));
    console.error("Restart the api and worker to apply.");
  } else if (cmd === "remove" && arg) {
    out(await removeInstalledPlugin(arg));
    console.error("Removed. Restart the api and worker to unload it.");
  } else {
    console.error("usage: plugin list | index | inspect <spec> | install <plan id> | enable <name> | disable <name> | remove <name>");
    process.exitCode = 2;
  }
} catch (e) {
  console.error(e instanceof PluginInstallError ? e.message : (e as Error).message);
  process.exitCode = 1;
}
