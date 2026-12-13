// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
"use client";

import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyIcon } from "@/components/icons";

function Pre({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = extract(children);
  return (
    <pre>
      <button
        type="button"
        className="icon-btn copy-btn"
        data-variant="ghost"
        aria-label={copied ? "Copied" : "Copy code"}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "Copied" : <CopyIcon />}
      </button>
      {children}
    </pre>
  );
}

function extract(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extract).join("");
  if (node && typeof node === "object" && "props" in node) return extract((node as { props: { children?: React.ReactNode } }).props.children);
  return "";
}

/** Markdown from Aetheris and its workers. No raw HTML; links open in a new tab. */
export const Markdown = memo(function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className={`md${streaming ? " caret" : ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: Pre,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
          img: ({ alt }) => <span>[image: {alt}]</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
