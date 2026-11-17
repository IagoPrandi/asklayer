# PRD-21 (E21) — Contas, conexão MCP self-service e portais

| Campo | Valor |
|---|---|
| Versão | 0.6 |
| Data | 17/11/2026 (America/Sao_Paulo) |
| Responsável | Usuário, como responsável pelo produto |
| PRD mãe | [Registro geral de implementação](../PRD-Geral-Implementacao.md), entrada PRD-21; evolui R2/R7 do [PRD-19](PRD-Lancamento-Interacao-Gratuita.md) e substitui a decisão D-20-6 e a hospedagem do MCP do [PRD-20](PRD-Infraestrutura-Neon-AWS-M1-M2.md) |
| Pré-requisitos | PRD-20 M1/M2 aceitos; PRD-20 M4 (identidade individual `ah_`) publicado em desenvolvimento |
| Branch | `e21/contas-mcp-portais`, a partir de `feat/free-runtime-launch` (branch de integração vigente; sem merge na main) |
| Status | **M21.4 concluída e aprovada por critérios** (17/11/2026): conferência do orquestrador repetiu tsc, lint, `npm run build` e 254 testes em 12 arquivos (252 aprovados; só as 2 falhas anteriores de `public-access`); QA de navegador do subagente conferido em `verification.json` (36 páginas, 0 problemas) e capturas inspecionadas; mutações 43/43 relatadas pelo subagente. Questões da entrega viraram D-E21-12 (consentimento, necessária na M21.5) e D-E21-13 (JWT após revogação, M21.7). Próximo: M21.5. Antes: **M21.4 entregue, aguardando aprovação** (17/11/2026): portal do usuário implementado sem tocar `api/`, `vercel.json`, a landing, as migrations existentes nem `package.json`. Páginas `/app` (conexão), `/app/keys`, `/app/apps`, `/app/activity` e `/app/account` (EN/PT, CSP estrita, um único script externo `app.js`, sessão obrigatória com redirecionamento para `/sign-in?next=…`, POSTs só JSON e com Origin do portal); chaves `ah_` em autoatendimento (rótulo de 1 a 60 caracteres, exibida uma única vez, prefixo, criação, expiração, último uso atualizado no máximo uma vez por hora, máx. 5 ativas com trava da linha do owner); apps conectados com revogação do consentimento e dos tokens; atividade paginada por `owner_hash` com colunas mínimas; desativação da conta com confirmação por e-mail. D-E21-9, D-E21-10 e D-E21-11 implementadas em `src/accounts/auth.ts`. Testes novos: `accounts-app.test.ts` 13 e `accounts-app.integration.test.ts` 36 (PostgreSQL local, roles reais `askhuman_portal` e `askhuman_interaction_api`, `/mcp` por `createPublicMcpFunction`). Suíte de conferência: 252 aprovados, 0 pulados e 2 falhas anteriores à E21 (`runs the operator CLI…` e `upgrades an existing M2 database…` de `public-access`, as mesmas do HEAD limpo), em 571 s, 12 arquivos (`accounts` 49 e 37, `accounts-app` 13 e 36, `accounts-oauth` 32, `oauth-flow` 11, `public-mcp` 6 e 29, `public-function` 6, landing de idioma 12 e institucional 8, `public-access` 13/15); `tsc`, `eslint` e `npm run build` limpos. QA em navegador real (Playwright, 390/768/1440 px em EN e PT, capturas e `verification.json` em `output/playwright/portal-app/`): 0 erros de console, sem overflow horizontal, foco visível, cópia conferida. Mutações 43/43 mortas (39 na primeira rodada; K7, K12, X4 e R1 sobreviveram, ganharam testes e foram repetidas) (script e saída no rascunho do subagente). Caixas desmarcadas até a conferência do orquestrador (WORKLOG 17/11/2026, “M21.4 … entregue”). Antes: **M21.3 concluída e aprovada por critérios** (17/11/2026): conferência do orquestrador repetiu tsc, lint, `npm run build` e 193 testes em 10 arquivos (contas, OAuth, fluxo, `public-mcp`, `public-function` e regressão da landing), todos aprovados, mais `public-access` 13/15 com só as 2 falhas anteriores à E21; mutações 27/27 relatadas pelo subagente. Questões levantadas na entrega viraram D-E21-9 a D-E21-11 (propostas; nenhuma condiciona a M21.3). Próximo: M21.4, que depende de D-E21-10/11. Antes: **M21.3 entregue, aguardando aprovação** (17/11/2026): OAuth do MCP implementado sem tocar `api/`, `vercel.json` nem a landing. Portal: exceção de Origin só para `token`, `register`, `revoke` e `introspect` sem Origin, páginas `/consent` e continuação do `/sign-in` até o consentimento (EN/PT, CSP estrita, script externo), grants mínimos nas tabelas OAuth. MCP: `src/runtime/public-mcp.ts` com `ah_` e JWT (emissor, audiência `/mcp`, `azp`, `typ at+jwt`, JWKS), `sub` para `public_owners.user_id`, 401 com `resource_metadata`, janela só nas consultas e `get_service_status` com `withinOperatingHours`; `createPublicFunction` mantém o contrato da Function Neon. 78 testes novos passam contra PostgreSQL local (`accounts-oauth.integration` 32, `public-mcp.integration` 29, `public-mcp` 6, `oauth-flow` 11); regressão `accounts` 49, `accounts.integration` 37, `public-function` 6, `public-access` 13/15 (as mesmas 2 falhas anteriores, “runs the operator CLI…” e “upgrades an existing M2 database…”), landing de idioma e institucional aprovadas; a integração da landing não rodou (falta `LANDING_TEST_DATABASE_URL`, fora do escopo); tsc, eslint e `npm run build` limpos; cobertura indisponível (`@vitest/coverage-v8` ausente, sem meta no PRD); mutações 27/27 mortas (script e saída no rascunho do subagente; 25 na primeira rodada e 2 corrigidas e repetidas, ver WORKLOG). Caixas desmarcadas até a conferência do orquestrador (WORKLOG 17/11/2026, “M21.3 … entregue”). Antes: **M21.2 concluída e aprovada por critérios** (17/11/2026): conferência do orquestrador repetiu tsc, lint, `npm run build` (inclui `build:portal`) e 100 testes (`accounts.test.ts` 48, `accounts.integration.test.ts` 37, regressão da landing 15), todos aprovados; `public-function` 6/6; `public-access` 13/15, com as mesmas 2 falhas (CLI de operador com entrega privada e upgrade M2) reproduzidas no HEAD limpo `4d4ff77` em banco `askhuman_interaction_test`, portanto anteriores à E21 e dependentes do ambiente, não do nome do banco como dizia a entrega; mutações 30/30 relatadas pelo subagente. Próximo: M21.3. Antes: **M21.2 entregue, aguardando aprovação** (17/11/2026): contas e autenticação implementadas com o código antecipado revisado e completado (D-E21-7): migration 031 (aplicada em banco descartável, down protegido), `buildPortalApp` com `/api/auth/*`, `/.well-known/*`, `/sign-in` EN/PT, `ensureOwner` e CLI `admin:grant`/`admin:revoke`, roles `askhuman_portal`/`askhuman_admin_web`/`askhuman_account_operator` e verificação de privilégio no startup. 85 testes novos (48 unitários e 37 de integração) passam contra PostgreSQL local; regressão `public-function` 6/6 e `public-access` 13/15 (as 2 falhas são das CLIs `public-access.ts`/`prepare-public-access.ts`, que exigem banco `askhuman_interaction*` e o banco de teste é `askhuman_test`: independentes da M21.2); tsc e eslint limpos; cobertura indisponível (`@vitest/coverage-v8` ausente, sem meta no PRD); mutações 30/30 mortas (relatado pelo subagente). Caixas desmarcadas até a conferência do orquestrador (WORKLOG 17/11/2026, "M21.2 … entregue"). Antes: **PRD v0.3 e M21.1 aprovados** (17/11/2026): portão aberto; D-E21-6 (aprovação por critérios em M21.2–M21.6), D-E21-7 (manter e revisar o código antecipado) e D-E21-8 decididas. Próximo: M21.2 delegado a subagente. Antes: **Rascunho v0.2** (17/11/2026), aguardando aprovação; nenhum código novo da etapa antes dela. Desvio registrado em §2.4 e D-E21-7: código e dependências escritos antes do PRD, sem commit. Antes: v0.1 criada após a aprovação do plano, sem o formato da skill `prd-etapas`. |

## 1. Objetivo

Responder: **“Como qualquer pessoa conecta o AskHuman ao seu agente, como um especialista entra na rede sozinho e como o admin regula essa rede?”**

