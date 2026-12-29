// Email alert channel plugin: sends operations alerts (including the daily system report) by SMTP.
// Load it with:
//   TOPKA_PLUGINS=examples/plugins/email-notify
// Set ALERT_EMAIL_SMTP_* , ALERT_EMAIL_FROM and ALERT_EMAIL_TO in the worker's environment. See README.md.
import { createHash } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { definePlugin, z } from "@topka/plugin-sdk";

const HOUR_MS = 3600_000;
const DEDUPE_MS = 30 * 60_000;

export type SmtpSecurity = "tls" | "starttls" | "none";

export interface SmtpOptions {
  host: string;
  port: number;
  security?: SmtpSecurity;
  username?: string;
  password?: string;
  from: string;
  to: string[];
  /** A complete RFC 5322 message. When omitted, one is built from `text` (and optional `subject`/`date`). */
  message?: string;
  text?: string;
  subject?: string;
  date?: Date | number;
  timeoutMs?: number;
}

const hasCrlf = (value: string): boolean => /[\r\n\0]/.test(value);
const hasUnsafeAddr = (value: string): boolean => /[\r\n\0<>]/.test(value);
const isLocalHost = (host: string): boolean => host.toLowerCase() === "localhost" || host === "127.0.0.1" || host === "::1";

/** RFC 2047 encoded-word for a subject that is not plain ASCII; ASCII goes out as is. */
function encodeSubject(subject: string): string {
  return /[^\x00-\x7F]/.test(subject) ? "=?UTF-8?B?" + Buffer.from(subject, "utf8").toString("base64") + "?=" : subject;
}

