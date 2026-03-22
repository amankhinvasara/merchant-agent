/**
 * Checkout session management service
 */

import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import {
  CheckoutSession,
  CheckoutSessionCreateRequest,
  CheckoutSessionUpdateRequest,
  CheckoutSessionCompleteRequest,
  CheckoutStatus,
  LineItem,
  Buyer,
  Address,
  PaymentProvider,
  Message,
  Link,
  Order,
} from '../models/types';
import { ProductCatalog } from '../models/product';
import { PricingCalculator } from './PricingCalculator';
import { FulfillmentManager } from './FulfillmentManager';
import { PaymentService } from './PaymentService';

export class SessionManager {
  private db: Database.Database;
  private productCatalog: ProductCatalog;
  private pricingCalculator: PricingCalculator;
  private fulfillmentManager: FulfillmentManager;
  private paymentService: PaymentService;

  constructor(db: any) {
    this.db = db;
    this.productCatalog = new ProductCatalog(db);
    this.pricingCalculator = new PricingCalculator();
    this.fulfillmentManager = new FulfillmentManager(this.pricingCalculator);
    this.paymentService = new PaymentService();
  }

  /**
   * Create a new checkout session
   */
  async createSession(request: CheckoutSessionCreateRequest): Promise<CheckoutSession> {
    const sessionId = `cs_${uuidv4()}`;

    const { lineItems, errors, requiresShipping } = await this.validateAndBuildLineItems(request.items);

    if (errors.length > 0) {
      return this.buildErrorSession(sessionId, request, errors);
    }

    const fulfillmentOptions = this.fulfillmentManager.generateOptions(
      requiresShipping,
      request.fulfillment_address
    );
    const fulfillmentOptionId = this.fulfillmentManager.selectDefaultOption(fulfillmentOptions);
    const fulfillmentCost = this.fulfillmentManager.getFulfillmentCost(fulfillmentOptionId, fulfillmentOptions);
    const totals = this.pricingCalculator.calculateTotals(lineItems, fulfillmentCost, request.fulfillment_address);
    const status: CheckoutStatus = this.determineStatus(lineItems, requiresShipping, request.fulfillment_address, fulfillmentOptionId);

    const session: CheckoutSession = {
      id: sessionId,
      buyer: request.buyer,
      payment_provider: this.getPaymentProvider(),
      status,
      currency: 'usd',
      line_items: lineItems,
      fulfillment_address: request.fulfillment_address,
      fulfillment_options: fulfillmentOptions,
      fulfillment_option_id: fulfillmentOptionId,
      totals,
      messages: this.generateMessages(status, requiresShipping, request.fulfillment_address),
      links: this.generateLinks(),
    };

    this.saveSession(session);
    return session;
  }