O PRD-19/20 deixou um MCP público com chave `ah_` emitida por operador, sem OAuth e sem contas web; especialistas só se cadastram pelo chat. Ao fim deste PRD:

```
https://www.useaskhuman.com/mcp      # URL única para Claude, ChatGPT, Claude Code, Codex e outros
https://www.useaskhuman.com/app      # conta do usuário: conexão, chaves, apps conectados, atividade
https://www.useaskhuman.com/expert   # portal do especialista: status e pendências
https://www.useaskhuman.com/admin    # portal do admin: regulação e administração
```

1. **conectar** o agente por OAuth 2.1 (registro dinâmico ou CIMD) ou chave `ah_`, sem operador;
2. **cadastrar** especialistas na web, com ativação automática ao completar o checklist e revisão posterior;
3. **administrar** especialistas, usuários e operação, com auditoria.

A E21 **não** reativa o worker WhatsApp, não inclui pagamentos, revisão contextual, avaliação automática de respostas nem verificação documental de qualificações.

## 2. Contexto (estado atual relevante)

### 2.1 Situação do projeto

| Item | Situação em 17/11/2026 | Consequência para este PRD |
|---|---|---|
| MCP público | Neon Function `interaction-dev`, deployment 2, chave `ah_` | Migrar para a Vercel e acrescentar OAuth (D-E21-4) |
| Worker WhatsApp | Removido por escolha do usuário em 15/11 | Vínculo de canal e consultas reais dependem de reativação autorizada fora desta etapa |
| Landing | Vercel Hobby, banco próprio (`fancy-unit`) | Portais usam o banco de interação; landing intocada salvo CTAs (M21.7) |
| PRD-19/20 | M1–M6 do PRD-19 e M4/M5 do PRD-20 sem aceite | Nenhum aceite anterior é ampliado por esta etapa |

### 2.2 Medições sem custo (17/11/2026)

Fonte: leitura do código e da documentação do repositório; nenhuma operação em nuvem.

| # | Achado | Medição | Consequência |
|---|---|---|---|
| 1 | **Chave só por operador** | `issuePublicCredential` em [public-identity.ts](../../../src/runtime/public-identity.ts) chamado só por `scripts/public-access.ts`; emitir revoga a chave anterior | Autosserviço precisa de várias chaves por proprietário (M21.2, M21.4) |
| 2 | **Sem OAuth** | 401 com `www-authenticate: Bearer` sem `resource_metadata` ([public-function.ts:75](../../../src/runtime/public-function.ts)); nenhuma rota `.well-known` | Claude.ai e ChatGPT não conectam hoje (achado 17) |
| 3 | **503 antes da autenticação** | `isOperatingHours` na linha 73, antes do bearer | Adicionar o conector à noite falha; mover a janela para as consultas (D-E21-5) |
| 4 | **Origem e caminho rígidos** | Somente `/mcp` exato; `FREE_PUBLIC_ALLOWED_ORIGINS` padrão `[]`; sem CORS | Manter recusa de origem desconhecida; chamadas servidor a servidor não enviam Origin |
| 5 | **Neon Functions Free apertada** | 10 Capacity-Hours ativas/mês ([free-runtime.md:119](../../free-runtime.md)) | Hospedar MCP e portais na Vercel (D-E21-4) |
| 6 | **Cota do banco** | Neon Free 100 CU-h/mês; janela 09h–21h consome 90/93 CU-h ([neon-interaction.md:40](../../neon-interaction.md)) | Medir consumo com portais 24h antes de publicar (M21.7) |
| 7 | **Vercel Hobby não comercial** | [expert-landing.md:139](../../expert-landing.md) | Reavaliar plano se o uso mudar |
| 8 | **Páginas sem sessão** | Fastify com template strings, CSP estrita, CSRF por verificação de origem ([routes.ts](../../../src/expert-landing/routes.ts)); nenhum cookie além do idioma | Sessões novas com cookies `HttpOnly`; reaproveitar CSP, origem e i18n |
| 9 | **Especialista sem status** | `experts` não tem coluna de status; elegibilidade derivada em [free-api.ts:45](../../../src/runtime/free-api.ts) só no catálogo | Criar `review_status` e uma função de elegibilidade usada no catálogo e no convite (M21.5) |
| 10 | **Só pausa global** | `accepting_work` em [operations.ts:27](../../../src/whatsapp/operations.ts) | Pausa e suspensão por especialista (M21.5, M21.6) |
| 11 | **Vínculo só a partir do Telegram** | `beginLink` exige identidade de origem ([identities.ts](../../../src/channels/identities.ts)) | Novo fluxo de vínculo iniciado pela web (M21.5) |
| 12 | **Pré-cadastro desligado do especialista** | `expert_pre_registrations` no banco da landing, sem FK para `experts` | Pré-cadastros seguem pela CLI `experts:operate` (Fora) |
| 13 | **Sem admin** | Nenhum papel, tabela ou UI de admin; só roles Postgres e CLIs | Papel admin concedido por CLI e auditoria (M21.6) |
| 14 | **Mecanismo de proprietário reutilizável** | Isolamento por `owner_hash` do `domain_token` ([access.ts](../../../src/interactions/access.ts)) | OAuth resolve o `sub` para o mesmo `domain_token`; isolamento inalterado |

### 2.3 Medições da M21.1 (17/11/2026)

Fonte: documentação oficial dos clientes e da biblioteca (leitura), e geração de schema contra banco local descartável.

| # | Achado | Medição | Consequência |
|---|---|---|---|
| 15 | **Better Auth 1.7.15 tem servidor de autorização MCP** | `@better-auth/mcp` expõe `mcp()` (RFC 9728 via `onRequest`, recurso com audiência fixa, DCR opcional) e `createMcpProtectedRequestHandler`; `@better-auth/cimd` traz transporte Node com DNS fixado | Usar `mcp()` + `cimd()` + `jwt()` (D-E21-1); 1.7.15 tem mais de duas semanas |
| 16 | **Schema do Better Auth** | 13 tabelas (`user`, `session`, `account`, `verification`, `jwks`, 7 `oauth*`, `rateLimit`); nenhuma colisão com as 58 tabelas atuais | Migration 031 no schema `public` com os nomes padrão |
| 17 | **Clientes aceitam DCR e CIMD** | Claude.ai/Desktop: DCR e CIMD, callback `https://claude.ai/api/mcp/auth_callback`, porta 443, origem nos IPs da Anthropic. ChatGPT: DCR e CIMD, sem chave estática, callback `https://chatgpt.com/connector_platform_oauth_redirect`, não exige `search`/`fetch`. Claude Code e Codex: DCR, CIMD e bearer, callback em loopback | OAuth é obrigatório para ChatGPT; `ah_` fica para Claude Code, Codex e clientes genéricos. CIMD do Claude exige `client_id_metadata_document_supported` e `none` no metadata |
| 18 | **Plano Claude Free** | Conector custom disponível em todos os planos; Free limitado a um | Instrução de conexão sem exigir plano pago |

### 2.4 Desvio: código antes da aprovação do PRD

Depois da aprovação do plano (17/11) e antes deste PRD, o orquestrador escreveu sem commit: dependências fixadas `better-auth`, `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/mcp`, `@better-auth/cimd` 1.7.15 e `better-call` 1.4.4 (`package.json`, `package-lock.json`); `src/accounts/{config,auth,mailer,owners}.ts`; `scripts/auth-schema.ts`; `src/db/migrations/031_accounts.{up,down}.sql`. Nada foi executado contra banco real nem publicado. Tratamento: D-E21-7.

## 3. Escopo

**Dentro**
- Contas web (Google e link mágico), sessões e papéis.
- OAuth 2.1 do MCP (DCR, CIMD, PKCE S256, metadata RFC 8414/9728) e MCP na Vercel.
- Portal do usuário: conexão por cliente, chaves `ah_`, apps conectados, atividade, desativação da conta.
- Portal do especialista: checklist, perfil, termos, vínculo WhatsApp por código, modo gratuito, pausa, status.
- Portal do admin: fila de revisão, especialistas, usuários, operação, auditoria.
- CTAs da landing, documentação e runbook.

**Fora**
- Reativação do worker WhatsApp (PRD-19 M1/PRD-20 M5; etapa autorizada própria).
- Pagamentos (PRD-10 a PRD-18, pausados).
- Revisão contextual e avaliação automática (PRD-19 M4/M5, PRD-05).
- Verificação documental de qualificações (D-E21-3).
- Telegram nos portais.
- Importação dos pré-cadastros da landing (achado 12).

## 4. Princípios

