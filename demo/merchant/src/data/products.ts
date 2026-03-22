/**
 * Product catalog with negotiation configuration
 */

export interface NegotiationProduct {
  id: string;
  name: string;
  description: string;
  listing_price: number; // in cents
  floor_price: number; // in cents — absolute minimum
  max_discount_pct: number;
  negotiation_enabled: boolean;
  max_rounds: number;
  negotiable_fields: string[];
  category: string;
  brand: string;
  image_url: string;
  review_count: number;
  review_rating: number;
  available_quantity: number;
}

export const negotiationProducts: NegotiationProduct[] = [
  {
    id: 'prod_laptop_pro',
    name: 'ProBook Laptop 16"',
    description:
      'High-performance 16-inch laptop with M3 Pro chip, 18GB RAM, 512GB SSD. Perfect for professionals and creatives. Includes 1-year warranty.',
    listing_price: 129900,
    floor_price: 104900,
    max_discount_pct: 20,
    negotiation_enabled: true,
    max_rounds: 5,
    negotiable_fields: ['price', 'quantity'],
    category: 'Electronics',
    brand: 'ProBook',
    image_url: 'https://cdn.dummyjson.com/products/images/laptops/Apple%20MacBook%20Pro%2014%20Inch%20Space%20Grey/1.png',
    review_count: 342,
    review_rating: 4.7,
    available_quantity: 50,
  },
  {
    id: 'prod_headphones_nc',
    name: 'NoiseShield Pro Headphones',
    description:
      'Premium wireless noise-cancelling headphones with 30-hour battery life, spatial audio, and adaptive EQ. Industry-leading ANC technology.',
    listing_price: 34900,
    floor_price: 27900,
    max_discount_pct: 20,
    negotiation_enabled: true,
    max_rounds: 3,
    negotiable_fields: ['price'],
    category: 'Electronics',
    brand: 'NoiseShield',
    image_url: 'https://cdn.dummyjson.com/products/images/mobile-accessories/Apple%20AirPods%20Max%20Silver/1.png',
    review_count: 1205,
    review_rating: 4.5,
    available_quantity: 200,
  },
  {
    id: 'prod_monitor_4k',
    name: 'UltraView 32" 4K Monitor',
    description:
      '32-inch 4K UHD monitor with HDR600, 165Hz refresh rate, USB-C connectivity, and factory-calibrated colors. Ideal for design and gaming.',
    listing_price: 59900,
    floor_price: 47900,
    max_discount_pct: 20,
    negotiation_enabled: true,
    max_rounds: 4,
    negotiable_fields: ['price', 'quantity', 'shipping'],
    category: 'Electronics',
    brand: 'UltraView',
    image_url: 'https://cdn.dummyjson.com/products/images/laptops/Asus%20Zenbook%20Pro%20Dual%20Screen%20Laptop/1.png',
    review_count: 567,
    review_rating: 4.6,
    available_quantity: 75,
  },
  {
    id: 'prod_desk_standing',
    name: 'ErgoRise Electric Standing Desk',
    description:
      'Electric sit-stand desk with programmable height presets, cable management, and solid bamboo top. 60"x30" work surface.',
    listing_price: 69900,
    floor_price: 55900,
    max_discount_pct: 20,
    negotiation_enabled: true,
    max_rounds: 4,
    negotiable_fields: ['price', 'quantity', 'shipping'],
    category: 'Furniture',
    brand: 'ErgoRise',
    image_url: 'https://cdn.dummyjson.com/products/images/furniture/Annibale%20Colombo%20Bed/1.png',
    review_count: 890,
    review_rating: 4.8,
    available_quantity: 30,
  },
  {
    id: 'prod_keyboard_mech',
    name: 'ClickForce Mechanical Keyboard',
    description:
      'Premium mechanical keyboard with hot-swappable switches, RGB backlighting, and aluminum frame. Compact 75% layout.',
    listing_price: 15900,
    floor_price: 15900,
    max_discount_pct: 0,
    negotiation_enabled: false,
    max_rounds: 0,
    negotiable_fields: [],
    category: 'Electronics',
    brand: 'ClickForce',
    image_url: 'https://cdn.dummyjson.com/products/images/laptops/Huawei%20Matebook%20X%20Pro/1.png',
    review_count: 2100,
    review_rating: 4.4,
    available_quantity: 500,
  },
];

export function getProductById(id: string): NegotiationProduct | undefined {
  return negotiationProducts.find((p) => p.id === id);
}

export function getNegotiableProducts(): NegotiationProduct[] {
  return negotiationProducts.filter((p) => p.negotiation_enabled);
}
