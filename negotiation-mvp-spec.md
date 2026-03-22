# Agentic Commerce Negotiation Protocol — MVP Spec

## Overview

A negotiation capability for agentic commerce that sits **between product selection and checkout**. Compatible with ACP's extension model. The merchant declares negotiation support via capability discovery; the buyer agent initiates a bounded, free-form negotiation session; the agreed terms feed into a standard ACP checkout.

---

## 1. Protocol Design

### 1.1 Capability Declaration

The merchant advertises negotiation support alongside its other capabilities. This follows the ACP capability negotiation pattern (`rfc.capability_negotiation.md`).

```json
{
  "capabilities": {
    "negotiation": {
      "version": "2026-03-21",
      "config": {
        "max_rounds": 5,
        "negotiable_fields": ["price", "quantity", "shipping"],
        "round_timeout_seconds": 60,
        "allow_counteroffers": true
      }
    }
  }
}
```

**Design note:** `max_rounds` is the protocol-level bound. The sell-side agent may choose to accept, reject, or counter at any round. The buyer knows upfront how many rounds they have to work with.

### 1.2 Negotiation Session Lifecycle

```
POST /negotiations                    → Create session (buyer opens)
POST /negotiations/:id/messages       → Send a message (either party)
GET  /negotiations/:id                → Get current session state
POST /negotiations/:id/accept         → Accept current terms (either party)
POST /negotiations/:id/reject         → Walk away (either party)
```

States: `open` → `in_progress` → `accepted` | `rejected` | `expired`

A round expires if no response is received within `round_timeout_seconds`. The session itself expires if any single round times out — this keeps enforcement simple and stateless.

### 1.3 Message Schema

Each round is a **message** with free-form structured content. The protocol doesn't prescribe what the agents say to each other — it provides a typed envelope.

```json
{
  "negotiation_id": "neg_abc123",
  "round": 2,
  "sender": "seller",
  "type": "counteroffer",
  "content": {
    "message": "I can do $85 if you buy 2 or more units.",
    "proposed_terms": {
      "unit_price": 8500,
      "currency": "USD",
      "min_quantity": 2,
      "conditions": ["Bundle discount applied"]
    }
  },
  "metadata": {
    "timestamp": "2026-03-21T10:30:00Z",
    "round_of": 5,
    "round_expires_at": "2026-03-21T10:31:00Z"
  }
}
```

**Message types:** `offer`, `counteroffer`, `question`, `info`, `final_offer`

The `proposed_terms` object is intentionally flexible — it's a key-value bag that both agents can extend. The only required field is `unit_price` (integer, cents). Everything else is optional and free-form.

### 1.4 Session Object

```json
{
  "id": "neg_abc123",
  "status": "in_progress",
  "product_id": "prod_shirt_blue_m",
  "buyer_id": "agent_buyer_001",
  "config": {
    "max_rounds": 5,
    "round_timeout_seconds": 60
  },
  "current_round": 2,
  "messages": [ ... ],
  "initial_listing_price": 10000,
  "current_proposed_terms": {
    "unit_price": 8500,
    "currency": "USD",
    "proposed_by": "seller"
  },
  "agreed_terms": null,
  "created_at": "2026-03-21T10:28:00Z"
}
```

### 1.5 Negotiation → Checkout Handoff

When either party calls `POST /negotiations/:id/accept`:
1. The session status becomes `accepted`
2. The response includes an `agreed_terms` object and a `checkout_hint`:

```json
{
  "status": "accepted",
  "agreed_terms": {
    "unit_price": 8500,
    "currency": "USD",
    "quantity": 2
  },
  "checkout_hint": {
    "negotiation_id": "neg_abc123",
    "apply_to_checkout": true,
    "override_line_item_price": 8500
  }
}
```

The buyer agent then creates a standard ACP checkout session, passing `checkout_hint.negotiation_id` as metadata. The merchant validates that the negotiation is `accepted` and applies the agreed price.

---

## 2. Implementation Plan (extending Locus ACP demo)

### Base: github.com/locus-technologies/agentic-commerce-protocol-demo

**Architecture:**
```
demo/
├── mcp-ui-server/    # MCP server — buyer-side tools (EXTEND)
├── merchant/         # Merchant API (EXTEND with negotiation endpoints)
├── psp/              # Payment Service Provider (UNCHANGED)
└── negotiation/      # NEW: sell-side negotiation agent
chat-client/          # Chat UI (EXTEND for negotiation display)
```

### 2.1 Merchant Service Extensions (~1 hr)

Add to `demo/merchant/`:

- `POST /negotiations` — Create a negotiation session for a product
- `POST /negotiations/:id/messages` — Receive a buyer message, invoke the sell-side LLM agent, return the agent's response
- `GET /negotiations/:id` — Return session state
- `POST /negotiations/:id/accept` — Lock in agreed terms
- `POST /negotiations/:id/reject` — End negotiation
- In-memory store for negotiation sessions (no DB needed for MVP)
- Negotiation config per product (floor price, max discount %, max rounds)

### 2.2 Sell-Side Negotiation Agent (~1.5 hr)

