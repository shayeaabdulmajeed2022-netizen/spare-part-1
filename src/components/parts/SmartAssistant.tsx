import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Bot,
  Send,
  X,
  Minus,
  Maximize2,
  Loader2,
  ShieldAlert,
  Database,
  HardDrive,
  ExternalLink,
  Trash2,
  Image as ImageIcon,
  MessageSquare,
  Layers,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  PartImageGallery,
  PartImageLightbox,
  type PartImageLightboxState,
} from "@/components/parts/PartImageGallery";
import { useAuth } from "@/lib/auth-context";
import {
  getSuggestedPrompts,
  runAssistantQuery,
  type AssistantConversationContext,
  type AssistantResponse,
  type AssistantResultCard,
} from "@/lib/assistant-engine";

interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  response?: AssistantResponse;
}

type PanelMode = "closed" | "open" | "minimized";

const BADGE_CLS: Record<NonNullable<AssistantResultCard["badge"]>["tone"], string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  success: "bg-success/15 text-success border-success/30",
  warning: "bg-warning/15 text-foreground border-warning/40",
  danger: "bg-destructive/15 text-destructive border-destructive/30",
  primary: "bg-primary/15 text-primary border-primary/30",
};

function getCardImages(card: AssistantResultCard): string[] {
  if (card.images && card.images.length > 0) return card.images;
  return card.image ? [card.image] : [];
}

