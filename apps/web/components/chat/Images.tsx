// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { useCallback, useEffect, useState } from "react";
import { BackIcon, DownloadIcon, XIcon } from "@/components/icons";
import type { Attachment } from "@/lib/timeline";

export const attachmentUrl = (a: Attachment) => a.url ?? `/api/a/attachments/${encodeURIComponent(a.id)}`;

/** Images under a message (or a tool result): a wrapping row of thumbnails; a tap opens the viewer. */
export function ImageStrip({ images: all, compact = false }: { images: Attachment[]; compact?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  // Documents (PDF, text) are listed by name and download; images show as thumbnails.
  const images = all.filter((a) => !a.mime || a.mime.startsWith("image/"));
  const docs = all.filter((a) => a.mime && !a.mime.startsWith("image/"));
  if (!all.length) return null;
  return (
    <>
      {docs.length ? (
        <div className="docs">
          {docs.map((a) => (
            <a key={a.id} className="docs__item" href={attachmentUrl(a)} download={a.name} title={`${a.name} · ${a.mime}`}>
              <span className="docs__kind">{a.mime === "application/pdf" ? "PDF" : "TXT"}</span>
              <span className="docs__name">{a.name}</span>
              <span className="docs__size">{fmtSize(a.size)}</span>
            </a>
          ))}
        </div>
      ) : null}
      {images.length ? <div className={`imgs${compact ? " imgs--compact" : ""}`}>
        {images.map((a, i) => (
          <button key={a.id} type="button" className="imgs__item" onClick={() => setOpen(i)} aria-label={`Open image ${a.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={attachmentUrl(a)} alt={a.name} loading="lazy" width={a.width ?? undefined} height={a.height ?? undefined} />
          </button>
        ))}
      </div> : null}
      {open != null ? <Lightbox images={images} start={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Full-screen viewer: one image at a time, arrows / swipe between them, Save, Esc to close. */
export function Lightbox({ images, start, onClose }: { images: Attachment[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [zoom, setZoom] = useState(false);
  const a = images[i];
  const go = useCallback((d: number) => {
    setZoom(false);
    setI((x) => (x + d + images.length) % images.length);
  }, [images.length]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", k);
      document.body.style.overflow = prev;
    };
  }, [go, onClose]);
  const [touchX, setTouchX] = useState<number | null>(null);
  if (!a) return null;
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={a.name} onClick={onClose}>
      <div className="lightbox__bar" onClick={(e) => e.stopPropagation()}>
        <span className="lightbox__name">{a.name}{images.length > 1 ? ` · ${i + 1} / ${images.length}` : ""}</span>
        <a className="icon-btn" href={attachmentUrl(a)} download={a.name} aria-label="Save image"><DownloadIcon /> Save</a>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><XIcon /></button>
      </div>
      <div
        className={`lightbox__stage${zoom ? " lightbox__stage--zoom" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => setTouchX(e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touchX == null || zoom) return;
          const dx = e.changedTouches[0].clientX - touchX;
          if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
          setTouchX(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={attachmentUrl(a)} alt={a.name} onClick={() => setZoom(!zoom)} />
      </div>
      {images.length > 1 ? (
        <>
          <button type="button" className="lightbox__nav lightbox__nav--prev icon-btn" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous image"><BackIcon /></button>
          <button type="button" className="lightbox__nav lightbox__nav--next icon-btn" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next image"><span className="flip"><BackIcon /></span></button>
        </>
      ) : null}
    </div>
  );
}

/** "12 KB", "3.4 MB". */
function fmtSize(n: number | null | undefined): string {
  if (!n) return "";
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
