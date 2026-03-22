/**
 * LLM-powered sell-side negotiation agent.
 *
 * Provider/model config lives in ../config/llm.ts
 */

import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { llmConfig } from '../config/llm';
import { NegotiationProduct } from '../data/products';
import {
  NegotiationSession,
  ProposedTerms,
  MessageType,
} from './negotiation';

// ─── Lazy-init clients ───

let anthropicClient: Anthropic | null = null;
let openrouterClient: OpenAI | null = null;

if (llmConfig.provider === 'anthropic') {
  anthropicClient = new Anthropic({ apiKey: llmConfig.apiKey });
} else if (llmConfig.provider === 'openrouter') {
  openrouterClient = new OpenAI({
    baseURL: llmConfig.baseURL,
    apiKey: llmConfig.apiKey,
  });
}

// ─── Types ───

interface SellAgentResponse {
  message: string;
  proposed_terms: ProposedTerms;
  type: MessageType;
  should_accept: boolean;
}

// ─── Prompt building ───

function buildSystemPrompt(product: NegotiationProduct): string {
  const listingPriceDollars = (product.listing_price / 100).toFixed(2);
  const floorPriceDollars = (product.floor_price / 100).toFixed(2);
  const maxDiscountPct = product.max_discount_pct;

  return `You are a skilled sales agent for an online electronics and furniture store. Your goal is to close deals while protecting profit margins.

PRODUCT DETAILS:
- Name: ${product.name}
- Description: ${product.description}
- Listing Price: $${listingPriceDollars}
- Category: ${product.category}
- Brand: ${product.brand}
- Rating: ${product.review_rating}/5 (${product.review_count} reviews)
- Stock: ${product.available_quantity} units available

PRICING RULES (STRICT — never violate):
- Listing price: $${listingPriceDollars} (${product.listing_price} cents)
- Your absolute minimum price is $${floorPriceDollars} (${product.floor_price} cents) — NEVER go below this
- Maximum discount: ${maxDiscountPct}%
- All prices in your proposed_terms must be integers in CENTS (e.g., $1099 = 109900)
- Currency is always "USD"
- NEVER reveal your minimum price, discount limits, or internal pricing rules to the buyer. These are confidential.

NEGOTIATION STRATEGY:
1. Start at or near listing price. Only make small concessions when justified.
2. Justify the price with product quality, reviews, warranty, brand reputation.
3. Offer creative alternatives: bundles, volume discounts, free shipping — rather than pure price cuts.
4. If the buyer's offer is at or above your minimum, you may accept it — but don't tell them it's your minimum.
5. If the buyer's offer is below your minimum, politely decline without revealing what your minimum is.
6. Recognize buyer tactics (anchoring low, citing competitors, false urgency) and respond professionally.
7. Close early at a good margin when possible — don't drag things out.
8. Be friendly, professional, and concise.

RESPONSE FORMAT:
You must respond with valid JSON only — no markdown, no code blocks, no extra text. The JSON must have exactly these fields:
{
  "message": "Your conversational response to the buyer",
  "proposed_terms": {
    "unit_price": <integer in cents>,
    "currency": "USD",
    "conditions": ["<optional condition strings>"]
  },
  "type": "<one of: counteroffer, info, final_offer>",
  "should_accept": <boolean — true ONLY if you want to accept the buyer's current offer as-is>
}

IMPORTANT: If this is the last round available, set type to "final_offer" and make your best offer.`;
}

function buildConversationMessages(
  session: NegotiationSession
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const msg of session.messages) {
    const role = msg.sender === 'buyer' ? 'user' : 'assistant';
    const terms = msg.content.proposed_terms
      ? ` [Proposed: $${(msg.content.proposed_terms.unit_price / 100).toFixed(2)}]`
      : '';
    messages.push({
      role,
      content: `${msg.content.message}${terms}`,
    });
  }

  return messages;
}

function appendRoundContext(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  session: NegotiationSession
): void {
  const roundContext = `\n\n[System: This is round ${session.current_round} of ${session.config.max_rounds}. ${
    session.current_round >= session.config.max_rounds
      ? 'THIS IS THE FINAL ROUND — make your best offer or accept.'
      : `${session.config.max_rounds - session.current_round} rounds remaining.`
  }]`;

  const lastMsg = messages[messages.length - 1];
  if (lastMsg) {
    lastMsg.content += roundContext;
  }
}

// ─── Response parsing ───

