"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp, ReceiptText, Send, Volume2, VolumeX } from "lucide-react";
import { NavBar } from "@/components/NavBar";
import { DocketPanel, type DocketCart, type DocketPreview } from "@/components/DocketPanel";
import { CallPanel, type CallTurn } from "@/components/CallPanel";
import VoicePill, { type VoiceStopReason } from "@/components/VoicePill";
import ThoughtLine from "@/components/ThoughtLine";
import { readClientCache, writeClientCache } from "@/lib/client-cache";
import { mentionsGroupOrder, type SuggestionChip } from "@/core/suggestions";

interface FrequentItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  order_count: number;
  price_rupees: number;
}

interface SuggestionsResponse {
  period: string;
  suggestions: SuggestionChip[];
  frequently_ordered: FrequentItem[];
}

interface CachedChatState {
  email: string;
  conversation_id: string | null;
  messages: ChatMessage[];
  cart: DocketCart | null;
  pending_preview: DocketPreview | null;
}

interface ToolTicket {
  id: string;
  tool: string;
  summary: string;
  durationMs: number;
  raw?: unknown;
}

interface LiveOrderUpdate {
  order_id: string;
  restaurant_name: string;
  status: string;
  minutes_left: number;
  total_rupees: number;
}

const TRACK_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tickets?: ToolTicket[];
}

interface LoadingCopy {
  mode: "thought" | "subtle";
  label: string;
  doneLabel: string;
  phases: string[][];
}

function getLoadingCopy(
  text: string,
  opts: { isConfirmAction: boolean; hasPendingPreview: boolean },
): LoadingCopy {
  const lower = text.trim().toLowerCase();

  if (
    opts.isConfirmAction ||
    (opts.hasPendingPreview &&
      /^(yes|yes please|yeah|yep|confirm|confirmed|confirm\s+₹?\d|place it|place order|haan|han|kar do|kardo|ok|okay|sure|done)\b/.test(
        lower,
      ))
  ) {
    return {
      mode: "subtle",
      label: "Placing your order…",
      doneLabel: "Placed in",
      phases: [["Verifying confirmation", "Sending to kitchen"]],
    };
  }

  if (opts.hasPendingPreview && /^(no|nope|cancel|nahi|nahin|stop|never ?mind)\b/.test(lower)) {
    return {
      mode: "subtle",
      label: "Cancelling preview…",
      doneLabel: "Cancelled",
      phases: [[]],
    };
  }

  if (/\b(track|status|where is|delivered|eta|kab aayega|order status)\b/.test(lower)) {
    return {
      mode: "thought",
      label: "Checking order status…",
      doneLabel: "Checked in",
      phases: [["Fetching live order timeline"]],
    };
  }

  if (/\b(cart|swap|replace|remove|clear|make it|quantity|qty|double|add\b)\b/.test(lower)) {
    return {
      mode: "thought",
      label: "Updating your cart…",
      doneLabel: "Updated in",
      phases: [
        ["Checking safety rules"],
        ["Checking safety rules", "Recalculating total & ETA"],
      ],
    };
  }

  return {
    mode: "thought",
    label: "Searching kitchens…",
    doneLabel: "Checked menu in",
    phases: [
      ["Checking diet & allergens"],
      ["Checking diet & allergens", "Filtering open kitchens"],
      ["Checking diet & allergens", "Filtering open kitchens", "Checking prices & ETA"],
    ],
  };
}