1. **Isolamento inalterado.** Toda credencial resolve para um `domain_token`; nenhuma rota lê recurso de outro proprietário.
2. **Sem fallback que esconda erro.** Falta de configuração impede o startup; falha de e-mail, canal ou worker aparece como erro explícito.
3. **Menor privilégio.** Cada função Vercel usa uma role própria, verificada no startup.
4. **Nada fabricado.** Nenhum parecer de revisão sintético; perfil profissional autodeclarado.
5. **Aceite rastreável.** M21.1 e M21.7 só com confirmação explícita do usuário; M21.2–M21.6 por critérios objetivos, conforme D-E21-6.

## 5. Especificação técnica

### 5.1 Estrutura de código

```
src/accounts/       config, auth (Better Auth), mailer (Resend), owners, session/guards, pages
src/portal/         rotas e páginas /app, /consent, /sign-in
src/expert-portal/  checklist, perfil, vínculo, páginas /expert
src/admin/          fila, ações auditadas, páginas /admin
api/index.ts        landing + auth + /app + /expert (role askhuman_portal)
api/mcp.ts          POST /mcp (role askhuman_interaction_api + leitura de public_owners)
api/admin.ts        /admin (role askhuman_admin_web)
```

Nomes indicativos; cada responsabilidade tem módulo e testes próprios.

*M21.2:* o construtor testável é `buildPortalApp` (`src/accounts/app.ts`, assíncrono: verifica a role antes de montar o app), que monta `/api/auth/*`, `/.well-known/*` (só GET/HEAD), `GET /sign-in` e os ativos `/portal-assets/*` (JS do `/sign-in` empacotado por `npm run build:portal`, incluído em `npm run build`). `api/index.ts` e `vercel.json` ficam intocados; a ligação às funções da Vercel é da M21.7. As roles e a verificação ficam em `src/db/portal-roles.ts` (fonte única de concessões e checagem), no padrão de `free-roles.ts`.

*M21.4:* o portal ganhou `src/accounts/app-routes.ts` (rotas e guarda de sessão, registrado por `buildPortalApp` depois das rotas de autenticação), `app-pages.ts` (páginas), `app-browser.ts` (script empacotado em `app.js` pelo `build.ts`), `keys.ts`, `apps.ts`, `activity.ts` e `deactivation.ts` (regras e SQL, cada um com teste). **A “Página `/app`” do PRD são cinco páginas com navegação e sair**: `/app` (Connect your agent, uma seção `<details>` por cliente, a primeira aberta), `/app/keys`, `/app/apps`, `/app/activity` e `/app/account`; o redirecionamento sem sessão leva a `/sign-in?next=<caminho da página>`. `shell` de `pages.ts` passou a aceitar `nav` e `wide`; `portalResponders` (negociação de idioma e resposta HTML) saiu de `registerPortalRoutes` para ser compartilhado. Não há migration nova: a 031 já trazia `label`, `token_prefix`, `last_used_at` e `user_id`.

*M21.3:* o módulo do MCP é `src/runtime/public-mcp.ts` (`createPublicMcp` com uma estratégia de credencial, `oauthCredentials` e `createPublicMcpFunction`, que exige `PORTAL_ORIGIN`); `createPublicFunction` virou um invólucro de `createPublicMcp` com a estratégia só-`ah_`, sem mudar o contrato da Function Neon atual (continua fechada fora de 09h–21h até a M21.7 trocá-la). Os endereços OAuth derivados da origem ficam em `src/accounts/oauth-urls.ts` (sem dependências, para o `/mcp` não importar a pilha de autenticação) e o fluxo de autorização das páginas em `src/accounts/oauth-flow.ts`. `api/`, `vercel.json` e a landing seguem intocados: a ligação é da M21.7.

### 5.2 Configuração

| Variável | Uso |
|---|---|
| `PORTAL_ORIGIN` | `https://www.useaskhuman.com`; emissor e recurso derivam dela |
| `BETTER_AUTH_SECRET` | ≥ 32 caracteres |
| `PORTAL_DATABASE_URL`, `ADMIN_DATABASE_URL` | roles `askhuman_portal`, `askhuman_admin_web` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | login Google |
| `RESEND_API_KEY`, `PORTAL_EMAIL_FROM`, `PORTAL_SUPPORT_EMAIL` | link mágico e contato |
| `PORTAL_WHATSAPP_NUMBER` | número exibido para o vínculo (E.164) |
| `ACCOUNT_OPERATOR_DATABASE_URL` | só na máquina do operador: role `askhuman_account_operator` da CLI `admin:grant`/`admin:revoke` (*M21.2*) |

Valor ausente ou inválido impede o startup.

*M21.2:* `PORTAL_WHATSAPP_NUMBER` passou a ser obrigatório em `loadPortalConfig` (o código antecipado o tratava como opcional, contra esta regra), e `PORTAL_SUPPORT_EMAIL` e `PORTAL_DATABASE_URL` ganharam validação de formato. A CLI `admin:grant`/`admin:revoke` usa a variável adicional `ACCOUNT_OPERATOR_DATABASE_URL` (role `askhuman_account_operator`, só `user.role`), fora das funções web; `ADMIN_DATABASE_URL` segue para a M21.6.

### 5.3 Autenticação e OAuth

- Better Auth 1.7.15, `basePath` `/api/auth`, `/token` desabilitado, sem e-mail/senha.
- Plugins `jwt`, `magicLink` (10 min, uso único), `mcp` (recurso `${origin}/mcp`, escopos OIDC, DCR sem autenticação, `clientRegistrationDefaultApplicationType: infer`), `cimd` (perfil `mcp-2026-07-28`, transporte Node).
- `/.well-known/*` e `/api/auth/*` roteados ao `auth.handler`; consentimento em `/consent` com `verifyOAuthQueryParams`.
- Papel `role` (`user`/`admin`) com `input: false`; admin só via `npm run admin:grant`.
- Rate limit do Better Auth em banco.

*M21.2:* refinos que não mudam a regra. (1) `callbackURL`, `newUserCallbackURL` e `errorCallbackURL` só aceitam caminho do próprio site (`isSitePath`), validados por um hook `before` do Better Auth no pedido (corpo e query), e não só ao abrir o link: a biblioteca valida apenas na verificação. O parâmetro `next` de `/sign-in` cai no padrão `/app` quando não é caminho do site. (2) Todo POST em `/api/auth/*` exige `Origin` igual ao do portal (e `Sec-Fetch-Site` same-origin, se enviado); os endpoints OAuth servidor-a-servidor (`/oauth2/token`, `/oauth2/register`) ficam recusados até a M21.3 liberá-los com teste. (3) Falha do Resend vira `502 EMAIL_DELIVERY_FAILED` com mensagem ao usuário; o idioma do e-mail vem de `metadata.language`. (4) Cookie `askhuman.session_token` (`__Secure-` em HTTPS), `HttpOnly`, `SameSite=Lax`. (5) `onAPIError.errorURL` aponta para `/sign-in`, que mostra o erro localizado sob CSP estrita (a página de erro da biblioteca usa script inline). (6) O dono MCP é criado pelo hook `user.create.after` e reparado idempotentemente pelo hook `session.create.after`. (7) O plugin OAuth semeia a linha `oauthResource` no startup; a role do portal recebe só SELECT/INSERT nessa tabela (demais tabelas OAuth chegam com a M21.3).

*M21.3:* refinos que não mudam a regra. (1) A exceção de Origin do refino (2) da M21.2 vale só para POST exato em `/api/auth/oauth2/{token,register,revoke,introspect}` **sem** `Origin` e **sem** `Sec-Fetch-Site` (chamada servidor a servidor); qualquer POST com Origin diferente ou `null`, ou com `Sec-Fetch-Site` de outro site, segue 403, e consentimento, link mágico, sign-out e demais POSTs seguem exigindo a Origin do portal. (2) O metadata do servidor de autorização já anuncia `client_id_metadata_document_supported: true` e `none` em `token_endpoint_auth_methods_supported` (o plugin `cimd` e o `mcp` o fazem); a M21.3 só o fixou em teste. (3) `/sign-in` e `/consent` verificam o `oauth_query` assinado com `verifyOAuthQueryParams`; o `lang` do portal não faz parte da assinatura e sai antes da checagem. Depois do login a página usa como `next` o próprio pedido `authorize` (sem `sig`, `exp`, `ba_*`, sem os `prompt` `login`, `select_account` e `create` e sem `max_age`), porque o link mágico é aberto por GET e não carrega o estado do plugin; por isso o teto de `isSitePath` passou de 512 para 2048 caracteres (um pedido real do Claude tem 400 a 600). (4) O consentimento é uma página GET com um único script externo (`/portal-assets/consent.js`); Permitir e Negar chamam `POST /api/auth/oauth2/consent` e o navegador segue a URL devolvida (esquemas `javascript:`, `data:`, `vbscript:`, `blob:` e `file:` recusados no script). Aplicativo sem `client_name` aparece pelo host do `redirect_uri`. (5) Grants da role do portal nas tabelas OAuth: `oauthClient` e `oauthConsent` SELECT/INSERT/UPDATE; `oauthClientResource` e `oauthClientAssertion` SELECT/INSERT; `oauthRefreshToken` e `oauthAccessToken` também DELETE, porque o reuso de um código ou de um refresh token revoga a família (RFC 9700 §4.14, `revokes the tokens issued for a code that is redeemed twice`). Excluir consentimento (apps conectados) fica para a M21.4. (6) Token de acesso para o recurso MCP é JWT com `typ: at+jwt`; o JWT de sessão (`/token`) segue desligado.