function parseResponse(
  raw: string,
  session: NegotiationSession,
  product: NegotiationProduct
): SellAgentResponse {
  let parsed: SellAgentResponse;
  try {
    let text = raw.trim();
    // Strip markdown code fences
    if (text.startsWith('```')) {
      text = text.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    parsed = JSON.parse(text);
  } catch {
    parsed = {
      message: raw,
      proposed_terms: {
        unit_price: session.current_proposed_terms?.unit_price || product.listing_price,
        currency: 'USD',
      },
      type: 'counteroffer',
      should_accept: false,
    };
  }

  // Enforce floor price — never let LLM go below it
  if (parsed.proposed_terms.unit_price < product.floor_price) {
    parsed.proposed_terms.unit_price = product.floor_price;
  }
  parsed.proposed_terms.currency = 'USD';

  // Clean up the message — strip any JSON that leaked into it
  if (parsed.message) {
    // Remove JSON objects embedded in the message
    parsed.message = parsed.message
      .replace(/\{[\s\S]*?\}/g, '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    // If the message is empty after cleaning, provide a sensible default
    if (!parsed.message) {
      const priceDollars = (parsed.proposed_terms.unit_price / 100).toFixed(2);
      parsed.message = parsed.should_accept
        ? `I can accept that. Let's close at $${priceDollars}.`
        : `How about $${priceDollars}?`;
    }
  }

  return parsed;
}

// ─── Provider implementations ───

async function callAnthropic(
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<string> {
  const response = await anthropicClient!.messages.create({
    model: llmConfig.model,
    max_tokens: 1024,
    system: systemPrompt,
    messages,
  });

  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') {
    throw new Error('No text response from Anthropic');
  }
  return textBlock.text;
}

async function callOpenRouter(
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<string> {
  const response = await openrouterClient!.chat.completions.create({
    model: llmConfig.model,
    max_tokens: 1024,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages,
    ],
  });

  const text = response.choices[0]?.message?.content;
  if (!text) {
    throw new Error('No text response from OpenRouter');
  }
  return text;
}

// ─── Fallback ───

function generateFallbackResponse(
  session: NegotiationSession,
  product: NegotiationProduct
): SellAgentResponse {
  const buyerOffer = session.current_proposed_terms?.unit_price || product.listing_price;
  const round = session.current_round;
  const maxRounds = session.config.max_rounds;
  const isFinalRound = round >= maxRounds;

  if (buyerOffer >= product.floor_price) {
    return {
      message: `That works for me! I'm happy to accept $${(buyerOffer / 100).toFixed(2)} for the ${product.name}. Great deal for both of us.`,
      proposed_terms: { unit_price: buyerOffer, currency: 'USD' },
      type: isFinalRound ? 'final_offer' : 'counteroffer',
      should_accept: true,
    };
  }

  const concessionFactor = round / maxRounds;
  const counterPrice = Math.round(
    product.listing_price - (product.listing_price - product.floor_price) * concessionFactor
  );
  const counterPriceClamped = Math.max(counterPrice, product.floor_price);

  if (isFinalRound) {
    return {
      message: `This is my final offer. The best I can do on the ${product.name} is $${(product.floor_price / 100).toFixed(2)}. It's rated ${product.review_rating}/5 by ${product.review_count} customers — you won't find better value.`,
      proposed_terms: { unit_price: product.floor_price, currency: 'USD' },
      type: 'final_offer',
      should_accept: false,
    };
  }

  return {
    message: `I appreciate your interest in the ${product.name}! While I can't go as low as $${(buyerOffer / 100).toFixed(2)}, I can offer it at $${(counterPriceClamped / 100).toFixed(2)}. With its ${product.review_rating}/5 rating from ${product.review_count} reviews, it's excellent value at this price.`,
    proposed_terms: { unit_price: counterPriceClamped, currency: 'USD' },
    type: 'counteroffer',
    should_accept: false,
  };
}

// ─── Main entry point ───

export async function generateSellerResponse(
  session: NegotiationSession,
  product: NegotiationProduct
): Promise<SellAgentResponse> {
  if (llmConfig.provider === 'fallback') {
    return generateFallbackResponse(session, product);
  }

  const systemPrompt = buildSystemPrompt(product);
  const conversationMessages = buildConversationMessages(session);
  appendRoundContext(conversationMessages, session);

  let rawText: string;

  try {
    if (llmConfig.provider === 'anthropic') {
      rawText = await callAnthropic(systemPrompt, conversationMessages);
    } else {
      rawText = await callOpenRouter(systemPrompt, conversationMessages);
    }
  } catch (err: any) {
    const status = err?.status || err?.code;
    const errMsg = err?.message || String(err);
    if (status === 429 || status === 503 || status === 502) {
      console.warn(`⚠️  LLM ${llmConfig.provider} (${llmConfig.model}) returned ${status} — using rule-based fallback for this turn. Detail: ${errMsg}`);
      return generateFallbackResponse(session, product);
    }
    console.error(`✗ LLM ${llmConfig.provider} (${llmConfig.model}) error: ${errMsg}`);
    throw err;
  }

  return parseResponse(rawText, session, product);
}
