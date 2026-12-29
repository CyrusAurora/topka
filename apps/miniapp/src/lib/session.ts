// Login state for the mini-program, shared by every page (module store + hook).
//
// WeChat: wx.login gives a one-time code; the server exchanges it and either
// signs in (OpenID already bound), asks for a bind code / new account
// (needs_binding), or is disabled. The session_key never leaves the server.
// H5 has no wx.login: a pasted bearer token (stored by client-core's TokenStore
// adapters) or a same-origin cookie signs the reader in.
import { useEffect, useState } from "react";
import Taro from "@tarojs/taro";
import { ApiError, api, isWeapp, taroTokens } from "./client";

export type Session =
  | { kind: "loading" }
  | { kind: "signed_in" }
  | { kind: "needs_binding"; registrationOpen: boolean }
  | { kind: "signed_out"; enabled: boolean; registrationOpen: boolean }
  | { kind: "error"; detail: string };

let current: Session = { kind: "loading" };
const listeners = new Set<() => void>();
let booted = false;

function set(next: Session): void {
  current = next;
  for (const fn of listeners) fn();
}

export function useSession(): Session {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return current;
}

export function sessionNow(): Session {
  return current;
}

/** A page proved the reader is in (e.g. /api/me/today answered on H5 via cookie). */
export function markSignedIn(): void {
  if (current.kind !== "signed_in") set({ kind: "signed_in" });
}

export function markSignedOut(): void {
  set({ kind: "signed_out", enabled: true, registrationOpen: false });
}

/** Fresh wx.login code each attempt (codes are one-time and short-lived), then the client call. */
export async function wechatLoginWith(input: { bindCode?: string; createAccount?: boolean } = {}): Promise<Session> {
  const { code } = await Taro.login();
  if (!code) {
    set({ kind: "error", detail: "没有拿到微信登录码，请重试。" });
    return current;
  }
  const out = await api.wechatLogin({ code, bindCode: input.bindCode, createAccount: input.createAccount });
  if (out.status === "signed_in") set({ kind: "signed_in" });
  else set({ kind: "needs_binding", registrationOpen: out.registrationOpen });
  return current;
}

export async function bootstrap(): Promise<void> {
  if (booted) return;
  booted = true;
  try {
    const status = await api.wechatStatus();
    if (isWeapp) {
      const token = await taroTokens.get();
      if (token) {
        set({ kind: "signed_in" });
        return;
      }
      if (!status.enabled) {
        set({ kind: "signed_out", enabled: false, registrationOpen: status.registrationOpen });
        return;
      }
      await wechatLoginWith();
      return;
    }
    // H5: a stored token signs in; without one, probe once via same-origin cookie
    // so pages know whether the reader is signed in without firing 401s on load.
    const token = await taroTokens.get();
    if (token) {
      set({ kind: "signed_in" });
      return;
    }
    try {
      await api.me();
      set({ kind: "signed_in" });
    } catch {
      set({ kind: "signed_out", enabled: status.enabled, registrationOpen: status.registrationOpen });
    }
  } catch (e) {
    if (e instanceof ApiError) set({ kind: "error", detail: e.detail });
    else set({ kind: "error", detail: "登录暂时不可用，请稍后再试。" });
  }
}

/** H5: save a pasted token, then verify it against /api/me/today. */
export async function signInWithToken(token: string): Promise<string | null> {
  const trimmed = token.trim();
  if (!trimmed) return "把登录令牌粘贴进来。";
  await taroTokens.set(trimmed);
  try {
    await api.today();
    markSignedIn();
    return null;
  } catch (e) {
    await taroTokens.clear();
    return e instanceof ApiError ? e.detail : "这个令牌不能用，请重新粘贴一次。";
  }
}

/** Sign out: delete the bearer session server-side, clear it locally either way. */
export async function signOut(): Promise<void> {
  try {
    await api.logout();
  } catch {
    // logout() already cleared the local token in its finally; the reader is out.
  }
  try {
    const status = await api.wechatStatus();
    set({ kind: "signed_out", enabled: status.enabled, registrationOpen: status.registrationOpen });
  } catch {
    set({ kind: "signed_out", enabled: true, registrationOpen: false });
  }
}

export function errorDetail(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.detail : fallback;
}
