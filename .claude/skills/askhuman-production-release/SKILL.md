---
name: askhuman-production-release
description: Publica alterações do AskHuman e testa a versão em produção. Use para pedidos de deploy, publicação, promoção, rollback ou teste em produção das landings, portais, MCP, banco Neon ou worker WhatsApp na AWS.
---

# Publicação e testes em produção do AskHuman

Resolva os caminhos a partir do checkout ativo do AskHuman. Leia `AGENTS.md`, `.claude/CLAUDE.md`, os recibos relevantes de `WORKLOG.md` e inspecione `.claude/skills`. Abra o registro geral antes dos PRDs afetados quando o trabalho envolver seus requisitos ou registros. Se `PRD.md` estiver ausente, registre a ausência. Use `askhuman-post-change` para as verificações locais e `askhuman-prd-governance` para atualizar PRDs quando aplicável.

## Defina o alvo e os efeitos autorizados

| Pedido | Ação |
| --- | --- |
| Testar ou verificar produção | Identifique o deployment e, quando aplicável, o worker que já atendem o público. Execute as verificações sem efeitos colaterais e mostre qual versão foi testada. Se a mudança estiver apenas local, informe qual revisão falta publicar. |
| Testar a mudança com configuração de produção, sem trocar o tráfego | Quando a criação do candidato estiver autorizada, use Production protegido com `--skip-domain`. O candidato pode acessar o banco e serviços reais. Aplique os mesmos limites de efeitos colaterais da versão pública. |
| Publicar a mudança em produção | Com autorização explícita e escopo definido, prepare e valide o candidato, aplique as dependências autorizadas, promova e verifique o domínio público. Para alterações exclusivas do worker, siga o procedimento próprio do host. |
| Reverter publicação | Confirme qual deployment ou imagem ainda é compatível com o esquema e grants atuais e siga o plano de reversão autorizado. Verifique o resultado no alvo público ou no host. |

Um pedido explícito para publicar o pacote identificado serve como autorização para a publicação desse pacote. Confirme somente efeitos ou alvos ainda indefinidos. Trate push, merge, migração, grants, configuração, troca do worker, DNS, rollback e ensaios com escrita real conforme a autorização concedida e as regras do repositório. Autorização de publicação, execução do teste e aceite do marco do PRD são registros distintos.

Para verificar a versão já publicada, siga diretamente para os testes e o registro após identificar o alvo. Para retomar uma publicação interrompida, leia o último recibo e confira o estado atual. Reaproveite o pacote ou deployment existente se SHA/delta, alvo, configuração e dependências ainda corresponderem ao escopo e as verificações continuarem válidas. Retome da primeira etapa pendente.

## Prepare o candidato e as verificações

1. Leia `vercel.json`, `.vercelignore`, `package.json` e os runbooks da superfície. Verifique a identidade, escopo, projeto, aliases e origem pública por inspeção somente leitura. O histórico recente usa o projeto `askhuman-landing` e a origem `https://www.useaskhuman.com`. Capture o deployment que serve cada alias relevante e, se houver worker, a imagem imutável atual. Verifique se push/merge dispara deploy automático e pode tomar o alias. Planeje a ordem e confira novamente após a automação.
2. Fixe o pacote por SHA e diff explicitamente incluído. Para uma mudança parcial, parta da revisão ou do manifesto verificado da produção, acrescente apenas o delta aprovado e confira o diff contra o pacote anterior. Use uma worktree destacada ou um diretório de estágio isolado. Se a base em serviço inclui delta local, verifique e reconstitua esse delta antes de preparar o candidato. Revise a lista de arquivos efetivamente enviados e guarde o manifesto SHA-256 dos caminhos e conteúdos do pacote. Confira `vercel deploy --dry --json` se a CLI instalada suportar a opção, comparando a lista retornada com o pacote revisado. Preserve os entrypoints de `api/` e a exclusão `/programs` na raiz para incluir `src/solana/generated/programs`. Exclua segredos, arquivos de ambiente privados, sessões Baileys, wallets, artefatos locais e transcrições. Guarde apenas evidências sanitizadas sob `output/`.
3. Execute o build completo (`npm run build`), `npx tsc --noEmit`, `npm run lint`, `git diff --check` e as suítes afetadas sobre o candidato exato. Leia os fixtures antes de executá-los e use um banco isolado para testes que migram ou truncam. Para interface, confira os fluxos alterados no navegador em PT-BR e EN quando aplicável. Um novo delta de código ou configuração exige repetir as verificações afetadas no novo candidato.
4. Antes da primeira alteração remota, confirme quais efeitos estão autorizados, qual será a ordem dos componentes e qual versão seguirá apta a receber o tráfego se uma etapa falhar. Para mudanças de esquema, configuração compartilhada, permissões ou imagem do worker, leia [a referência de publicações coordenadas](references/coordinated-release.md).

