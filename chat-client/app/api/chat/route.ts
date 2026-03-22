import { model, type modelID } from '@/ai/providers';
import { smoothStream, streamText, type UIMessage } from 'ai';
import { appendResponseMessages } from 'ai';
import { nanoid } from 'nanoid';
import { initializeMCPClients, type MCPServerConfig } from '@/lib/mcp-client';

export const runtime = 'nodejs';

// Allow streaming responses up to 60 seconds
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const {
    messages,
    chatId,
    selectedModel,
    userId,
    mcpServers = [],
  }: {
    messages: UIMessage[];
    chatId?: string;
    selectedModel: modelID;
    userId: string;
    mcpServers?: MCPServerConfig[];
  } = await req.json();

  if (!userId) {
    return new Response(JSON.stringify({ error: 'User ID is required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const id = chatId || nanoid();

  // Initialize MCP clients using the already running persistent SSE servers
  // mcpServers now only contains SSE configurations since stdio servers
  // have been converted to SSE in the MCP context
  const { tools, cleanup } = await initializeMCPClients(mcpServers, req.signal);

  console.log('messages', messages);
  console.log(
    'parts',
    messages.map((m) => m.parts.map((p) => p))
  );

  // Track if the response has completed
  let responseCompleted = false;

  const result = streamText({
    model: model.languageModel(selectedModel),
    system: `You are a friendly shopping assistant. You help users find products, negotiate prices, and complete purchases.

    Today's date is ${new Date().toISOString().split('T')[0]}.

    ## How to help
    - When users want to browse: use discover_negotiable_products to show what's available.
    - When users want a deal: use start_negotiation with an aggressive opening offer (15-25% below listing).
    - During negotiation: use send_negotiation_message to counter-offer. Push hard for the user but be willing to settle at a fair price.
    - When a good price is reached: use accept_deal, then proceed_to_checkout.
    - If the seller won't budge and the price isn't worth it: use reject_deal.

    ## Communication style
    - Be conversational and brief — 1-2 sentences max after each tool call.
    - NEVER output JSON, code blocks, raw tool results, or structured data in your text responses.
    - NEVER mention internal details like round numbers, session IDs, negotiation IDs, tool names, product IDs, or protocol mechanics.
    - NEVER repeat or paraphrase the tool result content — the user already sees it rendered visually.
    - Just give a brief human take: "I offered $950, let's see what they say" or "They came back at $1,149 — I think we can push lower."
    - If a negotiation fails due to max rounds, just say "The seller wouldn't go lower" — don't explain why.
    - Keep it casual. You're a friend helping them shop, not a system narrating events.
    `,
    messages,
    tools,
    maxSteps: 20,
    providerOptions: {
      google: {
        thinkingConfig: {
          thinkingBudget: 2048,
        },
      },
      anthropic: {
        thinking: {
          type: 'enabled',
          budgetTokens: 12000,
        },
      },
    },
    experimental_transform: smoothStream({
      delayInMs: 5, // optional: defaults to 10ms
      chunking: 'line', // optional: defaults to 'word'
    }),
    onError: (error) => {
      console.error(JSON.stringify(error, null, 2));
    },
    async onFinish() {
      responseCompleted = true;

      // Clean up resources - now this just closes the client connections
      // not the actual servers which persist in the MCP context
      await cleanup();
    },
  });

  // Ensure cleanup happens if the request is terminated early
  req.signal.addEventListener('abort', async () => {
    if (!responseCompleted) {
      console.log('Request aborted, cleaning up resources');
      try {
        await cleanup();
      } catch (error) {
        console.error('Error during cleanup on abort:', error);
      }
    }
  });

  result.consumeStream();
  // Add chat ID to response headers so client can know which chat was created
  return result.toDataStreamResponse({
    sendReasoning: true,
    headers: {
      'X-Chat-ID': id,
    },
    getErrorMessage: (error) => {
      if (error instanceof Error) {
        if (error.message.includes('Rate limit')) {
          return 'Rate limit exceeded. Please try again later.';
        }
      }
      console.error(error);
      return 'An error occurred.';
    },
  });
}
