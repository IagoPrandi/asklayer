# PRD-09 — Landing institucional do AskHuman

**Data:** 2026-10-31 (America/Sao_Paulo). **Status técnico:** implementado e verificado localmente; aceite pendente. **Publicação:** fonte publicada em `origin/feat/institutional-landing`, commit `e61977e6dd6d86090e5536c5b8570882be9404ab`, com SHA remoto conferido; preview local disponível, produção não autorizada.

## Objetivo e contrato

Apresentar a visão integral do AskHuman a usuários de IA, empresas e desenvolvedores na raiz `/`, preservando a identidade editorial e renascentista da página dos experts. Fonte editorial: [documento fornecido pelo usuário](../../AskHuman-Landing-Page-Institucional.md). O plano foi aprovado para implementação em 2026-10-31; essa autorização não é aceite da entrega.

Foram abertos AGENTS.md, .claude/CLAUDE.md, WORKLOG.md, o PRD geral, o PRD-06, o documento institucional, docs/expert-landing.md, README.md, PROJETO.md, os guias de design/assets e as skills locais de design, governança, frontend, Playwright e pós-alteração. A pasta .claude/skills foi inspecionada; PRD.md na raiz está ausente. Leituras e evidências detalhadas no [WORKLOG](../../WORKLOG.md).

## Requisitos e dependências

- Preservar as 12 partes editoriais: cabeçalho, hero, manifesto, funcionamento, benefícios, aplicações, especialistas, confiança, desenvolvedores, FAQ, encerramento e rodapé. O título português é exatamente “A sabedoria a um prompt de distância.”.
- EN/PT, incluindo metadados e acessibilidade; prioridade de `lang`, cookie e navegador, com inglês para idiomas não atendidos. A escolha explícita migra o cookie para `/`, removendo sua versão antiga em `/experts`.
- Reutilizar os assets da Escola de Atenas no hero e do estudioso na seção de desenvolvedores, com fontes responsivas e dimensões reservadas. Estilos próprios ficam restritos à institucional, sem mudar o baseline do Mini App arquivado.
- Usar exclusivamente o copy do documento fornecido; EN é sua tradução, sem conteúdo editorial adicional. Título e descrição reutilizam o título e o primeiro parágrafo do hero. Não incluir guia, comandos ou explicações técnicas acrescentadas.
- “Conecte seu agente” leva à seção original de desenvolvedores em `#connect`; “Integre AskHuman” leva à documentação MCP já existente no repositório. Não criar endpoint MCP público, autenticação ou onboarding.
- CTAs de especialistas levam a `/experts` no idioma selecionado. O PRD-06 mantém o contrato de captura; consentimento, aprovação, idempotência e endpoints não são alterados por este PRD.
- Rodapé com os rótulos fornecidos, assinatura em inglês nos dois idiomas e link de privacidade para o aviso existente. “Termos de uso” é apenas texto enquanto não houver documento de destino; não fabricar política ou link. Não adicionar analytics à institucional nem contabilizar suas visitas como pré-cadastro.
- `/` responde HTML 200 no servidor local e no ingresso hospedado, sem consultar banco na renderização. O preflight de banco do servidor hospedado permanece seu pré-requisito operacional existente.
- Preservar as afirmações editoriais de visão completa. Revisar sua correspondência operacional antes de qualquer publicação: avaliação de respostas (PRD-05), validação/admissão de especialistas, privacidade e pagamentos reais. Implementar esta landing não conclui essas capacidades.

## Milestones e critérios de aceite

### M1 — Página, conteúdo e integração

- [ ] As 12 partes são apresentadas em EN/PT na raiz, com identidade dos experts, título português exato, CTAs funcionais e somente o copy fornecido.
- [ ] Servidores local/hospedado compartilham a rota; assets e traduções estão no build; a institucional não chama banco nem eventos do formulário.
- [ ] Preferência de idioma funciona entre as páginas sem cookies duplicados; `/experts` e seu formulário preservam o contrato existente.

