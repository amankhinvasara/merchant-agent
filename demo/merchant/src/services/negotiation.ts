/**
 * Negotiation session management — in-memory store
 */

import { v4 as uuidv4 } from 'uuid';
import { getProductById, NegotiationProduct } from '../data/products';

// --- Types ---

export type NegotiationStatus =
  | 'open'
  | 'in_progress'
  | 'accepted'
  | 'rejected'
  | 'expired';

export type MessageType =
  | 'offer'
  | 'counteroffer'
  | 'question'
  | 'info'
  | 'final_offer';

export type Sender = 'buyer' | 'seller';

export interface ProposedTerms {
  unit_price: number; // cents
  currency?: string;
  min_quantity?: number;
  quantity?: number;
  conditions?: string[];
  [key: string]: unknown;
}

export interface NegotiationMessage {
  negotiation_id: string;
  round: number;
  sender: Sender;
  type: MessageType;
  content: {
    message: string;
    proposed_terms?: ProposedTerms;
  };
  metadata: {
    timestamp: string;
    round_of: number;
    round_expires_at: string;
  };
}

export interface NegotiationSession {
  id: string;
  status: NegotiationStatus;
  product_id: string;
  buyer_id: string;
  config: {
    max_rounds: number;
    round_timeout_seconds: number;
  };
  current_round: number;
  messages: NegotiationMessage[];
  initial_listing_price: number;
  current_proposed_terms: {
    unit_price: number;
    currency: string;
    proposed_by: Sender;
  } | null;
  agreed_terms: ProposedTerms | null;
  checkout_hint: {
    negotiation_id: string;
    apply_to_checkout: boolean;
    override_line_item_price: number;
  } | null;
  created_at: string;
}

// --- In-memory store ---

const sessions = new Map<string, NegotiationSession>();

// Round expiry timers
const expiryTimers = new Map<string, NodeJS.Timeout>();

function scheduleExpiry(sessionId: string, timeoutSeconds: number) {
  clearExpiry(sessionId);
  const timer = setTimeout(() => {
    const session = sessions.get(sessionId);
    if (session && session.status !== 'accepted' && session.status !== 'rejected') {
      session.status = 'expired';
    }
  }, timeoutSeconds * 1000);
  expiryTimers.set(sessionId, timer);
}

function clearExpiry(sessionId: string) {
  const existing = expiryTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    expiryTimers.delete(sessionId);
  }
}

// --- Public API ---

export function createSession(
  productId: string,
  buyerId: string,
  initialOffer: { message: string; proposed_terms?: ProposedTerms }
): NegotiationSession {
  const product = getProductById(productId);
  if (!product) {
    throw new Error(`Product not found: ${productId}`);
  }
  if (!product.negotiation_enabled) {
    throw new Error(`Negotiation is not enabled for product: ${productId}`);
  }

  const id = `neg_${uuidv4().replace(/-/g, '').slice(0, 12)}`;
  const now = new Date();
  const timeoutSeconds = 60;
  const expiresAt = new Date(now.getTime() + timeoutSeconds * 1000);

  const firstMessage: NegotiationMessage = {
    negotiation_id: id,
    round: 1,
    sender: 'buyer',
    type: 'offer',
    content: {
      message: initialOffer.message,
      proposed_terms: initialOffer.proposed_terms,
    },
    metadata: {
      timestamp: now.toISOString(),
      round_of: product.max_rounds,
      round_expires_at: expiresAt.toISOString(),
    },
  };

  const session: NegotiationSession = {
    id,
    status: 'open',
    product_id: productId,
    buyer_id: buyerId,
    config: {
      max_rounds: product.max_rounds,
      round_timeout_seconds: timeoutSeconds,
    },
    current_round: 1,
    messages: [firstMessage],
    initial_listing_price: product.listing_price,
    current_proposed_terms: initialOffer.proposed_terms
      ? {
          unit_price: initialOffer.proposed_terms.unit_price,
          currency: initialOffer.proposed_terms.currency || 'USD',
          proposed_by: 'buyer',
        }
      : null,
    agreed_terms: null,
    checkout_hint: null,
    created_at: now.toISOString(),
  };

  sessions.set(id, session);
  scheduleExpiry(id, timeoutSeconds);
  return session;
}

export function getSession(id: string): NegotiationSession | undefined {
  return sessions.get(id);
}

export function addMessage(
  sessionId: string,
  sender: Sender,
  type: MessageType,
  content: { message: string; proposed_terms?: ProposedTerms }
): NegotiationMessage {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  if (session.status === 'accepted' || session.status === 'rejected' || session.status === 'expired') {
    throw new Error(`Session is already ${session.status}`);
  }

  // A "round" is a buyer→seller exchange pair.
  // Advance round when buyer starts a new turn (not on seller's response).
  const lastMessage = session.messages[session.messages.length - 1];
  if (sender === 'buyer' && lastMessage && lastMessage.sender === 'seller') {
    session.current_round++;
  }

  if (session.current_round > session.config.max_rounds) {
    throw new Error(`Maximum rounds (${session.config.max_rounds}) reached`);
  }

  session.status = 'in_progress';

  const now = new Date();
  const expiresAt = new Date(now.getTime() + session.config.round_timeout_seconds * 1000);

  const msg: NegotiationMessage = {
    negotiation_id: sessionId,
    round: session.current_round,
    sender,
    type,
    content,
    metadata: {
      timestamp: now.toISOString(),
      round_of: session.config.max_rounds,
      round_expires_at: expiresAt.toISOString(),
    },
  };

  session.messages.push(msg);

  if (content.proposed_terms) {
    session.current_proposed_terms = {
      unit_price: content.proposed_terms.unit_price,
      currency: content.proposed_terms.currency || 'USD',
      proposed_by: sender,
    };
  }

  scheduleExpiry(sessionId, session.config.round_timeout_seconds);
  return msg;
}

export function acceptSession(
  sessionId: string,
  _acceptedBy: Sender
): NegotiationSession {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  if (session.status === 'accepted' || session.status === 'rejected' || session.status === 'expired') {
    throw new Error(`Session is already ${session.status}`);
  }

  session.status = 'accepted';
  clearExpiry(sessionId);

  const terms: ProposedTerms = session.current_proposed_terms
    ? {
        unit_price: session.current_proposed_terms.unit_price,
        currency: session.current_proposed_terms.currency,
      }
    : {
        unit_price: session.initial_listing_price,
        currency: 'USD',
      };

  session.agreed_terms = terms;
  session.checkout_hint = {
    negotiation_id: sessionId,
    apply_to_checkout: true,
    override_line_item_price: terms.unit_price,
  };

  return session;
}

export function rejectSession(
  sessionId: string,
  _rejectedBy: Sender
): NegotiationSession {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  if (session.status === 'accepted' || session.status === 'rejected' || session.status === 'expired') {
    throw new Error(`Session is already ${session.status}`);
  }

  session.status = 'rejected';
  clearExpiry(sessionId);
  return session;
}

export function getProductForNegotiation(productId: string): NegotiationProduct | undefined {
  return getProductById(productId);
}
