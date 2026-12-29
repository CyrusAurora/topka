// 我的: login state, WeChat binding status, pending morning reminders, sign out.
// The bind code itself is generated on the web when the reader is signed in there
// with email — here we only show status, plus a fresh code when signed in here
// but not yet bound (H5 token sign-in).
import { useCallback, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import LoginPanel from "../../components/LoginPanel";
import { api, isWeapp } from "../../lib/client";
import { errorDetail, signOut, useSession } from "../../lib/session";

export default function MePage() {
  const session = useSession();
  const [bound, setBound] = useState<boolean | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [codeInfo, setCodeInfo] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (session.kind !== "signed_in") return;
    try {
      const reminders = await api.reminders();
      setBound(reminders.bound);
      setPending(reminders.pending);
      setNote(null);
    } catch (e) {
      setNote(errorDetail(e, "状态暂时刷新不了。"));
    }
  }, [session.kind]);

  useDidShow(() => {
    void load();
  });

  if (session.kind !== "signed_in") {
    return (
      <View className="page">
        <View className="masthead">
          <Text className="page-title">我的</Text>
        </View>
        <LoginPanel />
      </View>
    );
  }

  const onBindCode = async () => {
    setBusy(true);
    setNote(null);
    try {
      const out = await api.bindCode();
      setCodeInfo({ code: out.code, expiresAt: out.expiresAt });
      setBound(out.bound);
    } catch (e) {
      setNote(errorDetail(e, "绑定码暂时生成不了。"));
    } finally {
      setBusy(false);
    }
  };

  const onSignOut = async () => {
    setBusy(true);
    try {
      await signOut();
      setCodeInfo(null);
      Taro.showToast({ title: "已退出登录", icon: "success" });
    } finally {
      setBusy(false);
    }
  };

  const expiresLabel = codeInfo
    ? (() => {
        const d = new Date(codeInfo.expiresAt);
        return Number.isNaN(d.getTime()) ? "" : `有效期到 ${d.toLocaleString()}`;
      })()
    : "";

  return (
    <View className="page">
      <View className="masthead">
        <Text className="page-title">我的</Text>
      </View>

      <View className="me-row">
        <Text className="me-label">登录状态</Text>
        <Text className="me-value">已登录{isWeapp ? "（微信）" : ""}</Text>
      </View>
      <View className="me-row">
        <Text className="me-label">微信绑定</Text>
        <Text className="me-value">{bound === null ? "…" : bound ? "已绑定" : "未绑定"}</Text>
      </View>
      <View className="me-row">
        <Text className="me-label">待发送的明早提醒</Text>
        <Text className="me-value">{pending === null ? "…" : `${pending} 次`}</Text>
      </View>

      {note ? <Text className="note">{note}</Text> : null}

      {bound === false ? (
        <View style={{ marginTop: 24 }}>
          <Text className="hint">把下面这串绑定码粘到微信里登录时输入，就能绑到这个账号（10 分钟内有效）。</Text>
          {codeInfo ? (
            <>
              <Text className="bind-code">{codeInfo.code}</Text>
              <Text className="hint">{expiresLabel}</Text>
            </>
          ) : null}
          <Button className="btn-ghost" loading={busy} disabled={busy} onClick={() => void onBindCode()}>
            生成绑定码
          </Button>
        </View>
      ) : null}

      <Button className="btn-primary" loading={busy} disabled={busy} onClick={() => void onSignOut()}>
        退出登录
      </Button>
      <Text className="hint" style={{ marginTop: 20 }}>
        每天早上 8:00 更新。退出只退出这台设备上的登录。
      </Text>
    </View>
  );
}
