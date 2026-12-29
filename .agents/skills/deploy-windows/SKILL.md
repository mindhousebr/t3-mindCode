---
name: deploy-windows
description: Gere o instalador Windows x64 do Mind Code, publique um update pela branch prod ou confira a versão e os arquivos de uma release. Use para build local, deploy Windows, GitHub Actions e diagnóstico do atualizador do desktop.
---

# Deploy Windows do Mind Code

Trabalhe na raiz de `witsdigital/mindCode`. O [fluxo Windows](../../../.github/workflows/mind-code-update.yml) distribui o desktop x64 com o servidor embutido. CLI avulsa, WSL, mobile e outras plataformas têm fluxos separados.

## Escolha o que executar

- **Consultar versão ou diagnosticar** — confira a [última release estável](https://github.com/witsdigital/mindCode/releases/latest) e a execução correspondente. O número em `apps/desktop/package.json` pode estar atrasado.
- **Gerar instalador ou testar** — faça o build local abaixo ou execute **Mind Code Update** no GitHub Actions com **Publish** desmarcado. Entregue o artefato e pare aqui.
- **Publicar atualização** — use a autorização do usuário para lançar a versão. Todo push que altera `prod` publica uma versão estável. Um push em `main` sozinho mantém a release atual.

## Build local no Windows

Confira os [pré-requisitos do Windows](../../../docs/operations/00_development.md#windows-installer-prerequisites) e instale as dependências com `vp i` se necessário. Use a versão de teste solicitada ou, para testar o próximo update, a versão estável anterior. Substitua `X.Y.Z` por três números.

```powershell
$env:VERSION = 'X.Y.Z'
$env:T3CODE_DESKTOP_UPDATE_REPOSITORY = 'witsdigital/mindCode'
vp run dist:desktop:win:x64 --build-version $env:VERSION
if ($LASTEXITCODE) { throw 'Falha no build Windows' }
node -e "require('./.github/scripts/mind-code-release.cjs').verifyUpdate('release',process.env.VERSION)"
if ($LASTEXITCODE) { throw 'Falha na validação do instalador' }
Get-AuthenticodeSignature -LiteralPath "release/Mind-Code-$env:VERSION-x64.exe" | Select-Object Status
```

Preserve o nome do instalador, seu `.exe.blockmap` e o `latest.yml` da mesma compilação. O [validador](../../../.github/scripts/mind-code-release.cjs) confere versão, tamanho, SHA-512 e mapa diferencial. Para assinar, siga o [guia de publicação](../../../docs/operations/03_release.md#mind-code-on-windows-x64). No Actions, a ausência de credenciais Azure gera um instalador sem assinatura e uma configuração parcial interrompe o build.

## Publicar a main em produção

1. Confira `git remote get-url origin`, `git status -sb` e `git fetch origin`. Compare `git rev-parse main origin/main origin/prod` e revise `git log --oneline origin/prod..main`. Confirme que a revisão autorizada está em `main` e que não há commits alheios entrando no lançamento.
2. Se `prod` já aponta para o commit desejado, confira a execução existente. Em caso de divergência, resolva a origem da diferença antes de publicar. Nunca force o push.
3. Rode `vp run check:changed` antes do push. Para promover a revisão conferida, execute `git push origin main:prod`. Guarde o SHA enviado para identificar a [execução do Actions](https://github.com/witsdigital/mindCode/actions/workflows/mind-code-update.yml).
4. A fila calcula a próxima versão incrementando o patch da maior versão entre o manifesto do desktop e a última release estável. Deixe a criação da tag `vX.Y.Z` com o fluxo. Para uma versão exata pedida pelo usuário, use a execução manual com uma versão estável superior e **Publish** marcado, sem fazer também um push para `prod`.

## Conferir o resultado

- Acompanhe os jobs `build` e `publish` do SHA enviado. Se um falhar, leia o log da etapa e confira se já existe uma tag ou release antes de repetir. Evite criar commits vazios para tentar de novo.
- Confira se a tag aponta para o SHA esperado e se os três arquivos estão disponíveis na release pública. Verifique se `latest.yml` indica a versão e o nome do instalador publicados. Para validar os downloads, baixe os três em uma pasta separada e passe esse diretório ao mesmo `verifyUpdate` do build local.
- Informe versão, commit, assinatura, links da execução e do instalador, além de falhas pendentes. Instalações antigas sem `resources/app-update.yml` precisam executar o novo instalador uma vez. Depois, use o canal estável no app. Preserve a sessão em uso ao testar.
