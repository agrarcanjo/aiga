# Releases do AIGA para Windows

A versão distribuída é o campo `version` em `apps/desktop/package.json`.
Use SemVer: incremente PATCH para correções, MINOR para funcionalidades compatíveis
e MAJOR para mudanças incompatíveis. Publique versões em ordem crescente.

## Gerar um instalador de teste

No GitHub, abra **Actions → Instalador Windows → Run workflow** e selecione a
branch. No fim da execução, baixe o artefato `aiga-windows-x64` e extraia o
`AIGA-Setup-<versão>-x64.exe`. A execução manual gera artefatos internos.

Para gerar localmente, instale as dependências e execute `corepack pnpm dist:win`
em um Windows com Visual Studio 2022, ferramentas C++, Windows SDK e CMake.
O resultado fica em `apps/desktop/release/<versão>/`.

## Publicar uma versão

Faça commit do código que deseja publicar, incluindo o workflow, e execute
um dos comandos abaixo na raiz do projeto:

```powershell
npm run release:win                    # incrementa PATCH
npm run release:win -- minor           # incrementa MINOR
npm run release:win -- major           # incrementa MAJOR
npm run release:win -- 0.2.0           # define a versão exata
npm run release:win -- minor --dry-run # prévia local
```

Cada publicação gera um commit de versão e envia a branch atual e a tag para
`origin` em um push atômico. Use uma branch em que sua conta tenha permissão
de push direto. Se o push falhar depois de criar o commit e a tag, o script
imprime o comando para reenviar ambos.

Confira **Actions** e **Releases**. O pipeline publica o instalador,
o manifesto `latest.yml` e o `.blockmap` juntos. Para validar a atualização,
instale a versão publicada anterior e use a tela de atualizações do app.

## Atualizar no aplicativo

Em **Configurações → Atualizações**, use **Verificar agora → Baixar → Instalar**.
O canal Stable com a URL vazia usa o feed oficial em
`https://github.com/agrarcanjo/aiga/releases/latest/download/`.
Caso tenha desabilitado as atualizações anteriormente, habilite e salve.
Versões antigas sem o feed oficial podem receber a primeira atualização
executando o novo instalador por cima da instalação existente.

O feed padrão exige releases acessíveis publicamente. Para distribuição privada,
use um feed HTTPS acessível aos clientes. Credenciais do GitHub Actions ficam
no pipeline. Para assinatura Authenticode, configure os secrets
`WIN_CSC_LINK` e `WIN_CSC_KEY_PASSWORD` antes de publicar; builds sem
certificado podem exibir o alerta SmartScreen.
