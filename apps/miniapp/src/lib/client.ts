// Taro glue for @topka/client-core: Taro.request adapter + storage token.
//
// Base URL comes from the build-time TOPKA_API_BASE define (config/index.ts):
// empty means same origin (H5 dev/demo), the mini-program build bakes in the
// site's HTTPS origin. The token lives in Taro storage on weapp and in
// localStorage on H5 — pasted by hand there, since H5 has no wx.login. H5 also
// sends credentials, so a same-origin session cookie (when present) works too.
import Taro from "@tarojs/taro";
import { createClient, type HttpAdapter, type TokenStore } from "@topka/client-core";

export const TOKEN_KEY = "topka_token";

export const isWeapp = Taro.getEnv() === Taro.ENV_TYPE.WEAPP;

const baseUrl: string =
  typeof TOPKA_API_BASE === "string" ? TOPKA_API_BASE : "";

function readStoredToken(): string | null {
  try {
    if (Taro.getEnv() === Taro.ENV_TYPE.WEB) {
      return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
    }
  } catch {
    // storage unavailable (privacy mode): fall through to Taro storage
  }
  const v = Taro.getStorageSync<string>(TOKEN_KEY);
  return typeof v === "string" && v ? v : null;
}

export const taroTokens: TokenStore = {
  get: () => readStoredToken(),
  set: (token) => {
    if (Taro.getEnv() === Taro.ENV_TYPE.WEB) {
      try {
        globalThis.localStorage?.setItem(TOKEN_KEY, token);
        return;
      } catch {
        // fall through to Taro storage
      }
    }
    Taro.setStorageSync(TOKEN_KEY, token);
  },
  clear: () => {
    try {
      globalThis.localStorage?.removeItem(TOKEN_KEY);
    } catch {
      // ignore: Taro storage clear below is the fallback
    }
    Taro.removeStorageSync(TOKEN_KEY);
  },
};

export const taroHttp: HttpAdapter = {
  async request(req) {
    const res = await Taro.request({
      url: req.url,
      method: req.method as "GET" | "POST",
      header: req.headers,
      data: req.body,
      // H5: let a same-origin session cookie ride along when there is no token.
      ...(Taro.getEnv() === Taro.ENV_TYPE.WEB ? ({ withCredentials: true } as object) : {}),
    });
    return { status: res.statusCode, data: res.data };
  },
};

export const api = createClient({ baseUrl, http: taroHttp, tokens: taroTokens });

export { ApiError } from "@topka/client-core";
