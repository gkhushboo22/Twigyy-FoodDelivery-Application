import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { AppError } from "@/domain/errors";

export const LLM_PROVIDERS = [
  "gemini",
  "groq",
  "openrouter",
  "mistral",
  "openai-compatible",
] as const;

export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

export interface ResolvedModelCandidate {
  provider: LlmProviderName;
  modelId: string;
  model: LanguageModel;
}

const DEFAULT_MODELS: Record<LlmProviderName, string> = {
  gemini: "gemini-3.5-flash-lite",
  groq: "openai/gpt-oss-120b",
  openrouter: "meta-llama/llama-3.3-70b-instruct:free",
  mistral: "mistral-small-latest",
  "openai-compatible": "gpt-4o-mini",
};

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

function isProviderName(value: string | undefined): value is LlmProviderName {
  return (
    value !== undefined &&
    (LLM_PROVIDERS as readonly string[]).includes(value.trim().toLowerCase())
  );
}

function getKeyForProvider(
  provider: LlmProviderName,
  env: Record<string, string | undefined>,
): string | undefined {
  const universalKey = env.LLM_API_KEY?.trim();
  switch (provider) {
    case "gemini":
      return env.GEMINI_API_KEY?.trim() || universalKey;
    case "groq":
      return env.GROQ_API_KEY?.trim() || universalKey;
    case "openrouter":
      return env.OPENROUTER_API_KEY?.trim() || universalKey;
    case "mistral":
      return env.MISTRAL_API_KEY?.trim() || universalKey;
    case "openai-compatible":
      return universalKey || env.OPENAI_API_KEY?.trim();
  }
}

function buildLanguageModel(params: {
  provider: LlmProviderName;
  modelId: string;
  apiKey: string;
  baseUrl?: string;
}): LanguageModel {
  switch (params.provider) {
    case "gemini": {
      const google = createGoogleGenerativeAI({ apiKey: params.apiKey });
      return google(params.modelId);
    }
    case "groq": {
      const groq = createGroq({ apiKey: params.apiKey });
      return groq(params.modelId);
    }
    case "mistral": {
      const mistral = createMistral({ apiKey: params.apiKey });
      return mistral(params.modelId);
    }
    case "openrouter": {
      const openrouter = createOpenAICompatible({
        name: "openrouter",
        apiKey: params.apiKey,
        baseURL: params.baseUrl?.trim() || OPENROUTER_BASE_URL,
        headers: {
          "HTTP-Referer": "https://twigyy-food-delivery-application.vercel.app",
          "X-Title": "Twiggy Genie",
        },
      });
      return openrouter(params.modelId);
    }
    case "openai-compatible": {
      const baseURL = params.baseUrl?.trim();
      if (!baseURL) {
        throw new AppError(
          "VALIDATION_ERROR",
          "LLM_BASE_URL is required when LLM_PROVIDER=openai-compatible.",
        );
      }
      const compatible = createOpenAICompatible({
        name: "openai-compatible",
        apiKey: params.apiKey,
        baseURL,
      });
      return compatible(params.modelId);
    }
  }
}

function detectOrderedProviders(
  env: Record<string, string | undefined>,
): LlmProviderName[] {
  const ordered: LlmProviderName[] = [];
  const pushUnique = (name: LlmProviderName) => {
    if (!ordered.includes(name)) {
      ordered.push(name);
    }
  };

  const explicitPrimary = env.LLM_PROVIDER?.trim().toLowerCase();
  if (isProviderName(explicitPrimary)) {
    pushUnique(explicitPrimary);
  }

  const explicitFallback = env.LLM_FALLBACK_PROVIDER?.trim().toLowerCase();
  if (isProviderName(explicitFallback)) {
    pushUnique(explicitFallback);
  }

  if (env.LLM_BASE_URL?.trim() && (env.LLM_API_KEY?.trim() || env.OPENAI_API_KEY?.trim())) {
    pushUnique("openai-compatible");
  }
  if (env.GEMINI_API_KEY?.trim()) pushUnique("gemini");
  if (env.GROQ_API_KEY?.trim()) pushUnique("groq");
  if (env.OPENROUTER_API_KEY?.trim()) pushUnique("openrouter");
  if (env.MISTRAL_API_KEY?.trim()) pushUnique("mistral");

  return ordered;
}

