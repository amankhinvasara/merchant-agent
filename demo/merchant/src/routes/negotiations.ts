/**
 * Negotiation REST endpoints
 */

import { Router, Request, Response } from 'express';
import {
  createSession,
  getSession,
  addMessage,
  acceptSession,
  rejectSession,
  getProductForNegotiation,
} from '../services/negotiation';
import { generateSellerResponse } from '../services/sellAgent';
import { negotiationProducts, getProductById } from '../data/products';

const router = Router();

/**
 * GET /negotiations/capabilities
 * Capability discovery — advertises negotiation support
 */
router.get('/negotiations/capabilities', (_req: Request, res: Response) => {
  res.json({
    capabilities: {
      negotiation: {
        version: '2026-03-21',
        config: {
          max_rounds: 5,
          negotiable_fields: ['price', 'quantity', 'shipping'],
          round_timeout_seconds: 60,
          allow_counteroffers: true,
        },
      },
    },
  });
});

/**
 * GET /negotiations/products
 * List all products with their negotiation configs
 */
router.get('/negotiations/products', (_req: Request, res: Response) => {
  const products = negotiationProducts.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    listing_price: p.listing_price,
    category: p.category,
    brand: p.brand,
    image_url: p.image_url,
    review_count: p.review_count,
    review_rating: p.review_rating,
    available_quantity: p.available_quantity,
    negotiation_enabled: p.negotiation_enabled,
    max_rounds: p.max_rounds,
    negotiable_fields: p.negotiable_fields,
    max_discount_pct: p.max_discount_pct,
  }));
  res.json({ products });
});

/**
 * POST /negotiations
 * Create a new negotiation session
 */
router.post('/negotiations', async (req: Request, res: Response) => {
  try {
    const { product_id, buyer_id, message, proposed_terms } = req.body;

    if (!product_id || !buyer_id) {
      res.status(400).json({ error: 'product_id and buyer_id are required' });
      return;
    }

    const product = getProductById(product_id);
    if (!product) {
      res.status(404).json({ error: `Product not found: ${product_id}` });
      return;
    }
    if (!product.negotiation_enabled) {
      res.status(400).json({
        error: `Negotiation is not available for "${product.name}"`,
        listing_price: product.listing_price,
      });
      return;
    }

    const session = createSession(product_id, buyer_id, {
      message: message || `I'd like to negotiate the price of ${product.name}.`,
      proposed_terms: proposed_terms || undefined,
    });

    // Generate the seller's initial response via LLM
    const sellerResponse = await generateSellerResponse(session, product);

    // Add seller response to session
    addMessage(session.id, 'seller', sellerResponse.type, {
      message: sellerResponse.message,
      proposed_terms: sellerResponse.proposed_terms,
    });

    // If seller accepts immediately (unlikely but possible)
    if (sellerResponse.should_accept) {
      acceptSession(session.id, 'seller');
    }

    const updatedSession = getSession(session.id);
    res.status(201).json(updatedSession);
  } catch (err: any) {
    console.error('Error creating negotiation:', err);
    res.status(500).json({ error: err.message || 'Failed to create negotiation session' });
  }
});

/**
 * GET /negotiations/:id
 * Get current session state
 */
router.get('/negotiations/:id', (req: Request, res: Response) => {
  const session = getSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Negotiation session not found' });
    return;
  }
  res.json(session);
});

/**
 * POST /negotiations/:id/messages
 * Send a buyer message; seller agent responds automatically
 */
router.post('/negotiations/:id/messages', async (req: Request, res: Response) => {
  try {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Negotiation session not found' });
      return;
    }

    if (session.status === 'accepted' || session.status === 'rejected' || session.status === 'expired') {
      res.status(400).json({ error: `Negotiation is already ${session.status}` });
      return;
    }

    const { message, proposed_terms } = req.body;
    if (!message) {
      res.status(400).json({ error: 'message is required' });
      return;
    }

    // Add buyer message
    const buyerType = proposed_terms ? 'counteroffer' : 'question';
    addMessage(session.id, 'buyer', buyerType, {
      message,
      proposed_terms: proposed_terms || undefined,
    });

    // Generate seller response via LLM
    const product = getProductForNegotiation(session.product_id);
    if (!product) {
      res.status(500).json({ error: 'Product configuration not found' });
      return;
    }

    const updatedSession = getSession(session.id)!;
    const sellerResponse = await generateSellerResponse(updatedSession, product);

    // Add seller response
    addMessage(session.id, 'seller', sellerResponse.type, {
      message: sellerResponse.message,
      proposed_terms: sellerResponse.proposed_terms,
    });

    // If seller decides to accept the buyer's offer
    if (sellerResponse.should_accept) {
      acceptSession(session.id, 'seller');
    }

    const finalSession = getSession(session.id);
    res.json(finalSession);
  } catch (err: any) {
    console.error('Error in negotiation message:', err);
    res.status(500).json({ error: err.message || 'Failed to process negotiation message' });
  }
});

/**
 * POST /negotiations/:id/accept
 * Accept current terms
 */
router.post('/negotiations/:id/accept', (req: Request, res: Response) => {
  try {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Negotiation session not found' });
      return;
    }

    const accepted = acceptSession(req.params.id, 'buyer');
    res.json(accepted);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * POST /negotiations/:id/reject
 * Walk away from negotiation
 */
router.post('/negotiations/:id/reject', (req: Request, res: Response) => {
  try {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Negotiation session not found' });
      return;
    }

    const rejected = rejectSession(req.params.id, 'buyer');
    res.json(rejected);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export function createNegotiationRoutes(): Router {
  return router;
}
