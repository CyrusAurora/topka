// 对话: say what to follow (or change / delete) in plain words. The assistant
// answers with plain text, an intake summary, optional choice chips and a
// proposal card — nothing changes until the reader taps 确认. The 我的项目 pill
// opens a bottom sheet of tracked projects: tap one to edit it via the input,
// or 删除 to get a delete card in the thread.
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { Input, ScrollView, Text, View } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import type { ChatMessage, Project, ProposalCard } from "@topka/client-core";
import LoginPanel from "../../components/LoginPanel";
import NavBar, { navMetrics } from "../../components/NavBar";
import { api } from "../../lib/client";
import { monthDayLabel, useLocale, useStrings, type Strings } from "../../lib/i18n";
import { goToday } from "../../lib/nav";
import { errorDetail, markSignedIn, signOut, useSession, sessionNow } from "../../lib/session";

interface UiMessage extends ChatMessage {
  pending?: boolean;
}

function stop(e: unknown): void {
  (e as { stopPropagation?: () => void })?.stopPropagation?.();
}

function scrollToBottom(): void {
  setTimeout(() => {
    void Taro.pageScrollTo({ scrollTop: 999999, duration: 300 }).catch(() => undefined);
  }, 60);
}

/** "a、b, c;d；e" → ["a", "b", "c", "d", "e"] (the sheet's 关注/排除 pills). */
function splitTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[、,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function joinList(values: string[] | undefined, t: Strings): string {
  return (values ?? []).filter(Boolean).join(t.listJoin);
}

function sourcesText(card: ProposalCard, t: Strings, locale: string): string {
  const all = [...(card.sources?.collecting ?? []), ...(card.sources?.pending ?? [])];
  if (!all.length) return t.sourcesNone;
  const names = all.slice(0, 3).map((s) => s.name).join(locale === "en" ? ", " : "、");
  return t.sourcesText(all.length, names, all.length > 3);
}

function cardTitle(card: ProposalCard, t: Strings): string {
  if (card.kind === "create") return t.cardCreateTitle;
  if (card.kind === "update") return t.cardUpdateTitle;
  return t.cardDeleteTitle;
}

function closedText(card: ProposalCard, t: Strings): string {
  if (card.status === "applied") return t.closedApplied;
  if (card.status === "cancelled") return t.closedCancelled;
  if (card.status === "expired") return t.closedExpired;
  return t.closedOther;
}

function KvRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <>
      <Text className="k">{label}</Text>
      <Text className="v">{value}</Text>
    </>
  );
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
  const t = useStrings();
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const open = card.status === "proposed";
  const busy = busyId === card.id;
  const confirmLabel =
    card.kind === "create" ? t.confirmCreate : card.kind === "update" ? t.confirmUpdate : t.confirmDelete;
  const intake = card.payload?.intake;
  const trackWhat = [card.payload?.target ?? "", card.payload?.focus ?? ""].filter(Boolean).join("：");
  const variables = intake?.variables?.length ? joinList(intake.variables, t) : card.payload?.focus ?? "";
  const beforeCreated = (card.before as { createdAt?: string } | null)?.createdAt;

  return (
    <View className={`card-box conf${card.kind === "delete" ? " danger" : ""}${open ? "" : " dim"}`}>
      <Text className="ct">{cardTitle(card, t)}</Text>
      {card.kind !== "delete" && card.payload ? (
        intake ? (
          <>
            <View className="kv">
              <KvRow label={t.kProblem} value={intake.question || intake.problem || ""} />
              <KvRow label={t.kTrack} value={trackWhat} />
              <KvRow label={t.kVariables} value={variables} />
            </View>
            <Text className="more" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t.collapse : t.expandAll}
            </Text>
            {expanded ? (
              <View className="kv">
                <KvRow label={t.kJudgement} value={intake.judgement ?? ""} />
                <KvRow label={t.kReasons} value={joinList(intake.reasons, t)} />
                <KvRow label={t.kNext} value={intake.next ?? ""} />
                <KvRow label={t.kFacts} value={joinList(intake.facts, t)} />
                <KvRow label={t.kAssumptions} value={joinList(intake.assumptions, t)} />
                <KvRow label={t.kExclude} value={card.payload.exclusions ?? ""} />
                <KvRow label={t.kSources} value={sourcesText(card, t, locale)} />
              </View>
            ) : null}
          </>
        ) : (
          <View className="kv">
            <KvRow label={t.kObject} value={card.payload.target || ""} />
            <KvRow label={t.kTarget} value={card.payload.purpose || ""} />
            <KvRow label={t.kFocus} value={card.payload.focus || ""} />
            <KvRow label={t.kExclude} value={card.payload.exclusions || ""} />
            <KvRow label={t.kSources} value={sourcesText(card, t, locale)} />
          </View>
        )
      ) : (
        <>
          <View className="kv">
            <KvRow label={t.kTarget} value={card.before?.purpose || ""} />
            {beforeCreated ? <KvRow label={t.kCreated} value={monthDayLabel(beforeCreated, locale)} /> : null}
            {card.before && typeof card.before.sources === "number" ? (
              <KvRow label={t.kSources} value={t.sourcesCount(card.before.sources)} />
            ) : null}
          </View>
          <View className="warn">
            <Text>{card.warning || t.deleteWarningDefault}</Text>
          </View>
        </>
      )}
      {open ? (
        <View className="btns">
          <View
            className={`btn ghost small-btn${busy ? " off" : ""}`}
            onClick={() => {
              if (!busy) onDecide(card.id, "cancel");
            }}
          >
            <Text>{card.kind === "delete" ? t.cancel : t.revise}</Text>
          </View>
          <View
            className={`btn small-btn${busy ? " off" : ""} ${card.kind === "delete" ? "red" : "dark"}`}
            onClick={() => {
              if (!busy) onDecide(card.id, "confirm");
            }}
          >
            <Text>{confirmLabel}</Text>
          </View>
        </View>
      ) : (
        <Text className={`closed${card.status === "applied" ? " ok" : ""}`}>{closedText(card, t)}</Text>
      )}
    </View>
  );
}