/**
 * Resolves primary + optional fallback LLM providers from standard environment variables.
 * Works with any single key: GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY,
 * MISTRAL_API_KEY, or universal LLM_API_KEY (+ LLM_PROVIDER / LLM_BASE_URL / LLM_MODEL).
 */
export function resolveModelCandidates(
  env: Record<string, string | undefined> = process.env,
): ResolvedModelCandidate[] {
  const providers = detectOrderedProviders(env);
  const candidates: ResolvedModelCandidate[] = [];

  for (const [index, provider] of providers.entries()) {
    const apiKey = getKeyForProvider(provider, env);
    if (!apiKey) continue;

    const modelOverride =
      index === 0 ? env.LLM_MODEL?.trim() : env.LLM_FALLBACK_MODEL?.trim();
    const modelId = modelOverride || DEFAULT_MODELS[provider];

    candidates.push({
      provider,
      modelId,
      model: buildLanguageModel({
        provider,
        modelId,
        apiKey,
        baseUrl: env.LLM_BASE_URL,
      }),
    });
  }

  if (candidates.length === 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "No LLM API key configured. Set one of GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, MISTRAL_API_KEY, or LLM_API_KEY (+ LLM_BASE_URL).",
    );
  }

  return candidates;
}

export function isRateLimitOrTransientError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as {
    statusCode?: number;
    status?: number;
    message?: string;
    name?: string;
  };
  const status = err.statusCode ?? err.status;
  if (status === 429 || status === 402 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message = String(err.message ?? "").toLowerCase();
  return (
    message.includes("429") ||
    message.includes("rate limit") ||
    message.includes("resource_exhausted") ||
    message.includes("quota") ||
    message.includes("temporarily unavailable") ||
    message.includes("overloaded")
  );
}

let lastRequestAt = 0;

export async function throttleLlmCall(minIntervalMs: number): Promise<void> {
  if (minIntervalMs <= 0) return;
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < minIntervalMs) {
    await new Promise((resolve) => setTimeout(resolve, minIntervalMs - elapsed));
  }
  lastRequestAt = Date.now();
}

export async function runWithProviderFallback<T>(params: {
  candidates: readonly ResolvedModelCandidate[];
  execute: (candidate: ResolvedModelCandidate) => Promise<T>;
  maxRetriesPerCandidate?: number;
  baseDelayMs?: number;
  minIntervalMs?: number;
}): Promise<{ result: T; candidate: ResolvedModelCandidate }> {
  const maxRetries = params.maxRetriesPerCandidate ?? 2;
  const baseDelayMs = params.baseDelayMs ?? 1200;
  let lastError: unknown;

  for (const candidate of params.candidates) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      await throttleLlmCall(params.minIntervalMs ?? 0);
      try {
        const result = await params.execute(candidate);
        return { result, candidate };
      } catch (error: unknown) {
        lastError = error;
        if (!isRateLimitOrTransientError(error)) {
          throw error;
        }
        const status =
          error && typeof error === "object"
            ? (error as { statusCode?: number; status?: number }).statusCode ??
              (error as { status?: number }).status
            : undefined;
        // On HTTP 402 (unfunded key), jump immediately to the next fallback provider.
        if (status === 402) {
          break;
        }
        if (attempt < maxRetries) {
          const delay = baseDelayMs * 2 ** attempt;
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
  }

  if (isRateLimitOrTransientError(lastError)) {
    throw new AppError(
      "RATE_LIMITED",
      "The AI assistant is temporarily busy due to free-tier rate limits. Please wait a few seconds and try again.",
    );
  }

  throw lastError;
}
