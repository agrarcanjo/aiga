# AI Personal Agent

Bootstrap inicial do monorepo para o MVP desktop.

## Pre-requisitos

- Node.js 20.11+
- pnpm 10+

## Estrutura

- apps/desktop: app Electron + React + TypeScript + Vite
- packages/shared-types: tipos compartilhados
- packages/core-domain: contratos de dominio

## Comandos

Guia completo para gerar o `.exe`, instalar e diagnosticar abertura sem janela:
[AIGA no Windows — gerar, instalar e abrir](docs/guia-build-windows.md).

- corepack pnpm install
- corepack pnpm dev
- corepack pnpm build
- corepack pnpm lint
- corepack pnpm typecheck
- corepack pnpm test
- corepack pnpm test:e2e
- corepack pnpm pack:win
- corepack pnpm dist:win
- corepack pnpm dist:win:validation (instalador local com ícone padrão)
- corepack pnpm test:pack:win (teste do executável empacotado; Node 22+)

## Guia pratico de primeira execucao (com Gemini API key)

### 1) Subir o app em modo desenvolvimento

1. No terminal, na raiz do repo, execute:
	- `corepack pnpm install`
	- `corepack pnpm typecheck`
	- `corepack pnpm dev`
2. Aguarde abrir:
	- Vite em `http://localhost:5173`
	- Janela Electron do app
3. Se `pnpm dev` falhar, tente:
	- `corepack pnpm --filter @clone-perssua/desktop dev`

### 2) Gerar a API key da Gemini

1. Acesse o Google AI Studio: `https://aistudio.google.com/apikey`
2. Faça login com a conta Google que sera usada no teste.
3. Clique em `Create API key` e selecione/crie o projeto.
4. Copie a chave gerada (formato semelhante a `AIza...`).
5. Boas praticas de seguranca:
	- nao commitar chave no git
	- nao compartilhar em chat/email
	- rotacionar a chave se houver exposicao

### 3) Inserir a API key no app

1. Com o app aberto, va para o painel `Configuracoes`.
2. Localize o campo de API key da Gemini.
3. Cole a chave e salve.
4. Confirme que o status da chave no painel indica configuracao valida.

### 4) Teste rapido de ponta a ponta (2 minutos)

1. Capture uma screenshot (atalho padrao configurado no app).
2. No ASK, envie: `Resuma o que esta visivel nesta tela em 3 bullets.`
3. Valide na timeline:
	- inicio de stream
	- resposta incremental
	- conclusao sem erro

### 5) Se der erro na primeira execucao

- `MISSING_API_KEY`
  - Causa: chave nao salva.
  - Acao: salvar chave no painel `Configuracoes`.
- `AUTH_INVALID_API_KEY`
  - Causa: chave invalida/revogada/projeto incorreto.
  - Acao: gerar nova chave no AI Studio e substituir.
- `RATE_LIMIT`
  - Causa: limite de chamadas atingido.
  - Acao: aguardar e tentar novamente.
- `NETWORK` ou `TIMEOUT`
  - Causa: conectividade/latencia.
  - Acao: validar internet, VPN/proxy e reenviar o ASK.

## Playbook operacional

### Boot e validacao inicial

- Executar `corepack pnpm install` ao preparar uma maquina nova.
- Em desenvolvimento, usar `corepack pnpm dev`.
- Antes de empacotar/release, validar nesta ordem:
	1. `corepack pnpm test`
	2. `corepack pnpm test:e2e`
	3. `corepack pnpm typecheck`
	4. `corepack pnpm build`

### Operacao diaria

- Confirmar no painel `Configuracoes`:
	- idioma
	- atalhos de captura, push-to-talk e stealth
	- status da API key Gemini quando o modo cloud/hybrid for usado
- Confirmar no painel `Feature flags e ambiente`:
	- `providerMode`
	- `localProviderEnabled`
	- `forceLocalOnly`
	- `stealthHardening`
- Confirmar no painel `Diagnostico`:
	- caminho do arquivo de log
	- nivel de log adequado (`info` por padrao, `debug` para investigacao)

### Operacao pre-apresentacao

- Executar o self-check de stealth no app antes de iniciar compartilhamento.
- Em Windows, validar previamente:
	- permissao de microfone
	- atalho full stealth (`Ctrl+Shift+H`, configurável)
	- modo não-stealth (opcional em Configurações → Geral)
	- modo de compartilhamento escolhido (janela/monitor secundario preferidos)