The core product. A module within `demo/merchant/` or a separate service:

**Inputs:**
- Product info (listing price, cost, margin floor)
- Merchant rules (max discount %, bundle thresholds, inventory level)
- Conversation history (all prior rounds)

**LLM prompt strategy:**
- System prompt: "You are a sales agent for [merchant]. Your goal is to close the deal while protecting margins. Floor price is $X. You may offer discounts up to Y%. Be friendly but firm."
- Each round: pass full message history + current offer → LLM generates response + proposed_terms JSON
- Parse structured output → validate against merchant rules → send response

**Key behaviors:**
- Start with listing price, make small concessions only when justified
- Justify price with product value, quality, reviews, warranty
- Offer creative alternatives (bundles, volume discounts, extended warranty) rather than pure price drops
- Recognize buyer tactics (anchoring, false urgency, competitor bluffs) and respond appropriately
- Hard-stop at floor price — politely decline and hold firm
- Accept if buyer meets or exceeds floor
- Use fewer rounds when possible — closing early at a good margin is better than dragging to round N

### 2.3 Buyer Agent / MCP Tools (~1 hr)

Extend `demo/mcp-ui-server/` with negotiation-aware tools:

- `discover_negotiable_products` — calls merchant, filters for negotiation-capable products
- `start_negotiation` — opens a session, makes initial offer
- `send_negotiation_message` — sends buyer's counteroffer/message
- `accept_deal` / `reject_deal` — terminal actions
- `proceed_to_checkout` — takes agreed terms → standard ACP checkout flow

The buyer LLM uses these tools to negotiate. The buyer agent should be a genuinely capable negotiator — it's not honest to demo against a weak opponent, and merchants need to see the sell-side agent hold its own against a real adversary. Give the buyer agent:
- Knowledge of typical market prices and discount ranges
- Tactics: anchoring low, citing competitors, asking for bundles
- Willingness to walk away if the price doesn't work
- A target price (e.g. 15-25% below listing) and a hard ceiling

### 2.4 Demo UI Enhancements (~1 hr)

Enhance `chat-client/` to:
- Show negotiation state (round N of M, current offer/counter)
- Display message history in a chat-like format
- Show "deal reached" or "negotiation failed" outcomes
- Transition smoothly to checkout on acceptance

### 2.5 Product Catalog (~15 min)

Seed the merchant with 3-5 products that have negotiation configs:

```json
[
  {
    "id": "prod_laptop_pro",
    "name": "ProBook Laptop 16\"",
    "listing_price": 129900,
    "floor_price": 104900,
    "max_discount_pct": 20,
    "negotiation_enabled": true,
    "max_rounds": 5,
    "negotiable_fields": ["price", "quantity"]
  },
  {
    "id": "prod_headphones_nc",
    "name": "NoiseShield Pro Headphones",
    "listing_price": 34900,
    "floor_price": 27900,
    "max_discount_pct": 20,
    "negotiation_enabled": true,
    "max_rounds": 3,
    "negotiable_fields": ["price"]
  },
  {
    "id": "prod_keyboard_mech",
    "name": "ClickForce Mechanical Keyboard",
    "listing_price": 15900,
    "floor_price": 15900,
    "max_discount_pct": 0,
    "negotiation_enabled": false,
    "max_rounds": 0,
    "negotiable_fields": []
  }
]
```

The third product intentionally has no negotiation — showing that the capability is opt-in per product.

---

## 3. Demo Script

1. User asks buyer agent: "I want to buy a laptop, but $1299 is too much. Can you negotiate?"
2. Buyer agent discovers the ProBook supports negotiation (max 5 rounds, price negotiable)
3. Buyer opens negotiation, offers $950
4. Sell-side agent counters at $1149 ("This is our premium model with...")
5. Buyer counters at $1049
6. Sell-side agent counters at $1099 with a bundle offer ("I'll include a carrying case")
7. Buyer accepts $1099
8. System transitions to standard ACP checkout at agreed price
9. Checkout completes normally

---

## 4. Technical Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Language | TypeScript | Matches Locus demo |
| LLM for sell-side | Claude (Anthropic API) | Available, good at structured negotiation |
| LLM for buy-side | Same, different system prompt | Simplifies demo setup |
| Storage | In-memory Map | MVP, no persistence needed |
| Auth | None | Demo sandbox only |
| Protocol transport | REST (JSON over HTTP) | ACP-compatible, simplest |

---

## 5. File Changes Summary

```
# NEW FILES
demo/merchant/src/routes/negotiations.ts    — Negotiation endpoints
demo/merchant/src/services/negotiation.ts   — Session management
demo/merchant/src/services/sellAgent.ts     — LLM-powered sell-side agent
demo/merchant/src/data/products.ts          — Product catalog with negotiation config
demo/mcp-ui-server/src/tools/negotiate.ts   — Buyer-side MCP tools

# MODIFIED FILES
demo/merchant/src/index.ts                  — Mount negotiation routes
demo/mcp-ui-server/src/index.ts             — Register negotiation tools
chat-client/ (minor UI tweaks)              — Negotiation display
```