function ResultCard({
  card,
  onNavigate,
  onOpenLightbox,
  english,
}: {
  card: AssistantResultCard;
  onNavigate: () => void;
  onOpenLightbox: (state: PartImageLightboxState) => void;
  english: boolean;
}) {
  const images = getCardImages(card);
  const expectsImage = card.section === "materials" || card.section === "out_of_stock" || card.section === "auto_images";

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background p-3 text-xs shadow-sm">
      {images.length > 0 && (
        <PartImageGallery
          images={images}
          title={card.title}
          english={english}
          variant="compact"
          className="mb-2.5"
          onOpenLightbox={(index) =>
            onOpenLightbox({ images, index, title: card.title, subtitle: card.subtitle })
          }
        />
      )}
      <div className="flex items-start gap-2.5">
        {images.length === 0 && expectsImage && (
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-dashed border-border bg-muted/60 text-muted-foreground"
            title={english ? "No image attached" : "لا توجد صورة مرفقة"}
          >
            <ImageIcon className="h-4 w-4 opacity-70" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-primary">{card.sectionLabel}</span>
            {card.badge && (
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${BADGE_CLS[card.badge.tone]}`}
              >
                {card.badge.label}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-sm font-semibold text-foreground">{card.title}</p>
          {card.subtitle && <p className="truncate text-[11px] text-muted-foreground">{card.subtitle}</p>}
        </div>
      </div>
      {card.fields.length > 0 && (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border pt-2">
          {card.fields.map((f, idx) => (
            <div key={idx} className={f.value.length > 36 ? "col-span-2" : "min-w-0"}>
              <dt className="text-[10px] text-muted-foreground">{f.label}</dt>
              <dd className={`break-words text-[11px] font-medium text-foreground ${f.mono ? "font-mono" : ""}`}>
                {f.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {card.to && (
        <div className="mt-2 flex justify-end border-t border-border pt-2">
          <Link
            to={card.to}
            search={card.search as never}
            onClick={onNavigate}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
          >
            <span>{english ? "Open section" : "فتح في الصفحة"}</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}

/**
 * Persistent floating AI assistant widget mounted once at app root.
 * Lives outside route outlets so conversation history persists across navigation.
 * Always anchored to bottom-left (physical `left`) to complement the RTL layout.
 */
export function SmartAssistant() {
  const { can, profile, user, department } = useAuth();
  const [mode, setMode] = useState<PanelMode>("closed");
  const [english, setEnglish] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [context, setContext] = useState<AssistantConversationContext | null>(null);
  const [lightbox, setLightbox] = useState<PartImageLightboxState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sync = () => setEnglish(document.documentElement.lang === "en");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightbox) setLightbox(null);
        else if (mode === "open") setMode("minimized");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode, lightbox]);

  useEffect(() => {
    if (mode === "open") {
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
  }, [mode]);

  useEffect(() => {
    if (mode === "open" && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, mode]);

  if (!user) return null;

  const authCtx = {
    can,
    isSuperAdmin: profile?.is_super_admin === true,
    userId: user.id,
    username: profile?.username ?? null,
    departmentName: department?.name ?? null,
  };

  const suggestions = getSuggestedPrompts(authCtx, english);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setInput("");
    const userMsg: Message = { id: `u-${Date.now()}`, role: "user", text: q };
    setMessages((prev) => [...prev, userMsg]);
    setBusy(true);
    try {
      const res = await runAssistantQuery(q, authCtx, context);
      if (res.nextContext !== undefined) {
        setContext(res.nextContext);
      }
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", text: res.text, response: res },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : english ? "Query failed." : "تعذر تنفيذ الاستعلام.",
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  const label = english ? "Smart Assistant" : "المساعد الذكي";

  if (mode === "closed") {
    return (
      <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-[60] flex flex-col items-center gap-1 sm:bottom-6 sm:left-6">
        <button
          type="button"
          onClick={() => setMode("open")}
          aria-label={label}
          title={english ? "Smart Assistant (read-only)" : "المساعد الذكي (استعلام فقط)"}
          className="group relative flex h-14 w-14 flex-col items-center justify-center rounded-full border border-primary-foreground/20 bg-primary text-primary-foreground shadow-xl transition-transform duration-200 hover:scale-105 hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-95 sm:h-16 sm:w-16"
        >
          <span className="relative flex items-center justify-center">
            <Bot className="h-6 w-6 sm:h-6 sm:w-6" />
            <MessageSquare className="absolute -bottom-1 -right-1.5 h-3 w-3 fill-primary-foreground text-primary" />
          </span>
          {messages.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-background bg-success px-1 text-[10px] font-bold text-primary-foreground">
              {messages.length > 99 ? "99+" : messages.length}
            </span>
          )}
        </button>
        <span className="pointer-events-none select-none rounded-full border border-border bg-card/95 px-2 py-0.5 text-[10px] font-bold text-foreground shadow-md backdrop-blur-sm sm:text-[11px]">
          {label}
        </span>
      </div>
    );
  }

  if (mode === "minimized") {
    return (
      <div
        dir={english ? "ltr" : "rtl"}
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-[60] flex w-[min(17.5rem,calc(100vw-2rem))] items-center justify-between gap-2 rounded-full border border-border bg-card px-2 py-1.5 text-card-foreground shadow-2xl sm:bottom-6 sm:left-6"
      >
        <button
          type="button"
          onClick={() => setMode("open")}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-full px-1 py-0.5 text-start transition-colors hover:bg-accent/60"
          aria-label={english ? "Restore Smart Assistant" : "استعادة المساعد الذكي"}
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
            <Bot className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-bold text-foreground">{label}</span>
            {messages.length > 0 && (
              <span className="block truncate text-[10px] text-muted-foreground">
                {english ? `${messages.length} messages` : `${messages.length} رسالة محفوظة`}
              </span>
            )}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMode("open")}
            aria-label={english ? "Expand" : "توسيع"}
            title={english ? "Expand" : "توسيع"}
            className="h-7 w-7 rounded-full"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMode("closed")}
            aria-label={english ? "Close" : "إغلاق"}
            title={english ? "Close" : "إغلاق"}
            className="h-7 w-7 rounded-full"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <section
      role="dialog"
      aria-modal="false"
      aria-label={label}
      dir={english ? "ltr" : "rtl"}
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 z-[60] flex h-[min(36rem,calc(100dvh-5rem))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl sm:bottom-6 sm:left-6 sm:w-[25.5rem]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
            <Bot className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-foreground">{label}</h2>
            <p className="truncate text-[11px] text-muted-foreground">
              {english ? "Read-only across permitted pages" : "استعلام فقط عبر جميع الأقسام المصرّح بها"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {(messages.length > 0 || context) && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setMessages([]);
                setContext(null);
              }}
              title={english ? "Clear conversation" : "مسح المحادثة"}
              aria-label={english ? "Clear conversation" : "مسح المحادثة"}
              className="h-8 w-8 text-muted-foreground"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMode("minimized")}
            title={english ? "Minimize" : "تصغير"}
            aria-label={english ? "Minimize" : "تصغير"}
            className="h-8 w-8"
          >
            <Minus className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMode("closed")}
            title={english ? "Close" : "إغلاق"}
            aria-label={english ? "Close" : "إغلاق"}
            className="h-8 w-8"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">
              {english
                ? "Search by part name, material number, manufacturer number, indent, local order, movement history, archive, notifications, or users — strictly according to your permissions. No edits or deletions are allowed."
                : "ابحث بالاسم أو رقم المادة أو الرقم المصنعي أو الإندنت أو الطلب المحلي أو الحركات أو الأرشيف أو الإشعارات أو المستخدمين — وفق صلاحياتك فقط. المساعد للقراءة فقط ولا ينفذ أي تعديل أو حذف."}
            </div>
            {suggestions.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-semibold text-muted-foreground">
                  {english ? "Quick queries" : "استعلامات سريعة"}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={s.query}
                      type="button"
                      onClick={() => void ask(s.query)}
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-accent"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
              <div
                className={`max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                  m.role === "user"
                    ? "bg-primary text-primary-foreground"
                    : m.response?.blocked
                    ? "border border-destructive/30 bg-destructive/10 text-foreground"
                    : "border border-border bg-muted/60 text-foreground"
                }`}
              >
                {m.response?.blocked ? (
                  <div className="mb-1 flex items-center gap-1 text-[11px] font-bold text-destructive">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>{m.response.sectionLabel}</span>
                  </div>
                ) : m.response?.sectionLabel ? (
                  <div className="mb-1 flex flex-wrap items-center gap-1">
                    <div className="inline-flex items-center gap-1 rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                      <Layers className="h-3 w-3" />
                      <span>{english ? `Source: ${m.response.sectionLabel}` : `المصدر: ${m.response.sectionLabel}`}</span>
                    </div>
                    {m.response.contextApplied && (
                      <div className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        <Search className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate font-mono" dir="ltr">
                          {m.response.contextApplied}
                        </span>
                      </div>
                    )}
                  </div>
                ) : null}
                <p>{m.text}</p>
                {m.response?.source && m.response.source !== "none" && (
                  <div className="mt-1.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                    {m.response.source === "live" ? (
                      <Database className="h-3 w-3" />
                    ) : (
                      <HardDrive className="h-3 w-3" />
                    )}
                    <span>
                      {m.response.source === "live"
                        ? english
                          ? "Live data"
                          : "بيانات مباشرة"
                        : m.response.source === "local"
                        ? english
                          ? "Offline IndexedDB cache"
                          : "نسخة محلية (IndexedDB)"
                        : english
                        ? "Live + Local cache"
                        : "مباشر + نسخة محلية"}
                    </span>
                  </div>
                )}
              </div>

              {m.response?.notes && m.response.notes.length > 0 && (
                <div className="mt-1.5 max-w-[92%] space-y-1">
                  {m.response.notes.map((n, i) => (
                    <p key={i} className="text-[10px] leading-snug text-muted-foreground">
                      • {n}
                    </p>
                  ))}
                </div>
              )}

              {m.response?.offerGlobalQuery && (
                <div className="mt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void ask(m.response!.offerGlobalQuery!)}
                    className="h-8 gap-1.5 border-primary/40 bg-background text-[11px] font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>{english ? "Search all pages" : "ابحث في كامل التطبيق"}</span>
                  </Button>
                </div>
              )}

              {m.response?.sectionGroups && m.response.sectionGroups.length > 0 ? (
                <div className="mt-2.5 w-full space-y-3">
                  {m.response.sectionGroups.map((group) => (
                    <div
                      key={group.section}
                      className="space-y-2 rounded-lg border border-border bg-muted/30 p-2"
                    >
                      <div className="flex items-center justify-between gap-2 px-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="truncate text-[11px] font-bold text-foreground">
                            {group.label}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                            {group.source === "live" ? (
                              <Database className="h-2.5 w-2.5" />
                            ) : (
                              <HardDrive className="h-2.5 w-2.5" />
                            )}
                            <span>{group.total}</span>
                          </span>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {group.cards.map((c) => (
                          <ResultCard
                            key={c.id}
                            card={c}
                            onNavigate={() => setMode("minimized")}
                            onOpenLightbox={setLightbox}
                            english={english}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                m.response?.cards &&
                m.response.cards.length > 0 && (
                  <div className="mt-2 w-full space-y-2">
                    {m.response.cards.map((c) => (
                      <ResultCard
                        key={c.id}
                        card={c}
                        onNavigate={() => setMode("minimized")}
                        onOpenLightbox={setLightbox}
                        english={english}
                      />
                    ))}
                  </div>
                )
              )}
            </div>
          ))
        )}

        {busy && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>{english ? "Searching permitted data..." : "جارٍ البحث في الأقسام المصرّح بها..."}</span>
          </div>
        )}
      </div>

      {(context?.materialNumber || context?.lastTerm || context?.materialName) && (
        <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/40 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Search className="h-3 w-3 shrink-0 text-primary" />
            <span className="shrink-0">{english ? "Context:" : "السياق الحالي:"}</span>
            <span className="truncate font-mono font-semibold text-foreground" dir="ltr">
              {context.materialNumber && context.materialName
                ? `${context.materialNumber} — ${context.materialName}`
                : context.materialNumber || context.lastTerm || context.materialName}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setContext(null)}
            title={english ? "Clear context" : "إلغاء السياق"}
            aria-label={english ? "Clear context" : "إلغاء السياق"}
            className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
        className="flex items-center gap-2 border-t border-border bg-card p-3"
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
          placeholder={
            english
              ? "Ask about materials, indents, history, alerts..."
              : "اسأل عن مادة، إندنت، طلب محلي، حركة، إشعار..."
          }
          className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
        <Button type="submit" size="icon" disabled={busy || !input.trim()} aria-label={english ? "Send" : "إرسال"}>
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </section>
      {lightbox && (
        <PartImageLightbox
          state={lightbox}
          english={english}
          handleEscape={false}
          onClose={() => setLightbox(null)}
          onSelectIndex={(index) => setLightbox((prev) => (prev ? { ...prev, index } : null))}
        />
      )}
    </>
  );
}
