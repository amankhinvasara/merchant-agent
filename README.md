# Agentic Commerce Negotiation Protocol

An extension to the [Agentic Commerce Protocol (ACP)](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol) that adds **agent-to-agent negotiation** as a first-class primitive. A buyer LLM agent and a sell-side LLM agent negotiate price and terms over a structured, bounded protocol — then hand off to standard ACP checkout.

Built on top of [Locus's ACP demo implementation](https://github.com/locus-technologies/agentic-commerce-protocol-demo), which provides the checkout, payment, and product feed layers.

---

## Why Negotiation?

ACP defines how agents browse, cart, and pay. But commerce isn't just "add to cart" — for many categories (electronics, B2B, services, bulk orders), price is a conversation. Today that conversation requires a human. This project makes it possible for agents to negotiate autonomously on both sides:

- **Buyer agent** uses MCP tools to discover negotiable products, open sessions, make offers, and walk away if the price doesn't work.
- **Sell-side agent** (LLM-powered, per-merchant) protects margins, offers creative alternatives, and closes deals — all within configurable guardrails.

---

## Protocol Design

### Capability Declaration

A merchant advertises negotiation support alongside its other ACP capabilities:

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

`max_rounds` is the protocol-level bound. The sell-side agent may accept, reject, or counter at any round. The buyer knows upfront how many rounds it has.

### Session Lifecycle

```
POST /negotiations                    → Create session (buyer opens with initial offer)
POST /negotiations/:id/messages       → Send a message (buyer speaks, seller auto-responds)
GET  /negotiations/:id                → Get current session state
POST /negotiations/:id/accept         → Accept current terms
POST /negotiations/:id/reject         → Walk away
```

**States:** `open` → `in_progress` → `accepted` | `rejected` | `expired`

A round expires if no response arrives within `round_timeout_seconds`. The session expires if any single round times out — simple, stateless enforcement.

### Message Schema

Each round is a typed message. The protocol provides a structured envelope; it doesn't prescribe what the agents say.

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

The `proposed_terms` object is intentionally flexible — a key-value bag both agents can extend. Only `unit_price` (integer, cents) is required. Everything else is optional and free-form.

### Session Object

```json
{
  "id": "neg_abc123",
  "status": "in_progress",
  "product_id": "prod_laptop_pro",
  "buyer_id": "agent_buyer_001",
  "config": { "max_rounds": 5, "round_timeout_seconds": 60 },
  "current_round": 2,
  "messages": [ "..." ],
  "initial_listing_price": 129900,
  "current_proposed_terms": {
    "unit_price": 109900,
    "currency": "USD",
    "proposed_by": "seller"
  },
  "agreed_terms": null,
  "created_at": "2026-03-21T10:28:00Z"
}
```

### Negotiation → Checkout Handoff

When either party accepts:

1. Session status becomes `accepted`
2. Response includes `agreed_terms` and a `checkout_hint`:

```json
{
  "status": "accepted",
  "agreed_terms": {
    "unit_price": 109900,
    "currency": "USD",
    "quantity": 1
  },
  "checkout_hint": {
    "negotiation_id": "neg_abc123",
    "apply_to_checkout": true,
    "override_line_item_price": 109900
  }
}
```

The buyer agent creates a standard ACP checkout session, passing `checkout_hint.negotiation_id` as metadata. The merchant validates the negotiation is `accepted` and applies the agreed price. From here, normal ACP checkout and payment flows take over.

---

## Architecture

```
chat-client/              Next.js chat UI with negotiation display
demo/
├── mcp-ui-server/        MCP server — buyer-side negotiation + commerce tools
├── merchant/             Merchant API — negotiation endpoints + sell-side LLM agent
│   (runs 3 instances: TechMart :4001, ElectroHub :4002, ValueStore :4003)
└── psp/                  Payment Service Provider (unchanged from upstream)
```

### Sell-Side Agent

Each merchant instance runs an LLM-powered sell-side agent with:

- **Merchant personality** — three archetypes with distinct negotiation styles:
  - **TechMart** (`aggressive_discounter`): eager to close, matches competitor prices, uses urgency
  - **ElectroHub** (`premium_bundler`): resists discounts, offers value-adds (warranty, shipping, bundles)
  - **ValueStore** (`firm_value`): already-low prices, thin margins, small discounts only
- **Hard floor price enforcement** — post-generation validation ensures the LLM never goes below the merchant's minimum, regardless of what it generates
- **Structured JSON output** — LLM returns `{ message, proposed_terms, type, should_accept }`, parsed and validated before sending
- **Rule-based fallback** — if the LLM is unavailable (rate limits, outages), a deterministic negotiation engine takes over seamlessly
- **Round-aware context** — the agent knows which round it's on and adjusts strategy (more concessions later, final offers on the last round)

### Buyer-Side MCP Tools

The buyer agent (the user's LLM) gets these tools via MCP:

| Tool | Purpose |
|------|---------|
| `discover_negotiable_products` | Browse all merchants' negotiable products at once |
| `start_negotiation` | Open a session with an initial offer |
| `send_negotiation_message` | Send a counter-offer, question, or message |
| `get_negotiation_status` | Check current session state |
| `accept_deal` / `reject_deal` | Terminal actions |
| `proceed_to_checkout` | Transition agreed terms into standard ACP checkout |

The buyer agent can negotiate with multiple merchants in parallel, compare offers, and use competitive pressure — just like a human shopper would.

### Multi-Merchant Competition

The demo runs three merchant instances from the same codebase, differentiated by environment variables (`MERCHANT_ID`, `MERCHANT_NAME`, `MERCHANT_STYLE`). Each has its own product catalog, pricing, and personality. The buyer agent can discover products across all three and play them against each other.

---

## Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose
- An LLM API key (Anthropic or OpenRouter) for the sell-side agents
- An OpenAI and/or Anthropic API key for the chat client (buyer-side LLM)

### Setup

1. **Clone and install**
   ```bash
   git clone <this-repo>
   cd merchant-agent
   npm install
   ```

2. **Configure API keys**
   ```bash
   # Sell-side agent (merchant LLM)
   cp demo/merchant/.env.example demo/merchant/.env
   # Edit demo/merchant/.env — set ANTHROPIC_API_KEY or OPENROUTER_API_KEY

   # Chat client (buyer LLM)
   cd chat-client
   cp .env.example .env
   # Edit .env — set OPENAI_API_KEY and/or ANTHROPIC_API_KEY
   cd ..
   ```

3. **Start all services**
   ```bash
   ./start-dev.sh
   ```
   This starts: MCP server (port 3112), three merchant instances (ports 4001-4003), and the PSP (port 4000).

4. **Start the chat client** (in a new terminal)
   ```bash
   cd chat-client
   npm run dev
   ```
   Open http://localhost:3000.

5. **Try it out**
   - "Show me negotiable products"
   - "I want that laptop but $1299 is too much. Can you negotiate?"
   - Watch the buyer agent open a session, make offers, and counter
   - Compare deals across TechMart, ElectroHub, and ValueStore
   - Accept a deal and proceed to checkout

---

## Key Design Decisions

| Decision | Choice | Why |
|----------|--------|-----|
| Session storage | In-memory `Map` | MVP — no persistence needed, sessions are short-lived |
| Floor price enforcement | Post-generation validation | LLM output is untrusted; hard clamp ensures margin safety |
| Round timeout | 60s per round, session expires on any timeout | Stateless enforcement, no background timers needed |
| Terms schema | Flexible key-value bag | Merchants can extend with custom fields without protocol changes |
| Multi-merchant | Same codebase, env var differentiation | Demonstrates competition without code duplication |
| LLM fallback | Rule-based deterministic engine | Graceful degradation on rate limits or outages |
| Transport | REST (JSON/HTTP) | ACP-compatible, simplest option |

---

## Credits

This project extends the [Agentic Commerce Protocol demo by Locus](https://github.com/locus-technologies/agentic-commerce-protocol-demo) (YC F25). The upstream repo provides the ACP checkout, payment (delegated flow with shared payment tokens), and product feed implementations. The chat client is adapted from [scira-mcp-ui-chat](https://github.com/idosal/scira-mcp-ui-chat) via [Ido Saloman's MCP-UI fork](https://github.com/idosal/mcp-ui).

---

*Note: This is a demo sandbox. All transactions are mocked — no real payments occur.*
