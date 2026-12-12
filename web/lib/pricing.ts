// Model prices in USD per 1M tokens. Edit this table to add or update models.
// Checked 2026-12-12 against the providers' pricing pages; prices change, so re-check.
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  // Groq (https://console.groq.com/docs/models)
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },

  // Gemini (https://ai.google.dev/gemini-api/docs/pricing)
  "gemini-3.8-flash": { input: 0.75, output: 3.75 }, // intro price until 2026-12-31, then 1.50 / 7.50
  "gemini-3.6-flash": { input: 1.5, output: 7.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },

  // Anthropic Claude (https://platform.claude.com/docs/en/about-claude/pricing)
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

// Exact match first, then the longest known name the model starts with
// (so "gemini-3.6-flash-001" uses the "gemini-3.6-flash" price).
function findPrice(model: string) {
  if (MODEL_PRICES[model]) return MODEL_PRICES[model];
  const prefix = Object.keys(MODEL_PRICES)
    .filter((name) => model.startsWith(name))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? MODEL_PRICES[prefix] : undefined;
}

/** Cost in USD for one LLM call. Unknown models cost 0. */
export function computeCostUsd(model: string | undefined, tokensIn: number, tokensOut: number): number {
  const price = model ? findPrice(model) : undefined;
  if (!price) return 0;
  return (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
}