  /**
   * Update an existing checkout session
   */
  async updateSession(sessionId: string, request: CheckoutSessionUpdateRequest): Promise<CheckoutSession> {
    const existingSession = await this.getSession(sessionId);
    if (!existingSession) throw new Error('Session not found');
    if (existingSession.status === 'completed' || existingSession.status === 'canceled') {
      throw new Error('Cannot update completed or canceled session');
    }

    const buyer = request.buyer || existingSession.buyer;
    const fulfillmentAddress = request.fulfillment_address || existingSession.fulfillment_address;

    let lineItems = existingSession.line_items;
    let requiresShipping = await this.checkIfRequiresShipping(lineItems);

    if (request.items) {
      const result = await this.validateAndBuildLineItems(request.items);
      if (result.errors.length > 0) {
        return this.buildErrorSession(sessionId, { ...request, items: request.items }, result.errors);
      }
      lineItems = result.lineItems;
      requiresShipping = result.requiresShipping;
    }

    const fulfillmentOptions = this.fulfillmentManager.generateOptions(requiresShipping, fulfillmentAddress);
    let fulfillmentOptionId = request.fulfillment_option_id || existingSession.fulfillment_option_id;

    if (fulfillmentOptionId && !this.fulfillmentManager.validateOption(fulfillmentOptionId, fulfillmentOptions)) {
      fulfillmentOptionId = this.fulfillmentManager.selectDefaultOption(fulfillmentOptions);
    }
    if (!fulfillmentOptionId && fulfillmentOptions.length > 0) {
      fulfillmentOptionId = this.fulfillmentManager.selectDefaultOption(fulfillmentOptions);
    }

    const fulfillmentCost = this.fulfillmentManager.getFulfillmentCost(fulfillmentOptionId, fulfillmentOptions);
    const totals = this.pricingCalculator.calculateTotals(lineItems, fulfillmentCost, fulfillmentAddress);
    const status = this.determineStatus(lineItems, requiresShipping, fulfillmentAddress, fulfillmentOptionId);

    const session: CheckoutSession = {
      id: sessionId,
      buyer,
      payment_provider: this.getPaymentProvider(),
      status,
      currency: 'usd',
      line_items: lineItems,
      fulfillment_address: fulfillmentAddress,
      fulfillment_options: fulfillmentOptions,
      fulfillment_option_id: fulfillmentOptionId,
      totals,
      messages: this.generateMessages(status, requiresShipping, fulfillmentAddress),
      links: this.generateLinks(),
    };

    this.saveSession(session);
    return session;
  }

  /**
   * Get an existing checkout session
   */
  async getSession(sessionId: string): Promise<CheckoutSession | null> {
    const sessionRow = this.db.prepare('SELECT * FROM checkout_sessions WHERE id = ?').get(sessionId) as any;
    if (!sessionRow) return null;

    const lineItemRows = this.db.prepare('SELECT * FROM line_items WHERE session_id = ? ORDER BY created_at').all(sessionId) as any[];

    const lineItems: LineItem[] = lineItemRows.map((row) => ({
      id: row.id,
      item: { id: row.item_id, quantity: row.quantity },
      base_amount: row.base_amount,
      discount: row.discount,
      subtotal: row.subtotal,
      tax: row.tax,
      total: row.total,
    }));

    const fulfillmentAddress: Address | undefined = sessionRow.fulfillment_address
      ? JSON.parse(sessionRow.fulfillment_address)
      : undefined;

    const buyer: Buyer | undefined = sessionRow.buyer_email
      ? {
          first_name: sessionRow.buyer_first_name,
          last_name: sessionRow.buyer_last_name,
          email: sessionRow.buyer_email,
          phone_number: sessionRow.buyer_phone_number,
        }
      : undefined;

    const requiresShipping = await this.checkIfRequiresShipping(lineItems);
    const fulfillmentOptions = this.fulfillmentManager.generateOptions(requiresShipping, fulfillmentAddress);
    const fulfillmentCost = this.fulfillmentManager.getFulfillmentCost(sessionRow.fulfillment_option_id, fulfillmentOptions);
    const totals = this.pricingCalculator.calculateTotals(lineItems, fulfillmentCost, fulfillmentAddress);

    let order: Order | undefined;
    if (sessionRow.order_id) {
      const orderRow = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(sessionRow.order_id) as any;
      if (orderRow) {
        order = {
          id: orderRow.id,
          checkout_session_id: orderRow.checkout_session_id,
          permalink_url: orderRow.permalink_url,
        };
      }
    }

    return {
      id: sessionRow.id,
      buyer,
      payment_provider: this.getPaymentProvider(),
      status: sessionRow.status as CheckoutStatus,
      currency: sessionRow.currency,
      line_items: lineItems,
      fulfillment_address: fulfillmentAddress,
      fulfillment_options: fulfillmentOptions,
      fulfillment_option_id: sessionRow.fulfillment_option_id,
      totals,
      messages: this.generateMessages(sessionRow.status, requiresShipping, fulfillmentAddress),
      links: this.generateLinks(),
      order,
    };
  }

