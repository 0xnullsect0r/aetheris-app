// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { ChatApp } from "@/components/chat/ChatApp";
import { pageOwner } from "@/lib/auth";

export const metadata = { title: "Chat" };

/** The chat lives in the layout so switching threads keeps the stream and every loaded thread. */
export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  await pageOwner();
  return (
    <>
      <ChatApp />
      {children}
    </>
  );
}
