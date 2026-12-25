const test = require("node:test");
const assert = require("node:assert/strict");
const { toActionableChatError } = require("./chat-error.cjs");

const PREFIX =
  "[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:streamGenerateContent?alt=sse: ";

test("503 do Gemini é sobrecarga do provedor, não falha de rede", () => {
  const mapped = toActionableChatError(
    new Error(`${PREFIX}[503 Service Unavailable] This model is currently experiencing high demand.`)
  );
  assert.equal(mapped.errorCode, "SERVER");
  assert.doesNotMatch(mapped.actionableMessage, /Falha de rede/);
});

test("erro 400 do Gemini não vira falha de rede", () => {
  assert.equal(toActionableChatError(new Error(`${PREFIX}[400 Bad Request] invalid`)).errorCode, "UNKNOWN");
});

test("queda real de conexão continua como falha de rede", () => {
  assert.equal(toActionableChatError(new Error("fetch failed")).errorCode, "NETWORK");
  assert.equal(toActionableChatError(new Error(`${PREFIX}fetch failed`)).errorCode, "NETWORK");
});

test("demora sem resposta é timeout", () => {
  assert.equal(toActionableChatError(new Error("TIMEOUT: sem resposta")).errorCode, "TIMEOUT");
});