**Implementação:** entregue localmente. **Verificação:** testes de rota/idioma/privacidade e smoke do build compilado aprovados; zero consultas ao banco na institucional. **Aceite explícito:** pendente. **Publicação:** fonte publicada na branch indicada acima e preview local disponível; sem comando de deploy remoto nesta tarefa.

**Correção de escopo M1, 2026-10-31:** planejado/entregue inicialmente com guia MCP local, metadados redigidos e rodapé adaptado; realizado após instrução explícita do usuário como reprodução do copy fornecido, com tradução EN e apenas os rótulos auxiliares de acessibilidade. Removidos guia, comandos, traduções e estilos exclusivos desse acréscimo; metadados reutilizam o hero, o rodapé preserva a assinatura original em inglês e os rótulos originais. Motivo: “siga o copy ... não crie conteúdo”. O CTA principal aponta à seção de desenvolvedores já existente no copy, e o CTA de integração aponta à documentação existente. Evidência: WORKLOG, “Restore supplied institutional copy”; comparação dos textos PT com o documento no QA do navegador. Impacto: substitui o critério anterior de guia local por fidelidade editorial; M1/M2 continuam sem aceite e desmarcados.

### M2 — Verificação e preview local

- [ ] TypeScript, lint afetado, build completo e testes de rota/idioma/privacidade aprovados.
- [ ] EN/PT inspecionados em 320/390/768/1024/1440 px e zoom de 200%, incluindo teclado, FAQ, navegação, links, imagens e preservação de campos do formulário sem envio real.
- [ ] Preview local atualizado, inventário dos PRDs consistente e revisão final de alterações concluída.

**Verificação:** concluída localmente no recorte abaixo. **Aceite explícito:** pendente. A publicação Git foi solicitada separadamente pelo usuário e verificada em 2026-10-31; produção continua sem autorização. Evidência: WORKLOG, “Institutional landing branch publication receipt”. Nenhum checkbox foi marcado por essa publicação.

## Evidências e pendências

Implementação em [src/expert-landing](../../src/expert-landing), instruções em [docs/expert-landing.md](../expert-landing.md) e registro consolidado no [PRD geral](PRD-Geral-Implementacao.md). Na implementação inicial de 2026-10-31 passaram TypeScript completo, ESLint do código TypeScript afetado, build completo e 19 testes em três arquivos (institucional, idioma e privacidade). O smoke do build compilado verificou oito GETs de páginas/assets e três rotas privadas/inválidas com 404; nenhuma consulta ao banco. Esses build completo/smoke são históricos da fonte inicial. Após a correção de copy passaram novamente TypeScript, lint afetado, os 19 testes, `build:experts`, sintaxe do script e QA Chromium incluindo comparação bidirecional com o copy original.

QA Chromium no host (exceção da skill: engine Docker indisponível) passou EN/PT em 320/390/768/1024/1440 px e zoom de 200%, navegação, foco da seção de desenvolvedores por CTA, FAQ por teclado, imagens decodificadas, migração do cookie legado, GET sem JavaScript e validação/preservação dos campos do formulário dos experts. Após a correção de copy, a execução foi repetida e comparou os textos PT do conteúdo/navegação/rodapé diretamente com o documento fornecido, sem acréscimos. Capturas completas EN/PT em 390/1440 px e zoom foram atualizadas. Evidência local ignorada: `output/playwright/institutional-landing/verification.json` e PNGs no mesmo diretório; script reproduzível em `scripts/verify-institutional-landing.mjs`. Os serviços de analytics e eventos agregados dos experts foram explicitamente simulados no QA visual; não houve submissão real, nova prova de persistência ou transação.

Preview ativo: `http://127.0.0.1:3101/?lang=pt-BR` e `?lang=en`, com o launcher visual sem banco identificado no guia operacional. Inventário de nove PRDs, UTF-8 e links locais passaram; revisão final registrada no WORKLOG. Pendências: aceite explícito de M1/M2 e, para futura produção, revisão das afirmações operacionais e autorização de release. Checkboxes permanecem desmarcados.