*M21.4:* refinos que não mudam a regra. (1) D-E21-10: `disabledPaths` recebe `/oauth2/create-client`, `/oauth2/update-client`, `/oauth2/delete-client`, `/oauth2/client/rotate-secret`, `/oauth2/get-clients` e também `/oauth2/get-client` (leitura de cliente por sessão, da mesma família); os equivalentes `/admin/oauth2/*` da 1.7.15 são `SERVER_ONLY` e não existem por HTTP, e a chamada interna `getOAuthClientPublic` da página de consentimento não passa pelo roteador, portanto segue funcionando. (2) D-E21-9: `rateLimit` do `mcp()` com `register` 30 por minuto e `token` 120 por minuto por IP. (3) D-E21-11: `grantTypes` só `authorization_code` e `refresh_token`; o metadata anuncia `grant_types_supported` igual a isso e `client_credentials` é recusado no registro (400) e no `/token` (`unsupported_grant_type`). (4) **Revogar um app** (`/app/apps`) apaga, numa transação, o consentimento da pessoa àquele cliente e os tokens de atualização e de acesso daquele cliente para aquela pessoa; o `delete-consent` da biblioteca só apaga o consentimento e deixa os tokens, por isso o portal tem a própria rotina. **O JWT de acesso já emitido continua válido até o `exp` (no máximo 1 hora, `accessTokenExpiresIn`)**, porque é verificado só pela assinatura (JWKS) e não é guardado; a pessoa não obtém token novo (refresh recusado com `invalid_grant`, nova autorização pede consentimento outra vez). Desativar a conta, ao contrário, corta o `/mcp` na hora (owner desativado). (5) Os endpoints HTTP `get-consent(s)`, `update-consent` e `delete-consent` da biblioteca seguem abertos ao usuário logado (fora de D-E21-10); o `delete-consent` não revoga tokens. Registrado como questão para o responsável (WORKLOG).

### 5.4 MCP (`api/mcp.ts`)

- Bearer `ah_…` → `authenticatePublicCredential`; demais → `createMcpProtectedRequestHandler` com emissor, audiência `${origin}/mcp`, JWKS e `azp` obrigatório. `sub` → `public_owners.user_id`.
- 401 com `resource_metadata`; janela aplicada só às operações de consulta (`get_service_status` informa a janela); limites e 16 KiB mantidos.

*M21.3:* refinos que não mudam a regra. (1) Além de emissor `${origin}/api/auth`, audiência exatamente `${origin}/mcp`, `azp` obrigatório e JWKS `${origin}/api/auth/jwks`, o token precisa de `typ: at+jwt` (RFC 9068), o que recusa ID tokens e qualquer JWT de outro tipo mesmo com a mesma chave; só o esquema `Bearer` é aceito (DPoP e token com `cnf` recusados) e não há introspecção remota. A verificação usa `createMcpProtectedRequestHandler`. (2) O 401 de credencial ausente é `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` e o de credencial recusada acrescenta `error="invalid_token"`; falha de infraestrutura (JWKS inalcançável, banco) é 503 sanitizado, nunca 401. (3) **Chave de limite por credencial do JWT:** `sub` + `azp` (hash SHA-256), ou seja, uma cota de 30 por minuto por pessoa e aplicativo conectado, análoga à chave `ah_` (uma cota por chave); dois aplicativos da mesma pessoa não dividem a cota e o limite de 60 por proprietário continua somando os dois. Não usa `jti` (cada renovação de token abriria uma cota nova) nem só `sub` (igualaria a cota por credencial à por proprietário). (4) A janela 09h–21h saiu da entrada do `/mcp` OAuth: `initialize`, `tools/list` e `get_service_status` respondem 24h e as consultas fora da janela recebem o erro existente `OUTSIDE_OPERATING_HOURS` do domínio, sem fallback. `get_service_status` ganhou o campo `withinOperatingHours`. Consequência aceita em D-E21-5: autenticação e SQL de credencial rodam 24h. (5) A audiência vem da configuração (`PORTAL_ORIGIN`), não da URL da requisição.


*M21.4:* refinos que não mudam a regra. (1) `authenticatePublicCredential` atualiza `public_credentials.last_used_at` na mesma consulta da autenticação (CTE), no máximo uma vez por hora por chave (`LAST_USED_REFRESH`); a role `askhuman_interaction_api` ganhou `UPDATE(last_used_at)` em `free-roles.ts` (nenhuma outra coluna da tabela é gravável por ela). A concessão vale também para a Function Neon atual, que usa a mesma função: o banco precisa de `installFreeDatabaseRoles` antes de a M21.7 publicar. (2) `issuePublicCredential` e o CLI de operador ficam como estavam: emitir pelo operador revoga **todas** as chaves ativas daquele owner, inclusive as criadas no portal. A emissão do portal é `issueAccountKey` (`src/accounts/keys.ts`), que não revoga as outras, conta as chaves ativas (não revogadas e não expiradas, inclusive as de operador) sob `SELECT … FOR UPDATE` na linha do owner e mantém `CREDENTIAL_LIFETIME_DAYS` (30 dias).

### 5.5 Estado

| Migration | Conteúdo |
|---|---|
| 031_accounts | Tabelas do Better Auth; `user.role` restrito; `public_owners.user_id`; `public_credentials.label/token_prefix/last_used_at` |

*M21.2:* na 031, `user.role` ficou `NOT NULL DEFAULT 'user'` com `CHECK (role IN ('user','admin'))` (a coluna gerada pela biblioteca é anulável); o campo não define `defaultValue` no Better Auth, e a role do portal não tem INSERT/UPDATE nessa coluna, de modo que uma regressão em `input: false` não escala privilégio. O SQL das tabelas e índices é idêntico à saída de `scripts/auth-schema.ts` (conferido em banco descartável) e o teste `matches exactly what Better Auth requires` impede a divergência futura.
| 032_expert_portal | `expert_accounts`; `experts.review_status/review_note/self_paused_at`; `expert_review_events`; `expert_is_eligible(expert_id, namespace)` |
| 033_admin_audit | `admin_audit_events` só de inclusão |

### 5.6 Checklist do especialista

1. Perfil completo (validação de `registration-profile.ts` e `schema.ts`).
2. Termos `web-participation-1` aceitos.
3. WhatsApp vinculado: o portal mostra `LINK <código>`; o worker trata a mensagem; número já cadastrado reivindica o especialista existente.
4. Modo gratuito (`charges=false`).

Completo → elegível com `pending_review`; admin aprova, pede informação ou suspende.

*M21.5 (orquestrador, 17/11/2026):* detalhamento dentro do escopo aprovado, sem mudar a regra de D-E21-3:
- Ordem do checklist: (1) vincular WhatsApp por código, porque prova o canal e permite reivindicar um especialista já cadastrado pelo chat sem fundir registros; (2) perfil com os campos do cadastro do chat (nome, especialidade, formação, e-mail, telefone), mais LinkedIn opcional e perfil profissional público opcional; (3) termos; (4) modo gratuito.
- Termos: a web exibe o mesmo aviso versionado `whatsapp-participation-1` e grava essa mesma versão na identidade, com a origem web registrada em evento; não se cria `web-participation-1`, o que evitaria divergência nas cinco consultas de convite/catálogo que conferem a versão. STOP pelo WhatsApp continua removendo o consentimento.
- `review_status` vale para qualquer especialista (padrão `pending_review`), inclusive os cadastrados pelo chat; só `suspended` e a pausa própria retiram a elegibilidade. `needs_information` mantém o especialista ativo, com a pendência visível no portal; o admin suspende quando necessário.

### 5.7 Segurança

Cookies `HttpOnly`/`Secure`/`SameSite=Lax`; verificação de origem nos POSTs; CSP estrita sem script inline; admin com sessão ≤ 12h e justificativa obrigatória; nenhum token, código ou e-mail em log.

