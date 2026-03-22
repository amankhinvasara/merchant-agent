/**
 * Buyer-side MCP tools for negotiation
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MerchantSessionService } from '../services/MerchantSessionService.js';
import { z } from 'zod';

const MERCHANT_BASE_URL = process.env.MERCHANT_BASE_URL || 'http://localhost:4001';

async function merchantFetch(path: string, options: RequestInit = {}) {
  const url = `${MERCHANT_BASE_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body.error || `Merchant API error: ${res.status}`);
  }
  return body;
}

function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function registerNegotiationTools(
  server: McpServer,
  merchantService: MerchantSessionService,
  cartSessionId: string
) {
  // ─── discover_negotiable_products ───
  server.registerTool('discover_negotiable_products', {
    title: 'Discover Negotiable Products',
    description: `List products that support price negotiation. Returns product details including listing price,
max discount, and number of negotiation rounds allowed. Use this FIRST when the user wants to negotiate
or asks about negotiable products. Each product shows whether negotiation is enabled and the rules.`,
    inputSchema: {},
  }, async () => {
    const data = await merchantFetch('/negotiations/products');
    const products = data.products;

    const lines = products.map((p: any) => {
      const negotiable = p.negotiation_enabled
        ? `NEGOTIABLE (up to ${p.max_discount_pct}% off, ${p.max_rounds} rounds, fields: ${p.negotiable_fields.join(', ')})`
        : 'Fixed price — not negotiable';
      return [
        `**${p.name}** (${p.id})`,
        `  Price: ${formatPrice(p.listing_price)} | ${p.category} | ${p.brand}`,
        `  Rating: ${p.review_rating}/5 (${p.review_count} reviews) | Stock: ${p.available_quantity}`,
        `  Negotiation: ${negotiable}`,
        `  ${p.description}`,
      ].join('\n');
    });

    return {
      content: [{
        type: 'text' as const,
        text: `## Products Available for Negotiation\n\n${lines.join('\n\n')}`,
      }],
    };
  });

  // ─── start_negotiation ───
  server.registerTool('start_negotiation', {
    title: 'Start Negotiation',
    description: `Open a negotiation session for a specific product. You MUST provide a product_id
(from discover_negotiable_products), a message explaining why you want a lower price, and proposed_terms
with your initial offer price in cents. Be a savvy buyer: anchor 15-25% below listing price, mention
competitor prices, and explain your reasoning. The seller agent will respond with a counter-offer.`,
    inputSchema: {
      product_id: z.string().describe('The product ID to negotiate for (e.g. prod_laptop_pro)'),
      message: z.string().describe('Your opening negotiation message to the seller'),
      offer_price_cents: z.number().describe('Your initial offer price in cents (e.g. 99900 for $999.00)'),
    },
  }, async ({ product_id, message, offer_price_cents }) => {
    const data = await merchantFetch('/negotiations', {
      method: 'POST',
      body: JSON.stringify({
        product_id,
        buyer_id: 'mcp_buyer_agent',
        message,
        proposed_terms: {
          unit_price: offer_price_cents,
          currency: 'USD',
        },
      }),
    });

    const session = data;
    const lastSellerMsg = [...session.messages].reverse().find((m: any) => m.sender === 'seller');

    let summary = `## Negotiation Started\n`;
    summary += `**Session:** ${session.id}\n`;
    summary += `**Product:** ${session.product_id}\n`;
    summary += `**Status:** ${session.status}\n`;
    summary += `**Round:** ${session.current_round} of ${session.config.max_rounds}\n`;
    summary += `**Listing Price:** ${formatPrice(session.initial_listing_price)}\n`;
    summary += `**Your Offer:** ${formatPrice(offer_price_cents)}\n\n`;

    if (lastSellerMsg) {
      summary += `### Seller Response\n`;
      summary += `${lastSellerMsg.content.message}\n`;
      if (lastSellerMsg.content.proposed_terms) {
        summary += `**Seller's Price:** ${formatPrice(lastSellerMsg.content.proposed_terms.unit_price)}\n`;
      }
    }

    if (session.status === 'accepted') {
      summary += `\n### Deal Accepted!\n`;
      summary += `Agreed price: ${formatPrice(session.agreed_terms.unit_price)}\n`;
      summary += `Use **accept_deal** to confirm, then **proceed_to_checkout** to complete the purchase.`;
    }

    return {
      content: [{ type: 'text' as const, text: summary }],
    };
  });

  // ─── send_negotiation_message ───
  server.registerTool('send_negotiation_message', {
    title: 'Send Negotiation Message',
    description: `Send a counter-offer or message in an ongoing negotiation. Provide the negotiation_id,
your message, and optionally a new offer price. Be a tough but fair negotiator: cite specific reasons
for your price (competitor pricing, bulk intent, product age), and be willing to compromise but push
for value. If the seller's price is reasonable, consider accepting via accept_deal instead.`,
    inputSchema: {
      negotiation_id: z.string().describe('The negotiation session ID (e.g. neg_abc123)'),
      message: z.string().describe('Your negotiation message to the seller'),
      offer_price_cents: z.number().optional().describe('Your counter-offer price in cents (omit if just asking a question)'),
    },
  }, async ({ negotiation_id, message, offer_price_cents }) => {
    const body: any = { message };
    if (offer_price_cents !== undefined) {
      body.proposed_terms = {
        unit_price: offer_price_cents,
        currency: 'USD',
      };
    }

    const session = await merchantFetch(`/negotiations/${negotiation_id}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    });

    const lastSellerMsg = [...session.messages].reverse().find((m: any) => m.sender === 'seller');

    let summary = `## Negotiation Update\n`;
    summary += `**Session:** ${session.id}\n`;
    summary += `**Status:** ${session.status}\n`;
    summary += `**Round:** ${session.current_round} of ${session.config.max_rounds}\n\n`;

    if (lastSellerMsg) {
      summary += `### Seller Response\n`;
      summary += `${lastSellerMsg.content.message}\n`;
      if (lastSellerMsg.content.proposed_terms) {
        summary += `**Seller's Price:** ${formatPrice(lastSellerMsg.content.proposed_terms.unit_price)}\n`;
      }
    }

    if (session.status === 'accepted') {
      summary += `\n### Deal Accepted!\n`;
      summary += `Agreed price: ${formatPrice(session.agreed_terms.unit_price)}\n`;
      summary += `Use **proceed_to_checkout** to complete the purchase at the negotiated price.`;
    } else if (session.current_round >= session.config.max_rounds) {
      summary += `\n⚠️ **This is the final round.** You must accept or reject the deal.`;
    }

    return {
      content: [{ type: 'text' as const, text: summary }],
    };
  });

  // ─── accept_deal ───
  server.registerTool('accept_deal', {
    title: 'Accept Deal',
    description: `Accept the current terms of a negotiation. Use this when the seller's price is at or
below your target, or when you've reached a fair deal. After accepting, use proceed_to_checkout to
complete the purchase at the negotiated price.`,
    inputSchema: {
      negotiation_id: z.string().describe('The negotiation session ID to accept'),
    },
  }, async ({ negotiation_id }) => {
    const session = await merchantFetch(`/negotiations/${negotiation_id}/accept`, {
      method: 'POST',
      body: JSON.stringify({}),
    });

    let summary = `## Deal Accepted!\n`;
    summary += `**Session:** ${session.id}\n`;
    summary += `**Original Price:** ${formatPrice(session.initial_listing_price)}\n`;
    if (session.agreed_terms) {
      const savings = session.initial_listing_price - session.agreed_terms.unit_price;
      const savingsPct = ((savings / session.initial_listing_price) * 100).toFixed(1);
      summary += `**Agreed Price:** ${formatPrice(session.agreed_terms.unit_price)}\n`;
      summary += `**You Saved:** ${formatPrice(savings)} (${savingsPct}%)\n`;
    }
    summary += `\nThe negotiated price is locked in. Use **proceed_to_checkout** to complete your purchase.`;

    return {
      content: [{ type: 'text' as const, text: summary }],
    };
  });

  // ─── reject_deal ───
  server.registerTool('reject_deal', {
    title: 'Reject Deal',
    description: `Walk away from a negotiation. Use this when the seller won't meet your price
and you don't want to continue. The negotiation will be closed permanently.`,
    inputSchema: {
      negotiation_id: z.string().describe('The negotiation session ID to reject'),
    },
  }, async ({ negotiation_id }) => {
    const session = await merchantFetch(`/negotiations/${negotiation_id}/reject`, {
      method: 'POST',
      body: JSON.stringify({}),
    });

    return {
      content: [{
        type: 'text' as const,
        text: `## Negotiation Ended\n**Session:** ${session.id}\n**Status:** Rejected\n\nYou walked away from this negotiation. You can start a new negotiation for this or another product at any time.`,
      }],
    };
  });

  // ─── get_negotiation_status ───
  server.registerTool('get_negotiation_status', {
    title: 'Get Negotiation Status',
    description: `Check the current state of a negotiation session. Shows round number,
current offers, and full message history.`,
    inputSchema: {
      negotiation_id: z.string().describe('The negotiation session ID to check'),
    },
  }, async ({ negotiation_id }) => {
    const session = await merchantFetch(`/negotiations/${negotiation_id}`);

    let summary = `## Negotiation Status\n`;
    summary += `**Session:** ${session.id}\n`;
    summary += `**Product:** ${session.product_id}\n`;
    summary += `**Status:** ${session.status}\n`;
    summary += `**Round:** ${session.current_round} of ${session.config.max_rounds}\n`;
    summary += `**Listing Price:** ${formatPrice(session.initial_listing_price)}\n`;

    if (session.current_proposed_terms) {
      summary += `**Current Offer:** ${formatPrice(session.current_proposed_terms.unit_price)} (by ${session.current_proposed_terms.proposed_by})\n`;
    }

    if (session.agreed_terms) {
      summary += `**Agreed Price:** ${formatPrice(session.agreed_terms.unit_price)}\n`;
    }

    summary += `\n### Message History\n`;
    for (const msg of session.messages) {
      const label = msg.sender === 'buyer' ? '🛒 Buyer' : '🏪 Seller';
      const price = msg.content.proposed_terms
        ? ` [${formatPrice(msg.content.proposed_terms.unit_price)}]`
        : '';
      summary += `**${label}** (Round ${msg.round}): ${msg.content.message}${price}\n\n`;
    }

    return {
      content: [{ type: 'text' as const, text: summary }],
    };
  });

  // ─── proceed_to_checkout ───
  server.registerTool('proceed_to_checkout', {
    title: 'Proceed to Checkout',
    description: `After a negotiation is accepted, use this tool to add the product to the cart at the
negotiated price and begin the standard checkout flow. The negotiation must be in 'accepted' status.
After this, use collect_buyer_info and collect_payment_details to complete the purchase.`,
    inputSchema: {
      negotiation_id: z.string().describe('The accepted negotiation session ID'),
      quantity: z.number().optional().describe('Quantity to purchase (default: 1)'),
    },
  }, async ({ negotiation_id, quantity }) => {
    // Fetch the negotiation session to verify it's accepted
    const negSession = await merchantFetch(`/negotiations/${negotiation_id}`);

    if (negSession.status !== 'accepted') {
      return {
        content: [{
          type: 'text' as const,
          text: `Cannot proceed to checkout — negotiation status is "${negSession.status}". The negotiation must be accepted first.`,
        }],
      };
    }

    const agreedPrice = negSession.agreed_terms?.unit_price || negSession.initial_listing_price;
    const qty = quantity || 1;

    // Add the negotiated product to the cart via the merchant session service
    try {
      const checkoutSession = await merchantService.addItemsToCart(cartSessionId, [
        { id: negSession.product_id, quantity: qty },
      ]);

      let summary = `## Ready for Checkout\n`;
      summary += `**Product:** ${negSession.product_id}\n`;
      summary += `**Negotiated Price:** ${formatPrice(agreedPrice)}\n`;
      summary += `**Quantity:** ${qty}\n`;
      summary += `**Negotiation ID:** ${negotiation_id}\n\n`;
      summary += `The product has been added to your cart. `;
      summary += `Now use **collect_buyer_info** to enter your shipping details, `;
      summary += `then **collect_payment_details** to complete the purchase.\n\n`;
      summary += `**Note:** The checkout session price reflects the catalog price. `;
      summary += `The negotiated price (${formatPrice(agreedPrice)}) will be applied at final settlement via the checkout_hint.`;

      return {
        content: [{ type: 'text' as const, text: summary }],
      };
    } catch (err: any) {
      return {
        content: [{
          type: 'text' as const,
          text: `Failed to add product to cart: ${err.message}. The negotiated deal is still valid — try again.`,
        }],
      };
    }
  });
}
