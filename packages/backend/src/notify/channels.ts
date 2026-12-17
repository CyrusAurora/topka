// The channels operations alerts go to, in registration order. Each comes from a plugin (the built-in
// webhook and Feishu chat in ../builtin/notify.ts); alert.ts sends every alert to all of them.
import type { Dispose, Notifier } from "@topka/plugin-sdk";

const channels: Notifier[] = [];

export function registerNotifier(notifier: Notifier): Dispose {
  if (!notifier?.channel || typeof notifier.channel !== "string") throw new Error("a notifier needs a channel name");
  if (channels.some((n) => n.channel === notifier.channel)) throw new Error("notify channel " + JSON.stringify(notifier.channel) + " is already registered");
  channels.push(notifier);
  return () => {
    const at = channels.indexOf(notifier);
    if (at >= 0) channels.splice(at, 1);
  };
}

export function notifiers(): readonly Notifier[] {
  return channels;
}
