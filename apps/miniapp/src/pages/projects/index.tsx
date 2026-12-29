// 项目: the reader's tracked projects, managed in plain words over chat.
// Say what to follow (or change / delete); the assistant answers with a proposal
// card, and nothing changes until the reader taps 确认. 取消 closes the card.
import { useCallback, useState } from "react";
import { Button, Input, Text, View } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import type { ChatMessage, Project, ProposalCard } from "@topka/client-core";
import LoginPanel from "../../components/LoginPanel";
import { api } from "../../lib/client";
import { errorDetail, useSession } from "../../lib/session";

interface UiMessage extends ChatMessage {
  pending?: boolean;
}

function cardTitle(card: ProposalCard): string {
  if (card.kind === "create") return "新建项目";
  if (card.kind === "update") return `修改「${card.before?.target ?? card.payload?.target ?? ""}」`;
  return `删除「${card.before?.target ?? ""}」`;
}

function sourcesText(card: ProposalCard): string {
  const all = [...(card.sources?.collecting ?? []), ...(card.sources?.pending ?? [])];
  if (!all.length) return "还没有信源";
  const names = all.slice(0, 3).map((s) => s.name).join("、");
  return `${all.length} 个来源${names ? `：${names}${all.length > 3 ? " 等" : ""}` : ""}`;
}

function ProposalCardView({
  card,
  onDecide,
  busyId,
}: {
  card: ProposalCard;
  onDecide: (id: string, act: "confirm" | "cancel") => void;
  busyId: string | null;
}) {
  const open = card.status === "proposed";
  const busy = busyId === card.id;
  const confirmLabel = card.kind === "create" ? "确认创建" : card.kind === "update" ? "确认修改" : "确认删除";
  return (
    <View className={`proposal-card${card.kind === "delete" ? " danger" : ""}`}>
      <Text className="proposal-title">{cardTitle(card)}</Text>
      {card.kind !== "delete" && card.payload ? (
        <>
          <Text className="proposal-row">跟踪：{card.payload.target || "—"}</Text>
          <Text className="proposal-row">目标：{card.payload.purpose || "—"}</Text>
          {card.payload.focus ? <Text className="proposal-row">重点：{card.payload.focus}</Text> : null}
          {card.payload.exclusions ? <Text className="proposal-row">排除：{card.payload.exclusions}</Text> : null}
          <Text className="proposal-row">{sourcesText(card)}</Text>
          {card.payload.intake?.question ? (
            <Text className="proposal-row">要解决的问题：{card.payload.intake.question}</Text>
          ) : null}
        </>
      ) : (
        <>
          <Text className="proposal-row">目标：{card.before?.purpose || "—"}</Text>
          <Text className="proposal-row">{card.before ? `${card.before.sources} 个来源` : ""}</Text>
        </>
      )}
      {card.warning ? <Text className="proposal-warn">{card.warning}</Text> : null}
      {open ? (
        <View className="proposal-actions">
          <Button className="btn-ghost" loading={busy} disabled={busy} onClick={() => onDecide(card.id, "cancel")}>
            {card.kind === "delete" ? "取消" : "再改改"}
          </Button>
          <Button
            className={card.kind === "delete" ? "btn-danger" : "btn-primary"}
            loading={busy}
            disabled={busy}
            onClick={() => onDecide(card.id, "confirm")}
          >
            {confirmLabel}
          </Button>
        </View>
      ) : (
        <Text className="proposal-closed">
          {card.status === "applied" ? "已生效" : card.status === "cancelled" ? "已取消，没有改动。" : "这张卡片已失效，请重新说一次。"}
        </Text>
      )}
    </View>
  );
}