- Se o ambiente exigir discricao maxima, usar `stealthHardening=strict` e validar manualmente o cenario real em Zoom/Meet/Teams.

### Release Windows

O [guia de releases](docs/releases-windows.md) cobre versionamento, GitHub Actions e distribuição do instalador.

- Gerar artefato local para inspeção sem instalador final:
	- `corepack pnpm pack:win`
- Gerar instalador NSIS:
	- `corepack pnpm dist:win`
- Para release assinada, definir antes:
	- `WIN_CSC_LINK`
	- `WIN_CSC_KEY_PASSWORD`
- Sem assinatura, o instalador continua gerado, mas o Windows SmartScreen exibira aviso.

### Rollout de auto-update

- Em **Configurações → Atualizações**, use Stable com a URL vazia para consultar o GitHub Releases oficial. A URL HTTPS permite configurar um feed próprio.
- Fluxo recomendado:
	1. salvar configuracao
	2. verificar update
	3. baixar update
	4. aplicar no restart
	5. apos reinicio, confirmar saude da versao
- Para o feed oficial, volte a uma versão anterior com o instalador correspondente no GitHub Releases.
- O fluxo de auto-update so e validavel em build instalada; em dev/unpackaged ele permanece indisponivel por design.

## Observabilidade local

- O app grava logs em arquivo local (pasta userData do Electron, subpasta logs).
- Rotacao de logs por tamanho ativada no main process.
- Nivel de log pode ser definido por variavel de ambiente no boot:
	- DESKTOP_LOG_LEVEL=debug
	- valores: debug, info, warn, error
- Tambem e possivel alterar nivel em runtime pelo painel de Diagnostico da UI.

## Auto-update seguro

- O app inclui um `AutoUpdateService` no main process com integracao via IPC para o renderer.
- Regras de seguranca atuais:
	- feed remoto obrigatoriamente em `HTTPS`
	- sem auto-download silencioso
	- sem instalacao forcada imediata
	- health confirmation apos reinicio em nova versao
	- rollback por downgrade para o canal anterior quando a versao atual nao for aprovada
- Configuracao operacional pela UI:
	- `enabled`
	- `feedUrl`
	- `channel` (`stable` ou `beta`)
	- `allowPrerelease`
- Limitacao intencional: em ambiente dev/unpackaged o fluxo fica indisponivel; a validacao real exige build instalada.

## Feature flags e ambiente

- **Configuracoes → Ambiente:** flags efetivas, badge `definido por ambiente` quando o boot sobrescreve o arquivo, e catalogo de variaveis.
- As flags persistidas em `settings.json` podem ser sobrescritas por variaveis de ambiente **apenas no boot** (reinicie apos alterar `.env`).
- Arquivo de referencia: [.env.example](.env.example)

Variaveis principais:
- `DESKTOP_LOG_LEVEL`: debug | info | warn | error
- `GEMINI_MODEL`: modelo cloud no boot (ex.: gemini-3.5-flash)
- `FEATURE_PROVIDER_MODE`: cloud | local | hybrid
- `FEATURE_LOCAL_PROVIDER_ENABLED`: true | false
- `FEATURE_FORCE_LOCAL_ONLY`: true | false
- `FEATURE_STEALTH_HARDENING`: off | safe | strict (inclui overlay de traducao)

## Captura de áudio

Em **Configurações → Captura de áudio**, escolha **Computador + microfone** ou **Só microfone** para as reuniões. No Live, escolha as fontes ao iniciar a sessão. O microfone segue a escolha da aba **Microfone**.

Quando você usa o áudio do computador, o AIGA acompanha a saída padrão do Windows. Conectar ou retirar um fone pode causar uma breve pausa no som enquanto o AIGA reconecta a captura. A sessão continua aberta.

1. Reproduza um vídeo e clique em **Testar por 3 s** para verificar se o som chega ao AIGA. O teste é local e não salva a gravação.
2. Para acompanhar a troca de dispositivo, ligue **Medidor ao vivo**. O nome da saída aparece quando disponível.
3. Se o medidor continuar sem sinal, clique em **Som do Windows** e confira a saída padrão. Verifique também se o aplicativo da chamada ou do vídeo envia o som para essa mesma saída. Uma saída exclusiva do aplicativo pode ficar fora da captura.

