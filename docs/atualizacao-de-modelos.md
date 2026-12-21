# Atualização de modelos no AIGA

## IA e modelos

1. Em **Configurações → IA e modelos**, abra **OpenAI** ou **Gemini** e confirme que a chave da API está salva.
2. Clique em **Atualizar modelos** para consultar os IDs disponíveis para a chave. Cada provedor tem sua própria lista. O AIGA usa a API da OpenAI para modelos GPT e a Gemini API para modelos Gemini. A sessão ou assinatura do Codex é separada da chave de API que o AIGA usa.
3. Selecione o ID desejado, use **Testar conexão** e salve. Quando a documentação da API indicar um ID que ainda não aparece, digite-o no seletor e escolha **Usar**. Um modelo listado pode não aceitar a operação ou modalidade usada pelo AIGA. Valide com um pedido de texto e, se usar captura de tela, com uma imagem de teste.
4. Revise também as rotas fixas e o perfil **Personalizado** se apontarem para um modelo retirado. Atualizar a lista mantém as escolhas salvas.

Catálogos oficiais da [API da OpenAI](https://developers.openai.com/api/docs/models) e da [Gemini API](https://ai.google.dev/gemini-api/docs/models).

## Tradução ao vivo

1. Salve a chave da OpenAI em **IA e modelos** e clique em **Atualizar modelos da OpenAI** na aba **Tradução**.
2. Escolha separadamente o modelo que abre a **sessão Realtime** e o modelo que **transcreve o áudio**. O seletor sugere IDs pelo nome. Se um modelo compatível tiver outro padrão de nome, digite o ID oficial no campo correspondente.
3. Salve e inicie uma sessão curta. Diga uma frase e confirme que aparece a transcrição no idioma de origem, seguida da legenda traduzida. A sessão e a transcrição usam OpenAI. O texto da legenda passa pela rota de IA de tradução, que pode usar Gemini. Os pacotes Whisper na mesma aba servem para reuniões gravadas.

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
