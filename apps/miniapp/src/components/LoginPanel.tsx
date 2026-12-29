// Sign-in panel for pages that need a reader: WeChat login + bind code on
// weapp, a pasted token (or the same-origin cookie) on H5. The bind code itself
// is generated on the web (我的 → 绑定微信); here the reader pastes it, or
// creates a new account when registration is open.
import { useState } from "react";
import { Button, Input, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { isWeapp } from "../lib/client";
import { errorDetail, signInWithToken, useSession, wechatLoginWith } from "../lib/session";

export default function LoginPanel() {
  const session = useSession();
  const [bindCode, setBindCode] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setNote(errorDetail(e, "登录暂时不可用，请稍后再试。"));
    } finally {
      setBusy(false);
    }
  };

  if (session.kind === "loading") {
    return (
      <View className="empty">
        <Text className="empty-title">正在翻今天的这一期……</Text>
      </View>
    );
  }
  if (session.kind === "signed_in") return null;

  const needsBinding = session.kind === "needs_binding";
  const registrationOpen =
    session.kind === "needs_binding" || session.kind === "signed_out" ? session.registrationOpen : false;
  const enabled = session.kind === "signed_out" ? session.enabled : true;

  return (
    <View className="login-panel">
      <Text className="empty-title">每天 08:00，从你关心的方向里挑出最值得知道的 3 件事。</Text>
      {session.kind === "error" ? <Text className="note">{session.detail}</Text> : null}
      {note ? <Text className="note">{note}</Text> : null}

      {isWeapp && !enabled ? (
        <Text className="hint">这个实例没有开启微信小程序登录。请在网页上登录使用。</Text>
      ) : null}

      {isWeapp && enabled ? (
        <View className="login-actions">
          <Button
            className="btn-primary"
            loading={busy}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await wechatLoginWith();
              })
            }
          >
            微信登录
          </Button>
          {needsBinding ? (
            <>
              <Text className="hint">
                这个微信还没有绑定账号。用网页版生成的绑定码绑到已有账号，或新建一个账号。
              </Text>
              <Input
                className="field"
                value={bindCode}
                placeholder="输入绑定码，如 ABCD-EFGH"
                onInput={(e) => setBindCode(e.detail.value)}
              />
              <Button
                className="btn-primary"
                loading={busy}
                disabled={busy || !bindCode.trim()}
                onClick={() =>
                  void run(async () => {
                    await wechatLoginWith({ bindCode: bindCode.trim() });
                  })
                }
              >
                绑定已有账号
              </Button>
              {registrationOpen ? (
                <Button
                  className="btn-ghost"
                  loading={busy}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await wechatLoginWith({ createAccount: true });
                    })
                  }
                >
                  创建新账号
                </Button>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}

      {!isWeapp ? (
        <View className="login-actions">
          <Text className="hint">
            网页版没有微信登录：把网页版的登录令牌粘贴到这里（同域打开时，网页登录的 cookie 也能直接用）。
          </Text>
          <Input
            className="field"
            value={token}
            placeholder="登录令牌"
            onInput={(e) => setToken(e.detail.value)}
          />
          <Button
            className="btn-primary"
            loading={busy}
            disabled={busy || !token.trim()}
            onClick={() =>
              void run(async () => {
                const err = await signInWithToken(token);
                if (err) {
                  setNote(err);
                  Taro.showToast({ title: "令牌不能用", icon: "none" });
                }
              })
            }
          >
            用令牌登录
          </Button>
        </View>
      ) : null}
    </View>
  );
}
