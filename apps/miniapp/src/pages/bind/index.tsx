// 绑定: bind this WeChat to an existing Topka account with the one-time code
// generated on the web, or create a new account when registration is open.
// On H5 there is no wx.login, so a pasted web token signs the reader in here.
import { useCallback, useState } from "react";
import { Input, Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import NavBar from "../../components/NavBar";
import { api, isWeapp } from "../../lib/client";
import { useStrings } from "../../lib/i18n";
import { goToday } from "../../lib/nav";
import { errorDetail, signInWithToken, useSession, wechatLoginWith } from "../../lib/session";

export default function BindPage() {
  const session = useSession();
  const t = useStrings();
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [enabled, setEnabled] = useState(true);

  const loadStatus = useCallback(async () => {
    try {
      const status = await api.wechatStatus();
      setRegistrationOpen(status.registrationOpen);
      setEnabled(status.enabled);
    } catch {
      // The form below still works with whatever the session already knows.
    }
  }, []);

  useDidShow(() => {
    void loadStatus();
  });

  const sessionRegistrationOpen =
    session.kind === "needs_binding" || session.kind === "signed_out" ? session.registrationOpen : false;
  const sessionEnabled = session.kind === "signed_out" ? session.enabled : enabled;
  const canRegister = registrationOpen || sessionRegistrationOpen;

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const out = await fn();
      if (typeof out === "string" && out) setMessage(out);
    } catch (e) {
      setMessage(errorDetail(e, t.chatFailed));
    } finally {
      setBusy(false);
    }
  };

  const onBind = () => {
    if (busy || !code.trim()) return;
    void run(async () => {
      const out = await wechatLoginWith({ bindCode: code.trim() });
      if (out.kind === "signed_in") goToday();
      else setMessage(out.kind === "error" ? out.detail : t.bindHint);
    });
  };

  const onCreate = () => {
    if (busy) return;
    void run(async () => {
      const out = await wechatLoginWith({ createAccount: true });
      if (out.kind === "signed_in") goToday();
      else setMessage(out.kind === "error" ? out.detail : t.bindHint);
    });
  };

  const onToken = () => {
    if (busy || !token.trim()) return;
    void run(async () => {
      const err = await signInWithToken(token);
      if (err) {
        Taro.showToast({ title: t.tokenBadToast, icon: "none" });
        return err;
      }
      goToday();
    });
  };

  return (
    <View className="m-page">
      <NavBar mode="back" />
      <View className="bind-wrap">
        <Text className="bind-h1">{t.bindPageTitle}</Text>
        <Text className="bind-sub">{t.bindPageSub}</Text>

        {isWeapp && !sessionEnabled ? <Text className="bind-msg">{t.wechatDisabled}</Text> : null}
        {message ? <Text className="bind-msg">{message}</Text> : null}

        {isWeapp ? (
          <>
            <Input
              className="field code"
              value={code}
              placeholder={t.bindCodeShortPlaceholder}
              maxlength={12}
              confirmType="done"
              onInput={(e) => setCode(e.detail.value)}
              onConfirm={onBind}
            />
            <View className={`btn dark bind-action${busy ? " off" : ""}`} onClick={onBind}>
              <Text>{busy ? t.bindingBusy : t.bindButton}</Text>
            </View>
            {canRegister ? (
              <View className={`btn ghost bind-action${busy ? " off" : ""}`} onClick={onCreate}>
                <Text>{t.createAccount}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Input
              className="field"
              value={token}
              placeholder={t.tokenPlaceholder}
              onInput={(e) => setToken(e.detail.value)}
              onConfirm={onToken}
            />
            <View className={`btn dark bind-action${busy ? " off" : ""}`} onClick={onToken}>
              <Text>{busy ? t.bindingBusy : t.tokenSubmit}</Text>
            </View>
          </>
        )}
      </View>
    </View>
  );
}