## Reuniões por projeto

Em **Configurações → Reunião → Projetos**, clique em **Novo** e informe o nome e o contexto que a IA deve considerar. É possível editar o projeto sem perder o histórico. **Nova reunião** abre a preparação com o projeto selecionado. Também é possível criar ou escolher o projeto diretamente no **Modo reunião**.

1. Escolha o projeto e o tipo da reunião. O tipo sugere um objetivo e instruções. Para ajustar o perfil, o objetivo ou acrescentar um prompt, abra **Perfil, objetivo e instruções**.
2. Escolha o modo e confira as fontes de áudio e o uso da nuvem. Abra **Aviso de captura e privacidade** e só inicie se tiver autorização. A confirmação fica registrada.
3. Clique em **Encerrar e gerar ata**. O AIGA conclui os últimos trechos, gera a ata com decisões, próximos passos e insights e salva o registro. Também é possível encerrar pela bandeja do sistema.
4. Acesse **Histórico** no modo reunião ou **Configurações → Reunião → Projetos** para ler, copiar, editar, exportar ou excluir uma ata. Registros antigos continuam disponíveis em **Sem projeto**.

| Modo | Durante a reunião | Ao encerrar |
| --- | --- | --- |
| Observador | Captura e transcrição. Resumo parcial apenas se solicitado | Ata e insights |
| Ativo | Detecta perguntas e sugere respostas. Use **Perguntar** para consultar a IA com o contexto da conversa | Ata, insights e sugestões mantidas |
| Híbrido | Recursos do Ativo e um resumo automático a cada cinco minutos com novas falas | Ata, insights e sugestões mantidas |

No modo oculto, abra **Ver sugestões** para ler os cartões na própria janela. Perguntas digitadas e sugestões ficam separadas da transcrição. Em **Preferências**, escolha o modo padrão, apelidos e o uso da nuvem. Desativar o classificador de perguntas mantém a detecção por regras locais e permite que a IA gere as respostas.

### Áudio e privacidade

- A entrevista usa as duas fontes de áudio. O AIGA identifica as falas de cada fonte e processa trechos de 8 s no Observador e 4 s nos outros modos.
- Com a nuvem habilitada, a transcrição usa a primeira opção configurada e ativa entre OpenAI (`gpt-4o-mini-transcribe`) e Gemini (modelo padrão) na prioridade de **IA e modelos**. Na ausência de ambas, usa Whisper instalado. Atas, consultas e sugestões seguem o roteamento da IA. As chamadas podem gerar cobranças.
- Para processamento local, instale Whisper e o servidor Llama com um modelo GGUF. Sem Llama, o AIGA mantém a transcrição e avisa que a ata está indisponível.
- **Usar as duas últimas atas** é opcional e vem desligado. Quando ativado, até 2.500 caracteres de cada uma das duas últimas atas válidas do mesmo projeto complementam o contexto. Nenhuma ata anterior é usada em **Sem projeto**. Em reuniões acima de 120 mil caracteres, a análise final usa o começo e o fim e marca a ata como parcial.
- Projetos, atas, transcrições e sugestões ficam em arquivos locais na pasta `contexts` dos dados do aplicativo. A limpeza de arquivos temporários não apaga esse histórico. Quando a gravação em disco está habilitada, os arquivos de áudio ficam separados por projeto, sessão e fonte. O histórico mostra a pasta. A exclusão da ata mantém os arquivos de áudio.

## Live · Legendas e tradução

Na barra principal, abra **Live · Legendas e tradução**. As escolhas ficam salvas ao iniciar ou ao salvar em **Configurações → Tradução**.

| Cenário | Capturar | Idiomas | Traduzir para |
| --- | --- | --- | --- |
| Vídeo em inglês sem legenda | Computador | Inglês | Só original |
| Conversa bilíngue | Ambos | Computador em inglês, microfone em português | Português |
| Ditado local | Microfone | Português | Só original |

A saída do computador segue a saída padrão do sistema operacional. O microfone segue o dispositivo de entrada salvo no AIGA. Use fones para evitar que o microfone capte a outra voz. Em **Ambos**, cada fonte tem seu próprio reconhecimento e contexto. Os medidores indicam se está chegando áudio. Se souber o idioma de cada fonte, selecione-o para melhorar o reconhecimento de falas curtas. Falas com idioma igual ao destino dispensam tradução.

