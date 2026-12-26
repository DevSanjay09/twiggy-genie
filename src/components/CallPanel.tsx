"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Volume2 } from "lucide-react";

type CallPhase = "idle" | "listening" | "transcribing" | "thinking" | "speaking";

export interface CallTurn {
  role: "user" | "assistant";
  content: string;
}

export interface CallPanelProps {
  onCallTurn: (text: string, languageCode?: string) => Promise<string>;
  onCallActiveChange?: (active: boolean) => void;
  onCallEnd?: (turns: CallTurn[]) => void;
  onStopExternalAudio?: () => void;
  disabled?: boolean;
}

// Time-domain RMS detects quiet laptop mics far more reliably than frequency average.
const RMS_SPEECH_THRESHOLD = 0.015;
const SILENCE_SEND_MS = 700;
const MIN_SPEECH_MS = 260;
const NO_SPEECH_FALLBACK_MS = 8000;
const MAX_TURN_MS = 24_000;

function toShortSpoken(text: string, maxChars = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const boundary = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("। "),
  );
  return boundary >= 40 ? slice.slice(0, boundary + 1) : slice;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function CallPanel({
  onCallTurn,
  onCallActiveChange,
  onCallEnd,
  onStopExternalAudio,
  disabled,
}: CallPanelProps) {
  const [inCall, setInCall] = useState(false);
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastHeard, setLastHeard] = useState("");
  const [lastSpoken, setLastSpoken] = useState("");

  const activeRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const maxTurnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const callTurnsRef = useRef<CallTurn[]>([]);

  const cleanupTurn = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    if (maxTurnTimerRef.current) {
      clearTimeout(maxTurnTimerRef.current);
      maxTurnTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const stopCall = useCallback(() => {
    const wasActive = activeRef.current;
    activeRef.current = false;
    cleanupTurn();
    if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    if (ttsSourceRef.current) {
      try {
        ttsSourceRef.current.stop();
      } catch {
        // already stopped
      }
      ttsSourceRef.current = null;
    }
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.src = "";
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setInCall(false);
    setPhase("idle");
    setElapsedSec(0);
    onCallActiveChange?.(false);

    if (wasActive && callTurnsRef.current.length > 0) {
      const completed = [...callTurnsRef.current];
      callTurnsRef.current = [];
      onCallEnd?.(completed);
    } else {
      callTurnsRef.current = [];
    }
  }, [cleanupTurn, onCallActiveChange, onCallEnd]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      cleanupTurn();
      if (callTimerRef.current) clearInterval(callTimerRef.current);
      if (ttsAudioRef.current) ttsAudioRef.current.pause();
      if (audioCtxRef.current) void audioCtxRef.current.close().catch(() => {});
    };
  }, [cleanupTurn]);

  const speakText = useCallback(async (text: string, languageCode?: string): Promise<void> => {
    const clean = toShortSpoken(text, 450);
    if (!clean || !activeRef.current) return;
    setLastSpoken(clean);
    setPhase("speaking");
    try {
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: clean,
          ...(languageCode ? { language_code: languageCode } : {}),
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setError(errData.error?.message ?? `TTS HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as { audio_base64?: string; mime_type?: string };
      if (!data.audio_base64 || !activeRef.current) return;

      const binary = atob(data.audio_base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }

      // Prefer Web Audio API on the gesture-unlocked AudioContext for reliable playback.
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state !== "closed") {
        try {
          if (ctx.state === "suspended") await ctx.resume();
          const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
          if (!activeRef.current) return;
          await new Promise<void>((resolve) => {
            const src = ctx.createBufferSource();
            src.buffer = decoded;
            src.connect(ctx.destination);
            ttsSourceRef.current = src;
            src.onended = () => {
              if (ttsSourceRef.current === src) ttsSourceRef.current = null;
              resolve();
            };
            src.start(0);
          });
          return;
        } catch {
          // Fall through to Blob URL HTMLAudioElement fallback.
        }
      }

      const blob = new Blob([bytes], { type: data.mime_type ?? "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);
      const audio = ttsAudioRef.current ?? new Audio();
      ttsAudioRef.current = audio;
      audio.src = blobUrl;
      audio.volume = 1;

      await new Promise<void>((resolve) => {
        const finish = () => {
          URL.revokeObjectURL(blobUrl);
          resolve();
        };
        audio.onended = finish;
        audio.onerror = () => {
          setError("Browser could not play reply audio.");
          finish();
        };
        const p = audio.play();
        if (p) {
          void p.catch(() => {
            setError("Audio playback blocked by browser. Check tab mute/volume.");
            finish();
          });
        }
      });
    } catch {
      setError("Could not reach TTS endpoint.");
    }
  }, []);

  const listenNextTurnRef = useRef<() => Promise<void>>(async () => {});

  const listenNextTurn = useCallback(async (clearErr = false) => {
    if (!activeRef.current) return;
    if (clearErr) setError(null);
    setPhase("listening");

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Microphone is not supported in this browser.");
      stopCall();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!activeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorderRef.current = recorder;

      let heardSpeechFlag = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
        setMicLevel(0);
        if (maxTurnTimerRef.current) {
          clearTimeout(maxTurnTimerRef.current);
          maxTurnTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        if (streamRef.current === stream) streamRef.current = null;
        if (!activeRef.current) return;

        const blob = new Blob(chunksRef.current, { type: mimeType || "audio/webm" });
        chunksRef.current = [];
        if (!heardSpeechFlag || blob.size < 400) {
          if (activeRef.current) void listenNextTurnRef.current();
          return;
        }

        setPhase("transcribing");
        try {
          const form = new FormData();
          form.append("audio", blob, "call-turn.webm");
          const sttRes = await fetch("/api/voice/stt", { method: "POST", body: form });
          const sttData = (await sttRes.json().catch(() => ({}))) as {
            transcript?: string;
            languageCode?: string;
            error?: { message?: string };
          };
          if (!activeRef.current) return;
          if (!sttRes.ok) {
            const msg = sttData.error?.message ?? `Speech-to-text failed (HTTP ${sttRes.status}).`;
            setError(msg);
            if (sttRes.status === 401 || sttRes.status === 429 || sttRes.status === 503) {
              stopCall();
              return;
            }
            void listenNextTurnRef.current();
            return;
          }
          if (!sttData.transcript?.trim()) {
            setError("Didn't catch that — speak a bit louder and try again.");
            void listenNextTurnRef.current();
            return;
          }

          setError(null);
          const transcript = sttData.transcript.trim();
          const detectedLang = sttData.languageCode;
          setLastHeard(transcript);
          callTurnsRef.current.push({ role: "user", content: transcript });
          setPhase("thinking");

          const reply = await onCallTurn(transcript, detectedLang);
          if (!activeRef.current) return;
          if (reply) {
            callTurnsRef.current.push({ role: "assistant", content: reply });
            await speakText(reply, detectedLang);
          }
          if (activeRef.current) {
            void listenNextTurnRef.current();
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : "Voice turn failed. Listening again…");
          if (activeRef.current) void listenNextTurnRef.current();
        }
      };

      recorder.start(250);

      // Hands-free VAD using time-domain RMS + automatic silence timer.
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === "suspended") await ctx.resume();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const buf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        const turnStartedAt = performance.now();
        let speechStartedAt = 0;
        let silenceStartedAt = 0;
        let lastUiUpdate = 0;

        const tick = () => {
          if (!activeRef.current || recorder.state !== "recording") return;
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i += 1) {
            const norm = ((buf[i] ?? 128) - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          const now = performance.now();
          if (now - lastUiUpdate > 80) {
            setMicLevel(Math.min(1, rms * 10));
            lastUiUpdate = now;
          }

          if (rms >= RMS_SPEECH_THRESHOLD) {
            if (!heardSpeechFlag) speechStartedAt = now;
            heardSpeechFlag = true;
            silenceStartedAt = 0;
          } else if (heardSpeechFlag && now - speechStartedAt >= MIN_SPEECH_MS) {
            if (silenceStartedAt === 0) silenceStartedAt = now;
            else if (now - silenceStartedAt >= SILENCE_SEND_MS) {
              source.disconnect();
              recorder.stop();
              return;
            }
          } else if (!heardSpeechFlag && now - turnStartedAt >= NO_SPEECH_FALLBACK_MS) {
            // Restart clean listen window if silent for 8s so memory stays tiny.
            source.disconnect();
            recorder.stop();
            return;
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }

      maxTurnTimerRef.current = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, MAX_TURN_MS);
    } catch {
      setError("Microphone permission denied.");
      stopCall();
    }
  }, [onCallTurn, speakText, stopCall]);

  listenNextTurnRef.current = listenNextTurn;

  function startCall() {
    if (disabled || inCall) return;
    onStopExternalAudio?.();
    // Create & unlock Web AudioContext directly inside the user click gesture.
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume().catch(() => {});
      }
    }
    if (!ttsAudioRef.current) {
      ttsAudioRef.current = new Audio();
    }

    setError(null);
    setLastHeard("");
    setLastSpoken("");
    callTurnsRef.current = [];
    setElapsedSec(0);
    activeRef.current = true;
    setInCall(true);
    onCallActiveChange?.(true);
    callTimerRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    void listenNextTurn();
  }

  const phaseLabel: Record<CallPhase, string> = {
    idle: "Ready to call",
    listening: "Listening… speak now",
    transcribing: "Understanding speech…",
    thinking: "Genie is checking menu…",
    speaking: "Genie is speaking…",
  };

  return (
    <section
      aria-label="Voice call ordering"
      className={`flex flex-col items-center justify-between rounded-md border p-5 text-center shadow-sm transition-colors ${
        inCall ? "border-curry bg-curry text-white" : "border-ink/15 bg-white text-ink"
      }`}
    >
      <div className="w-full">
        <p
          className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${
            inCall ? "text-white/75" : "text-ink/55"
          }`}
        >
          Voice Call
        </p>
        <h2 className="mt-1 font-display text-lg font-semibold">
          {inCall ? phaseLabel[phase] : "Call Genie"}
        </h2>
        <p className={`mt-1 text-xs ${inCall ? "text-white/80" : "text-ink/60"}`}>
          make a call to place the order
        </p>
      </div>

      <div className="my-6 flex flex-col items-center gap-3">
        <button
          type="button"
          disabled={disabled && !inCall}
          onClick={inCall ? stopCall : startCall}
          aria-label={inCall ? "End voice call" : "Start voice call"}
          className={`relative flex h-24 w-24 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50 ${
            inCall
              ? "bg-chilli text-white focus-visible:outline-white"
              : "bg-curry text-white hover:bg-curry/92 focus-visible:outline-curry"
          }`}
        >
          {inCall && (phase === "listening" || phase === "speaking") && (
            <span className="absolute inset-0 animate-ping rounded-full bg-white/25" />
          )}
          {inCall ? (
            <PhoneOff className="relative h-10 w-10" aria-hidden="true" />
          ) : (
            <Phone className="relative h-10 w-10" aria-hidden="true" />
          )}
        </button>

        <span
          className={`font-display text-xl font-semibold tabular-nums ${
            inCall ? "text-white" : "text-ink/80"
          }`}
        >
          {inCall ? formatTimer(elapsedSec) : "Hands-free two-way audio"}
        </span>

        {inCall && phase === "listening" && (
          <div className="h-2 w-40 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
            <div
              className="h-full rounded-full bg-white transition-all duration-75"
              style={{ width: `${Math.max(8, Math.round(micLevel * 100))}%` }}
            />
          </div>
        )}

        {inCall && phase === "speaking" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-white">
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            Playing reply…
          </span>
        )}
      </div>

      {(lastHeard || lastSpoken) && inCall && (
        <div className="w-full space-y-1.5 rounded bg-black/15 p-3 text-left text-xs text-white/90">
          {lastHeard && (
            <p className="truncate">
              <strong className="text-white">You:</strong> {lastHeard}
            </p>
          )}
          {lastSpoken && (
            <p className="line-clamp-2">
              <strong className="text-white">Genie:</strong> {lastSpoken}
            </p>
          )}
        </div>
      )}

      {error && (
        <p
          className={`mt-2 w-full rounded px-2.5 py-1.5 text-xs font-medium ${
            inCall ? "bg-white/15 text-white" : "bg-chilli/8 text-chilli"
          }`}
        >
          {error}
        </p>
      )}

      {!inCall && (
        <button
          type="button"
          onClick={async () => {
            setError(null);
            const AudioCtx =
              window.AudioContext ||
              (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (AudioCtx && (!audioCtxRef.current || audioCtxRef.current.state === "closed")) {
              audioCtxRef.current = new AudioCtx();
            }
            if (audioCtxRef.current?.state === "suspended") {
              await audioCtxRef.current.resume().catch(() => {});
            }
            activeRef.current = true;
            await speakText("Voice check. Calling Genie is ready.");
            activeRef.current = false;
            setPhase("idle");
          }}
          className="mt-2 inline-flex items-center gap-1 rounded border border-ink/20 px-2.5 py-1 text-[11px] font-medium text-ink/75 hover:bg-ink/5"
        >
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          Test speaker
        </button>
      )}

      {inCall && (
        <p className="mt-2 text-[11px] text-white/75">
          Auto-sends after 0.7s pause · Transcript posts to chat when call ends
        </p>
      )}
    </section>
  );
}