### Manifesto e domínio

No diretório isolado do candidato, execute `vercel deploy --dry --json` e salve o resultado em arquivo fora do pacote. Execute `python .claude/skills/askhuman-production-release/scripts/manifest.py --root <raiz-do-candidato> --dry-run <dry.json>` a partir do checkout. Salve o JSON em `output/` fora do candidato. Passe `--baseline <manifesto-anterior.json>` para listar arquivos adicionados, removidos e alterados. O script valida raiz, quantidade, tamanho e SHA-1 do dry-run antes de gerar o SHA-256 por arquivo. Compare a lista com o escopo aprovado e examine arquivos sensíveis e configuração. Refaça o dry-run se qualquer arquivo mudar. O manifesto descreve os arquivos selecionados pelo dry-run e sua comparação exige um manifesto anterior confiável.

Após a promoção, execute `node .claude/skills/askhuman-production-release/scripts/check-alias.mjs --domain www.useaskhuman.com --expected <id-dpl>` no checkout vinculado. O código de saída é 0 quando o ID consultado coincide e está READY, 1 para divergência ou estado diferente e 2 para erro de consulta. O JSON registra domínio, IDs, estado e horário. Em instalações alternativas da CLI, passe `--vercel-cli <caminho-do-vc.js>`. Confira o escopo do projeto antes da consulta e repita a verificação após qualquer deploy automático.

## Publique na Vercel

1. Use as ferramentas Vercel disponíveis e valide a sintaxe com a ajuda da CLI. Crie um Preview com `vercel deploy --target preview` para checar dependências e fluxos em ambiente isolado, usando o mesmo pacote do candidato. Aplique as dependências autorizadas na ordem ensaiada. Em mudanças coordenadas, a ordem entre a promoção de compatibilidade, Neon, worker e candidato final depende dos contratos de cada versão.
2. Crie o candidato Production com `vercel deploy --prod --skip-domain` no pacote revisado e no projeto confirmado. Aguarde `READY`, inspecione o build e confirme que os aliases continuam no deployment esperado. Use `vercel curl --deployment <url>` ou a skill Vercel de acesso a deployments protegidos. Preserve a proteção e use os limites de testes abaixo também no candidato.
3. Só promova se o candidato exato passou nas verificações aplicáveis e os pré-requisitos estão saudáveis. Execute `vercel promote <id-ou-url-do-candidato>` e confirme o ID que passou a servir a origem pública. Se o comando expirar ou o resultado for incerto, consulte o estado da promoção e dos aliases antes de tentar novamente. Ajuste manualmente um alias apenas para corrigir o domínio já aprovado. Se uma automação Git criar outro deployment, confira a origem e repita os checks no ID que realmente recebeu o tráfego.
4. Repita os checks sem autenticação da plataforma no domínio público, teste os fluxos autorizados que dependem da origem oficial e consulte os logs de runtime da nova versão na janela da publicação. Se falhar antes da promoção, preserve o tráfego na versão compatível em serviço e diagnostique. Se falhar depois, execute o rollback autorizado que continua compatível com as dependências atuais e verifique o domínio. Sem autorização de rollback, reporte o estado e a ação concreta necessária. Reverter código não desfaz alterações de banco, mensagens ou transações.

## Teste o que a superfície realmente faz

