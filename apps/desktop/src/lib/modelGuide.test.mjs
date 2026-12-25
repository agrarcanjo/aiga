import test from "node:test";
import assert from "node:assert/strict";
import { formatPrice, guideFor, recommendModel, sortByProfile } from "./modelGuide.ts";

const options = (...ids) => ids.map((id) => ({ id, unverified: false }));
const GEMINI = options(
  "gemini-2.5-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-helium"
);

test("classifica por perfil os modelos de cada provedor", () => {
  const expected = {
    "gemini-3.5-flash-lite": "economy",
    "gemini-helium": "balanced",
    "gemini-3.8-flash": "balanced",
    "gemini-4-neon": "high",
    "gemini-2.5-pro": "other",
    "gpt-4o-mini": "economy",
    "o4-mini": "economy",
    "gpt-4o": "balanced",
    "gpt-5.6-terra": "balanced",
    "gpt-5.6-sol": "high",
    "o3": "high",
    "gpt-4": "other",
    "gpt-4o-2024-08-06": "other",
    "claude-3-5-haiku-latest": "economy",
    "claude-sonnet-4-20250514": "balanced",
    "claude-opus-4-1-20250805": "high",
    "modelo-desconhecido": "other",
  };
  for (const [id, profile] of Object.entries(expected)) {
    assert.equal(guideFor(id).profile, profile, id);
  }
});

test("versões futuras do Gemini são classificadas pelo nome, sem afirmar que são grátis", () => {
  assert.deepEqual(guideFor("gemini-5-flash-lite"), { profile: "economy" });
  assert.deepEqual(guideFor("gemini-5-flash"), { profile: "balanced" });
  assert.deepEqual(guideFor("gemini-5-pro"), { profile: "high" });
});

test("conta gratuita nunca recebe recomendação de modelo pago", () => {
  assert.equal(guideFor("gemini-4-neon").freeTier, false);
  assert.equal(recommendModel("code", GEMINI, false), "gemini-4-neon");
  assert.equal(recommendModel("code", GEMINI, true), "gemini-helium");
  assert.equal(recommendModel("code", options("gemini-4-neon", "gemini-5-pro"), true), null);
});

test("recomenda conforme a tarefa", () => {
  assert.equal(recommendModel("translation", GEMINI, true), "gemini-3.5-flash-lite");
  assert.equal(recommendModel("screenshot_general", GEMINI, true), "gemini-helium");
});

test("sem modelo preferido, usa a versão mais nova e evita variantes pro da OpenAI", () => {
  assert.equal(
    recommendModel("translation", options("claude-3-5-haiku-latest", "claude-haiku-4-5-20251001")),
    "claude-haiku-4-5-20251001"
  );
  assert.equal(recommendModel("code", options("gpt-5-pro", "o3")), "o3");
});

test("não recomenda modelo ausente da conta", () => {
  assert.equal(recommendModel("translation", [{ id: "gemini-3.5-flash-lite", unverified: true }]), null);
  assert.equal(recommendModel("translation", []), null);
});

test("agrupa por perfil com o recomendado no topo do grupo, sem perder modelos", () => {
  const sorted = sortByProfile(GEMINI, "gemini-3.5-flash-lite").map((option) => option.id);
  assert.deepEqual(sorted, [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-helium",
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-2.5-flash",
  ]);
});

test("formata o preço em pt-BR", () => {
  assert.equal(formatPrice([0.3, 2.5]), "US$ 0,30 entrada · 2,50 saída / 1M tokens");
});
