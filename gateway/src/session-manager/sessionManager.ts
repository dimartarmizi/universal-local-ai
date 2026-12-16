import crypto from "node:crypto";
import type { ChatMessage } from "../model-adapter/openaiCompatible.js";

export interface Session {
  id: string;
  createdAt: string;
  messages: ChatMessage[];
}

export class SessionManager {
  private sessions = new Map<string, Session>();

  getOrCreate(sessionId?: string): Session {
    if (sessionId && this.sessions.has(sessionId)) {
      return this.sessions.get(sessionId)!;
    }
    const id = sessionId ?? crypto.randomUUID();
    const session: Session = {
      id,
      createdAt: new Date().toISOString(),
      messages: [
        {
          role: "system",
          content:
            "Kamu adalah asisten AI yang terhubung ke Universal Local AI Agent. Gunakan tools yang tersedia untuk membaca/mengedit file lokal dan mengontrol browser secara aman.",
        },
      ],
    };
    this.sessions.set(id, session);
    return session;
  }
}
