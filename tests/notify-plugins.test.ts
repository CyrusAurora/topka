// The example Telegram and email alert channel plugins, loaded against fake kernel services the
// way tests/plugin-sdk.test.ts does, plus the static plugin index check. No network beyond a
// loopback SMTP stub on an ephemeral port; every env var touched is saved and restored.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createKernel } from "@topka/plugin-sdk/kernel";
import type { Notifier, PluginFetch, PluginFetchOptions, PluginFetchResponse, TopkaPlugin, TopkaServices } from "@topka/plugin-sdk";
import emailPlugin from "../examples/plugins/email-notify/src/index.ts";
import telegramPlugin from "../examples/plugins/telegram-notify/src/index.ts";
import { checkPluginIndex } from "../scripts/plugin-index-check.ts";

/** Runs `run` with the given env overrides (undefined deletes), restoring the old values afterwards. */
async function withEnv(vars: Record<string, string | undefined>, run: () => Promise<void>): Promise<void> {
  const saved = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const TELEGRAM_ENV = { TELEGRAM_BOT_TOKEN: undefined, TELEGRAM_CHAT_ID: undefined, TELEGRAM_API_BASE: undefined, TELEGRAM_MAX_PER_HOUR: undefined } as const;
const EMAIL_ENV = {
  ALERT_EMAIL_SMTP_HOST: undefined,
  ALERT_EMAIL_SMTP_PORT: undefined,
  ALERT_EMAIL_SMTP_SECURITY: undefined,
  ALERT_EMAIL_SMTP_USER: undefined,
  ALERT_EMAIL_SMTP_PASSWORD: undefined,
  ALERT_EMAIL_FROM: undefined,
  ALERT_EMAIL_TO: undefined,
  ALERT_EMAIL_MAX_PER_HOUR: undefined,
} as const;

/** Fake core services that keep the registered notifiers so a test can call their send(). */
function fakeServices() {
  const notifiers: Notifier[] = [];
  const services: TopkaServices = {
    sources: { register: () => () => {} },
    models: { registerProvider: () => () => {}, registerChatRoute: () => () => {} },
    notify: {
      register: (notifier) => {
        notifiers.push(notifier);
        return () => {
          const at = notifiers.indexOf(notifier);
          if (at >= 0) notifiers.splice(at, 1);
        };
      },
    },
    mcp: { registerTool: () => () => {}, registerResource: () => () => {} },
  };
  return { notifiers, services };
}

/** Loads one plugin into a fresh kernel and hands its notifier to `run`. */
async function withNotifier(
  plugin: TopkaPlugin<unknown>,
  config: unknown,
  fetch: PluginFetch | undefined,
  run: (notifier: Notifier) => Promise<void>,
): Promise<void> {
  const { notifiers, services } = fakeServices();
  const kernel = createKernel({ services, log: () => {}, fetch });
  try {
    await kernel.load(plugin, config);
    const notifier = notifiers[0];
    assert.ok(notifier, "the plugin registered a notifier");
    await run(notifier);
  } finally {
    await kernel.dispose();
  }
}

function fetchResponse(status: number, body: unknown): PluginFetchResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    url: "https://api.telegram.org/",
    headers: new Headers(),
    text: () => text,
    json: <T = unknown>() => JSON.parse(text) as T,
  };
}

test("telegram plugin is disabled without a token or chat id", async () => {
  await withEnv({ ...TELEGRAM_ENV }, async () => {
    let calls = 0;
    const fetch: PluginFetch = async () => {
      calls += 1;
      return fetchResponse(200, { ok: true });
    };
    await withNotifier(telegramPlugin, {}, fetch, async (notifier) => {
      assert.equal(notifier.channel, "telegram");
      assert.equal(await notifier.send({ text: "ops", now: Date.now() }), "disabled");
    });
    assert.equal(calls, 0);
  });
});

