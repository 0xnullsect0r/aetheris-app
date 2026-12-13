// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (the Aethero General Public License)
"use client";

import { useEffect, useRef, useState } from "react";
import { MicIcon, SendIcon } from "@/components/icons";

type Rec = { start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; continuous: boolean; interimResults: boolean; lang: string };

/**
 * The message box. Enter sends, Shift+Enter is a new line. In a project thread the owner picks who
 * reads it: the worker (default) or Aetheris. Dictation (the browser's speech recognition) only
 * when the owner turned it on in settings.
 */
export function Composer({ project, disabled, dictation, onSend, draftKey }: { project: boolean; disabled?: boolean; dictation: boolean; onSend: (text: string, to?: "worker" | "aetheris") => void; draftKey: string }) {
  const [text, setText] = useState("");
  const [to, setTo] = useState<"worker" | "aetheris">("worker");
  const [listening, setListening] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const rec = useRef<Rec | null>(null);

  useEffect(() => {
    setText(sessionStorage.getItem(`draft:${draftKey}`) ?? "");
    ref.current?.focus();
  }, [draftKey]);
  useEffect(() => {
    sessionStorage.setItem(`draft:${draftKey}`, text);
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 224)}px`;
    }
  }, [text, draftKey]);

  const canDictate = dictation && typeof window !== "undefined" && ("webkitSpeechRecognition" in window || "SpeechRecognition" in window);

  function toggleMic() {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const W = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) return;
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = false;
    r.lang = navigator.language || "en-US";
    r.onresult = (e) => {
      let add = "";
      for (let i = 0; i < e.results.length; i++) if (e.results[i].isFinal) add += e.results[i][0].transcript;
      if (add) setText((t) => (t ? `${t} ${add.trim()}` : add.trim()));
    };
    r.onend = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  }

  function submit() {
    const t = text.trim();
    if (!t || disabled) return;
    onSend(t, project ? to : undefined);
    setText("");
  }

  return (
    <div className="composer">
      <div className="composer__inner">
        <div className="composer__box">
          <textarea
            ref={ref}
            rows={1}
            value={text}
            placeholder={project ? (to === "worker" ? "Message the worker" : "Message Aetheris about this project") : "Message Aetheris"}
            aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {canDictate ? (
            <button type="button" className="mic" aria-pressed={listening} aria-label={listening ? "Stop dictation" : "Dictate"} onClick={toggleMic}>
              <MicIcon />
            </button>
          ) : null}
          <button type="button" className="send" aria-label="Send" disabled={!text.trim() || disabled} onClick={submit}>
            <SendIcon />
          </button>
        </div>
        <div className="composer__meta">
          {project ? (
            <span className="seg" role="group" aria-label="Send to">
              <button type="button" aria-pressed={to === "worker"} onClick={() => setTo("worker")}>Worker</button>
              <button type="button" aria-pressed={to === "aetheris"} onClick={() => setTo("aetheris")}>Aetheris</button>
            </span>
          ) : (
            <span>Enter to send · Shift+Enter for a new line</span>
          )}
          {listening ? <span style={{ color: "var(--danger)" }}>Listening…</span> : null}
        </div>
      </div>
    </div>
  );
}
