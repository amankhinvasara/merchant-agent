"use client";

import type { Message as TMessage, UseChatHelpers } from "@ai-sdk/react";
import { Message } from "./message";
import { useScrollToBottom } from "@/lib/hooks/use-scroll-to-bottom";
import { useState, useCallback, useEffect, useRef, memo } from "react";

interface MessagesProps {
  messages: TMessage[];
  isLoading: boolean;
  status: "error" | "submitted" | "streaming" | "ready";
  append: UseChatHelpers['append'];
}

function PureMessages({ messages, isLoading, status, append }: MessagesProps) {
  const [containerRef, endRef] = useScrollToBottom();
  const [hiddenTools, setHiddenTools] = useState<Set<string>>(new Set());
  const lastToolCallRef = useRef<{ messageId: string; toolIndex: number } | null>(null);

  const handleToolInvoked = useCallback((parentMessageId: string, parentToolIndex: number) => {
    const toolKey = `${parentMessageId}-${parentToolIndex}`;
    setHiddenTools((prev) => {
      const newSet = new Set(prev);
      newSet.add(toolKey);
      return newSet;
    });
  }, []);

  // Detect new tool calls and hide previous tool invocations
  useEffect(() => {
    const allToolInvocations: Array<{ messageId: string; toolIndex: number }> = [];

    for (const message of messages) {
      if (message.role === 'assistant' && message.parts) {
        message.parts.forEach((part: any, index: number) => {
          if (part.type === 'tool-invocation') {
            allToolInvocations.push({ messageId: message.id, toolIndex: index });
          }
        });
      }
    }

    if (allToolInvocations.length === 0) return;

    const latestTool = allToolInvocations[allToolInvocations.length - 1];

    if (
      lastToolCallRef.current &&
      (lastToolCallRef.current.messageId !== latestTool.messageId ||
       lastToolCallRef.current.toolIndex !== latestTool.toolIndex)
    ) {
      setHiddenTools((prev) => {
        const newSet = new Set(prev);
        for (let i = 0; i < allToolInvocations.length - 1; i++) {
          const tool = allToolInvocations[i];
          newSet.add(`${tool.messageId}-${tool.toolIndex}`);
        }
        return newSet;
      });
    }

    lastToolCallRef.current = latestTool;
  }, [messages]);

  // Determine the last message index once
  const lastMessageIndex = messages.length - 1;

  return (
    <div
      className="h-full overflow-y-auto no-scrollbar"
      ref={containerRef}
    >
      <div className="max-w-lg sm:max-w-3xl mx-auto py-4">
        {messages.map((m, i) => (
          <Message
            key={m.id}
            isLatestMessage={i === lastMessageIndex}
            isLoading={isLoading}
            message={m}
            status={i === lastMessageIndex ? status : "ready"}
            append={append}
            hiddenTools={hiddenTools}
            onToolInvoked={handleToolInvoked}
          />
        ))}
        <div className="h-1" ref={endRef} />
      </div>
    </div>
  );
}

export const Messages = memo(PureMessages, (prev, next) => {
  // Only re-render when messages array identity changes, or status/loading changes
  if (prev.messages !== next.messages) return false;
  if (prev.status !== next.status) return false;
  if (prev.isLoading !== next.isLoading) return false;
  return true;
});