/** Builds the RFC 5322 message (base64 body, CRLF endings), or null when a header would be injected. */
function buildMessage(from: string, to: string[], text: string, now: number, subjectOverride?: string): string | null {
  if (hasUnsafeAddr(from) || to.some(hasUnsafeAddr)) return null;
  const firstLine = text.split(/\r\n|\n|\r/)[0] ?? "";
  const rawSubject = Array.from(subjectOverride ?? firstLine).slice(0, 120).join("");
  if (hasCrlf(rawSubject)) return null;
  const subject = rawSubject ? encodeSubject(rawSubject) : "";
  const encodedBody = Buffer.from(text, "utf8").toString("base64");
  const bodyLines = encodedBody.match(/.{1,76}/g) ?? [""];
  const headers = [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    subject ? `Subject: ${subject}` : "Subject:",
    `Date: ${new Date(now).toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
  ];
  return headers.join("\r\n") + "\r\n\r\n" + bodyLines.join("\r\n");
}

/** Lines starting with "." gain an extra ".", so the body can never end the DATA block early. */
function dotStuff(message: string): string {
  return message
    .split(/\r\n|\n|\r/)
    .map((line) => (line.startsWith(".") ? "." + line : line))
    .join("\r\n");
}

interface Reply {
  code: number;
  lines: string[];
}

/** One SMTP connection, line by line: replies may span lines ("250-…" continues, "250 " ends). */
class SmtpConnection {
  socket: net.Socket | null = null;
  buffer = "";
  waiters: Array<{ resolve: (line: string) => void; reject: (error: Error) => void }> = [];
  failure: Error | null = null;

  onData = (chunk: Buffer): void => {
    this.buffer += chunk.toString("utf8");
    this.pump();
  };
  onError = (error: Error): void => this.fail(error);
  onClose = (): void => this.fail(new Error("SMTP connection closed"));

  attach(socket: net.Socket): void {
    this.socket = socket;
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.once("close", this.onClose);
    socket.resume();
  }

  detach(): void {
    if (!this.socket) return;
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("close", this.onClose);
  }

  fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }

  pump(): void {
    while (this.waiters.length) {
      const at = this.buffer.indexOf("\n");
      if (at < 0) break;
      const line = this.buffer.slice(0, at).replace(/\r$/, "");
      this.buffer = this.buffer.slice(at + 1);
      this.waiters.shift()!.resolve(line);
    }
  }

  readLine(): Promise<string> {
    const at = this.buffer.indexOf("\n");
    if (at >= 0) {
      const line = this.buffer.slice(0, at).replace(/\r$/, "");
      this.buffer = this.buffer.slice(at + 1);
      return Promise.resolve(line);
    }
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<string>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.pump();
    });
  }

  async readReply(): Promise<Reply> {
    const lines: string[] = [];
    let code = 0;
    for (;;) {
      const line = await this.readLine();
      lines.push(line);
      const match = line.match(/^(\d{3})([ -]?)/);
      if (!match) continue;
      code = Number(match[1]);
      if (match[2] !== "-") break;
    }
    return { code, lines };
  }

  write(data: string): Promise<void> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("SMTP socket is not connected"));
    return new Promise<void>((resolve, reject) => {
      socket.write(data, "utf8", (error) => (error ? reject(error) : resolve()));
    });
  }

  async command(command: string): Promise<Reply> {
    await this.write(command);
    return this.readReply();
  }

  destroy(error?: Error): void {
    try {
      this.socket?.destroy(error);
    } catch {
      // already gone
    }
  }
}

function expectReply(reply: Reply, codes: number[]): void {
  if (!codes.includes(reply.code)) throw new Error(`unexpected SMTP reply ${reply.code}: ${reply.lines.join(" ")}`);
}

function waitForEvent(socket: net.Socket, event: "connect" | "secureConnect"): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onOk = (): void => {
      socket.off("error", onError);
      resolve();
    };
    const onError = (error: Error): void => {
      socket.off(event, onOk);
      reject(error);
    };
    socket.once(event, onOk);
    socket.once("error", onError);
  });
}

/**
 * Sends one already-built RFC 5322 message over SMTP and resolves true when the server accepted it;
 * false on any failure (including plain "none" to a non-local host, which is refused before dialling:
 * credentials and mail must never cross the network unencrypted). A second string argument, when
 * given, replaces options.message.
 */
export async function sendSmtp(options: SmtpOptions, rawMessage?: string): Promise<boolean> {
  const host = options.host;
  const port = options.port;
  const security: SmtpSecurity = options.security ?? "starttls";
  const username = options.username;
  const password = options.password ?? "";
  const from = options.from;
  const to = options.to ?? [];
  const timeoutMs = options.timeoutMs ?? 20_000;
  const message =
    rawMessage ??
    options.message ??
    (options.text !== undefined
      ? buildMessage(from, to, options.text, options.date instanceof Date ? options.date.getTime() : (options.date ?? Date.now()), options.subject)
      : null);

  if (!host || !from || !to.length || !message) return false;
  if (security !== "tls" && security !== "starttls" && security !== "none") return false;
  if (security === "none" && !isLocalHost(host)) return false;
  if (hasUnsafeAddr(from) || to.some(hasUnsafeAddr)) return false;

  const conn = new SmtpConnection();
  const servername = net.isIP(host) ? undefined : host;
  const timer = setTimeout(() => conn.destroy(new Error("SMTP timeout")), timeoutMs);
  try {
    let socket: net.Socket;
    if (security === "tls") {
      socket = tls.connect({ host, port, servername });
      conn.attach(socket);
      await waitForEvent(socket, "secureConnect");
    } else {
      socket = net.connect({ host, port });
      conn.attach(socket);
      await waitForEvent(socket, "connect");
    }
    expectReply(await conn.readReply(), [220]);
    expectReply(await conn.command("EHLO localhost\r\n"), [250]);

    if (security === "starttls") {
      expectReply(await conn.command("STARTTLS\r\n"), [220]);
      const plain = socket;
      conn.detach();
      socket = tls.connect({ socket: plain, servername });
      conn.attach(socket);
      await waitForEvent(socket, "secureConnect");
      expectReply(await conn.command("EHLO localhost\r\n"), [250]);
    }

    if (username) {
      expectReply(await conn.command("AUTH LOGIN\r\n"), [334]);
      expectReply(await conn.command(Buffer.from(username, "utf8").toString("base64") + "\r\n"), [334]);
      expectReply(await conn.command(Buffer.from(password, "utf8").toString("base64") + "\r\n"), [235]);
    }

    expectReply(await conn.command(`MAIL FROM:<${from}>\r\n`), [250]);
    for (const recipient of to) {
      expectReply(await conn.command(`RCPT TO:<${recipient}>\r\n`), [250, 251]);
    }
    expectReply(await conn.command("DATA\r\n"), [354]);
    await conn.write(dotStuff(message) + "\r\n.\r\n");
    expectReply(await conn.readReply(), [250]);

    try {
      await conn.command("QUIT\r\n");
    } catch {
      // the message was accepted; a failed goodbye does not unsend it
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    conn.destroy();
  }
}

export default definePlugin({
  name: "topka-plugin-email-notify",
  inject: ["notify"],
  config: z.object({
    from: z.string().optional(),
    to: z.array(z.string()).optional(),
    host: z.string().optional(),
    port: z.number().int().positive().optional(),
    security: z.enum(["tls", "starttls", "none"]).optional(),
  }).strict().default({}),
  apply(ctx, config) {
    const sends: Array<{ at: number; hash: string }> = [];
    ctx.notify.register({
      channel: "email",
      async send({ text, now }) {
        const cfg = config ?? {};
        const host = cfg.host ?? process.env.ALERT_EMAIL_SMTP_HOST;
        const envSecurity = (process.env.ALERT_EMAIL_SMTP_SECURITY?.trim() || undefined) as SmtpSecurity | undefined;
        const security: SmtpSecurity = cfg.security ?? envSecurity ?? ((cfg.port ?? Number(process.env.ALERT_EMAIL_SMTP_PORT)) === 465 ? "tls" : "starttls");
        const port = cfg.port ?? (Number(process.env.ALERT_EMAIL_SMTP_PORT) || (security === "tls" ? 465 : 587));
        const username = process.env.ALERT_EMAIL_SMTP_USER || undefined;
        const password = process.env.ALERT_EMAIL_SMTP_PASSWORD ?? "";
        const from = cfg.from ?? process.env.ALERT_EMAIL_FROM;
        const to = cfg.to ?? (process.env.ALERT_EMAIL_TO ?? "").split(",").map((part) => part.trim()).filter(Boolean);
        if (!host || !from || !to.length) return "disabled";

        const maxPerHour = Number(process.env.ALERT_EMAIL_MAX_PER_HOUR) > 0 ? Number(process.env.ALERT_EMAIL_MAX_PER_HOUR) : 20;
        for (let i = sends.length - 1; i >= 0; i--) {
          if (now - sends[i]!.at >= HOUR_MS) sends.splice(i, 1);
        }
        const hash = createHash("sha256").update(text).digest("hex");
        if (sends.some((s) => s.hash === hash && now - s.at < DEDUPE_MS)) return "deduped";
        if (sends.length >= maxPerHour) return "limited";

        const message = buildMessage(from, to, text, now);
        if (!message) {
          ctx.logger.warn("email-notify: refused message with invalid header or address");
          return "failed";
        }
        try {
          const ok = await sendSmtp({ host, port, security, username, password, from, to, message });
          if (!ok) {
            ctx.logger.warn("email-notify: SMTP delivery failed", { host, port, security });
            return "failed";
          }
          sends.push({ at: now, hash });
          return "sent";
        } catch (error) {
          ctx.logger.warn("email-notify: SMTP error", { host, port, security, error: error instanceof Error ? error.message : String(error) });
          return "failed";
        }
      },
    });
  },
});
