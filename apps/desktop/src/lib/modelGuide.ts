import type { LlmTaskKind } from "@clone-perssua/shared-types";
import type { ModelOption } from "./modelOptions";

export type ModelProfile = "economy" | "balanced" | "high" | "other";

export interface ModelGuide {
  profile: ModelProfile;
  /** undefined = o provedor não informa ou o modelo não está na tabela. */
  freeTier?: boolean;
  /** US$ por 1M de tokens: [entrada, saída]. */
  price?: [number, number];
  note?: string;
}

export const PROFILE_ORDER: ModelProfile[] = ["economy", "balanced", "high", "other"];

export const PROFILE_INFO: Record<ModelProfile, { label: string; use: string }> = {
  economy: { label: "Econômico", use: "tradução, classificação, perguntas simples" },
  balanced: { label: "Equilibrado", use: "chat, screenshots, resumos" },
  high: { label: "Alta capacidade", use: "código e raciocínio complexo" },
  other: { label: "Outros", use: "versões antigas, prévias e datadas" },
};

/**
 * Fonte: ai.google.dev/gemini-api/docs/pricing e /models, consultadas em 22/12/2026.
 * A API de listagem não informa preço nem camada gratuita, e nomes como "neon" não
 * revelam o perfil. Os preços do 3.8 e 3.6 Flash são os válidos a partir de 01/01/2027.
 */
const GEMINI_GUIDE: Record<string, ModelGuide> = {
  "gemini-4-carbon": { profile: "high", freeTier: false, price: [4, 20] },
  "gemini-4-neon": { profile: "high", freeTier: false, price: [3, 15] },
  "gemini-helium": { profile: "balanced", freeTier: true, price: [1.5, 7.5] },
  "gemini-4-hydrogen": { profile: "balanced", freeTier: true, price: [1.5, 7.5] },
  "gemini-3.8-flash": { profile: "balanced", freeTier: true, price: [1.5, 7.5] },
  "gemini-3.6-flash": { profile: "balanced", freeTier: true, price: [1.5, 7.5] },
  "gemini-3.5-flash-lite": { profile: "economy", freeTier: true, price: [0.3, 2.5] },
  "gemini-3.1-flash-lite": { profile: "economy", freeTier: true, price: [0.25, 1.5] },
  "gemini-3.1-pro-preview": { profile: "other", freeTier: false, price: [2, 12] },
  "gemini-3.1-pro-preview-customtools": { profile: "other", freeTier: false, price: [2, 12] },
  "gemini-3-flash-preview": { profile: "other", freeTier: true, price: [0.5, 3] },
  "gemini-2.5-flash-lite": {
    profile: "other",
    freeTier: true,
    price: [0.1, 0.4],
    note: "só para quem já usava",
  },
  "gemini-2.5-flash": { profile: "other", note: "substituído por gemini-3.5-flash-lite" },
  "gemini-2.5-pro": { profile: "other", note: "substituído por gemini-3.8-flash" },
  "gemini-4-argon": { profile: "other", note: "substituído por gemini-4-carbon" },
};

const PREVIEW = /(?:^|-)(?:preview|exp|experimental)(?:-|$)/;
const OPENAI_NAME = /^(?:gpt|chatgpt|o\d)/;
const OPENAI_DATED = /-(?:\d{4}-\d{2}-\d{2}|\d{4})$/;
const OPENAI_LEGACY = /^gpt-(?:3\.5|4)(?:-|$)/;
// Delimitado por hífen: "gemini" contém "mini".
const ECONOMY = /(?:^|-)(?:lite|mini|nano|haiku|luna)(?:-|$)/;
const HIGH = /(?:^|-)(?:pro|opus|ultra|reasoning|sol|astra|o1|o3)(?:-|$)/;
const BALANCED = /(?:^|-)(?:flash|sonnet|terra)(?:-|$)/;

export function guideFor(modelId: string): ModelGuide {
  const id = modelId.toLowerCase().replace(/^models\//, "");
  if (Object.hasOwn(GEMINI_GUIDE, id)) {
    return GEMINI_GUIDE[id];
  }
  const openai = OPENAI_NAME.test(id);
  // Ids da Anthropic costumam ter data mesmo na versão principal; só a da OpenAI é cópia fixa.
  if (PREVIEW.test(id) || (openai && (OPENAI_DATED.test(id) || OPENAI_LEGACY.test(id)))) {
    return { profile: "other" };
  }
  if (ECONOMY.test(id)) return { profile: "economy" };
  if (HIGH.test(id)) return { profile: "high" };
  if (BALANCED.test(id) || openai) return { profile: "balanced" };
  return { profile: "other" };
}

/** Ordena por perfil, com o recomendado no topo do seu grupo. */
export function sortByProfile(options: ModelOption[], recommendedId?: string | null): ModelOption[] {
  const rank = (option: ModelOption): number =>
    PROFILE_ORDER.indexOf(guideFor(option.id).profile) * 2 + (option.id === recommendedId ? 0 : 1);
  return [...options].sort((a, b) => rank(a) - rank(b));
}

const TASK_PROFILE: Record<LlmTaskKind, ModelProfile> = {
  simple_text: "economy",
  complex_reasoning: "high",
  code: "high",
  screenshot_general: "balanced",
  screenshot_code: "balanced",
  screenshot_error: "balanced",
  aws_exam_screenshot: "high",
  audio_question: "economy",
  meeting_summary: "balanced",
  meeting_classifier: "economy",
  translation: "economy",
};

/** Melhor custo-benefício primeiro. Os demais são comparados pela versão. */
const PREFERRED = [
  "gemini-3.5-flash-lite",
  "gemini-helium",
  "gemini-4-neon",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-5.6-sol",
];

function version(modelId: string): number {
  const match = /(\d{1,2})(?:[.-](\d{1,2}))?(?!\d)/.exec(modelId);
  return match ? Number(match[1]) * 100 + Number(match[2] || 0) : 0;
}

function compareCandidates(a: string, b: string): number {
  const preference = (id: string): number => (PREFERRED.includes(id) ? 0 : 1);
  // As variantes "pro" da OpenAI custam muito mais que o modelo base.
  const costly = (id: string): number => (/^(?:gpt|o\d).*-pro(?:-|$)/.test(id) ? 1 : 0);
  return (
    preference(a) - preference(b) ||
    costly(a) - costly(b) ||
    version(b) - version(a) ||
    a.length - b.length ||
    a.localeCompare(b)
  );
}

/**
 * Recomenda entre os modelos disponíveis. Se `freeOnly`, usa apenas modelos com camada
 * gratuita confirmada e desce de perfil quando o ideal é pago.
 */
export function recommendModel(
  task: LlmTaskKind,
  options: ModelOption[],
  freeOnly = false
): string | null {
  const ids = options.filter((option) => !option.unverified).map((option) => option.id);
  const wanted = TASK_PROFILE[task];
  const fallbacks: Record<ModelProfile, ModelProfile[]> = {
    economy: ["economy", "balanced"],
    balanced: ["balanced", "economy"],
    high: ["high", "balanced", "economy"],
    other: [],
  };
  for (const profile of fallbacks[wanted]) {
    const [best] = ids
      .filter((id) => {
        const guide = guideFor(id);
        return guide.profile === profile && (!freeOnly || guide.freeTier === true);
      })
      .sort(compareCandidates);
    if (best) return best;
  }
  return null;
}

export function formatPrice([input, output]: [number, number]): string {
  const usd = (value: number): string => value.toFixed(2).replace(".", ",");
  return `US$ ${usd(input)} entrada · ${usd(output)} saída / 1M tokens`;
}