Em **Transcrever com**, escolha como acompanhar a fala. O texto provisório pode mudar até o reconhecimento terminar.

- **OpenAI contínuo** (`gpt-live-transcribe`) exibe o original enquanto a pessoa fala. O AIGA fecha cada trecho após 360 ms de silêncio ou até 6 s de áudio. É o padrão para novas configurações. Se já usava outra opção, selecione esta no Live.
- **OpenAI por fala** (`gpt-4o-mini-transcribe`) usa a detecção de pausa do servidor. O texto pode aparecer só depois da pausa. Ambas as opções OpenAI enviam áudio à nuvem e exigem chave de API em **IA e modelos**. A sessão do aplicativo Codex não fornece essa chave. Duas fontes abrem duas conexões, com possível cobrança por ambas.
- **Whisper local** usa o modelo instalado em **Configurações → Tradução**. Tenta mostrar prévias após 1 e 2 s de fala, se estiver livre. Se uma prévia levar mais de 800 ms, as próximas são desativadas naquele canal durante a sessão. O trecho fecha após 360 ms de pausa ou 3 s de áudio. O Live avisa se a fila estiver cheia e algum trecho for descartado.

A tradução começa quando cada trecho é confirmado. Com **IA na nuvem**, o provedor recebe o texto e até duas falas anteriores da mesma fonte. A tradução aparece no mesmo balão conforme chega. O original permanece se houver falha.

### Live dinâmico · IA

Selecione **Live dinâmico · IA** para obter respostas curtas em português a perguntas de tecnologia. O modo seleciona **Ambos** ao ser ativado. Você pode mudar a captura para uma única fonte. Experimente perguntar “O que faz um load balancer?”. O cartão identifica a fonte da pergunta e aparece apenas no chat principal. As legendas flutuantes, a cópia e o arquivo de texto incluem apenas a conversa e as traduções.

O AIGA verifica as falas confirmadas, descarta perguntas pessoais comuns e evita repetir a mesma consulta por 30 s. A IA recebe cada possível pergunta e até quatro falas recentes das fontes selecionadas, dos últimos 45 s. Ela decide se a pergunta é técnica e pode ser respondida com aquele contexto. O filtro pode errar e trechos pessoais podem chegar ao provedor. A análise pode gerar custos mesmo quando não há cartão. Para desativá-la, selecione **Legendas**.

**Só original** desativa a tradução e mantém os cartões no modo dinâmico. Para processar tudo no dispositivo, combine **Whisper local** com **Llama local** em **IA para texto**. Instale o llama-server e um modelo GGUF de instruções ou defina `LLAMA_SERVER_PATH` e `LLAMA_MODEL_PATH`.

Confirme o aviso de captura apenas quando houver autorização. O botão de janela flutuante abre legendas a partir daquele momento. **Encerrar** interrompe a captura e mantém o texto na tela. Copie ou baixe a conversa antes de sair da aba ou iniciar outra sessão. Para guardar áudio, gerar ata e resumir depois, use **Reunião**. Os dois modos de captura são exclusivos.

### Medir latência do Live

O rodapé mostra médias recentes em milissegundos. **Parcial** e **Frase** contam desde a detecção de fala até o primeiro texto e o original final, respectivamente. **Tradução** mede o tempo da chamada ao modelo. Em **OpenAI contínuo** e **Whisper local**, a medição começa no primeiro bloco de voz detectado pelo AIGA. Em **OpenAI por fala**, começa quando o servidor sinaliza a fala.

Em `apps/desktop`, execute `npm test` para conferir os contratos de áudio, isolamento das fontes, modelos e tempos simulados. Para comparar modelos Whisper no mesmo computador, use um trecho de voz autorizado e repita o comando com cada modelo instalado.

```sh
ffmpeg -i fala.wav -ac 1 -ar 16000 -f s16le fala.pcm
node scripts/benchmark-live.cjs fala.pcm /caminho/whisper-cli /caminho/ggml-base.bin en
```

O teste reproduz PCM em blocos de 40 ms e informa a mediana e o percentil 95 do tempo desde o início da fala até a legenda, além do tempo de fila e inferência. Confira também a contagem de falas e falhas. O teste não envia áudio à nuvem e não imprime a transcrição.

