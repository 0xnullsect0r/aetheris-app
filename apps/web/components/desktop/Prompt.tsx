// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ACCEPT, IMAGE_TYPES, MAX_FILES, sendProblem, sendType, upload } from "@/components/chat/Composer";
import { ImageIcon, XIcon } from "@/components/icons";
import { freshCursor, historyDown, historyUp, pushHistory, readHistory, type HistoryCursor } from "@/lib/history";
import { completeSlash, parseSlash, slashMenu } from "@/lib/slash";
import { useMode } from "@/components/desktop/mode";
import type { Attachment } from "@/lib/timeline";

interface Pending {
  key: string;
  url: string;
  image: boolean;
  name: string;
  state: "uploading" | "done" | "error";
  attachment?: Attachment;
  error?: string;
}

export interface PromptHandle {
  focus: () => void;
  text: () => string;
  focused: () => boolean;
  armEsc: () => void;
}

export interface PromptProps {
  thread: string;
  /** "lapboard" for a project thread, null for main. */
  project: string | null;
  /** A group room (docs/groups.md): its name and default agent; "worker" means the room's addressing. */
  room?: { name: string; agent: string | null } | null;
  /** A guest's conversation with one agent (docs/groups.md): its title; no commands, no target switch. */
  agent?: string | null;
  workerLabel: string | null;
  onSend: (text: string, to: "worker" | "aetheris" | undefined, attachments: Attachment[]) => void;
  onCommand: (name: string, arg: string) => void;
}

const histKey = (thread: string) => `ae:hist:${thread}`;

/**
 * The desktop prompt box, after Claude Code's: "> " glyph, full width, Enter sends and Shift+Enter
 * is a new line, "/" opens the command menu, ↑ in an empty box recalls earlier messages of this
 * thread, Shift+Tab switches the target (worker / Aetheris) in a project thread. Images paste or
 * drop in through the same upload as the phone layout.
 */
