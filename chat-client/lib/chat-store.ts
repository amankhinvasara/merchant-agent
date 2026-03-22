/**
 * In-memory chat store — replaces Drizzle/PostgreSQL for local development.
 * Chat history is lost on server restart (fine for demos).
 */

import {
  type Chat,
  type Message,
  type MessagePart,
  type DBMessage,
} from "./db/schema";
import { nanoid } from "nanoid";

type AIMessage = {
  role: string;
  content: string | any[];
  id?: string;
  parts?: MessagePart[];
};

type UIMessage = {
  id: string;
  role: string;
  content: string;
  parts: MessagePart[];
  createdAt?: Date;
};

type SaveChatParams = {
  id?: string;
  userId: string;
  messages?: any[];
  title?: string;
};

type ChatWithMessages = Chat & {
  messages: Message[];
};

// ── In-memory storage ──

const chatStore = new Map<string, Chat>();
const messageStore = new Map<string, Message[]>(); // chatId → messages

// ── Converters ──

export function convertToDBMessages(
  aiMessages: AIMessage[],
  chatId: string
): DBMessage[] {
  return aiMessages.map((msg) => {
    const messageId = msg.id || nanoid();

    if (msg.parts) {
      return { id: messageId, chatId, role: msg.role, parts: msg.parts, createdAt: new Date() };
    }

    let parts: MessagePart[];
    if (typeof msg.content === "string") {
      parts = [{ type: "text", text: msg.content }];
    } else if (Array.isArray(msg.content) && msg.content.every((item) => typeof item === "object" && item !== null)) {
      parts = msg.content as MessagePart[];
    } else {
      parts = [{ type: "text", text: JSON.stringify(msg.content) }];
    }

    return { id: messageId, chatId, role: msg.role, parts, createdAt: new Date() };
  });
}

export function convertToUIMessages(dbMessages: Array<Message>): Array<UIMessage> {
  return dbMessages.map((message) => ({
    id: message.id,
    parts: message.parts as MessagePart[],
    role: message.role as string,
    content: getTextContent(message),
    createdAt: message.createdAt,
  }));
}

export function getTextContent(message: Message): string {
  try {
    const parts = message.parts as MessagePart[];
    return parts
      .filter((part) => part.type === "text" && part.text)
      .map((part) => part.text)
      .join("\n");
  } catch {
    return "";
  }
}

// ── CRUD ──

export async function saveChat({ id, userId, messages: aiMessages, title }: SaveChatParams) {
  const chatId = id || nanoid();

  let chatTitle = title;
  if (aiMessages && aiMessages.length > 0 && (!chatTitle || chatTitle === "New Chat")) {
    const firstUserMessage = aiMessages.find((m) => m.role === "user");
    if (firstUserMessage) {
      if (firstUserMessage.parts && Array.isArray(firstUserMessage.parts)) {
        const textParts = firstUserMessage.parts.filter((p: MessagePart) => p.type === "text" && p.text);
        chatTitle = textParts.length > 0 ? (textParts[0].text?.slice(0, 50) || "New Chat") : "New Chat";
      } else if (typeof firstUserMessage.content === "string") {
        chatTitle = firstUserMessage.content.slice(0, 50);
      }
    }
  }
  chatTitle = chatTitle || "New Chat";

  const existing = chatStore.get(chatId);
  if (existing && existing.userId === userId) {
    existing.title = chatTitle;
    existing.updatedAt = new Date();
  } else {
    chatStore.set(chatId, {
      id: chatId,
      userId,
      title: chatTitle,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  return { id: chatId };
}

export async function getChats(userId: string) {
  const results = Array.from(chatStore.values())
    .filter((c) => c.userId === userId)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return results;
}

export async function getChatById(id: string, userId: string): Promise<ChatWithMessages | null> {
  const chat = chatStore.get(id);
  if (!chat || chat.userId !== userId) return null;

  const chatMessages = (messageStore.get(id) || [])
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  return { ...chat, messages: chatMessages };
}

export async function deleteChat(id: string, userId: string) {
  const chat = chatStore.get(id);
  if (chat && chat.userId === userId) {
    chatStore.delete(id);
    messageStore.delete(id);
  }
}
