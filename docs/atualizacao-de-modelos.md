# Atualização de modelos no AIGA

## IA e modelos

1. Em **Configurações → IA e modelos**, abra **OpenAI** ou **Gemini** e confirme que a chave da API está salva.
2. Clique em **Atualizar modelos** para consultar os IDs disponíveis para a chave. Cada provedor tem sua própria lista. O AIGA usa a API da OpenAI para modelos GPT e a Gemini API para modelos Gemini. A sessão ou assinatura do Codex é separada da chave de API que o AIGA usa.
3. Selecione o ID desejado, use **Testar conexão** e salve. Quando a documentação da API indicar um ID que ainda não aparece, digite-o no seletor e escolha **Usar**. Um modelo listado pode não aceitar a operação ou modalidade usada pelo AIGA. Valide com um pedido de texto e, se usar captura de tela, com uma imagem de teste.
4. Revise também as rotas fixas e o perfil **Personalizado** se apontarem para um modelo retirado. Atualizar a lista mantém as escolhas salvas.

Catálogos oficiais da [API da OpenAI](https://developers.openai.com/api/docs/models) e da [Gemini API](https://ai.google.dev/gemini-api/docs/models).

## Tradução ao vivo

1. Salve a chave da OpenAI em **IA e modelos** e clique em **Atualizar modelos da OpenAI** na aba **Tradução**.
2. Selecione um **modelo de transcrição** disponível na conta. O Live abre o WebSocket com `?intent=transcription` e envia o modelo em `session.audio.input.transcription.model`. A preferência antiga de modelo de conversa Realtime é ignorada.
3. Para testar o modo contínuo, fale por vários segundos sem pausa e confira se o original começa a aparecer antes da pausa. Confira a tradução após o primeiro trecho confirmado. Em **Live dinâmico · IA**, teste uma pergunta de tecnologia de cada fonte e uma pessoal. Verifique que os cartões ficam apenas no chat.

| Modelo | Detecção de fala | Idioma explícito |
| --- | --- | --- |
| `gpt-live-transcribe` (padrão) | Cliente envia `input_audio_buffer.commit` com `turn_detection: null` na sessão | `languages` |
| `gpt-realtime-whisper` | Cliente, com `turn_detection: null` e `delay: "low"` | `language` |
| `gpt-transcribe` | `server_vad` | `languages` |
| `gpt-4o-mini-transcribe` | `server_vad` | `language` |

Ao incluir um modelo, verifique o contrato de sessão em `electron/realtime-stt-client.cjs`, a segmentação em `electron/live-audio.cjs` e o seletor em `src/components/LiveOptions.tsx`. A tradução e os cartões usam a prioridade de **IA e modelos** na nuvem ou o servidor Llama local. O escopo de perguntas e os limites de contexto estão em `electron/live-insights.cjs`.

Confira os requisitos da [transcrição Realtime](https://developers.openai.com/api/docs/guides/realtime-transcription).

## Quando alterar o código

| O que muda | Onde revisar |
| --- | --- |
| Modelos sugeridos sem consulta à API e seleção por capacidade no modo Auto | `apps/desktop/electron/model-catalog.cjs` e `apps/desktop/electron/llm-defaults.cjs` |
| Padrões por provedor ou recurso | `apps/desktop/electron/llm-defaults.cjs`. Confira também o fallback dos adaptadores de provedor e o exemplo de `GEMINI_MODEL` em `.env.example`. |
| ID oficialmente retirado | Revise o mapa `DEPRECATED_MODEL_REPLACEMENTS` e como `settings-store.cjs` aplica a migração. Confirme um substituto compatível antes de migrar preferências salvas. |
| Padrões de áudio das legendas ao vivo | Confira `TranslationSettings.tsx`, `settings-store.cjs`, `translation-session.cjs` e os fallbacks de `realtime-stt-client.cjs`. |
| Novos padrões de nomes nas respostas da API | Revise os filtros e testes em `apps/desktop/src/lib/modelOptions.*`. |

Depois de mudar os padrões, rode `corepack pnpm test`, `corepack pnpm typecheck` e `corepack pnpm build`. Valide o chat e a tradução na instalação que tem as chaves configuradas.