- **Landings e portais.** Rode o [verificador HTTP](scripts/smoke.mjs) com a mesma matriz no Preview, no candidato protegido e no domínio público conforme o alvo solicitado. Acrescente as verificações da mudança com `--cases`. Compare status, idioma, conteúdo alterado, links, assets e redirecionamentos conforme `docs/portals.md` e `docs/expert-landing.md`. Em alterações de domínio ou formulário, confira origem canônica, URL do aviso, versão de consentimento e retenção aprovadas. Valide persistência, expiração e repetição de submissão no Preview isolado quando afetadas. Faça a submissão real apenas com autorização, usando a origem correta.
- **OAuth e MCP.** Verifique metadata, emissor, recurso, e o desafio do POST anônimo para `/mcp`. Use uma credencial de teste existente e autorizada para `get_service_status` e para a leitura funcional afetada, por exemplo a busca de um especialista elegível com divulgação mínima. Um callback ou uma tela de login não comprova consentimento, sessão ou troca de token. Teste os fluxos que dependem da origem oficial nela, com participante autorizado. O endpoint de JWKS pode criar a primeira chave. Inspecione o contrato antes de incluí-lo em um teste somente leitura.
- **Escritas e canais reais.** Magic link, criação de conta, mudança de perfil, concessão de papel, envio de WhatsApp, consulta, pagamento e manutenção exigem autorização que cubra seus efeitos. Delimite participante, fluxo e condições de término. Para um ensaio gratuito de texto no WhatsApp hospedado, use o MCP do alvo e o especialista designado. Confirme elegibilidade, janela e worker, correlacione envio, recibo, aceite e respostas pelos identificadores do fluxo e encerre a consulta quando autorizado. Confirme ausência de gasto/compromisso no ensaio gratuito. O launcher `test:live` de Telegram/devnet não exercita esse percurso hospedado.

### Execute o verificador HTTP

Use Node.js e execute a partir do checkout para que a CLI Vercel use o projeto já verificado. Grave cada relatório JSON em `output/` quando precisar de evidência. Confira o código de saída imediatamente após cada execução (0 para sucesso, 1 para falha de verificação e 2 para entrada inválida ou CLI indisponível na preparação).

```powershell
$smoke = '.claude/skills/askhuman-production-release/scripts/smoke.mjs'
node $smoke --mode preview --url $previewUrl
node $smoke --mode staged --url $stagedUrl
node $smoke --mode public --url 'https://www.useaskhuman.com'
```

`preview` e `staged` usam `vercel curl` com a autenticação existente. No Windows, o script resolve o pacote global instalado por pnpm ou npm. Informe `--vercel-cli <caminho-do-vc.js>` para outra instalação. O modo `staged` espera a origem oficial nos metadados da aplicação. Use `--app-origin` se a configuração efetiva definir outra origem. `public` e `local` enviam requisições HTTP sem autenticação da plataforma.

Para checks específicos, passe `--cases <arquivo.json>` com uma lista de objetos contendo `id`, `path` e pelo menos um destes campos: `contains`, `absent` ou `sha256` em hexadecimal minúsculo. Use caminhos relativos à origem para páginas públicas e assets da landing ou do portal. O JSON do relatório registra identificadores, status e falhas sem incluir respostas, tokens ou textos de asserção. A matriz exclui JWKS porque o GET pode criar a primeira chave. O relatório HTTP complementa a inspeção do ID que serve o alias e os testes funcionais autenticados planejados para a publicação.

## Registre o resultado

No `WORKLOG.md`, registre documentos abertos, escopo autorizado e operações efetuadas, SHA, delta e manifesto quando aplicáveis, IDs de Preview, candidato e versão efetivamente pública, alvo e janela dos testes, resultados e limites. Inclua ledger/grants, imagem/readiness e rollback compatível quando afetados. Atualize os runbooks e o registro geral/PRDs quando a mudança exigir, sem confundir publicação com aceite. Use status e contagens sem tokens, contatos ou conteúdo privado. Entregue o URL ou a identificação do worker, a versão verificada e as pendências reais.

Para reunir evidências já coletadas, execute `node .claude/skills/askhuman-production-release/scripts/release-receipt.mjs --revision <sha>`, acrescentando conforme aplicável `--manifest <json>`, `--preview <dpl-id>`, `--staged <dpl-id>`, `--alias <json>` e `--smoke-preview`, `--smoke-staged`, `--smoke-public` com os arquivos de cada ambiente. Para registrar uma consulta já feita dos logs, inclua `--logs-start <data-ISO> --logs-end <data-ISO> --logs-errors <quantidade>`. Salve a saída em `output/`. Os dados de logs são fornecidos pelo operador e não são consultados pelo script. Revise os vínculos entre os relatórios, o candidato e o domínio e registre pendências e demais evidências no worklog.