export default function HomePage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<DocketCart | null>(null);
  const [preview, setPreview] = useState<DocketPreview | null>(null);
  const [loadingPage, setLoadingPage] = useState(true);
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [loadingCopy, setLoadingCopy] = useState<LoadingCopy>(() =>
    getLoadingCopy("", { isConfirmAction: false, hasPendingPreview: false }),
  );
  const [searchPhaseIdx, setSearchPhaseIdx] = useState(0);
  const [mobileDocketOpen, setMobileDocketOpen] = useState(false);
  const [expandedTicket, setExpandedTicket] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [liveOrder, setLiveOrder] = useState<LiveOrderUpdate | null>(null);
  const [inCall, setInCall] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionChip[]>([]);
  const [frequentItems, setFrequentItems] = useState<FrequentItem[]>([]);
  const [showGroupNudge, setShowGroupNudge] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const discardRecordingRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const orderStreamRef = useRef<EventSource | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  function startOrderTrackingStream(orderId: string, seed?: Partial<LiveOrderUpdate>) {
    if (orderStreamRef.current) {
      orderStreamRef.current.close();
      orderStreamRef.current = null;
    }
    if (seed?.status) {
      setLiveOrder({
        order_id: orderId,
        restaurant_name: seed.restaurant_name ?? "",
        status: seed.status,
        minutes_left: seed.minutes_left ?? 0,
        total_rupees: seed.total_rupees ?? 0,
      });
    }
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/orders/${orderId}/stream`);
    orderStreamRef.current = es;
    es.onmessage = (ev) => {
      try {
        const update = JSON.parse(ev.data) as LiveOrderUpdate;
        setLiveOrder(update);
        if (update.status === "DELIVERED" || update.status === "CANCELLED") {
          es.close();
          if (orderStreamRef.current === es) orderStreamRef.current = null;
        }
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => {
      es.close();
      if (orderStreamRef.current === es) orderStreamRef.current = null;
    };
  }

  function stopPlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }

  async function speakReply(text: string, languageCode?: string) {
    if (muted || !text.trim()) return;
    try {
      const spoken = text.replace(/\s+/g, " ").trim().slice(0, 450);
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: spoken,
          ...(languageCode ? { language_code: languageCode } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setVoiceError(err.error?.message ?? `Voice reply failed (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as { audio_base64?: string; mime_type?: string };
      if (!data.audio_base64) {
        setVoiceError("Voice reply returned empty audio.");
        return;
      }
      stopPlayback();
      const binary = atob(data.audio_base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: data.mime_type ?? "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);
      const audio = new Audio(blobUrl);
      audio.onended = () => URL.revokeObjectURL(blobUrl);
      audio.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        setVoiceError("Browser could not decode the voice reply WAV audio.");
      };
      audioRef.current = audio;
      try {
        await audio.play();
      } catch (playErr) {
        URL.revokeObjectURL(blobUrl);
        setVoiceError(
          `Browser blocked audio playback: ${playErr instanceof Error ? playErr.message : "check tab mute/autoplay"}.`,
        );
      }
    } catch {
      setVoiceError("Could not reach /api/voice/tts.");
    }
  }

  useEffect(() => {
    let active = true;
    const cached = readClientCache<CachedChatState>("chat");
    if (cached) {
      setEmail(cached.email);
      setConversationId(cached.conversation_id);
      setMessages(cached.messages.slice(-10));
      setCart(cached.cart);
      setPreview(cached.pending_preview);
      setLoadingPage(false);
    }

    async function loadInitial() {
      try {
        const [pRes, chatRes] = await Promise.all([fetch("/api/profile"), fetch("/api/chat")]);
        if (pRes.status === 401 || chatRes.status === 401) {
          router.push("/login");
          return;
        }
        const pData = (await pRes.json()) as { email?: string };
        const chatData = (await chatRes.json()) as {
          conversation_id?: string | null;
          messages?: ChatMessage[];
          cart?: DocketCart | null;
          pending_preview?: DocketPreview | null;
        };
        if (!active) return;
        const nextEmail = pData.email ?? "";
        const nextConv = chatData.conversation_id ?? null;
        const nextMessages = Array.isArray(chatData.messages) ? chatData.messages.slice(-10) : [];
        const nextCart = chatData.cart ?? null;
        const nextPreview = chatData.pending_preview ?? null;
        setEmail(nextEmail);
        setConversationId(nextConv);
        setMessages(nextMessages);
        setCart(nextCart);
        setPreview(nextPreview);
        writeClientCache<CachedChatState>("chat", {
          email: nextEmail,
          conversation_id: nextConv,
          messages: nextMessages,
          cart: nextCart,
          pending_preview: nextPreview,
        });
      } finally {
        if (active) setLoadingPage(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!busy || loadingCopy.mode !== "thought") {
      setSearchPhaseIdx(0);
      return undefined;
    }
    const maxIdx = Math.max(0, loadingCopy.phases.length - 1);
    if (maxIdx === 0) return undefined;
    const id = setInterval(() => {
      setSearchPhaseIdx((prev) => Math.min(prev + 1, maxIdx));
    }, 1100);
    return () => clearInterval(id);
  }, [busy, loadingCopy]);

  useEffect(() => {
    let active = true;
    const cachedSug = readClientCache<SuggestionsResponse>("suggestions");
    if (cachedSug) {
      setSuggestions(cachedSug.suggestions);
      setFrequentItems(cachedSug.frequently_ordered);
    }
    fetch("/api/suggestions")
      .then(async (res) => {
        if (!res.ok || !active) return;
        const data = (await res.json()) as SuggestionsResponse;
        setSuggestions(data.suggestions ?? []);
        setFrequentItems(data.frequently_ordered ?? []);
        writeClientCache("suggestions", data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (inCall) return;
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy, transcribing, inCall]);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (orderStreamRef.current) {
        orderStreamRef.current.close();
        orderStreamRef.current = null;
      }
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function sendMessage(
    text: string,
    extra?: {
      confirm_id?: string;
      acknowledge?: string[];
      fromVoice?: boolean;
      skipAutoTts?: boolean;
      languageCode?: string;
    },
  ): Promise<string> {
    if (!text.trim() && !extra?.confirm_id) return "";
    setLoadingCopy(
      getLoadingCopy(text, {
        isConfirmAction: Boolean(extra?.confirm_id),
        hasPendingPreview: preview !== null,
      }),
    );
    setBusy(true);
    setVoiceError(null);
    if (text.trim()) {
      setShowGroupNudge(mentionsGroupOrder(text));
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), role: "user", content: text.trim() },
      ]);
    }
    setInput("");

    let returnedReply = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream, application/json",
        },
        body: JSON.stringify({
          message: text.trim() || "confirm",
          conversation_id: conversationId ?? undefined,
          confirm_id: extra?.confirm_id,
          acknowledge: extra?.acknowledge,
          stream: true,
          ...(extra?.languageCode ? { reply_language: extra.languageCode } : {}),
        }),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && contentType.includes("text/event-stream") && res.body) {
        const streamMsgId = crypto.randomUUID();
        let addedBubble = false;
        const streamedTickets: ToolTicket[] = [];
        let streamedText = "";

        const upsertStreamBubble = () => {
          const snapshotTickets = [...streamedTickets];
          const snapshotText = streamedText;
          setMessages((prev) => {
            if (!addedBubble) {
              addedBubble = true;
              return [
                ...prev,
                { id: streamMsgId, role: "assistant", content: snapshotText, tickets: snapshotTickets },
              ];
            }
            return prev.map((m) =>
              m.id === streamMsgId
                ? { ...m, content: snapshotText, tickets: snapshotTickets }
                : m,
            );
          });
        };

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            let eventName = "message";
            let dataLine = "";
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              if (line.startsWith("data:")) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;
            const payload = JSON.parse(dataLine) as Record<string, unknown>;

            if (eventName === "tool_ticket") {
              streamedTickets.push(payload as unknown as ToolTicket);
              upsertStreamBubble();
            } else if (eventName === "delta") {
              const delta = typeof payload.text === "string" ? payload.text : "";
              if (delta) {
                streamedText += delta;
                upsertStreamBubble();
              }
            } else if (eventName === "done") {
              const nextConv = (payload.conversation_id as string | undefined) ?? conversationId;
              const nextCart = (payload.cart as DocketCart | undefined) ?? cart;
              const nextPreview = (payload.pending_preview as DocketPreview | null | undefined) ?? null;
              const finalReply = (payload.reply as string | undefined) ?? streamedText;
              const finalTickets = (payload.tool_tickets as ToolTicket[] | undefined) ?? streamedTickets;
              if (nextConv) setConversationId(nextConv);
              if (nextCart) setCart(nextCart);
              setPreview(nextPreview);
              streamedText = finalReply;
              streamedTickets.splice(0, streamedTickets.length, ...finalTickets);
              upsertStreamBubble();
              setMessages((prev) => {
                const trimmed = prev.slice(-10);
                writeClientCache<CachedChatState>("chat", {
                  email,
                  conversation_id: nextConv,
                  messages: trimmed,
                  cart: nextCart,
                  pending_preview: nextPreview,
                });
                return trimmed;
              });
              if (extra?.fromVoice && !extra?.skipAutoTts && finalReply) {
                await speakReply(finalReply, extra.languageCode);
              }
              returnedReply = finalReply;
            } else if (eventName === "error") {
              streamedText =
                (payload.message as string | undefined) ?? "Something went wrong.";
              upsertStreamBubble();
            }
          }
        }
        return returnedReply;
      }

      const data = (await res.json()) as {
        conversation_id?: string;
        cart?: DocketCart;
        pending_preview?: DocketPreview | null;
        reply?: string;
        tool_tickets?: ToolTicket[];
        order?: { order_id?: string; status?: string; restaurant_name?: string; total_rupees?: number; eta_minutes?: number } | null;
        error?: { message?: string };
      };
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            content: data?.error?.message ?? "Something went wrong.",
          },
        ]);
        return returnedReply;
      }
      if (data.conversation_id) setConversationId(data.conversation_id);
      if (data.cart) setCart(data.cart);
      const nextPreview = data.pending_preview ?? null;
      setPreview(nextPreview);
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.reply ?? "",
        tickets: data.tool_tickets ?? [],
      };
      setMessages((prev) => {
        const next = [...prev, assistantMsg].slice(-10);
        writeClientCache<CachedChatState>("chat", {
          email,
          conversation_id: data.conversation_id ?? conversationId,
          messages: next,
          cart: data.cart ?? cart,
          pending_preview: nextPreview,
        });
        return next;
      });
      if (data.order?.order_id) {
        startOrderTrackingStream(data.order.order_id, {
          restaurant_name: data.order.restaurant_name,
          status: data.order.status,
          minutes_left: data.order.eta_minutes,
          total_rupees: data.order.total_rupees,
        });
      }
      if (extra?.fromVoice && !extra?.skipAutoTts && data.reply) {
        await speakReply(data.reply, extra.languageCode);
      }
      returnedReply = data.reply ?? "";
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: "Network error. Please retry.",
        },
      ]);
      returnedReply = "Network error. Please retry.";
    } finally {
      setBusy(false);
    }
    return returnedReply;
  }

  async function handleVoiceStart() {
    setVoiceError(null);
    discardRecordingRef.current = false;
    stopPlayback();
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Microphone not supported in this browser. Please type your message.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (autoStopRef.current) {
          clearTimeout(autoStopRef.current);
          autoStopRef.current = null;
        }
        if (discardRecordingRef.current) {
          chunksRef.current = [];
          return;
        }
        const blob = new Blob(chunksRef.current, { type: mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const form = new FormData();
          form.append("audio", blob, "voice.webm");
          const res = await fetch("/api/voice/stt", { method: "POST", body: form });
          const data = (await res.json()) as {
            transcript?: string;
            languageCode?: string;
            error?: { message?: string };
          };
          if (!res.ok || !data.transcript?.trim()) {
            setVoiceError(data.error?.message ?? "Could not transcribe audio. Please type instead.");
            return;
          }
          await sendMessage(data.transcript.trim(), {
            fromVoice: true,
            languageCode: data.languageCode,
          });
        } catch {
          setVoiceError("Voice upload failed. Please type your message.");
        } finally {
          setTranscribing(false);
        }
      };

      recorder.start();
      autoStopRef.current = setTimeout(() => {
        if (recorderRef.current?.state === "recording") {
          recorderRef.current.stop();
        }
      }, 25_000);
    } catch {
      setVoiceError("Microphone permission denied. Please type your message.");
    }
  }

  function handleVoiceStop({ reason }: { reason: VoiceStopReason; duration: number }) {
    if (reason === "cancel" || reason === "escape" || reason === "blur" || reason === "mic-denied" || reason === "unmount" || reason === "disabled") {
      discardRecordingRef.current = true;
      if (reason === "mic-denied") {
        setVoiceError("Microphone permission denied. Please type your message.");
      }
    }
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }

  function handleConfirm() {
    if (!preview) return;
    // The Confirm button explicitly names ₹{total_rupees}, so send its required acks.
    void sendMessage("", {
      confirm_id: preview.confirmation_id,
      acknowledge: preview.required_acks,
    });
  }

  function handleCancel() {
    void sendMessage("cancel");
  }

  async function handleCallTurn(transcript: string, languageCode?: string): Promise<string> {
    // Runs silently against /api/chat so cart/preview/order stay live without jumping the chat view.
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: transcript,
        conversation_id: conversationId ?? undefined,
        stream: false,
        ...(languageCode ? { reply_language: languageCode } : {}),
      }),
    });
    const data = (await res.json()) as {
      conversation_id?: string;
      cart?: DocketCart;
      pending_preview?: DocketPreview | null;
      reply?: string;
      order?: { order_id?: string; status?: string; restaurant_name?: string; total_rupees?: number; eta_minutes?: number } | null;
    };
    if (data.conversation_id) setConversationId(data.conversation_id);
    if (data.cart) setCart(data.cart);
    setPreview(data.pending_preview ?? null);
    if (data.order?.order_id) {
      startOrderTrackingStream(data.order.order_id, {
        restaurant_name: data.order.restaurant_name,
        status: data.order.status,
        minutes_left: data.order.eta_minutes,
        total_rupees: data.order.total_rupees,
      });
    }
    return data.reply ?? "";
  }

  function handleCallEnd(turns: CallTurn[]) {
    if (turns.length === 0) return;
    setMessages((prev) => {
      const appended: ChatMessage[] = turns.map((t) => ({
        id: crypto.randomUUID(),
        role: t.role,
        content: t.content,
      }));
      const next = [...prev, ...appended].slice(-10);
      writeClientCache<CachedChatState>("chat", {
        email,
        conversation_id: conversationId,
        messages: next,
        cart,
        pending_preview: preview,
      });
      return next;
    });
  }

  async function handleStartGroupOrder() {
    if (!cart?.restaurant_id) return;
    const res = await fetch("/api/group-orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restaurant_id: cart.restaurant_id }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      code?: string;
      share_path?: string;
      restaurant_name?: string;
    };
    if (!data.share_path) return;

    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${data.share_path}`
        : data.share_path;

    const linkMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: `Group order link ready for ${data.restaurant_name ?? "your restaurant"}! Share this link so friends can add safe dishes:\n${fullUrl}`,
    };
    setMessages((prev) => {
      const next = [...prev, linkMsg].slice(-10);
      writeClientCache<CachedChatState>("chat", {
        email,
        conversation_id: conversationId,
        messages: next,
        cart,
        pending_preview: preview,
      });
      return next;
    });
    setShowGroupNudge(false);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(fullUrl).catch(() => {});
    }
  }

  const activeSteps = loadingCopy.phases[searchPhaseIdx] ?? loadingCopy.phases[0] ?? [];

  return (
    <div className="flex min-h-screen flex-col bg-steel">
      <NavBar email={email} />

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-4 px-3 py-4 sm:px-6 lg:grid-cols-[1fr_340px]">
        <section className="flex min-h-[72vh] flex-col rounded-md border border-ink/15 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-ink/10 px-4 py-3">
            <div>
              <h1 className="font-display text-lg font-semibold text-ink">Order with Genie</h1>
              <p className="text-xs text-ink/55">
                Speak in English or Hinglish · Policy enforced in code
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!muted) stopPlayback();
                  setMuted((v) => !v);
                }}
                title={muted ? "Unmute voice replies" : "Mute voice replies"}
                aria-label={muted ? "Unmute voice replies" : "Mute voice replies"}
                className="inline-flex items-center justify-center rounded border border-ink/20 p-1.5 text-ink/75 hover:bg-ink/6"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobileDocketOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded border border-ink/20 px-2.5 py-1.5 text-xs font-medium lg:hidden"
              >
                <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                Docket{cart && cart.total_rupees > 0 ? ` · ₹${cart.total_rupees}` : ""}
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {loadingPage ? (
              <div className="space-y-2 py-4">
                <div className="h-4 w-40 animate-pulse rounded bg-ink/8" />
                <div className="h-10 w-64 animate-pulse rounded bg-ink/6" />
              </div>
            ) : messages.length === 0 && !busy && !transcribing ? (
              <div className="flex flex-col items-center justify-center gap-5 py-8 text-center">
                <div className="space-y-1">
                  <p className="font-display text-xl font-semibold text-ink">
                    Tap the mic to order
                  </p>
                  <p className="text-xs text-ink/60">
                    Tap to speak, hold &amp; release, or slide left to cancel
                  </p>
                </div>

                <VoicePill
                  accentColor="#fafafa"
                  iconColor="#f3f5f4"
                  background="#0F5C4A"
                  size={68}
                  shape="pill"
                  reach={12}
                  showTime
                  waveform
                  slideToCancel
                  cancelDistance={72}
                  reactive="mic"
                  mode="auto"
                  disabled={busy || transcribing}
                  ariaLabel="Tap to speak your order"
                  onStart={() => void handleVoiceStart()}
                  onStop={handleVoiceStop}
                />

                <div className="max-w-md rounded border border-dashed border-ink/20 bg-steel/60 px-4 py-3 text-xs text-ink/70">
                  Try:{" "}
                  <button
                    type="button"
                    onClick={() => setInput("something spicy under 300 in 30 min, no peanuts")}
                    className="underline decoration-curry/60 underline-offset-2"
                  >
                    &ldquo;something spicy under 300 in 30 min, no peanuts&rdquo;
                  </button>{" "}
                  or{" "}
                  <button
                    type="button"
                    onClick={() => setInput("kuch teekha mangwao, 300 ke andar, mungfali nahi")}
                    className="underline decoration-curry/60 underline-offset-2"
                  >
                    &ldquo;kuch teekha mangwao, 300 ke andar, mungfali nahi&rdquo;
                  </button>
                </div>

                {(suggestions.length > 0 || frequentItems.length > 0) && (
                  <div className="flex max-w-lg flex-wrap justify-center gap-1.5">
                    {suggestions.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => setInput(s.prompt)}
                        className="rounded-full border border-curry/25 bg-curry/6 px-3 py-1 text-[11px] font-medium text-ink hover:bg-curry/12"
                      >
                        {s.label}
                      </button>
                    ))}
                    {frequentItems.map((f) => (
                      <button
                        key={f.dish_id}
                        type="button"
                        onClick={() =>
                          setInput(`Order ${f.dish_name} from ${f.restaurant_name} again`)
                        }
                        className="rounded-full border border-ink/15 bg-white px-3 py-1 text-[11px] font-medium text-ink/80 hover:bg-ink/5 tabular-nums"
                      >
                        Frequent: {f.dish_name} · ₹{f.price_rupees}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                {msg.tickets && msg.tickets.length > 0 && (
                  <div className="mb-1.5 flex w-full max-w-xl flex-wrap gap-1.5">
                    {msg.tickets.map((t) => {
                      const isOpen = expandedTicket === t.id;
                      return (
                        <div key={t.id} className="w-full sm:w-auto">
                          <button
                            type="button"
                            onClick={() => setExpandedTicket(isOpen ? null : t.id)}
                            className="inline-flex items-center gap-1.5 rounded border border-ink/15 bg-steel px-2 py-1 text-[11px] font-medium text-ink/75 hover:bg-ink/6"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-curry" />
                            <span>{t.summary}</span>
                            <span className="text-ink/45 tabular-nums">{t.durationMs}ms</span>
                            {isOpen ? (
                              <ChevronUp className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3 w-3" aria-hidden="true" />
                            )}
                          </button>
                          {isOpen && (
                            <pre className="mt-1 max-h-40 overflow-auto rounded bg-ink p-2 text-[10px] text-steel">
                              {JSON.stringify(t.raw, null, 2)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div
                  className={`max-w-xl whitespace-pre-wrap rounded-md px-3.5 py-2.5 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-ink text-steel"
                      : "border border-ink/12 bg-steel/60 text-ink"
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}

            {transcribing && (
              <div className="flex items-start">
                <div className="rounded-md border border-ink/12 bg-steel/60 px-3.5 py-2.5">
                  <ThoughtLine
                    working
                    label="Transcribing voice…"
                    doneLabel="Transcribed in"
                    steps={["Processing audio clip"]}
                    color="#0F5C4A"
                    fontSize={14}
                    showTimer
                  />
                </div>
              </div>
            )}

            {busy && (
              <div className="flex items-start">
                <div className="rounded-md border border-ink/12 bg-steel/60 px-3.5 py-2.5">
                  {loadingCopy.mode === "subtle" ? (
                    <span className="inline-flex items-center gap-2 text-sm text-ink/70">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-curry" />
                      {loadingCopy.label}
                    </span>
                  ) : (
                    <ThoughtLine
                      working
                      label={loadingCopy.label}
                      doneLabel={loadingCopy.doneLabel}
                      steps={activeSteps}
                      color="#0F5C4A"
                      fontSize={14}
                      showTimer
                    />
                  )}
                </div>
              </div>
            )}

            {liveOrder && (
              <div className="rounded-md border border-curry/25 bg-curry/6 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">
                    Live order · {liveOrder.restaurant_name || "Kitchen"}{" "}
                    <span className="tabular-nums text-ink/70">₹{liveOrder.total_rupees}</span>
                  </p>
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      liveOrder.status === "CANCELLED"
                        ? "bg-chilli/12 text-chilli"
                        : liveOrder.status === "DELIVERED"
                          ? "bg-curry text-white"
                          : "bg-turmeric/30 text-ink"
                    }`}
                  >
                    {liveOrder.status.replaceAll("_", " ")}
                    {liveOrder.minutes_left > 0 && liveOrder.status !== "CANCELLED"
                      ? ` · ${liveOrder.minutes_left}m`
                      : ""}
                  </span>
                </div>
                {liveOrder.status !== "CANCELLED" && (
                  <div className="mt-2.5 grid grid-cols-5 gap-1">
                    {TRACK_STEPS.map((step, i) => {
                      const activeIdx = TRACK_STEPS.indexOf(
                        liveOrder.status as (typeof TRACK_STEPS)[number],
                      );
                      const reached = i <= activeIdx;
                      return (
                        <div key={step} className="space-y-1">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              reached ? "bg-curry" : "bg-ink/12"
                            }`}
                          />
                          <p className={`text-[9px] font-medium leading-tight ${reached ? "text-curry" : "text-ink/40"}`}>
                            {step.replaceAll("_", " ")}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div ref={endRef} />
          </div>

          {(preview || showGroupNudge) && cart?.restaurant_id && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-curry/15 bg-curry/5 px-3 py-2 text-xs text-ink">
              <span>Ordering with friends or your team?</span>
              <button
                type="button"
                onClick={() => void handleStartGroupOrder()}
                className="rounded border border-curry/30 bg-white px-2.5 py-1 font-semibold text-curry hover:bg-curry/10"
              >
                Create a group order link?
              </button>
            </div>
          )}

          {voiceError && (
            <p className="border-t border-chilli/20 bg-chilli/8 px-3 py-1.5 text-xs font-medium text-chilli">
              {voiceError}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex items-center gap-2.5 border-t border-ink/10 p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy || transcribing}
              placeholder="Or type your order, diet limit, or confirm…"
              className="flex-1 rounded border border-ink/20 px-3 py-2.5 text-sm focus:border-curry focus:outline-none disabled:opacity-60"
            />
            <VoicePill
              accentColor="#fafafa"
              iconColor="#f3f5f4"
              background="#0F5C4A"
              size={44}
              shape="pill"
              reach={10}
              showTime
              waveform
              slideToCancel
              cancelDistance={64}
              reactive="mic"
              mode="auto"
              disabled={busy || transcribing}
              ariaLabel="Voice order"
              onStart={() => void handleVoiceStart()}
              onStop={handleVoiceStop}
            />
            <button
              type="submit"
              disabled={busy || transcribing || !input.trim()}
              aria-label="Send message"
              className="inline-flex h-11 items-center gap-1.5 rounded bg-ink px-3.5 text-sm font-semibold text-steel hover:bg-ink/90 disabled:opacity-40"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </section>

        <div className="hidden space-y-4 lg:block">
          <DocketPanel
            cart={cart}
            preview={preview}
            busy={busy}
            onConfirm={handleConfirm}
            onCancel={handleCancel}
            onStartGroup={() => void handleStartGroupOrder()}
          />
          <CallPanel
            disabled={busy || transcribing}
            onStopExternalAudio={stopPlayback}
            onCallActiveChange={setInCall}
            onCallTurn={handleCallTurn}
            onCallEnd={handleCallEnd}
          />
        </div>
      </main>

      {mobileDocketOpen && (
        <div className="fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto border-t border-ink/20 bg-steel p-3 shadow-xl lg:hidden">
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              onClick={() => setMobileDocketOpen(false)}
              className="text-xs font-semibold text-ink/70"
            >
              Close
            </button>
          </div>
          <div className="space-y-3">
            <DocketPanel
              cart={cart}
              preview={preview}
              busy={busy}
              onConfirm={handleConfirm}
              onCancel={handleCancel}
              onStartGroup={() => void handleStartGroupOrder()}
            />
            <CallPanel
              disabled={busy || transcribing}
              onStopExternalAudio={stopPlayback}
              onCallActiveChange={setInCall}
              onCallTurn={handleCallTurn}
              onCallEnd={handleCallEnd}
            />
          </div>
        </div>
      )}
    </div>
  );
}