*M21.2:* verificação de privilégio no startup (`assertAccountDatabaseRole`): a conexão tem de ser exatamente a role esperada, sem `SUPERUSER`/`CREATEROLE`/`CREATEDB`/`BYPASSRLS`/`REPLICATION`, sem membership, sem `CREATE`/`TEMPORARY` no banco nem `CREATE` no schema, e sem nenhum privilégio efetivo (tabela, coluna ou herdado de `PUBLIC`) fora de `ROLE_GRANTS`; só o excesso é recusado (falta de concessão aparece como erro de permissão explícito no uso). Roles: `askhuman_portal` (tabelas do Better Auth, `oauthResource`, `public_owners` SELECT e INSERT de `domain_token,user_id`), `askhuman_admin_web` (SELECT em `user` e `session`; grants de revisão e auditoria na M21.6) e `askhuman_account_operator` (SELECT `id,email,role` e UPDATE `role,updatedAt` em `user`). `public_credentials` não é concedida ao portal até a M21.4.

*M21.3:* a lista da role `askhuman_portal` ganhou as tabelas OAuth descritas no refino (5) do §5.3 (`oauthClient`, `oauthClientResource`, `oauthConsent`, `oauthClientAssertion`, `oauthRefreshToken`, `oauthAccessToken`); a verificação de startup a recusa se a role tiver qualquer privilégio fora de `ROLE_GRANTS`. O `/mcp` usa a role `askhuman_interaction_api`, que já lê `public_owners` (inclusive `user_id`) por `free-roles.ts`.


*M21.4:* grants novos da role `askhuman_portal` em `ROLE_GRANTS`: `public_credentials` SELECT de `id, owner_id, label, token_prefix, created_at, expires_at, revoked_at, last_used_at` (nunca `token_digest`), INSERT de `owner_id, token_digest, expires_at, label, token_prefix` e UPDATE só de `revoked_at`; `public_owners` ganhou UPDATE só de `disabled_at`; `investigations` SELECT só de `id, owner_hash, objective, state, created_at` (sem o dossiê); `oauthConsent` ganhou DELETE (revogação de app). Os testes de privilégio provam as negações (`token_digest`, outras colunas, DELETE de chaves, dossiê, escrita em investigações). Todas as ações do `/app` exigem sessão (401), Origin do portal (403, regra global de POST) e corpo JSON (415); desativar a conta exige digitar o e-mail da conta. Nenhum token, chave ou e-mail em log.

## 6. Rastreabilidade

| Requisito | Onde | Milestone |
|---|---|---|
| Fácil adquirir e conectar o MCP | §5.3, §5.4 | M21.2–M21.4 |
| Fácil se cadastrar como especialista | §5.6 | M21.5 |
| Administrar a rede de especialistas | §5.5 | M21.6 |
| PRD-19 R2 (acesso individual) | §5.4 | M21.3, M21.4 |
| PRD-19 R3 (catálogo e despacho) | §5.5, §5.6 | M21.5 |

## 7. Milestones, submilestones e critérios de aprovação

Implementação de M21.2 em diante delegada a um subagente novo por milestone, um de cada vez, revisado pelo orquestrador. M21.2–M21.6 que passarem em todos os critérios são aprovados por critérios, commitados e seguidos do próximo (SKILL.md da skill `prd-etapas`, §3; D-E21-6). M21.1 e M21.7 exigem confirmação explícita do usuário.

### M21.1 — Reconhecimento (clientes MCP, biblioteca de autenticação e base atual)

Objetivo: fechar com fontes oficiais e leitura do código os achados 1–18. Nenhum código de produção. A aprovação da M21.1 é a aprovação deste PRD.

- [x] **M21.1 aprovado** (17/11/2026) — todos os submilestones entregues e todos os critérios atendidos, com evidência

**Submilestones**

- [x] **M21.1.1** — Mapa do acesso MCP, das páginas web e do ciclo do especialista *(achados 1–14)*
- [x] **M21.1.2** — Suporte de OAuth/DCR/CIMD e callbacks dos quatro clientes *(achados 17–18)*
- [x] **M21.1.3** — Biblioteca e schema de autenticação *(achados 15–16)*

**Critérios de aprovação**

- [x] Cada decisão D-E21-1 a D-E21-5 apoiada por achado.
- [x] Nenhuma operação em nuvem; nenhum segredo no repositório.

### M21.2 — Contas e autenticação

- [x] **M21.2 aprovado** (17/11/2026, por critérios)

**Submilestones**

- [x] **M21.2.1** — Migration 031 aplicada em banco de teste. *`test/accounts.integration.test.ts`, bloco `M21.2.1` (3 testes) em banco descartável `askhuman_accounts031_test`: `runMigrations` aplica a 031 (13 tabelas do Better Auth; `user.role` `NOT NULL DEFAULT 'user'` com `CHECK`, valor `superuser` recusado com 23514; `public_owners.user_id`; `public_credentials.label/token_prefix/last_used_at`); `matches exactly what Better Auth requires`: `getMigrations(auth.options)` não pede nada a criar nem a adicionar (configuração e migration coincidem); `protects the rollback while accounts exist…`: o down recusa com `ACCOUNTS_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN` enquanto há contas e remove as 13 tabelas e as colunas quando não há. `scripts/auth-schema.ts` regenerado em banco vazio: as 31 linhas de tabelas e índices são idênticas às da 031 (o ajuste de `role` é só da migration). Mutações M12a, M12b e M13 mortas.*
- [x] **M21.2.2** — Login Google e link mágico; sessão; rate limit; falha de e-mail explícita. *`test/accounts.integration.test.ts`, bloco `M21.2.2` (21 testes) e `test/accounts.test.ts` (48): `signs in with a magic link…` (302 para o `callbackURL`, cookie `HttpOnly; SameSite=Lax`, conta com `role=user` e e-mail verificado, página mostra "You are signed in as …"); `marks cookies Secure behind an HTTPS origin` (`__Secure-askhuman.session_token`); `starts Google sign-in by building the authorization URL only` (URL de `accounts.google.com` com `client_id`, `redirect_uri`, PKCE S256 e `state`, cookie `askhuman.state`, `fetch` global não chamado); `keeps rate limits in the database` (6.ª requisição da mesma origem recebe 429; linhas em `rateLimit`; outra origem passa); `answers explicitly when the e-mail provider fails` (Resend 500 e erro de rede viram `502 EMAIL_DELIVERY_FAILED`, corpo e cabeçalho do `fetch` falso conferidos); `refuses a POST without the portal origin…` (403 `ORIGIN_FORBIDDEN`); `no open redirect`/`refuses … as an API callback` (`next` externo vira `/app`; `callbackURL` externo recebe 400 `INVALID_CALLBACK_URL` no pedido, na query e no social); `signs out…` (sessão apagada, cookie limpo); `renders the sign-in page in English and Portuguese under a strict CSP without inline script`; `serves the bundled sign-in script and stylesheet`; `serves the authorization-server and protected-resource discovery…` (`/.well-known/*` e `/api/auth/jwks` pelo `auth.handler`; `/api/auth/token` 404); `starts without OAuth seeding errors and keeps tokens, e-mail addresses and cookies out of logs`. Mutações M1, M2, M3, M7a-c, M8a-c, M9, M10a-b, M11a-c e M16 mortas. O script do navegador (`browser.ts`) foi empacotado e servido, mas não exercitado em navegador (verificação visual em 390/768/1440 px é da M21.4 e M21.7).*
- [x] **M21.2.3** — Proprietário criado uma vez por conta; CLI `admin:grant`. *`creates exactly one owner per account across repeated sign-ins and concurrent calls`: 3 logins da mesma conta e 25 chamadas concorrentes de `ensureOwner` (duas contas) deixam exatamente 1 `public_owner` por conta, com o mesmo `domain_token`; conta inexistente falha com 23503. `M21.2.3 the operator CLI` (3 testes, subprocesso `scripts/admin-role.ts` com a role `askhuman_account_operator`): `grant`/`revoke` mudam só `user.role` (colunas conferidas antes e depois), conta desconhecida, argumentos inválidos e conexão que não é a role do operador falham com códigos explícitos, e a CLI recusa iniciar com privilégio excedente da role. Scripts `npm run admin:grant`/`admin:revoke` em `package.json`. Mutações M6a, M6b e M14 mortas.*
- [x] **M21.2.4** — Roles `askhuman_portal`/`askhuman_admin_web` e verificação no startup. *`src/db/portal-roles.ts` (`installAccountDatabaseRoles`, `assertAccountDatabaseRole`, `ROLE_GRANTS`); `test/accounts.integration.test.ts`, bloco `M21.2.4` (10 testes): `gives each role exactly its grants…` (a role do portal recebe 42501 ao escrever `user.role`, ler `experts`, apagar `public_owners` ou ler `public_credentials`; `admin_web` só lê; o operador só atualiza `role`), as três roles passam na verificação; `refuses to start when the portal role holds …` (8 casos: tabela fora da lista, UPDATE em `user.role`, DELETE, TRUNCATE, CREATE no schema, CREATEROLE, membership, privilégio via PUBLIC); `refuses the owner credential and a role used in place of another`. `buildPortalApp` recusa iniciar nesses casos. Mutações M4a, M4b e M5a-e mortas.*