## Captura de screenshots

- O atalho global de captura usa a configuracao salva em Settings.
- Valor inicial padrao: Ctrl+E.
- Cada captura gera um arquivo PNG temporario em userData/captures e entra na fila da UI.
- A UI mostra preview das ultimas capturas e permite limpar a fila.
- Para um print avulso, use **Capturar uma área** ao lado do botão de captura no chat. Arraste sobre a imagem da tela, ajuste pelas alças ou mova a seleção. Confirme com **Capturar** ou Enter. Esc cancela e **Refazer** permite desenhar de novo. As setas movem a seleção e Shift acelera o movimento.
- Em **Configurações → Captura tela**, escolha a tela principal, uma tela específica ou todas as telas. **Tela inteira** usa o monitor completo. **Região fixa** permite desenhar e salvar um recorte para o botão de captura e o atalho. **A cada captura** abre o seletor toda vez em um único monitor.
- **Selecionar área** e **Ajustar área** nas configurações salvam apenas as coordenadas. A imagem exibida durante a seleção não entra na fila. O recorte é proporcional à resolução e, com **Todas as telas**, aplica-se separadamente a cada monitor usando a tela principal como referência.
- O botão avulso preserva o padrão de captura. Se o padrão incluir todas as telas, a seleção avulsa abre na principal. A análise automática segue a preferência do chat.

## Fluxo ASK

- O usuario pode selecionar uma ou mais screenshots da fila para contextualizar o envio.
- O campo ASK aceita instrucao textual livre para analise.
- Envio por botao ou atalho local Ctrl+Enter.
- O renderer mantem um historico local das ultimas requisicoes aceitas pelo main process.

## Presets e guardrails

- O composer ASK permite selecionar presets de prompt (UI, diagnostico de erro, resumo conciso).
- O main process aplica guardrails antes de chamar o provider.
- Prompts com indicios de segredo em texto puro sao bloqueados com mensagem acionavel.
- O prompt final inclui regras de output para reduzir alucinacao e manter respostas objetivas.

## Gemini

- A integracao Gemini roda no main process e faz streaming incremental de resposta para o renderer.
- A API key deve ser configurada no painel Settings da UI.
- O modelo pode ser sobrescrito por variavel de ambiente:
	- GEMINI_MODEL=gemini-3.5-flash
- Se a API key estiver ausente ou o modo local-only estiver ativo, o stream retorna erro acionavel na timeline do ASK.

## ProviderRouter e LocalProvider

- O fluxo ASK agora passa por um `ProviderRouter` no main process.
- Estrategias suportadas atualmente:
	- `cloud-only`
	- `local-only`
	- `prefer-local-fallback-cloud`
- O `LocalProvider` atual e um stub com streaming incremental para desacoplar a UI do backend Gemini e preparar a integracao futura com llama-server.
- Em `hybrid`, quando o provider local estiver habilitado, o roteador tenta local primeiro e pode cair para cloud se houver API key disponivel.
- **Configuracoes → IA e modelos** unifica credenciais, catálogo e estratégia. O composer oferece
  Auto, Leve, Balanceado, Alto e Personalizado junto ao microfone e ao botão de envio.
- O Auto classifica a atividade localmente, sem uma chamada extra de IA, e seleciona somente modelos
  compatíveis com a modalidade. Screenshots explicitamente identificados como questões AWS usam tier Alto.
- O modo Personalizado aceita um modelo fixo ou uma atividade predefinida.
- Para atualizar as opções de IA e Tradução ou os padrões distribuídos com o app, consulte o
  [guia de manutenção de modelos](docs/atualizacao-de-modelos.md).

## Modo privacidade local-only

- Quando `forceLocalOnly=true`, o runtime aplica guardrails de privacidade ponta a ponta:
	- bloqueia fallback para providers cloud no chat
	- zera uso de API key cloud nos fluxos de chat/STT
	- bloqueia download de modelos por rede no `ModelManager`
	- normaliza flags para `providerMode=local` e `localProviderEnabled=true`
- Se o provider/modelo local estiver indisponivel, a UI recebe erro acionavel informando que o fallback cloud esta bloqueado por privacidade.

## Llama-server manager

