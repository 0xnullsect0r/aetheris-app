// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useEffect, useRef, useState } from "react";
import { ImageIcon, MicIcon, SendIcon, XIcon } from "@/components/icons";
import type { Attachment } from "@/lib/timeline";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_FILES = 8;
export const MAX_BYTES = 10 * 1024 * 1024;

interface Pending {
  key: string;
  url: string;
  name: string;
  state: "uploading" | "done" | "error";
  attachment?: Attachment;
  error?: string;
}

/** Uploads one image (docs/protocol.md, "Images"): raw bytes to /api/a/attachments. */
export async function upload(file: File): Promise<Attachment> {
  const r = await fetch("/api/a/attachments", { method: "POST", headers: { "content-type": file.type, "x-filename": encodeURIComponent(file.name || "image") }, body: file });
  const d = (await r.json().catch(() => ({}))) as { attachment?: Attachment; error?: string };
  if (!r.ok || !d.attachment) throw new Error(d.error || `upload failed (${r.status})`);
  return d.attachment;
}

type Rec = { start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; continuous: boolean; interimResults: boolean; lang: string };

/**
 * The message box. Enter sends, Shift+Enter is a new line. In a project thread the owner picks who
 * reads it: the worker (default) or Aetheris. Dictation (the browser's speech recognition) only
 * when the owner turned it on in settings.
 */
export function Composer({ project, disabled, dictation, onSend, draftKey }: { project: boolean; disabled?: boolean; dictation: boolean; onSend: (text: string, to?: "worker" | "aetheris", attachments?: Attachment[]) => void; draftKey: string }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Pending[]>([]);
  const [drop, setDrop] = useState(false);
  const [note, setNote] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  function addFiles(list: FileList | File[]) {
    const all = [...list];
    const imgs = all.filter((f) => IMAGE_TYPES.includes(f.type));
    if (imgs.length < all.length) setNote("Only PNG, JPEG, WebP and GIF images can be sent.");
    else setNote("");
    for (const f of imgs) {
      if (f.size > MAX_BYTES) {
        setNote(`${f.name} is over 10 MB.`);
        continue;
      }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const item: Pending = { key, url: URL.createObjectURL(f), name: f.name || "image", state: "uploading" };
      setFiles((cur) => (cur.length >= MAX_FILES ? cur : [...cur, item]));
      upload(f).then(
        (attachment) => setFiles((cur) => cur.map((x) => (x.key === key ? { ...x, state: "done", attachment: { ...attachment, url: x.url } } : x))),
        (e: Error) => setFiles((cur) => cur.map((x) => (x.key === key ? { ...x, state: "error", error: e.message } : x))),
      );
    }
  }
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

  const uploading = files.some((f) => f.state === "uploading");
  const ready = files.filter((f) => f.state === "done" && f.attachment).map((f) => f.attachment!);
  const canSend = !disabled && !uploading && (!!text.trim() || ready.length > 0);

  function submit() {
    if (!canSend) return;
    onSend(text.trim(), project ? to : undefined, ready);
    setText("");
    setFiles([]);
    setNote("");
  }

  return (
    <div className="composer">
      <div className="composer__inner">
        {files.length ? (
          <div className="composer__files">
            {files.map((f) => (
              <div key={f.key} className="composer__file" data-state={f.state} title={f.error ?? f.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url} alt={f.name} />
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))}><XIcon /></button>
              </div>
            ))}
          </div>
        ) : null}
        <div
          className="composer__box"
          data-drop={drop}
          onDragOver={(e) => {
            if ([...e.dataTransfer.types].includes("Files")) {
              e.preventDefault();
              setDrop(true);
            }
          }}
          onDragLeave={() => setDrop(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDrop(false);
            addFiles(e.dataTransfer.files);
          }}
        >
          <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(",")} multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <button type="button" className="attach" aria-label="Attach images" title="Attach images (or paste / drop them)" onClick={() => fileInput.current?.click()}>
            <ImageIcon />
          </button>
          <textarea
            ref={ref}
            rows={1}
            value={text}
            placeholder={project ? (to === "worker" ? "Message the worker" : "Message Aetheris about this project") : "Message Aetheris"}
            aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const imgs = [...e.clipboardData.files].filter((f) => IMAGE_TYPES.includes(f.type));
              if (imgs.length) {
                e.preventDefault();
                addFiles(imgs.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now()}-${i}.${f.type.split("/")[1]}`, { type: f.type }))));
              }
            }}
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
          <button type="button" className="send" aria-label="Send" disabled={!canSend} onClick={submit}>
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
          {note ? <span style={{ color: "var(--danger)" }}>{note}</span> : uploading ? <span>Uploading…</span> : null}
          {listening ? <span style={{ color: "var(--danger)" }}>Listening…</span> : null}
        </div>
      </div>
    </div>
  );
}
