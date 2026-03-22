/**
 * LLM provider configuration for the sell-side negotiation agent.
 *
 * To change provider or model, edit the defaults below or override via env vars.
 */

import dotenv from 'dotenv';
import path from 'path';
const envResult = dotenv.config({ path: path.join(process.cwd(), '.env') });
if (envResult.error) {
  // Try parent directories (in case CWD is src/ or similar)
  dotenv.config();
}

export type LLMProvider = 'openrouter' | 'anthropic' | 'fallback';

export interface LLMConfig {
  provider: LLMProvider;
  model: string;
  apiKey: string;
  /** OpenRouter-specific: base URL for the API */
  baseURL: string;
}

// ── Defaults ──
// Change these to switch providers without touching env vars.

const DEFAULT_PROVIDER: LLMProvider = 'openrouter';
const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

// ── Per-provider default models ──

const PROVIDER_MODELS: Record<Exclude<LLMProvider, 'fallback'>, string> = {
  openrouter: 'google/gemini-2.5-flash',
  anthropic: 'claude-sonnet-4-20250514',
};

// ── Resolve config ──

function resolve(): LLMConfig {
  const provider = (process.env.LLM_PROVIDER as LLMProvider) || DEFAULT_PROVIDER;

  if (provider === 'fallback') {
    return { provider: 'fallback', model: 'none', apiKey: '', baseURL: '' };
  }

  if (provider === 'openrouter') {
    const apiKey = process.env.OPENROUTER_API_KEY || '';
    if (!apiKey) {
      console.warn('⚠️  OPENROUTER_API_KEY not set — falling back to rule-based agent');
      return { provider: 'fallback', model: 'none', apiKey: '', baseURL: '' };
    }
    return {
      provider: 'openrouter',
      model: process.env.LLM_MODEL || PROVIDER_MODELS.openrouter,
      apiKey,
      baseURL: process.env.OPENROUTER_BASE_URL || DEFAULT_OPENROUTER_BASE_URL,
    };
  }

  if (provider === 'anthropic') {
    const apiKey = process.env.ANTHROPIC_API_KEY || '';
    if (!apiKey) {
      console.warn('⚠️  ANTHROPIC_API_KEY not set — falling back to rule-based agent');
      return { provider: 'fallback', model: 'none', apiKey: '', baseURL: '' };
    }
    return {
      provider: 'anthropic',
      model: process.env.LLM_MODEL || PROVIDER_MODELS.anthropic,
      apiKey,
      baseURL: '',
    };
  }

  console.warn(`⚠️  Unknown LLM_PROVIDER "${provider}" — falling back to rule-based agent`);
  return { provider: 'fallback', model: 'none', apiKey: '', baseURL: '' };
}

export const llmConfig = resolve();

// Log on startup
if (llmConfig.provider === 'fallback') {
  console.log('🤖 Sell-side agent: rule-based fallback (no LLM)');
} else {
  console.log(`🤖 Sell-side agent: ${llmConfig.provider} → ${llmConfig.model}`);
}