test("telegram plugin posts to the bot URL, reports failed on a non-ok reply and dedupes repeats", async () => {
  await withEnv({ ...TELEGRAM_ENV, TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "12345" }, async () => {
    const calls: Array<{ url: string; options?: PluginFetchOptions }> = [];
    let reply = fetchResponse(200, { ok: true });
    const fetch: PluginFetch = async (url, options) => {
      calls.push({ url, options });
      return reply;
    };
    await withNotifier(telegramPlugin, {}, fetch, async (notifier) => {
      const now = Date.now();
      assert.equal(await notifier.send({ text: "collection failed", now }), "sent");
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.url, "https://api.telegram.org/bottest-token/sendMessage");
      assert.equal(calls[0]!.options?.method, "POST");
      assert.equal(calls[0]!.options?.headers?.["content-type"], "application/json");
      assert.equal(calls[0]!.options?.timeoutMs, 15000);
      assert.deepEqual(JSON.parse(calls[0]!.options?.body ?? "{}"), {
        chat_id: "12345",
        text: "collection failed",
        disable_web_page_preview: true,
      });

      assert.equal(await notifier.send({ text: "collection failed", now: now + 1000 }), "deduped");
      assert.equal(calls.length, 1, "a deduped alert is not posted again");

      reply = fetchResponse(500, { ok: false, description: "bad" });
      assert.equal(await notifier.send({ text: "a different alert", now: now + 2000 }), "failed");
      assert.equal(calls.length, 2);
    });
  });
});