  /**
   * Complete a checkout session and create an order
   */
  async completeSession(sessionId: string, request: CheckoutSessionCompleteRequest): Promise<CheckoutSession> {
    const session = await this.getSession(sessionId);
    if (!session) throw new Error('Session not found');
    if (session.status === 'completed') throw new Error('Session already completed');
    if (session.status === 'canceled') throw new Error('Cannot complete canceled session');
    if (session.status !== 'ready_for_payment') throw new Error('Session not ready for payment');

    const totalAmount = session.totals.find(t => t.type === 'total')?.amount || 0;

    const paymentIntent = await this.paymentService.processPayment({
      shared_payment_token: request.payment_data.token,
      amount: totalAmount,
      currency: session.currency,
    });

    if (paymentIntent.status !== 'completed') {
      throw new Error(`Payment processing failed with status: ${paymentIntent.status}`);
    }

    const buyer = request.buyer || session.buyer;
    const orderId = `order_${uuidv4()}`;
    const order: Order = {
      id: orderId,
      checkout_session_id: sessionId,
      permalink_url: `https://merchant.example.com/orders/${orderId}`,
    };

    // Transaction: insert order + update session
    const completeTransaction = this.db.transaction(() => {
      this.db.prepare(
        `INSERT INTO orders (id, checkout_session_id, permalink_url, payment_token, payment_provider, billing_address)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        order.id,
        order.checkout_session_id,
        order.permalink_url,
        request.payment_data.token,
        request.payment_data.provider,
        request.payment_data.billing_address ? JSON.stringify(request.payment_data.billing_address) : null,
      );

      this.db.prepare(
        `UPDATE checkout_sessions
         SET status = ?, order_id = ?, updated_at = datetime('now'),
             buyer_first_name = ?, buyer_last_name = ?, buyer_email = ?, buyer_phone_number = ?
         WHERE id = ?`
      ).run(
        'completed', order.id,
        buyer?.first_name, buyer?.last_name, buyer?.email, buyer?.phone_number,
        sessionId,
      );
    });

    completeTransaction();

    const updatedSession = await this.getSession(sessionId);
    if (!updatedSession) throw new Error('Failed to retrieve completed session');
    return updatedSession;
  }

  async validateProductIds(productIds: string[]): Promise<string[]> {
    const invalidIds: string[] = [];
    for (const id of productIds) {
      const product = await this.productCatalog.getProduct(id);
      if (!product) invalidIds.push(id);
    }
    return invalidIds;
  }

  async cancelSession(sessionId: string): Promise<CheckoutSession> {
    const session = await this.getSession(sessionId);
    if (!session) throw new Error('Session not found');
    if (session.status === 'completed') throw new Error('Cannot cancel completed session');
    if (session.status === 'canceled') return session;

    this.db.prepare("UPDATE checkout_sessions SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .run('canceled', sessionId);

    const updatedSession = await this.getSession(sessionId);
    if (!updatedSession) throw new Error('Failed to retrieve canceled session');
    return updatedSession;
  }

  // ==================== Private Helper Methods ====================

  private async validateAndBuildLineItems(items: { id: string; quantity: number }[]): Promise<{
    lineItems: LineItem[];
    errors: Message[];
    requiresShipping: boolean;
  }> {
    const lineItems: LineItem[] = [];
    const errors: Message[] = [];
    let requiresShipping = false;

    for (const item of items) {
      const product = await this.productCatalog.getProduct(item.id);

      if (!product) {
        errors.push({
          type: 'error', code: 'invalid',
          param: `$.items[?(@.id=='${item.id}')]`,
          content_type: 'plain', content: `Product ${item.id} not found`,
        });
        continue;
      }

      const isAvailable = await this.productCatalog.checkAvailability(item.id, item.quantity);
      if (!isAvailable) {
        errors.push({
          type: 'error', code: 'out_of_stock',
          param: `$.items[?(@.id=='${item.id}')]`,
          content_type: 'plain', content: `Product ${item.id} is out of stock or insufficient quantity available`,
        });
        continue;
      }

      lineItems.push(this.pricingCalculator.buildLineItem(product, item));
      if (product.requires_shipping) requiresShipping = true;
    }

    return { lineItems, errors, requiresShipping };
  }

  private async checkIfRequiresShipping(lineItems: LineItem[]): Promise<boolean> {
    for (const item of lineItems) {
      const product = await this.productCatalog.getProduct(item.item.id);
      if (product?.requires_shipping) return true;
    }
    return false;
  }

  private determineStatus(lineItems: LineItem[], requiresShipping: boolean, address?: Address, fulfillmentOptionId?: string): CheckoutStatus {
    if (lineItems.length === 0) return 'not_ready_for_payment';
    if (requiresShipping && (!address || !fulfillmentOptionId)) return 'not_ready_for_payment';
    return 'ready_for_payment';
  }

  private buildErrorSession(sessionId: string, request: CheckoutSessionCreateRequest | CheckoutSessionUpdateRequest, errors: Message[]): CheckoutSession {
    return {
      id: sessionId, buyer: request.buyer, payment_provider: this.getPaymentProvider(),
      status: 'not_ready_for_payment', currency: 'usd', line_items: [],
      fulfillment_address: request.fulfillment_address, fulfillment_options: [],
      totals: [], messages: errors, links: this.generateLinks(),
    };
  }

  private generateMessages(status: CheckoutStatus, requiresShipping: boolean, address?: Address): Message[] {
    const messages: Message[] = [];
    if (status === 'not_ready_for_payment' && requiresShipping && !address) {
      messages.push({
        type: 'info', param: '$.fulfillment_address',
        content_type: 'plain', content: 'Please provide a shipping address to continue',
      });
    }
    return messages;
  }

  private generateLinks(): Link[] {
    return [
      { type: 'terms_of_use', url: 'https://merchant.example.com/terms' },
      { type: 'privacy_policy', url: 'https://merchant.example.com/privacy' },
    ];
  }

  private getPaymentProvider(): PaymentProvider {
    return { provider: 'stripe', supported_payment_methods: ['card'] };
  }

  private saveSession(session: CheckoutSession): void {
    const saveTransaction = this.db.transaction(() => {
      this.db.prepare(
        `INSERT INTO checkout_sessions
         (id, buyer_first_name, buyer_last_name, buyer_email, buyer_phone_number, status, currency,
          fulfillment_address, fulfillment_option_id, order_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (id) DO UPDATE SET
           buyer_first_name = excluded.buyer_first_name,
           buyer_last_name = excluded.buyer_last_name,
           buyer_email = excluded.buyer_email,
           buyer_phone_number = excluded.buyer_phone_number,
           status = excluded.status,
           currency = excluded.currency,
           fulfillment_address = excluded.fulfillment_address,
           fulfillment_option_id = excluded.fulfillment_option_id,
           order_id = excluded.order_id,
           updated_at = datetime('now')`
      ).run(
        session.id,
        session.buyer?.first_name, session.buyer?.last_name,
        session.buyer?.email, session.buyer?.phone_number,
        session.status, session.currency,
        session.fulfillment_address ? JSON.stringify(session.fulfillment_address) : null,
        session.fulfillment_option_id, session.order?.id,
      );

      this.db.prepare('DELETE FROM line_items WHERE session_id = ?').run(session.id);

      const insertLineItem = this.db.prepare(
        `INSERT INTO line_items (id, session_id, item_id, quantity, base_amount, discount, subtotal, tax, total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of session.line_items) {
        insertLineItem.run(
          item.id, session.id, item.item.id, item.item.quantity,
          item.base_amount, item.discount, item.subtotal, item.tax, item.total,
        );
      }
    });

    saveTransaction();
  }
}
