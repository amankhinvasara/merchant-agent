'use client';

import { memo } from 'react';
import {
  Tag,
  Star,
  Package,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Loader2,
  TrendingDown,
  ShoppingCart,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Helpers ──

function extract(text: string, pattern: RegExp): string | null {
  const m = text.match(pattern);
  return m ? m[1].trim() : null;
}

function extractAll(text: string, pattern: RegExp): RegExpMatchArray[] {
  return [...text.matchAll(pattern)];
}

// ── Product List ──

interface ProductCard {
  name: string;
  id: string;
  price: string;
  category: string;
  brand: string;
  rating: string;
  reviews: string;
  stock: string;
  negotiable: boolean;
  maxDiscount: string;
  maxRounds: string;
  description: string;
}

function parseProducts(text: string): ProductCard[] {
  const blocks = text.split(/\n\*\*/).filter(Boolean);
  const products: ProductCard[] = [];

  for (const block of blocks) {
    const fullBlock = block.startsWith('**') ? block : `**${block}`;
    const nameMatch = fullBlock.match(/\*\*(.+?)\*\*\s*\(([^)]+)\)/);
    if (!nameMatch) continue;

    const priceMatch = fullBlock.match(/Price:\s*(\$[\d,.]+)/);
    const categoryMatch = fullBlock.match(/Price:\s*\$[\d,.]+ \| ([^|]+) \|/);
    const brandMatch = fullBlock.match(/\| ([^\n|]+)$/m);
    const ratingMatch = fullBlock.match(/Rating:\s*([\d.]+)\/5\s*\((\d+)\s*reviews?\)/);
    const stockMatch = fullBlock.match(/Stock:\s*(\d+)/);
    const negotiableMatch = fullBlock.match(/NEGOTIABLE\s*\(up to (\d+)% off,\s*(\d+) rounds/);
    const descLines = fullBlock.split('\n');
    const desc = descLines[descLines.length - 1]?.trim().replace(/^\s+/, '') || '';

    products.push({
      name: nameMatch[1],
      id: nameMatch[2],
      price: priceMatch?.[1] || '',
      category: categoryMatch?.[1]?.trim() || '',
      brand: brandMatch?.[1]?.trim() || '',
      rating: ratingMatch?.[1] || '',
      reviews: ratingMatch?.[2] || '',
      stock: stockMatch?.[1] || '',
      negotiable: !!negotiableMatch,
      maxDiscount: negotiableMatch?.[1] || '0',
      maxRounds: negotiableMatch?.[2] || '0',
      description: desc,
    });
  }

  return products;
}

function ProductListView({ text }: { text: string }) {
  const products = parseProducts(text);
  if (products.length === 0) return <FallbackView text={text} />;

  return (
    <div className="space-y-3">
      <div className="grid gap-3">
        {products.map((p) => (
          <div
            key={p.id}
            className={cn(
              'rounded-xl border p-4 transition-all',
              p.negotiable
                ? 'border-emerald-600/20 bg-emerald-50/60'
                : 'border-border/50 bg-muted/20'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm">{p.name}</span>
                  {p.negotiable ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                      <Tag className="h-2.5 w-2.5" />
                      Up to {p.maxDiscount}% off
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground">
                      Fixed price
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{p.description}</p>
                <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                  {p.rating && (
                    <span className="flex items-center gap-1">
                      <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                      {p.rating}/5 ({p.reviews})
                    </span>
                  )}
                  {p.stock && (
                    <span className="flex items-center gap-1">
                      <Package className="h-3 w-3" />
                      {p.stock} in stock
                    </span>
                  )}
                  {p.brand && <span>{p.brand}</span>}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg font-bold">{p.price}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Negotiation Conversation ──

function parseSellerResponse(text: string): { message: string; price: string } | null {
  const block = text.match(/### Seller Response\n([\s\S]*?)(?=\n###|\n\*\*Seller's Price|\n⚠️|$)/);
  const message = block?.[1]?.trim() || '';
  const price = extract(text, /\*\*Seller's Price:\*\*\s*(.+)/) || '';
  if (!message && !price) return null;
  return { message, price };
}

function NegotiationPanel({ text, args }: { text: string; args?: any }) {
  const seller = parseSellerResponse(text);
  const isAccepted = text.includes('### Deal Accepted');
  const isFinalRound = text.includes('final round');
  const listingPrice = extract(text, /\*\*Listing Price:\*\*\s*(.+)/);
  const buyerOfferPrice = extract(text, /\*\*Your Offer:\*\*\s*(.+)/);

  // Get the buyer's actual message from the tool args
  const buyerMessage = args?.message || args?.offer_price_cents
    ? args?.message
    : null;

  return (
    <div className="space-y-2.5">
      {/* Buyer's message bubble */}
      {(buyerMessage || buyerOfferPrice) && (
        <div className="flex justify-start">
          <div className="max-w-[85%] rounded-2xl rounded-bl-md px-4 py-3 bg-primary text-primary-foreground">
            {buyerMessage && (
              <p className="text-sm">{buyerMessage}</p>
            )}
            {buyerOfferPrice && (
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-bold text-lg">{buyerOfferPrice}</span>
                {listingPrice && (
                  <span className="text-xs opacity-60 line-through">{listingPrice}</span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Seller's response bubble */}
      {seller && (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl rounded-br-md px-4 py-3 bg-muted border border-border/30">
            <div className="text-[10px] text-muted-foreground/60 mb-1 font-medium uppercase tracking-wide">Seller</div>
            {seller.message && (
              <p className="text-sm">{seller.message}</p>
            )}
            {seller.price && (
              <div className="mt-1.5 font-bold text-lg">{seller.price}</div>
            )}
          </div>
        </div>
      )}

      {/* Deal accepted inline */}
      {isAccepted && (
        <div className="flex justify-center py-1">
          <div className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Deal reached!
          </div>
        </div>
      )}

      {/* Final round warning */}
      {isFinalRound && !isAccepted && (
        <div className="text-center text-xs text-amber-700 font-medium py-1">
          This is the seller's last offer
        </div>
      )}
    </div>
  );
}

// ── Deal Accepted ──

function DealAcceptedView({ text }: { text: string }) {
  const originalPrice = extract(text, /\*\*Original Price:\*\*\s*(.+)/);
  const agreedPrice = extract(text, /\*\*Agreed Price:\*\*\s*(.+)/);
  const saved = extract(text, /\*\*You Saved:\*\*\s*(.+)/);

  return (
    <div className="rounded-xl border-2 border-emerald-600/20 bg-emerald-50/60 p-5">
      <div className="flex items-center gap-2 mb-4">
        <CheckCircle2 className="h-5 w-5 text-emerald-700" />
        <span className="font-bold text-emerald-800">Deal Accepted</span>
      </div>
      <div className="flex items-center gap-4">
        {originalPrice && (
          <div className="text-center">
            <div className="text-xs text-muted-foreground">Was</div>
            <div className="text-lg line-through text-muted-foreground">{originalPrice}</div>
          </div>
        )}
        {originalPrice && agreedPrice && (
          <ArrowRight className="h-5 w-5 text-emerald-700" />
        )}
        {agreedPrice && (
          <div className="text-center">
            <div className="text-xs text-muted-foreground">Now</div>
            <div className="text-2xl font-bold text-emerald-800">{agreedPrice}</div>
          </div>
        )}
      </div>
      {saved && (
        <div className="mt-3 flex items-center gap-1.5 text-sm text-emerald-700">
          <TrendingDown className="h-4 w-4" />
          You saved {saved}
        </div>
      )}
    </div>
  );
}

// ── Deal Rejected ──

function DealRejectedView({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-border/50 bg-muted/20 p-4">
      <div className="flex items-center gap-2">
        <XCircle className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Walked away from this one. You can always try again.</span>
      </div>
    </div>
  );
}

// ── Negotiation Status (full conversation) ──

function NegotiationStatusView({ text }: { text: string }) {
  const historySection = text.match(/### Message History\n([\s\S]*?)$/);
  const messages = historySection
    ? extractAll(historySection[1], /\*\*(🛒 Buyer|🏪 Seller)\*\*\s*\(Round (\d+)\):\s*([\s\S]*?)(?=\n\n\*\*|$)/g)
    : [];

  if (messages.length === 0) return <FallbackView text={text} />;

  return (
    <div className="space-y-2.5">
      {messages.map((m, i) => {
        const isBuyer = m[1] === '🛒 Buyer';
        const content = m[3].trim();
        const priceMatch = content.match(/\[(\$[\d,.]+)\]/);
        const messageText = content.replace(/\s*\[\$[\d,.]+\]\s*$/, '').trim();

        return (
          <div key={i} className={cn('flex', isBuyer ? 'justify-start' : 'justify-end')}>
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-4 py-3',
                isBuyer
                  ? 'rounded-bl-md bg-stone-800 text-stone-50'
                  : 'rounded-br-md bg-white border border-border shadow-sm'
              )}
            >
              {!isBuyer && (
                <div className="text-[10px] text-muted-foreground/60 mb-1 font-medium uppercase tracking-wide">Seller</div>
              )}
              <p className="text-sm">{messageText}</p>
              {priceMatch && (
                <div className="mt-1 font-bold text-base">{priceMatch[1]}</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Checkout ──

function CheckoutView({ text }: { text: string }) {
  const price = extract(text, /\*\*Negotiated Price:\*\*\s*(.+)/);
  const quantity = extract(text, /\*\*Quantity:\*\*\s*(.+)/);

  return (
    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
      <div className="flex items-center gap-2 mb-2">
        <ShoppingCart className="h-4 w-4 text-primary" />
        <span className="font-semibold text-sm text-primary">Added to cart</span>
      </div>
      <div className="text-sm text-muted-foreground">
        {price && <span>Negotiated price: <span className="font-bold text-foreground">{price}</span></span>}
        {quantity && quantity !== '1' && <span> × {quantity}</span>}
      </div>
    </div>
  );
}

// ── Fallback ──

function FallbackView({ text }: { text: string }) {
  let cleaned = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\{[\s\S]*?\}/g, '')
    .replace(/^##\s+.+\n/gm, '')
    .replace(/\*\*([^*]+):\*\*\s*/g, '$1: ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/###\s+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) return null;

  return (
    <div className="rounded-xl border border-border/50 bg-muted/10 p-4 text-sm whitespace-pre-wrap">
      {cleaned}
    </div>
  );
}

// ── Loading states ──

const LOADING_TEXT: Record<string, string> = {
  discover_negotiable_products: 'Looking at what\u2019s available\u2026',
  start_negotiation: 'Talking to the seller\u2026',
  send_negotiation_message: 'Talking to the seller\u2026',
  accept_deal: 'Locking in the deal\u2026',
  reject_deal: 'Walking away\u2026',
  get_negotiation_status: 'Checking in\u2026',
  proceed_to_checkout: 'Adding to cart\u2026',
};

export function NegotiationLoading({ toolName }: { toolName: string }) {
  return (
    <div className="flex items-center gap-2.5 py-2 text-sm text-muted-foreground">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
      {LOADING_TEXT[toolName] || 'Working on it\u2026'}
    </div>
  );
}

// ── Main component ──

export const NEGOTIATION_TOOLS = new Set([
  'discover_negotiable_products',
  'start_negotiation',
  'send_negotiation_message',
  'accept_deal',
  'reject_deal',
  'get_negotiation_status',
  'proceed_to_checkout',
]);

interface NegotiationViewProps {
  toolName: string;
  text: string;
  args?: any;
}

export const NegotiationView = memo(function NegotiationView({ toolName, text, args }: NegotiationViewProps) {
  switch (toolName) {
    case 'discover_negotiable_products':
      return <ProductListView text={text} />;

    case 'start_negotiation':
    case 'send_negotiation_message':
      return <NegotiationPanel text={text} args={args} />;

    case 'accept_deal':
      return <DealAcceptedView text={text} />;

    case 'reject_deal':
      return <DealRejectedView text={text} />;

    case 'get_negotiation_status':
      return <NegotiationStatusView text={text} />;

    case 'proceed_to_checkout':
      return <CheckoutView text={text} />;

    default:
      return <FallbackView text={text} />;
  }
});