**Critérios de aprovação**

- [x] Link mágico expira em 10 min e não é reutilizável. *`expires the magic link after 10 minutes` (vida medida em `verification`: entre 595 e 600 s; com `expiresAt` forçado ao passado a abertura redireciona com `error=INVALID_TOKEN`, sem cookie, sessão nem conta) e `does not accept the magic link a second time…` (a segunda abertura não cria cookie, redireciona para `/sign-in?error=INVALID_TOKEN`, a página mostra a mensagem localizada e a contagem de sessões segue 1). Sem a regra, M1 (600 para 3600) e M2 (consumo para leitura) falham.*
- [x] `role` não aceito como entrada; só a CLI o altera. *`does not accept role as input from profile updates or sign-up…` (`POST /api/auth/update-user` com `role: 'admin'` recebe 400 `FIELD_NOT_ALLOWED`; o cadastro por e-mail e senha está desligado; `role` enviado no pedido de link mágico é ignorado e a conta nasce `user`), `gives each role exactly its grants…` (a role do portal não tem INSERT/UPDATE em `user.role`: 42501) e `grants and revokes admin only through the operator CLI…` (único caminho que altera). Sem a regra, M3, M4a e M4b falham.*
- [x] Role com privilégio excedente impede o startup. *`refuses to start when the portal role holds %s` (8 casos): `assertAccountDatabaseRole` e `buildPortalApp` rejeitam com `ACCOUNT_DATABASE_ROLE_EXCESS_PRIVILEGE`/`PRIVILEGED` depois que o dono concede o privilégio extra, e voltam a aceitar depois de revogá-lo; `refuses the owner credential…` rejeita a conexão do dono com `ACCOUNT_DATABASE_ROLE_MISMATCH`. Sem a regra, M5a-e falham.*

### M21.3 — MCP com OAuth na Vercel

- [x] **M21.3 aprovado** (17/11/2026, por critérios)

**Submilestones**

- [x] **M21.3.1** — Metadata, DCR, CIMD, PKCE e página de consentimento. *`test/accounts-oauth.integration.test.ts` (32 testes, role real `askhuman_portal`, portal em `127.0.0.1`, banco local): `publishes the resource and authorization-server metadata, announcing CIMD and public clients as Claude requires` (`client_id_metadata_document_supported: true`, `none` e só `S256`, recurso `/mcp` nas duas variantes, `/.well-known/oauth-authorization-server/api/auth`); bloco `the Origin rule` (os 4 endpoints sem Origin respondem 400/401 e não 403; 6 casos de Origin estranha, `null` ou `Sec-Fetch-Site` cross-site em `register`, `token`, `revoke` e `introspect` dão 403 e nenhum cliente é criado; 6 POSTs de navegador, inclusive `/oauth2/token/` com barra final, seguem 403 sem a Origin do portal); `registers a public client dynamically…` (201 público, sem `client_secret`, ligado ao recurso; `client_credentials` sem autenticação, 400); `requires PKCE with S256…` (sem `code_challenge` e com `plain` voltam `invalid_request`; verifier errado ou ausente no token, 400); `sends the person through sign-in and consent and issues a JWT access token…` (`/sign-in` resume o `authorize` sem campos de assinatura, consentimento EN com nome, e-mail, 4 escopos e host de retorno, um único `<script src="/portal-assets/consent.js">`, `code`, `state` e `iss`, token `typ: at+jwt`, `aud` com `/mcp`, `azp` e `sub` do usuário, refresh 200); `renders the consent page in Portuguese…` (CSP sem `unsafe-inline`, links de idioma preservam o pedido); `resolves a CIMD client…` (cliente por documento via transporte injetado, nome na página, token com `azp` igual à URL) e `refuses a metadata document that names another client_id`; `accepts the long authorization continuation as callback for Google sign-in…` (só monta a URL do Google; acima de 2048 caracteres, 400); Deny: `answers Deny with access_denied…` (sem código, consentimento nem token). Mutações O1, O2, C1 a C7, D1 a D3, P1 e P2 mortas. O script do consentimento foi executado em `node:vm` com DOM e `fetch` falsos (`the bundled consent script`, 4 testes); não foi exercitado em navegador real (verificação visual em 390/768/1440 px é da M21.4 e M21.7).*
- [x] **M21.3.2** — `/mcp` aceita JWT com audiência correta e `ah_`; 401 com `resource_metadata`. *`src/runtime/public-mcp.ts`; `test/public-mcp.integration.test.ts` (29 testes, PostgreSQL local com as roles reais `askhuman_interaction_api`, `askhuman_identity_operator` e `askhuman_portal`) e `test/public-mcp.test.ts` (6, banco simulado). Bloco `which tokens /mcp accepts`, com um emissor falso que só serve o JWKS (a chave e o `typ` são do teste, então cada recusa isola uma regra): controle aceito (audiência simples e lista com o recurso) e 19 recusas, a saber outra audiência, a origem do portal como audiência, lista sem o recurso, sem `aud`, outro emissor, a origem como emissor, sem `iss`, sem `azp`, `azp` vazio, sem `sub`, `typ` diferente de `at+jwt`, sem `typ`, expirado, `nbf` futuro, assinatura de outra chave, `kid` desconhecido, assinatura forjada, algoritmo `none` e token com `cnf` apresentado como Bearer, todas 401 com `Bearer error="invalid_token", resource_metadata="…/.well-known/oauth-protected-resource/mcp"`, mais token opaco e token adulterado; `resolves the subject to the owner…` (sub desconhecido, conta sem proprietário e proprietário desativado dão 401, reativado volta a 200); `keeps ah_ keys working…` (chave ok, chave revogada 401, credencial ausente `Bearer resource_metadata="…"`). `public-mcp.test.ts` prova 401 com `resource_metadata` e zero SQL e zero chamadas de rede para credenciais ausentes ou malformadas (opaco, `Basic`, `DPoP`, `ah_` curto). Mutações A1, I1, Z1, T1, S1, S2 e R1 mortas. `api/`, `vercel.json` e a landing intocados; `createPublicFunction` segue com o contrato da Function Neon (`public-function` 6/6 e `public-access` 13/15, as mesmas 2 falhas anteriores).*
- [x] **M21.3.3** — Janela só nas consultas. *`M21.3.3 the operating window applies to consultations only`, com relógio injetado (21:00 em America/Sao_Paulo) e a mesma credencial OAuth e `ah_`: `initialize` 200 com `serverInfo`, `tools/list` 200, `get_service_status` 200 com `withinOperatingHours: false`; `get_consultation_context` e `create_investigation` voltam `isError` com `OUTSIDE_OPERATING_HOURS` e `09:00 to 21:00`, sem investigação nem item de saída gravado; dentro da janela as mesmas credenciais consultam e o status volta `true`. `does not answer 503 for an unauthenticated connection attempt overnight…` (401 com `resource_metadata`); `does not answer 503 at the entry overnight, while the Neon Function keeps its contract` (unitário). Autenticação e SQL de credencial agora rodam 24h (custo aceito em D-E21-5; medição em M21.7.4). Mutações W1 (503 de volta na entrada) e W2 (consultas liberadas fora da janela) mortas.*
- [x] **M21.3.4** — Limites, corpo e origem preservados. *`applies the origin, size and rate rules to OAuth tokens as to keys` (integração, token válido: Origin estranha 403, corpo de 16 KiB + 1 em 413, tipo de conteúdo 415, GET 405, caminho 404, HTTP 400; cota por credencial esgotada 429 com `retry-after: 60` e outro aplicativo da mesma pessoa 200; limites de proprietário, global e de origem 429); `public-mcp.test.ts` (413, 415, 403 e 408 em 5 s para um bearer com formato de JWT, com zero SQL e zero rede, porque o corpo é lido antes de qualquer verificação). Chave de limite por credencial do JWT: `sub` + `azp` (refino em §5.4). Mutações L1, L2, L3 e B1 mortas.*

**Critérios de aprovação**