export default function ChatPage() {
  const session = useSession();
  const locale = useLocale();
  const t = useStrings();
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [focusInput, setFocusInput] = useState(false);
  const [sending, setSending] = useState(false);
  const [busyCard, setBusyCard] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showProjects, setShowProjects] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const prefillApplied = useRef(false);

  // Arriving from an expanded issue item's 「不想再看到…」shortcut.
  useEffect(() => {
    if (prefillApplied.current) return;
    const raw = String(router.params.prefill ?? router.params.prompt ?? router.params.text ?? "");
    if (!raw) return;
    prefillApplied.current = true;
    let text = raw;
    try {
      text = decodeURIComponent(raw);
    } catch {
      // already decoded by the router
    }
    setInput(text);
    setFocusInput(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    try {
      const [proj, chat] = await Promise.all([api.projects(), api.chat()]);
      markSignedIn();
      setProjects(proj.projects ?? []);
      setMessages(chat.messages ?? []);
      setLoaded(true);
    } catch (e) {
      setNote(errorDetail(e, t.chatLoadFailed));
    }
  }, [t]);

  const navHeight = useMemo(() => navMetrics().totalHeight, []);

  useEffect(() => {
    if (session.kind === "signed_in") void load();
  }, [session.kind, load]);

  useDidShow(() => {
    if (sessionNow().kind === "signed_in") void load();
  });

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput("");
    setFocusInput(false);
    setNote(null);
    setSending(true);
    const clientId = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setMessages((cur) => [...cur, { role: "user", text, clientId, createdAt: Date.now(), pending: true }]);
    scrollToBottom();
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
      scrollToBottom();
    } catch (e) {
      setMessages((cur) => cur.map((m) => (m.clientId === clientId ? { ...m, pending: false } : m)));
      setNote(errorDetail(e, t.chatFailed));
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
          m.card?.id === id
            ? { ...m, card: m.card ? { ...m.card, status: out.ok ? "applied" : (out.state ?? "closed") } : null }
            : m,
        ),
        { role: "assistant", text: out.message ?? "", createdAt: Date.now() + 2 },
      ]);
      scrollToBottom();
      if (out.ok && act === "confirm") void load();
    } catch (e) {
      setNote(errorDetail(e, t.cardFailed));
    } finally {
      setBusyCard(null);
    }
  };

  const onDeleteProject = async (e: unknown, p: Project) => {
    stop(e);
    setShowProjects(false);
    try {
      const out = await api.deleteProposal(p.id);
      setMessages((cur) => [
        ...cur,
        { role: "assistant", text: "", createdAt: Date.now(), card: out.card ?? null },
      ]);
      scrollToBottom();
    } catch (err) {
      setNote(errorDetail(err, t.cardFailed));
    }
  };

  const onEditProject = (p: Project) => {
    setShowProjects(false);
    setInput(t.editPrefill(p.target));
    setFocusInput(true);
  };

  const onSignOut = async () => {
    setShowProjects(false);
    await signOut();
    Taro.showToast({ title: t.signedOutToast, icon: "success" });
    goToday();
  };

  const signedIn = session.kind === "signed_in";
  const lastAssistantIdx = messages.reduce((acc, m, i) => (m.role === "assistant" ? i : acc), -1);

  if (!signedIn && session.kind !== "loading") {
    return (
      <View className="m-page">
        <NavBar mode="tabs" active="chat" />
        <View className="m-list">
          <LoginPanel />
        </View>
      </View>
    );
  }

  return (
    <View className="m-page chat-page">
      <NavBar mode="tabs" active="chat" />

      <View className="projbar" style={{ top: navHeight }}>
        <Text className="projbtn" onClick={() => setShowProjects(true)}>
          {t.projectsButton(projects.length)}
        </Text>
      </View>

      <View>
        {!messages.length && loaded ? <Text className="thread-hint">{t.chatHint}</Text> : null}
        {messages.map((m, i) => {
          const key = `${m.clientId ?? "m"}-${m.createdAt}-${i}`;
          if (m.role === "user") {
            return (
              <View key={key} className="msg">
                <View className="u">
                  <Text>{m.text}</Text>
                </View>
              </View>
            );
          }
          const isNote = m.kind === "note" || m.turnStatus === "deferred";
          const intakeKey = `s${i}`;
          const showChips = i === lastAssistantIdx && Boolean(m.chips?.length) && !sending;
          return (
            <View key={key} className="msg">
              <View className="a-wrap">
                {m.text ? <Text className={`a${isNote ? " note" : ""}`}>{m.text}</Text> : null}
                {m.intake?.question ? (
                  <View className="iblock">
                    <Text className="iq">{m.intake.question}</Text>
                    <Text
                      className="more"
                      onClick={() => setOpenSections((cur) => ({ ...cur, [intakeKey]: !cur[intakeKey] }))}
                    >
                      {openSections[intakeKey] ? t.collapse : t.intakeHow}
                    </Text>
                    {openSections[intakeKey] ? (
                      <View className="kv">
                        <KvRow label={t.kAsk} value={m.intake.ask ?? ""} />
                        <KvRow label={t.kProblem} value={m.intake.problem ?? ""} />
                        <KvRow label={t.kFacts} value={joinList(m.intake.facts, t)} />
                        <KvRow label={t.kAssumptions} value={joinList(m.intake.assumptions, t)} />
                        <KvRow label={t.kVariables} value={joinList(m.intake.variables, t)} />
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {m.card ? (
                  <ProposalCardView
                    card={m.card}
                    onDecide={(id, act) => void decide(id, act)}
                    busyId={busyCard}
                  />
                ) : null}
                {showChips ? (
                  <View className="chips">
                    {(m.chips ?? []).map((chip) => {
                      const isOther = chip === t.other;
                      return (
                        <Text
                          key={chip}
                          className={`chip${isOther ? " other" : ""}`}
                          onClick={() => {
                            if (isOther) {
                              setFocusInput(true);
                            } else {
                              void send(chip);
                            }
                          }}
                        >
                          {chip}
                        </Text>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
        {sending ? (
          <View className="thinking">
            <Text className="a muted">{t.thinking}</Text>
          </View>
        ) : null}
        {note ? <Text className="note" style={{ marginLeft: 32, marginRight: 32 }}>{note}</Text> : null}
        <View className="thread-spacer" />
      </View>

      <View className="input-dock">
        <View className="inputbar">
          <Input
            className="chat-input"
            value={input}
            focus={focusInput}
            placeholder={t.chatPlaceholder}
            confirmType="send"
            maxlength={500}
            onInput={(e) => setInput(e.detail.value)}
            onConfirm={() => void send()}
            onBlur={() => setFocusInput(false)}
          />
          <Text
            className={`send${input.trim() ? " on" : ""}`}
            onClick={() => {
              if (input.trim()) void send();
            }}
          >
            {sending ? "…" : t.send}
          </Text>
        </View>
      </View>

      {showProjects ? (
        <View className="mask" onClick={() => setShowProjects(false)}>
          <View
            className="sheet"
            onClick={(e) => stop(e)}
          >
            <ScrollView scrollY className="sheet-scroll">
              <View className="sheet-head">
                <Text className="sheet-title">{t.projectsTitle}</Text>
                <Text className="sheet-count">{t.projectsCountSheet(projects.length)}</Text>
              </View>
              {!projects.length ? <View className="sheet-empty">{t.noProjects}</View> : null}
              {projects.map((p) => {
                const focusTags = splitTags(p.focus);
                const exclTags = splitTags(p.exclusions);
                const count = p.sourceCount ?? (p as Project & { sources?: number }).sources;
                const created = p.createdAt ? monthDayLabel(p.createdAt, locale) : "";
                const metaParts = [
                  typeof count === "number" ? t.sourcesCount(count) : "",
                  created ? t.createdOn(created) : "",
                ].filter(Boolean);
                return (
                  <View key={p.id} className="pcard" onClick={() => onEditProject(p)}>
                    <Text className="pname">{p.target}</Text>
                    {p.purpose ? <Text className="ppurpose">{p.purpose}</Text> : null}
                    <View className="tagrow">
                      <Text className="tlabel">{t.focusLabel}</Text>
                      {focusTags.length ? (
                        focusTags.map((tag) => (
                          <Text key={tag} className="tag">
                            {tag}
                          </Text>
                        ))
                      ) : (
                        <Text className="tag none">{t.focusDefault}</Text>
                      )}
                    </View>
                    <View className="tagrow">
                      <Text className="tlabel">{t.exclusionsLabel}</Text>
                      {exclTags.length ? (
                        exclTags.map((tag) => (
                          <Text key={tag} className="tag ex">
                            {tag}
                          </Text>
                        ))
                      ) : (
                        <Text className="tag none">{t.none}</Text>
                      )}
                    </View>
                    <View className="pfoot">
                      <Text className="pmeta">{metaParts.join(" · ")}</Text>
                      <Text
                        className="pdel"
                        onClick={(e) => void onDeleteProject(e, p)}
                      >
                        {t.deleteProject}
                      </Text>
                    </View>
                  </View>
                );
              })}
              <Text className="sheet-tip">{t.sheetTip}</Text>
              <View className="sheet-signout">
                <Text
                  className="sheet-signout-text"
                  onClick={() => void onSignOut()}
                >
                  {t.signOut}
                </Text>
              </View>
            </ScrollView>
          </View>
        </View>
      ) : null}
    </View>
  );
}