/** A loopback SMTP stub speaking just enough for the plugin: greeting, EHLO, AUTH LOGIN, MAIL/RCPT, DATA, QUIT. */
async function startSmtpStub() {
  const state = { data: "", commands: [] as string[], authLogin: false };
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffer = "";
    let inData = false;
    let dataLines: string[] = [];
    let authStage = 0;
    socket.write("220 localhost stub\r\n");
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let at: number;
      while ((at = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, at).replace(/\r$/, "");
        buffer = buffer.slice(at + 1);
        if (inData) {
          if (line === ".") {
            inData = false;
            state.data = dataLines.join("\r\n");
            socket.write("250 OK queued\r\n");
          } else {
            dataLines.push(line);
          }
          continue;
        }
        state.commands.push(line);
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO")) socket.write("250-localhost\r\n250 AUTH LOGIN\r\n");
        else if (upper.startsWith("AUTH LOGIN")) {
          state.authLogin = true;
          authStage = 1;
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (authStage === 1) {
          authStage = 2;
          socket.write("334 UGFzc3dvcmQ6\r\n");
        } else if (authStage === 2) {
          authStage = 0;
          socket.write("235 Authentication successful\r\n");
        } else if (upper.startsWith("MAIL FROM")) socket.write("250 OK\r\n");
        else if (upper.startsWith("RCPT TO")) socket.write("250 OK\r\n");
        else if (upper === "DATA") {
          inData = true;
          dataLines = [];
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (upper === "QUIT") socket.write("221 Bye\r\n");
        else socket.write("502 Unknown command\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const close = async (): Promise<void> => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { port, state, close };
}

test("email plugin sends through a local SMTP stub with AUTH LOGIN and an encoded subject", async () => {
  const stub = await startSmtpStub();
  try {
    await withEnv(
      {
        ...EMAIL_ENV,
        ALERT_EMAIL_SMTP_HOST: "127.0.0.1",
        ALERT_EMAIL_SMTP_PORT: String(stub.port),
        ALERT_EMAIL_SMTP_SECURITY: "none",
        ALERT_EMAIL_SMTP_USER: "alert-user",
        ALERT_EMAIL_SMTP_PASSWORD: "secret-pass",
        ALERT_EMAIL_FROM: "alerts@example.com",
        ALERT_EMAIL_TO: "ops@example.com",
      },
      async () => {
        await withNotifier(emailPlugin, {}, undefined, async (notifier) => {
          assert.equal(notifier.channel, "email");
          const text = "系统告警：测试\n第二行 details";
          assert.equal(await notifier.send({ text, now: Date.now() }), "sent");
        });
      },
    );
  } finally {
    await stub.close();
  }

  assert.equal(stub.state.authLogin, true, "AUTH LOGIN happened");
  assert.ok(stub.state.commands.some((line) => line.startsWith("MAIL FROM:<alerts@example.com>")));
  const [head = "", body = ""] = stub.state.data.split("\r\n\r\n");
  const subjectLine = head.split("\r\n").find((line) => line.startsWith("Subject: ")) ?? "";
  const encoded = subjectLine.match(/^Subject: =\?UTF-8\?B\?(.+)\?=$/);
  assert.ok(encoded, `subject is an RFC 2047 encoded-word, got: ${subjectLine}`);
  assert.equal(Buffer.from(encoded[1]!, "base64").toString("utf8"), "系统告警：测试");
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), "系统告警：测试\n第二行 details");
});

test("email plugin is disabled without a host and refuses plain SMTP to a remote host", async () => {
  await withEnv({ ...EMAIL_ENV }, async () => {
    await withNotifier(emailPlugin, { from: "alerts@example.com", to: ["ops@example.com"] }, undefined, async (notifier) => {
      assert.equal(await notifier.send({ text: "ops", now: Date.now() }), "disabled");
    });
    await withNotifier(
      emailPlugin,
      { host: "smtp.example.com", port: 587, security: "none", from: "alerts@example.com", to: ["ops@example.com"] },
      undefined,
      async (notifier) => {
        assert.equal(await notifier.send({ text: "ops", now: Date.now() }), "failed");
      },
    );
  });
});

test("the plugin index in this tree passes, and an incompatible engines range fails", () => {
  const root = join(import.meta.dirname, "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
  const index = JSON.parse(readFileSync(join(root, "plugins", "index.json"), "utf8")) as unknown;
  assert.deepEqual(checkPluginIndex(index, root, pkg.version), []);

  const tmp = mkdtempSync(join(tmpdir(), "topka-plugin-index-"));
  try {
    mkdirSync(join(tmp, "bad"));
    writeFileSync(
      join(tmp, "bad", "package.json"),
      JSON.stringify({
        name: "topka-plugin-bad",
        version: "0.1.0",
        type: "module",
        engines: { topka: ">=99.0.0" },
        topka: { plugin: { entry: "src/index.ts" } },
      }),
    );
    const problems = checkPluginIndex(
      { format: 1, plugins: [{ name: "topka-plugin-bad", description: "Bad.", source: { type: "path", path: "bad" } }] },
      tmp,
      pkg.version,
    );
    assert.ok(problems.length > 0, "an engines.topka of >=99.0.0 must fail");
    assert.match(problems.join("\n"), />=99\.0\.0/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("email-notify refuses angle brackets in envelope addresses", async () => {
  const { sendSmtp } = await import("../examples/plugins/email-notify/src/index.ts");
  const okFrom = await sendSmtp({ host: "127.0.0.1", port: 2525, security: "none", from: "a@example.com> NOTIFY=NEVER", to: ["b@example.com"], text: "hi" });
  const okTo = await sendSmtp({ host: "127.0.0.1", port: 2525, security: "none", from: "a@example.com", to: ["b@example.com> ORCPT=x"], text: "hi" });
  assert.equal(okFrom, false);
  assert.equal(okTo, false);
});

test("regression (issue 10): email-notify treats empty ALERT_EMAIL_SMTP_SECURITY as unset", async () => {
  const { default: emailPlugin } = await import("../examples/plugins/email-notify/src/index.ts");
  const saved = {
    host: process.env.ALERT_EMAIL_SMTP_HOST,
    port: process.env.ALERT_EMAIL_SMTP_PORT,
    from: process.env.ALERT_EMAIL_FROM,
    to: process.env.ALERT_EMAIL_TO,
    sec: process.env.ALERT_EMAIL_SMTP_SECURITY,
  };
  process.env.ALERT_EMAIL_SMTP_HOST = "127.0.0.1";
  process.env.ALERT_EMAIL_SMTP_PORT = "1";
  process.env.ALERT_EMAIL_FROM = "a@example.com";
  process.env.ALERT_EMAIL_TO = "b@example.com";
  process.env.ALERT_EMAIL_SMTP_SECURITY = "";
  let warned = false;
  const registered: Array<{ channel: string; send: (m: { text: string; now: number }) => Promise<string> }> = [];
  try {
    emailPlugin.apply({
      logger: { info() {}, warn() { warned = true; }, error() {} },
      notify: { register(ch: unknown) { registered.push(ch as (typeof registered)[number]); } },
    } as never, {});
    assert.equal(registered.length, 1);
    const out = await registered[0]!.send({ text: "hello", now: Date.now() });
    assert.equal(out, "failed");
    assert.equal(warned, true, "failed send should log a warning");
  } finally {
    for (const [k, v] of Object.entries({
      ALERT_EMAIL_SMTP_HOST: saved.host,
      ALERT_EMAIL_SMTP_PORT: saved.port,
      ALERT_EMAIL_FROM: saved.from,
      ALERT_EMAIL_TO: saved.to,
      ALERT_EMAIL_SMTP_SECURITY: saved.sec,
    })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