- [x] Fluxo OAuth completo com o cliente do SDK MCP. *`registers, authorizes with PKCE, signs in, consents, gets a token, initializes, lists tools and calls a permitted tool` (`@modelcontextprotocol/sdk` 1.31, `StreamableHTTPClientTransport` com `OAuthClientProvider`): o primeiro `connect` recebe 401, o SDK descobre `resource_metadata`, registra o cliente (DCR sem Origin) e monta o `authorize` com PKCE S256 e `resource`; a pessoa entra pelo link mágico e permite; `finishAuth` troca o código; um novo cliente faz `initialize`, `tools/list` (sem ferramentas financeiras), `get_service_status` (`withinOperatingHours: true`) e `create_investigation`, gravada para o dono da conta. O MCP roda em memória sobre uma URL `https://` sintética; o portal é o app real em `127.0.0.1` e entrega o JWKS.*
- [x] Token de outra audiência recusado; dois usuários isolados. *Audiência: `refuses another audience` e as outras 18 recusas do bloco `which tokens /mcp accepts`. Isolamento: `keeps one owner per person across OAuth connections and ah_ keys, and refuses every other combination`: Alice com duas conexões OAuth e uma chave `ah_` enxerga a mesma investigação (1 proprietário por pessoa, 2 no total); Bob, por OAuth ou por `ah_`, recebe `INVESTIGATION_NOT_FOUND` em `get_investigation`, `get_investigation_history`, `update_investigation` e `get_answer_feedback`; `stops accepting a person whose owner is deactivated, for tokens and keys alike`. Mutações A1 e S1 mortas.*
- [x] Fora da janela, `tools/list` funciona e consulta recebe erro explícito. *`connects, lists tools and reports the window after hours, while consultations get the explicit window error` (ver M21.3.3).*

### M21.4 — Portal do usuário (`/app`)

- [x] **M21.4 aprovado** (17/11/2026, por critérios)

**Submilestones**

- [x] **M21.4.1** — Instruções para Claude, ChatGPT, Claude Code, Codex e genérico. *`src/accounts/app-pages.ts` (`connectPage`), `src/accounts/app-routes.ts`, `src/accounts/app-browser.ts`; `test/accounts-app.test.ts` (13 testes): sem script inline nem manipulador `on…`, exatamente um `<script src="/portal-assets/app.js">`, a URL `${origin}/mcp` aparece em todos os comandos e configurações e muda com a origem configurada (nada fixo), os fatos do achado 17 e 18 (Customize → Connectors → “+” → Add custom connector, Organization settings para Team/Enterprise, plano Free com um conector, ChatGPT sem chave estática, `claude mcp add --transport http askhuman <url>` e `/mcp`, `codex mcp add askhuman --url <url>` e `codex mcp login askhuman`, TOML com `bearer_token_env_var`, JSON genérico com `url` e com `Authorization: Bearer ah_…`) em EN e PT, 7 botões de copiar com nome acessível e origem. `test/accounts-app.integration.test.ts`: `redirects … to sign-in without a session` (5 páginas, `/sign-in?next=%2Fapp…`), `renders each page … under the strict CSP, in English and in Portuguese` (CSP sem `unsafe-inline`, `Cache-Control: no-store`, `lang`, cookie de idioma), `serves the bundled /app script`. QA no navegador: cópia de cada bloco da página `/app` igual ao texto mostrado (7 de 7, nas 6 combinações).*
- [x] **M21.4.2** — Chaves `ah_`: criar, exibir uma vez, listar, revogar (máx. 5). *`src/accounts/keys.ts`, `src/runtime/public-identity.ts`, `src/db/portal-roles.ts`, `src/db/free-roles.ts`; `test/accounts-app.integration.test.ts`: `creates a key that works in /mcp, shows it once, stores only its digest and fails after revocation` (201 com `ah_` + 43 caracteres, prefixo de 9, `/mcp` 200 via `createPublicMcpFunction` com a estratégia OAuth + `ah_`, banco só com o SHA-256, rótulo, `owner_id` e 30 dias, nenhuma página nem lista com o segredo, revogação e `/mcp` 401, segunda revogação 404); `issues several keys without revoking the others`; `validates the label (1 to 60 characters)`; `allows at most 5 active keys, counting … but not revoked or expired ones`; `counts a key issued by the operator …`; `holds the limit under concurrent creation by locking the owner row` (12 criações paralelas: 5 × 201 e 7 × 409); `scopes listing and revocation to the signed-in owner`; `refreshes last_used_at at most once an hour per key` (null → preenchido; 30 min depois não muda; 2 h depois avança); `does not touch last_used_at for a refused key and gives the API role no other column to write`; `leaves the role of the account untouched across every action`. Mutações K1 a K12 e T1 a T3 mortas (K7, K12 e R1 sobreviveram na primeira rodada e ganharam testes: `never lets the portal role read the digest of a key back…`, `refuses to issue a key for a deactivated owner even when the request guard is bypassed`, caso `text/plain` em `refuses every POST…`).*
- [x] **M21.4.3** — Apps conectados com revogação; atividade; desativação da conta. *`src/accounts/apps.ts`, `activity.ts`, `deactivation.ts`; `test/accounts-app.integration.test.ts`: apps — `lists the applications the person allowed, with name, permissions and date, and only theirs`, `revokes one application: its refresh fails, no new token is obtained and the other application keeps working` (consentimento e tokens apagados; refresh `invalid_grant`; o `authorize` volta a pedir consentimento; o outro app, o outro usuário e tokens opacos de outros clientes intactos; outra pessoa recebe 404), `revokes only the connection of the person who revokes when two people use the same application`, `documents that an access token already issued stays valid until its own expiry, while no new one can be obtained` (refino em §5.3); atividade — `lists only the owner investigations, newest first, summarised and paginated` (20 por página, ordem, sem dados de outro owner nem dossiê), `shows an investigation created through /mcp with the account key and shortens a long objective` (140 caracteres), `reads only the columns it needs`; desativação — `asks for the e-mail and changes nothing until it matches`, `revokes keys, consents, tokens and sessions, stops /mcp and keeps the investigations`, `shows a deactivated account only its notice and refuses to create anything`. Mutações A1 a A7, V1 a V3 e X1 a X9 mortas (X4 sobreviveu na primeira rodada, porque o JWT do MCP não é guardado; o teste passou a inserir tokens opacos de acesso para provar o que sai).*

**Critérios de aprovação**

- [x] Chave criada funciona no `/mcp` e falha após revogação. *`creates a key that works in /mcp, shows it once, stores only its digest and fails after revocation` (ver M21.4.2): chave criada pelo portal autentica no `/mcp` real (`createPublicMcpFunction`, role `askhuman_interaction_api`) e passa a 401 depois de revogada; `issues several keys without revoking the others` prova que criar não derruba as outras.*
- [x] Revogar app invalida seus tokens. *`revokes one application: its refresh fails, no new token is obtained and the other application keeps working`: o refresh do app revogado volta 400 `invalid_grant`, o `authorize` exige consentimento de novo e os demais apps e pessoas seguem funcionando. O JWT de acesso já emitido vale até o `exp` (no máximo 1 hora): refino `*M21.4:*` em §5.3 e questão aberta no WORKLOG, com proposta de reduzir a vida do token ou de consultar o consentimento no `/mcp`.*
- [x] Páginas EN/PT em 390/768/1440 px sem erro de console. *Roteiro `qa_portal_app.mts` no rascunho do subagente (portal real em `127.0.0.1` sobre banco descartável `askhuman_portalqa_test`, mailer falso, sessão criada pelo link mágico aberto no navegador, sem contornar a autenticação), Chromium do Playwright: 6 combinações (EN e PT × 390, 768 e 1440 px) × 6 páginas (`/app`, `/app/keys`, `/app/apps`, `/app/activity`, `/app/activity?page=2`, `/app/account`). Resultado em `output/playwright/portal-app/verification.json` e 45 capturas (pasta ignorada pelo git): 36 páginas visitadas, 0 erros de console e de página, 0 respostas 4xx/5xx inesperadas, 0 overflow horizontal, 0 alvos de toque abaixo de 44 px, 0 inline scripts, foco com contorno visível (3 px) em todas as paradas de Tab sobre elementos (504 paradas; 18 voltaram ao corpo da página ao fim do ciclo), cópia dos 7 blocos igual ao texto, criação de chave pela interface (segredo mostrado uma vez, copiado, ausente após recarregar, foco no painel, revogada pela interface), revogação de app e desativação da conta pela interface (e-mail errado recusado, aviso de conta desativada). A imagem da marca pertence à landing e foi atendida pelo roteiro a partir do arquivo do repositório.*

### M21.5 — Portal do especialista (`/expert`)