export const Prompt = forwardRef<PromptHandle, PromptProps>(function Prompt({ thread, project, workerLabel, onSend, onCommand, room, agent }, ref) {
  const mode = useMode();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Pending[]>([]);
  const [note, setNote] = useState("");
  const [drop, setDrop] = useState(false);
  const [to, setTo] = useState<"worker" | "aetheris">("worker");
  const [menuSel, setMenuSel] = useState(0);
  const [menuOff, setMenuOff] = useState(false);
  const [escArmed, setEscArmed] = useState(false);
  const cursor = useRef<HistoryCursor>(freshCursor());
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const textRef = useRef("");
  textRef.current = text;

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    text: () => textRef.current,
    focused: () => document.activeElement === area.current,
    armEsc: () => {
      setEscArmed(true);
      setTimeout(() => setEscArmed(false), 900);
    },
  }), []);

  useEffect(() => {
    setText(sessionStorage.getItem(`draft:${thread}`) ?? "");
    cursor.current = freshCursor();
  }, [thread]);
  useEffect(() => {
    sessionStorage.setItem(`draft:${thread}`, text);
    const el = area.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
    }
  }, [text, thread]);

  function addFiles(list: FileList | File[]) {
    const all = [...list];
    setNote("");
    for (const f of all) {
      const problem = sendProblem(f);
      if (problem) {
        setNote(problem);
        continue;
      }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const image = IMAGE_TYPES.includes(f.type);
      const item: Pending = { key, url: image ? URL.createObjectURL(f) : "", image, name: f.name || "file", state: "uploading" };
      setFiles((cur) => (cur.length >= MAX_FILES ? cur : [...cur, item]));
      (mode.guest?.uploader ?? upload)(f).then(
        (attachment) => setFiles((cur) => cur.map((x) => (x.key === key ? { ...x, state: "done", attachment: { ...attachment, url: x.url } } : x))),
        (e: Error) => setFiles((cur) => cur.map((x) => (x.key === key ? { ...x, state: "error", error: e.message } : x))),
      );
    }
  }

  const menu = menuOff || agent ? [] : slashMenu(text, !!project);
  const sel = Math.min(menuSel, Math.max(0, menu.length - 1));
  const uploading = files.some((f) => f.state === "uploading");
  const ready = files.filter((f) => f.state === "done" && f.attachment).map((f) => f.attachment!);
  const target = room ? (to === "worker" ? `${room.agent ?? "the room"} (default, or start with an agent's name)` : `Aetheris (in ${room.name})`) : project ? (to === "worker" ? `${project} worker` : `Aetheris (about ${project})`) : "Aetheris";

  function remember(t: string) {
    const h = pushHistory(readHistory(localStorage.getItem(histKey(thread))), t);
    localStorage.setItem(histKey(thread), JSON.stringify(h));
    cursor.current = freshCursor();
  }

  function submit() {
    if (uploading) return;
    const raw = text.trim();
    const p = agent ? ({ kind: "text", text: raw } as ReturnType<typeof parseSlash>) : parseSlash(raw, !!project);
    if (p.kind === "unknown" && !ready.length) {
      setNote(`Unknown command /${p.name}. Type // to send text that starts with a slash.`);
      return;
    }
    if (p.kind === "command") {
      remember(raw);
      setText("");
      setNote("");
      if (p.name === "clear-draft") {
        setFiles([]);
        return;
      }
      if (p.name === "ask" && !p.arg) {
        setText("/ask ");
        setNote("Type the question after /ask.");
        return;
      }
      onCommand(p.name, p.arg);
      return;
    }
    const body = p.kind === "text" ? p.text : raw;
    if (!body && !ready.length) return;
    onSend(body, project || room ? to : undefined, ready);
    remember(body);
    setText("");
    setFiles([]);
    setNote("");
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    if (menu.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setMenuSel((sel + (e.key === "ArrowDown" ? 1 : menu.length - 1)) % menu.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && text.trim() !== `/${menu[sel].name}`)) {
        e.preventDefault();
        setText(completeSlash(menu[sel]));
        setMenuSel(0);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenuOff(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === "Tab" && e.shiftKey && project) {
      e.preventDefault();
      setTo((t) => (t === "worker" ? "aetheris" : "worker"));
      return;
    }
    // History: ↑ in an empty box (or while browsing, from the first line), ↓ back down.
    const browsing = cursor.current.index != null;
    if (e.key === "ArrowUp" && !e.shiftKey && (text === "" || (browsing && !el.value.slice(0, el.selectionStart).includes("\n")))) {
      const r = historyUp(readHistory(localStorage.getItem(histKey(thread))), cursor.current, text);
      if (r) {
        e.preventDefault();
        cursor.current = r.cursor;
        setText(r.text);
      }
      return;
    }
    if (e.key === "ArrowDown" && !e.shiftKey && browsing && !el.value.slice(el.selectionEnd).includes("\n")) {
      const r = historyDown(readHistory(localStorage.getItem(histKey(thread))), cursor.current);
      if (r) {
        e.preventDefault();
        cursor.current = r.cursor;
        setText(r.text);
      }
    }
  }

  return (
    <div className="dp">
      {menu.length ? (
        <ul className="dp-menu" role="listbox" aria-label="Commands">
          {menu.map((c, i) => (
            <li key={c.name} role="option" aria-selected={i === sel}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); setText(completeSlash(c)); setMenuSel(0); area.current?.focus(); }} onMouseEnter={() => setMenuSel(i)}>
                <span className="dp-menu__name">/{c.name}{c.arg ? ` ${c.arg}` : ""}</span>
                <span className="dp-menu__hint">{c.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.length ? (
        <div className="composer__files dp-files">
          {files.map((f) => (
            <div key={f.key} className="composer__file" data-state={f.state} title={f.error ?? f.name}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {f.image ? <img src={f.url} alt={f.name} /> : <span className="composer__doc">{f.name}</span>}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))}><XIcon /></button>
            </div>
          ))}
        </div>
      ) : null}
      <div
        className="dp-box"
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
        onClick={() => area.current?.focus()}
      >
        <span className="dp-gt" aria-hidden>&gt;</span>
        <textarea
          ref={area}
          rows={1}
          value={text}
          spellCheck
          placeholder={agent ? `Message ${agent}` : room ? (to === "worker" ? `Message ${room.name} (as yourself)` : `Ask Aetheris in ${room.name}`) : project ? (to === "worker" ? `Message the ${project} worker` : `Ask Aetheris about ${project}`) : "Message Aetheris"}
          aria-label={`Message to ${target}`}
          onChange={(e) => {
            setText(e.target.value);
            setMenuOff(false);
            setMenuSel(0);
            if (note && !e.target.value) setNote("");
          }}
          onPaste={(e) => {
            const imgs = [...e.clipboardData.files].filter((f) => sendType(f) != null);
            if (imgs.length) {
              e.preventDefault();
              addFiles(imgs.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now()}-${i}.${f.type.split("/")[1]}`, { type: f.type }))));
            }
          }}
          onKeyDown={onKey}
        />
        <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
        <button type="button" className="dp-attach" aria-label="Attach images" title="Attach images (or paste / drop them)" onClick={(e) => { e.stopPropagation(); fileInput.current?.click(); }}>
          <ImageIcon />
        </button>
      </div>
      <div className="dp-meta">
        {agent ? (
          <span className="dp-target">→ to <b>{agent}</b></span>
        ) : project ? (
          <button type="button" className="dp-target" onClick={() => setTo((t) => (t === "worker" ? "aetheris" : "worker"))} title="Switch target (Shift+Tab)">
            → to <b>{target}</b>{workerLabel && to === "worker" ? <span className="dp-target__w"> {workerLabel}</span> : null} <span className="dp-key">⇧⇥</span>
          </button>
        ) : (
          <span className="dp-target">→ to <b>Aetheris</b></span>
        )}
        {escArmed ? <span className="dp-warn">Esc again to interrupt</span> : note ? <span className="dp-warn">{note}</span> : uploading ? <span>Uploading…</span> : null}
        <span className="dp-hints">{agent ? "Enter send · ⇧Enter newline · ↑ history" : "Enter send · ⇧Enter newline · / commands · ↑ history"}</span>
      </div>
    </div>
  );
});
