// Inline sign-in for pages that need a reader: editorial lead, then WeChat
// login / bind-code / create-account on weapp, or a pasted web token on H5.
// The bind code itself is generated on the web (我的 → 绑定微信); here the
// reader pastes it, or creates a new account when registration is open.
import { useState } from "react";
import { Input, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { isWeapp } from "../lib/client";
import { useStrings } from "../lib/i18n";
import { errorDetail, signInWithToken, useSession, wechatLoginWith } from "../lib/session";

export default function LoginPanel() {
  const session = useSession();
  const t = useStrings();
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
      setNote(errorDetail(e, t.chatFailed));
    } finally {
      setBusy(false);
    }
  };

  if (session.kind === "loading") {
    return (
      <View className="m-empty">
        <Text className="e-t">{t.loadingToday}</Text>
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
      <Text className="login-lead">{t.signedOutLead}</Text>
      {session.kind === "error" ? <Text className="note">{session.detail}</Text> : null}
      {note ? <Text className="note">{note}</Text> : null}

      {isWeapp && !enabled ? <Text className="hint">{t.wechatDisabled}</Text> : null}

      {isWeapp && enabled ? (
        <View className="login-actions">
          {!needsBinding ? (
            <View
              className={`btn dark btn-block${busy ? " off" : ""}`}
              onClick={() =>
                void run(async () => {
                  await wechatLoginWith();
                })
              }
            >
              <Text>{t.wechatLogin}</Text>
            </View>
          ) : (
            <>
              <Text className="hint" style={{ textAlign: "left", marginTop: 24 }}>
                {t.bindHint}
              </Text>
              <Input
                className="field code"
                value={bindCode}
                placeholder={t.bindCodePlaceholder}
                maxlength={12}
                onInput={(e) => setBindCode(e.detail.value)}
              />
              <View
                className={`btn dark btn-block${busy || !bindCode.trim() ? " off" : ""}`}
                onClick={() => {
                  if (busy || !bindCode.trim()) return;
                  void run(async () => {
                    await wechatLoginWith({ bindCode: bindCode.trim() });
                  });
                }}
              >
                <Text>{t.bindSubmit}</Text>
              </View>
              {registrationOpen ? (
                <View
                  className={`btn ghost btn-block${busy ? " off" : ""}`}
                  onClick={() =>
                    void run(async () => {
                      await wechatLoginWith({ createAccount: true });
                    })
                  }
                >
                  <Text>{t.createAccount}</Text>
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {!isWeapp ? (
        <View className="login-actions">
          <Text className="hint" style={{ textAlign: "left", marginTop: 24 }}>
            {t.tokenHint}
          </Text>
          <Input
            className="field"
            value={token}
            placeholder={t.tokenPlaceholder}
            onInput={(e) => setToken(e.detail.value)}
            onConfirm={() => {
              if (busy || !token.trim()) return;
              void run(async () => {
                const err = await signInWithToken(token);
                if (err) {
                  setNote(err);
                  Taro.showToast({ title: t.tokenBadToast, icon: "none" });
                }
              });
            }}
          />
          <View
            className={`btn dark btn-block${busy || !token.trim() ? " off" : ""}`}
            onClick={() => {
              if (busy || !token.trim()) return;
              void run(async () => {
                const err = await signInWithToken(token);
                if (err) {
                  setNote(err);
                  Taro.showToast({ title: t.tokenBadToast, icon: "none" });
                }
              });
            }}
          >
            <Text>{t.tokenSubmit}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