- O runtime local inclui um `llama-server manager` no main process para controlar start/stop do processo local.
- Resolucao do binario nesta ordem:
	- `LLAMA_SERVER_PATH`
	- `userData/runtime/llama-server(.exe)`
	- `bin/llama-server(.exe)` na raiz do workspace
- Porta padrao do runtime local:
	- `LLAMA_SERVER_PORT=8081`
- Se o binario nao existir, o `LocalProvider` continua operando em modo stub com diagnostico claro, sem travar o fluxo ASK.
- Auto-tune e fallback:
	- o manager tenta perfis progressivos de `gpu-layers`, `ctx-size` e `batch-size`
	- em falha/OOM, aplica fallback automatico para perfis mais conservadores
	- variaveis opcionais para tuning manual:
		- `LLAMA_GPU_LAYERS`
		- `LLAMA_CTX_SIZE`
		- `LLAMA_BATCH_SIZE`

## Whisper-cli manager

- O STT local agora inclui um manager dedicado para whisper-cli no main process.
- Resolucao do binario nesta ordem:
	- `WHISPER_CLI_PATH`
	- `userData/runtime/whisper/whisper-cli(.exe)` (instalacao automatica, com as DLLs do pacote)
	- `userData/runtime/whisper-cli(.exe)`
	- `bin/whisper-cli(.exe)` na raiz do workspace
- O binario so e considerado valido se as DLLs do runtime estiverem na mesma pasta; sem elas o Windows encerra o processo com `3221225781` (`STATUS_DLL_NOT_FOUND`).
- Os chunks capturados (webm/opus) sao convertidos por `ffmpeg` para WAV PCM mono 16 kHz antes do whisper-cli.
- Resolucao do modelo nesta ordem:
	- `WHISPER_MODEL_PATH`
	- `userData/runtime/models/ggml-base.bin`
- O manager tenta transcrever por execucao isolada por chunk e, em caso de erro/indisponibilidade, o STT local cai para retorno stub sem quebrar o pipeline.

## ModelManager (download e validacao)

- O runtime local inclui um `ModelManager` para resolver, baixar e validar modelos por checksum SHA-256.
- Variaveis suportadas para modelo LLM local:
	- `LLAMA_MODEL_PATH`
	- `LLAMA_MODEL_URL`
	- `LLAMA_MODEL_SHA256`
- Variaveis suportadas para modelo STT local:
	- `WHISPER_MODEL_PATH`
	- `WHISPER_MODEL_URL`
	- `WHISPER_MODEL_SHA256`
- Comportamento:
	- Se o modelo nao existir localmente e houver URL, o manager baixa para `userData/runtime/models`.
	- Se `*_SHA256` estiver definido, valida integridade antes de liberar uso.
	- Em falha de validação/download, o runtime local degrada com fallback seguro sem travar UI.

## Timeline incremental

- Cada envio ASK gera uma dupla de mensagens na timeline: usuario e assistente.
- A mensagem do assistente entra como pending/streaming e e atualizada incrementalmente a cada chunk recebido.
- Erros de provider sao exibidos na propria timeline, vinculados ao requestId correspondente.

## Tratamento de erros (acionavel)

- O stream de chat envia codigo de erro, mensagem tecnica e acao recomendada.
- Principais codigos: MISSING_API_KEY, AUTH_INVALID_API_KEY, RATE_LIMIT, NETWORK, TIMEOUT.
- A UI exibe guidance para correcao e botao para reenviar o ultimo ASK com falha retryable.

## Audio input manager (prioridade Windows)

- A UI inclui painel de gerenciamento de dispositivos de entrada de audio.
- Fluxo recomendado no Windows:
	1. Solicitar permissao de microfone.
	2. Recarregar lista de dispositivos.
	3. Selecionar microfone preferido.
	4. Testar dispositivo e salvar configuracoes.
- O dispositivo selecionado e persistido em Settings para reutilizacao nos proximos fluxos de audio.
- Em caso de bloqueio de permissao no Windows, o app orienta ajustar: Configuracoes > Privacidade e seguranca > Microfone.

## Stealth validation e self-check