export default function ProjectsPage() {
  const session = useSession();
  const [projects, setProjects] = useState<Project[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [busyCard, setBusyCard] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [proj, chat] = await Promise.all([api.projects(), api.chat()]);
      setProjects(proj.projects ?? []);
      setMessages(chat.messages ?? []);
      setLoaded(true);
    } catch (e) {
      setNote(errorDetail(e, "项目暂时打不开，请稍后再试。"));
    }
  }, []);

  useDidShow(() => {
    void load();
  });

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput("");
    setNote(null);
    setSending(true);
    const clientId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setMessages((cur) => [...cur, { role: "user", text, clientId, createdAt: Date.now(), pending: true }]);
    try {
      const out = await api.sendChat(text, clientId);
      setMessages((cur) => [
        ...cur.map((m) => (m.clientId === clientId && m.pending ? { ...m, pending: false } : m)),
        {
          role: "assistant",
          text: out.reply ?? "",
          createdAt: Date.now() + 1,
          turnStatus: out.status,
          replyTo: clientId,
          card: out.card ?? null,
          ...(out.kind ? { kind: out.kind } : {}),
          ...(out.chips ? { chips: out.chips } : {}),
          ...(out.intake ? { intake: out.intake } : {}),
        },
      ]);
    } catch (e) {
      setMessages((cur) => cur.map((m) => (m.clientId === clientId ? { ...m, pending: false } : m)));
      setNote(errorDetail(e, "这次没能答复，请稍后再试。"));
    } finally {
      setSending(false);
    }
  };

  const decide = async (id: string, act: "confirm" | "cancel") => {
    setBusyCard(id);
    try {
      const out = act === "confirm" ? await api.confirmProposal(id) : await api.cancelProposal(id);
      setMessages((cur) => [
        ...cur.map((m) =>
          m.card?.id === id ? { ...m, card: m.card ? { ...m.card, status: out.ok ? "applied" : (out.state ?? "closed") } : null } : m,
        ),
        { role: "assistant", text: out.message ?? "", createdAt: Date.now() + 2 },
      ]);
      if (out.ok && act === "confirm") void load();
    } catch (e) {
      setNote(errorDetail(e, "这张卡片没处理成，再试一次。"));
    } finally {
      setBusyCard(null);
    }
  };

  if (session.kind !== "signed_in") {
    return (
      <View className="page">
        <View className="masthead">
          <Text className="page-title">项目</Text>
        </View>
        <LoginPanel />
      </View>
    );
  }

  return (
    <View className="page">
      <View className="masthead">
        <Text className="page-title">项目</Text>
        <Text className="masthead-sub">{projects.length ? `${projects.length} 个项目` : ""}</Text>
      </View>

      <View className="proj-list">
        {loaded && !projects.length ? (
          <Text className="hint">还没有项目。在下面说一句想跟踪的方向，就会先给你一张卡片确认。</Text>
        ) : null}
        {projects.map((p) => (
          <View key={p.id} className="proj-card">
            <Text className="proj-target">{p.target}</Text>
            {p.purpose ? <Text className="proj-purpose">{p.purpose}</Text> : null}
            <Text className="proj-status">{p.status === "active" ? "正在跟踪" : p.status}</Text>
          </View>
        ))}
      </View>

      <View className="chat-thread">
        {!messages.length && loaded ? (
          <Text className="hint">想跟踪什么、改什么、删什么，直接说一句就行。确认前不会改动任何项目。</Text>
        ) : null}
        {messages.map((m, i) => (
          <View key={`${m.clientId ?? "m"}-${i}`} className={m.role === "user" ? "chat-user" : "chat-assistant"}>
            <Text>{m.text || (m.role === "assistant" && !m.card ? "…" : "")}</Text>
            {m.intake?.question ? <Text className="proposal-row">问题：{m.intake.question}</Text> : null}
            {m.role === "assistant" && m.chips?.length ? (
              <View className="chat-chips">
                {m.chips.map((chip) => (
                  <Button key={chip} className="chip" disabled={sending} onClick={() => void send(chip)}>
                    {chip}
                  </Button>
                ))}
              </View>
            ) : null}
            {m.card ? <ProposalCardView card={m.card} onDecide={(id, act) => void decide(id, act)} busyId={busyCard} /> : null}
          </View>
        ))}
        {sending ? <Text className="hint">正在想……</Text> : null}
        {note ? <Text className="note">{note}</Text> : null}
      </View>

      <View className="chat-input-row">
        <Input
          className="chat-input"
          value={input}
          placeholder="说一句想跟踪的方向…"
          onInput={(e) => setInput(e.detail.value)}
          onConfirm={() => void send()}
        />
        <Button className="btn-send" disabled={sending || !input.trim()} onClick={() => void send()}>
          {sending ? "…" : "发送"}
        </Button>
      </View>
      <Text className="hint" style={{ marginTop: 16 }}>
        确认前不会改动任何项目；点「确认」才会生效。
      </Text>
    </View>
  );
}