- [ ] **M21.5 aprovado**

**Submilestones**

- [ ] **M21.5.1** — Migration 032 e `expert_is_eligible`.
- [ ] **M21.5.2** — Checklist, perfil, termos e modo gratuito.
- [ ] **M21.5.3** — Vínculo WhatsApp por código iniciado na web, inclusive reivindicação.
- [ ] **M21.5.4** — Status, nota do admin, pausa e retomada.

**Critérios de aprovação**

- [ ] Suspenso, pausado, sem consentimento ou cobrando não aparece no catálogo nem recebe convite.
- [ ] Worker ausente exibido como indisponibilidade explícita.

### M21.6 — Portal do admin (`/admin`)

- [ ] **M21.6 aprovado**

**Submilestones**

- [ ] **M21.6.1** — Migration 033; acesso admin com sessão ≤ 12h.
- [ ] **M21.6.2** — Fila e ações aprovar, pedir informação, suspender, reativar.
- [ ] **M21.6.3** — Busca de especialistas e usuários; desativação e revogação.
- [ ] **M21.6.4** — Operação: contagens e pausa global.

**Critérios de aprovação**

- [ ] Não admin recebe 403.
- [ ] Toda ação gera evento de auditoria com justificativa.
- [ ] Suspensão remove do catálogo imediatamente.

### M21.7 — Landing, documentação, publicação e ensaio real

- [ ] **M21.7 aprovado**

**Submilestones**

- [ ] **M21.7.1** — CTAs da landing para conexão e cadastro.
- [ ] **M21.7.2** — `docs/public-access.md` e runbook `docs/portals.md`.
- [ ] **M21.7.3** — Publicação autorizada: preview, produção sem domínio, conexões reais, promoção.
- [ ] **M21.7.4** — Medição de CU-h após a abertura 24h.

**Critérios de aprovação**

- [ ] Conexão real por claude.ai, ChatGPT, Claude Code e Codex com `get_service_status`.
- [ ] Nenhuma credencial em log, relatório, banco de teste ou histórico git.
- [ ] Definition of Done (§8) assinada pelo usuário.

### Resumo e sequência

| Milestone | Depende de | Executor |
|---|---|---|
| M21.1 Reconhecimento | — | Orquestrador |
| M21.2 Contas | M21.1; D-E21-7 | Subagente |
| M21.3 MCP OAuth | M21.2 | Subagente |
| M21.4 Portal do usuário | M21.3 | Subagente |
| M21.5 Portal do especialista | M21.2 | Subagente |
| M21.6 Portal do admin | M21.5 | Subagente |
| M21.7 Publicação e ensaio | M21.2–M21.6; credenciais Google/Resend; autorização de publicação | Subagente até a entrega; publicação pelo orquestrador com autorização |

## 8. Definition of Done da E21

- [ ] Todos os critérios de M21.1–M21.7 marcados, com evidência (M21.1 e M21.7 com confirmação do usuário; demais por critérios, D-E21-6).
- [ ] Conexão real nos quatro clientes; cadastro de especialista e ação de admin exercitados.
- [ ] Isolamento entre proprietários comprovado com OAuth e `ah_`.
- [ ] Nenhuma credencial no código, configuração, log, relatório, banco de teste ou histórico git.
- [ ] Registro geral, PRD-19/20/06/09 e WORKLOG coerentes.

## 9. Decisões

| # | Pergunta | Necessária em | Proposta padrão |
|---|---|---|---|
| D-E21-1 | Biblioteca de autenticação/OAuth? | M21.2 | **Decidido em 17/11/2026:** Better Auth próprio no Postgres de interação (achado 15). |
| D-E21-2 | Login web? | M21.2 | **Decidido em 17/11/2026:** Google e link mágico (Resend gratuito). |
| D-E21-3 | Credenciamento? | M21.5 | **Decidido em 17/11/2026:** ativação automática com revisão posterior do admin. |
| D-E21-4 | Hospedagem? | M21.3 | **Decidido em 17/11/2026:** tudo na Vercel Hobby (achados 5–7). |
| D-E21-5 | Janela 09h–21h? | M21.3 | **Decidido em 17/11/2026:** só nas consultas (achado 3). |
| D-E21-6 | Aprovação por critérios da skill `prd-etapas` nos milestones intermediários? | M21.2 | Proposta (não usar, por `.claude/CLAUDE.md` exigir confirmação do usuário) **recusada pelo responsável em 17/11/2026**. Vale: M21.2–M21.6 aprovados por critérios quando todas as condições da §3 da skill forem atendidas; M21.1 e M21.7 com confirmação explícita. Exceção explícita ao `.claude/CLAUDE.md` para esta etapa. |
| D-E21-7 | Código escrito antes do PRD (§2.4)? | M21.2 | **Proposta:** manter sem commit e entregá-lo ao subagente da M21.2 para revisão contra este PRD. **Decidido em 17/11/2026** (responsável confirmou a proposta); entra no commit da M21.2 após revisão. |
| D-E21-8 | Formato dos identificadores? | M21.1 | **Proposta:** `E21`/`M21.x`, para usar os verificadores da skill; ID estável PRD-21 no registro geral. **Decidido em 17/11/2026** com a aprovação do PRD. |
| D-E21-9 | Limites por IP de `register`/`token` do OAuth? Os padrões da biblioteca (5/min e 20/min) contam por IP, e Claude, ChatGPT e Codex chamam de IPs compartilhados do provedor. | M21.7 | **Proposta:** `rateLimit` do `mcp()` com `register` 30/min e `token` 120/min, medidos no ensaio real da M21.7.3. Padrões mantidos até a decisão. **Decidido em 17/11/2026** (responsável confirmou a proposta); implementado na M21.4 (`OAUTH_RATE_LIMIT` em `src/accounts/auth.ts`; testes `allows 30 registrations a minute from one address and refuses the 31st` e `allows 120 token requests a minute from one address and refuses the 121st`, mutações D9a e D9b mortas). |
| D-E21-10 | Endpoints de gestão de cliente por sessão (`create-client`, `update-client`, `delete-client`, `rotate-secret`, `get-clients`) acessíveis a qualquer usuário logado? | M21.4 | **Proposta:** incluí-los em `disabledPaths`; clientes só entram por DCR/CIMD. Grants atuais já impedem exclusão. **Decidido em 17/11/2026** (responsável confirmou a proposta); implementado na M21.4 (`DISABLED_OAUTH_PATHS` em `src/accounts/auth.ts`, mais `get-client`; teste `answers 404 for every session client endpoint and still registers through DCR`, mutações D10a a D10c mortas). |
| D-E21-11 | `grant_types_supported` inclui `client_credentials`? | M21.4 | **Proposta:** restringir `grantTypes` a `authorization_code` e `refresh_token`; o registro sem autenticação já recusa `client_credentials` e um token sem usuário não resolve owner. **Decidido em 17/11/2026** (responsável confirmou a proposta); implementado na M21.4 (`OAUTH_GRANT_TYPES` em `src/accounts/auth.ts`; teste `announces only those two and refuses client_credentials at registration and at the token endpoint`, mutação D11 morta). |
| D-E21-12 | Endpoints de consentimento da biblioteca (`delete-consent`, `update-consent`) seguem acessíveis por sessão; `delete-consent` apaga o consentimento mas deixa os tokens. | M21.5 | **Proposta:** incluir `/oauth2/delete-consent` e `/oauth2/update-consent` em `disabledPaths`; a revogação completa é a do portal (`/app`, M21.4). **Decidido em 17/11/2026** (responsável confirmou a proposta); implementado na M21.5. |
| D-E21-13 | JWT de acesso já emitido continua válido até o `exp` (até 60 min) depois de revogar o app. | M21.7 | **Proposta:** manter 60 min no lançamento (a desativação da conta corta o `/mcp` na hora) e decidir com as medições da M21.7.3 entre reduzir para 15 min ou consultar `oauthConsent` no `/mcp`. Proposta **recusada pelo responsável em 17/11/2026**. Vale: `accessTokenExpiresIn` de 15 min já no lançamento; implementado na M21.5. |

## 10. Riscos

| Risco | Mitigação |
|---|---|
| Credenciais Google/Resend e DNS ausentes | Pré-requisito do usuário antes de M21.7; startup falha explicitamente |
| Worker ausente | Portal mostra indisponibilidade; jornada real fica no PRD-19 M6 |
| Cota Neon Free | Medir em M21.7; sem upgrade sem autorização |
| Vercel Hobby não comercial | Reavaliar plano se o uso mudar |
| DCR aberto a abuso | Rate limit do Better Auth em banco; clientes sem consentimento não recebem token |