- Content protection (`setContentProtection`) e aplicada em **todas** as janelas (principal e overlay de traducao) na criacao, reaplicada em eventos de `show/restore/move/focus`, em mudanca de monitores e por watchdog periodico no main process.
- Requisito de plataforma: Windows 10 versao 2004 (build 19041) ou superior para `WDA_EXCLUDEFROMCAPTURE`. Em builds anteriores a janela aparece como retangulo preto no compartilhamento, nao invisivel.
- **Configuracoes → Geral** mostra o status atual (`Protecao contra compartilhamento de tela`), o numero de janelas protegidas e permite reaplicar/verificar.
- Se o sistema nao suportar exclusao de captura, use full stealth (`Ctrl+Shift+H`) ou compartilhe apenas uma janela especifica em vez da tela inteira.
- O app inclui uma matriz operacional para validar stealth manualmente em Zoom, Google Meet e Microsoft Teams.
- Cada cenário pode ser marcado como `pending`, `pass`, `risk` ou `fail`, com observações de evidência.
- O app também inclui um checklist de self-check pré-apresentação para confirmar:
	- hotkey global de stealth
	- modo de compartilhamento escolhido
	- supressão de painéis sensíveis
	- recuperação segura no Windows
	- revisão de microfone e sinais visuais
- Limite técnico: a validação real em plataformas de reunião depende de execução manual no ambiente do usuário.
- Documento operacional complementar: [docs/stealth-validation-evidence.md](docs/stealth-validation-evidence.md)

## Troubleshooting

### Triage inicial

- Coletar o caminho do log no painel `Diagnostico`.
- Reproduzir com nivel `debug` quando o problema nao for intermitente.
- Registrar:
	- versao atual do app
	- sistema operacional
	- `providerMode` e `forceLocalOnly`
	- status de stealth
	- canal/feed de auto-update, se aplicavel

### Sintomas comuns

- `MISSING_API_KEY`
	- Causa provavel: modo cloud ativo sem chave Gemini salva.
	- Acao: salvar API key no painel `Configuracoes` ou migrar para `local`/`hybrid` com runtime local disponivel.
- `AUTH_INVALID_API_KEY`
	- Causa provavel: chave invalida, revogada ou com projeto incorreto.
	- Acao: substituir a API key e reenviar o ASK.
- `RATE_LIMIT`
	- Causa provavel: limite da API atingido.
	- Acao: aguardar e reenviar; reduzir frequencia de chamadas ou migrar cargas recorrentes para runtime local.
- `NETWORK`
	- Causa provavel: sem conectividade, DNS ou feed remoto indisponivel.
	- Acao: validar internet, proxy e reachability do endpoint Gemini/feed de update.
- `TIMEOUT`
	- Causa provavel: resposta lenta do provider ou payload pesado.
	- Acao: reduzir ASK, reduzir screenshots anexadas ou testar provider local.
- `LOCAL_ONLY_PRIVACY_MODE_ACTIVE`
	- Causa provavel: `forceLocalOnly=true` com runtime/modelo local indisponivel.
	- Acao: corrigir binarios/modelos locais ou desativar `forceLocalOnly`.
- Falha de microfone no Windows
	- Causa provavel: permissao negada ou device ocupado.
	- Acao: revisar `Configuracoes > Privacidade e seguranca > Microfone`, recarregar devices e testar o dispositivo selecionado.
- Preview/timeline nao aparecem em stealth
	- Causa provavel: comportamento esperado do modo stealth.
	- Acao: desativar stealth para diagnostico visual; o processamento continua em background.
- Auto-update indisponivel
	- Causa provavel: app em dev/unpackaged ou feed ausente/inseguro.
	- Acao: validar em build instalada e usar feed `HTTPS`.
- Instalador Windows com aviso SmartScreen
	- Causa provavel: build sem assinatura.
	- Acao: configurar `WIN_CSC_LINK` e `WIN_CSC_KEY_PASSWORD` para release oficial.

### Escalonamento tecnico

A compatibilidade opcional de captura para uma instância Java no Windows x64 está documentada em
[operação e build](docs/capture-compat-windows.md) e [evidências e pendências de aceite](docs/capture-compat-validation.md).

- Se houver regressao funcional apos update:
	1. nao confirmar saude da versao
	2. iniciar rollback no painel de auto-update
	3. preservar logs e versao instalada para analise
- Se stealth falhar em plataforma de reuniao:
	1. registrar cenario exato na matriz Zoom/Meet/Teams
	2. capturar evidencia em [docs/stealth-validation-evidence.md](docs/stealth-validation-evidence.md)
	3. usar fallback seguro (`safe` ou compartilhamento de janela/monitor secundario)
