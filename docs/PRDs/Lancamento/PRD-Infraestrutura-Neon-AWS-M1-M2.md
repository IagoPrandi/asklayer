# PRD-20 — Infraestrutura Neon/AWS e acesso público do lançamento

**Publicação documental na branch (11/11/2026):** especificação publicada em `origin/feat/free-runtime-launch`, fonte `e06761560e6c15c2c78ab07e5ee91ccb10a42f0d`, com SHA remoto conferido. Os checks e 69 testes do runtime herdado passaram localmente; isso não verifica nem implementa a integração híbrida, ingresso público ou operação externa. Sem novo aceite, provisionamento, merge na main ou deploy de produção. Recibo: WORKLOG, “Publish pending changes on a new branch”.

| Campo | Valor |
| --- | --- |
| Produto | AskHuman |
| Versão | 0.6 |
| Data | 12/11/2026 (America/Sao_Paulo) |
| Responsável pelo aceite | Usuário, como responsável pelo produto |
| PRD mãe | [PRD-19 — Lançamento da interação gratuita](PRD-Lancamento-Interacao-Gratuita.md), M1/R6 e M2/R1–R2; instruções de conexão de R7 |
| Registro geral | [PRD geral de implementação](../PRD-Geral-Implementacao.md), entrada PRD-20 |
| Região AWS do projeto | `us-east-2` (Ohio) |
| Experiência AWS | Nova experiência AWS, com projeto; orientação média |
| Branch | `feat/free-runtime-launch`; M1 publicado em `4129c1f`; implementação M2 local |
| Status | M1 concluído/aceito/publicado; M2 concluído e aceito no recorte privado; worker hospedado e ingresso público pendentes |

**Status técnico:** parcial no PRD completo; M1 administrativo aceito/publicado e M2 implementado no recorte de preparação privada, com banco Neon isolado, roles, produtor sem transporte e contrato Fetch MCP verificados em 12/11/2026. Runtime Docker/Baileys herdado do PRD-19. Function pública, worker AWS hospedado, identidade individual e autorização completa ainda pertencem a M3–M5. Nenhuma Function foi implantada nesta entrega.

**Aceite:** M1 deste PRD aceito em 12/11/2026: após a verificação administrativa, o usuário determinou “ao concluir m1, marcar como concluído e fazer o push, siga para m2”. M2 aceito em 12/11/2026 pelo pedido “feche m2 e faça o commit”, após a apresentação dos resultados e limites. M1/M2 têm seus submilestones, critérios e aprovação marcados no recorte entregue. M3–M5 e milestones do PRD-19 não foram aceitos; produção e recursos AWS de produto continuam sujeitos às próprias dependências.

## 1. Objetivo

Entregar M1/M2 do lançamento por uma arquitetura em que **Neon é a primeira escolha para capacidades compatíveis e AWS executa apenas o que exige processo persistente ou suporte operacional indispensável a esse processo**. Manter WhatsApp/Baileys, modalidade gratuita e pagamentos desativados.

O resultado esperado é um MCP HTTPS autenticado na Neon, com dados e isolamento por usuário no PostgreSQL da Neon, integrado a um worker Baileys persistente na AWS em `us-east-2`, independente do computador do desenvolvedor. O Codex administra o projeto AWS por login temporário e Agent Toolkit, em uma integração distinta do MCP AskHuman entregue ao público.

Uma capacidade documentada do provedor é condição de escolha, não prova de compatibilidade do código atual, cobertura das cotas ou funcionamento externo.

## 2. Contexto e achados

| # | Achado em 06/11/2026 | Evidência | Consequência |
| --- | --- | --- | --- |
| 1 | M1 local já tem imagem, Compose, migrações, workers e testes com PostgreSQL. | [Runtime gratuito](../../free-runtime.md) e WORKLOG, “Prepare PRD-19 M1 free WhatsApp runtime”. | Reutilizar contratos e evidências históricas; não repetir seed ou declarar nova prova real. |
| 2 | Neon Functions documenta MCP e APIs JS/TS, inclusive Free. | [Guia MCP](https://neon.com/docs/compute/functions/mcp-server). | Hospedar MCP/API na Neon; adaptar Fastify/Node para o contrato Fetch. |
| 3 | Functions pode sofrer eviction e não assume o ciclo de vida de um worker autônomo. | [Limites](https://neon.com/docs/compute/functions/reference/runtime-limits); [Baileys atual](../../../src/whatsapp/baileys/runtime.ts). | Conexão WhatsApp, credenciais privadas e loops contínuos ficam no runtime AWS. |
| 4 | O Baileys usa diretório privado, lock de arquivo, lease PostgreSQL direto e conta/namespace fixados. | [Runtime Baileys](../../../src/whatsapp/baileys/runtime.ts). | Preservar exclusividade, conta e persistência; não duplicar sessão em Functions. |
| 5 | O usuário definiu AWS em `us-east-2` e a nova experiência AWS. | Pedido desta tarefa. | Recursos regionais somente nessa região; usar terminologia e limites de projeto. |
| 6 | O serviço Agent Toolkit usa `us-east-1` no setup/catalogação. | [Setup oficial](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/setup-instructions/setup.md). | A exceção é administrativa; não muda a região dos recursos do AskHuman. |
| 7 | O orçamento anterior é zero de desembolso; US$ 100/seis meses foi uma simulação, não saldo verificado. | WORKLOG, “Estimate AWS USD 100 credit runway for Baileys”. | Confirmar plano, saldo, validade e preço em Ohio antes de propor release. |
| 8 | O PRD-19 foi encontrado em `docs/PRDs/Lancamento`, com referências ainda apontando para o caminho antigo. | Inventário inicial: quatro erros no checker, sem edição automática. | Reconciliar caminho/links, preservando PRD-19 e seu histórico; não recriar uma cópia antiga. |

As leituras de documentação são novas evidências de viabilidade. Os 106 testes locais registrados anteriormente continuam históricos: não foram reexecutados para esta especificação nem comprovam o desenho híbrido.

## 3. Escopo

**Dentro:** configuração administrativa Codex/AWS; distribuição Neon/AWS; isolamento dos ambientes; dados/migrações; sessão Baileys persistente; operação/reinício; MCP HTTPS; credenciais individuais; autorização de todas as superfícies expostas; limites de abuso; instruções de conexão e verificação externa do recorte.

**Fora:** implementação de M3 (admissão), M4 (revisor contextual externo), M5 (validade) e M6 (jornada completa) do PRD-19; troca para Meta Cloud API ou Telegram; compra de domínio; migração da landing Vercel; pagamentos/carteiras; novo painel; uso de modelos pelo backend; provisionamento AWS/publicação de produto fora da etapa especificamente autorizada. A limitação documental original de 06/11 foi superada pelo pedido de implementar M1/M2; o recorte realizado é registrado nos milestones correspondentes.

Essas exclusões não removem gates existentes. A publicação de consultas externas continua bloqueada enquanto admissão, revisão e validade obrigatórias estiverem indisponíveis. Uma demonstração de infraestrutura com fixtures não aceita os critérios reais do lançamento.

## 4. Princípios e decisões de arquitetura

1. **Neon por padrão.** PostgreSQL, MCP/API e operações HTTP finitas ficam na Neon quando compatíveis com as regiões, APIs e cotas verificadas. Não criar RDS, Lambda ou API Gateway como substitutos convenientes de capacidades atendidas pela Neon.
2. **AWS para persistência de processo.** Baileys e loops que precisam viver fora de requisições ficam em um único runtime AWS. Recursos associados, como disco e identidade da instância, devem ter necessidade documentada.
3. **Baileys obrigatório.** Não trocar de transporte, conta, destinatário ou provedor silenciosamente.
4. **Negar na ausência de evidência.** Serviço, credencial, revisão ou permissão ausentes retornam estado explícito; nenhum fixture ou aprovação sintética entra no runtime público.
5. **Estados separados.** Instalação, autenticação administrativa, implementação, verificação local, verificação externa, publicação e aceite têm evidências próprias.
6. **Menor privilégio e custo.** Perfil temporário para o operador, identidade de serviço para o worker, segredos fora do repositório e da imagem; não ampliar plano/permissão para contornar restrições.

## 5. Especificação técnica

### 5.1 Distribuição dos componentes — R6/R1

| Componente | Destino | Contrato |
| --- | --- | --- |
| PostgreSQL e registros de usuários, investigações, consultas, filas e respostas | Neon | Fonte durável de verdade; ambiente isolado da landing e das finanças. |
| Endpoint MCP HTTPS e HTTP equivalente permitido | Neon Functions | Inicialização, tools, identidade, autorização e erros explícitos; sem socket Baileys por isolate. |
| Identidade/credenciais públicas | Neon | Identidade persistente e autorização por proprietário no backend, independentes da sessão AWS do operador. |
| Processamento HTTP finito e manutenção agendada compatível | Neon Functions/Triggers | Idempotência, concorrência e prazos verificados; não declarar fila durável só por existir um cron. |
| Baileys, conexão, inbox/outbox e processamento contínuo de sessão | AWS `us-east-2` | Um proprietário ativo por conta/namespace; recuperação observável. |
| Credenciais e pin da sessão Baileys | Volume privado persistente do runtime AWS | Proteção de acesso, persistência entre recriações, backup/restore restrito. |
| Backups/exportações compatíveis | Capacidade de restore/storage Neon quando adequada | Usar snapshot AWS somente quando necessário à consistência do volume/sessão ou a uma necessidade operacional demonstrada. |
| Agent Toolkit/MCP administrativo AWS | Codex no Windows | Opera o projeto pelo perfil nomeado; não é endpoint do produto nem credencial de usuário final. |

Fluxo: cliente externo → MCP/API Neon → decisões e filas transacionais no PostgreSQL → worker AWS → WhatsApp. Eventos retornam pelo mesmo vínculo de conta/destinatário, são persistidos/deduplicados e ficam disponíveis sob a autorização do proprietário.

Separar a responsabilidade de **enfileirar** da de **enviar**. Functions não pode construir um socket ou um transporte fictício para satisfazer dependências do runtime monolítico. O worker não recebe da entrada pública números, namespaces, pareceres ou aprovações administrativas editáveis pelo solicitante. Não expor o HTTP privado da VM apenas para evitar essa separação.

### 5.2 Agent Toolkit e região — habilitador de M1/M2

- Usar Windows, PowerShell, `uv`, AWS CLI v2 compatível e o Codex existente; preservar outros MCPs/plugins e configurações.
- Perfil escolhido pelo usuário: `askhuman`; orientação: `MEDIUM`; região do projeto: `us-east-2`.
- Fazer `aws login --region us-east-2 --profile askhuman` no navegador, sem solicitar ou armazenar chaves estáticas no projeto. Verificar STS sem publicar identificadores ou credenciais.
- Seguir o wizard oficial `aws configure agent-toolkit --region us-east-1 --profile askhuman`, selecionando somente Codex; prompts interativos dependem da pessoa. Omitir `--yes` para revisar a seleção de agentes detectados. Aplicar o troubleshooting oficial se a CLI não suportar o terminal/flag.
- Acrescentar `AWS_MCP_PROXY_PROFILES=askhuman` ao bloco `aws-mcp` gerado. Preservar comando/args/transporte gerados e todos os outros servidores; usar o schema TOML do Codex quando aplicável.
- Regras da nova experiência entram em bloco idempotente no `AGENTS.md`, preservando as regras locais; registrar região e nível médio sem incluir segredos.
- Verificar catálogo de skills em `us-east-1`, inicialização/listagem do MCP e uma operação somente de leitura. Reiniciar o Codex para carregar a integração na próxima sessão.
- Sessões administrativas têm validade documentada de 12 horas, renováveis até 90 dias sem novo login no navegador; disponibilidade efetiva deve ser verificada, nunca inferida do arquivo de perfil.

### 5.3 Banco, domínio e filas — R6/R2

Usar o PostgreSQL/migrador do projeto; revisar a sequência existente 001–027 em ambiente isolado. Sem seed em produção. O banco escolhido deve ser o mesmo para API e worker, com roles separadas para migração, enfileiramento autorizado e processamento; sem DDL pela API pública.

Conexões comuns podem usar pooling quando não exigirem sessão. Lease Baileys e migrações usam endpoint direto, com TLS e tratamento de perda de conexão. Não substituir o lease por um lock em memória de Functions.

Persistir estado da sessão, comandos, claims, idempotência, atribuição e deadlines antes de efeitos externos. O reinício não reabre prazo nem converte envio incerto em pendente. Alteração de schema/contrato precisa de migração própria e teste de compatibilidade; não pressupor que o runtime atual já separa API e socket.

### 5.4 Runtime AWS — R6

Uma instância EC2 Linux/x86 em `us-east-2` com Docker é a proposta inicial para reutilizar a imagem já testada. A dimensão mínima depende de medição; 1 GiB é candidato de ensaio, não capacidade aprovada. ARM ou outro serviço exigem compatibilidade/custo demonstrados antes da troca.

Usar disco persistente criptografado para sessão, um owner do processo e retomada controlada. Validar acesso privado para operação e conectividade de saída ao WhatsApp/Neon; não abrir API de domínio ao público. Justificar IPv4 e demais custos; não criar NAT Gateway, load balancer ou serviços adicionais sem necessidade demonstrada.

O worker usa identidade de serviço; não copiar o login pessoal de 12 horas para a instância. Configurações sensíveis são injetadas em ambiente privado ou mecanismo de segredo autorizado, com permissões mínimas. Não copiar/reparear sessão existente enquanto seu processo anterior estiver ativo.

Configuração obrigatória: `PAYMENTS_ENABLED=false`, `WHATSAPP_PAID_ENABLED=false`, provedor Baileys explícito, diretório privado persistente, banco direto para o lease e destinos resolvidos no servidor. Não alterar preferências/carteiras de especialistas para facilitar o deploy.

### 5.5 MCP público, identidade e isolamento — R1/R2

Adaptar [transporte MCP](../../../src/mcp/http.ts) ao Fetch de Functions, preservando schemas/tools e negação de operações não suportadas. Escolher e documentar o primeiro cliente externo; Codex é o candidato inicial por já existir no fluxo de desenvolvimento.

Definir emissão, entrega privada, persistência, revogação, rotação e perda de credencial individual antes da implementação pública. OAuth/Neon Auth e token individual são alternativas de projeto a validar em M4.1; não disponibilizar dois modos ambíguos nem uma chave compartilhada. A identidade do proprietário permanece estável quando uma credencial expira ou gira. Não inferir propriedade de dados legados por ID fornecido pelo cliente.

Autorizar investigações, convites, consultas, leitura/consumo de resposta, histórico, feedback, follow-up e encerramento pelo proprietário autenticado. Aplicar os mesmos controles ao HTTP equivalente e excluir do ingresso chamadas legadas sem investigação/vínculo verificável. O worker só executa comandos produzidos pelas transações autorizadas e continua impondo canal/consentimento/exclusividade.

Publicar somente rotas necessárias, sob HTTPS. Validar métodos, origem quando presente, conteúdo/tamanho e limites por credencial/origem/IP aplicáveis ao transporte. Ausência de Origin em cliente nativo não dispensa autenticação; não inventar sucesso via wildcard. Definir valores e escopo do rate limit na implementação e testá-los em reinício/mais de um isolate. Rejeições não expõem conta, destinatário, conteúdo ou segredos.

### 5.6 Gates e limites de publicação

Os contratos de M10 seguem [PRD-07](../PRD-Melhoria-Interacao-Especialista-Agente.md); canal/consentimento seguem [PRD-08](../PRD-MVP-Integracao-WhatsApp.md); identidade privada segue [PRD-03](../PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md). M3/M4/M5 do PRD-19 continuam responsáveis por admissão, revisão contextual externa e validade conforme [PRD-05](../PRD-MVP-Avaliacao-de-Respostas.md).

Sem revisor válido, impedir despacho; o backend não inicia modelos. Sem gate de validade obrigatório, não liberar resposta por leitura, histórico ou relatório. Verificação de conexão/MCP pode usar ferramentas permitidas e fixtures isoladas, sem contato real. Ensaio real depende dos gates e da autorização de participantes; marcar infraestrutura verificada não aceita a jornada externa inteira.

### 5.7 Custo, operação e reversão

Confirmar plano, crédito disponível, vencimento e região em AWS Settings/CLI antes de qualquer release. Manter zero de desembolso: não fazer upgrade pago, ativar advanced features, aceitar cobranças ou adicionar créditos por conta própria. A estimativa anterior de US$ 100 usava Norte da Virgínia; recalcular para Ohio e para o serviço efetivamente escolhido. Crédito AWS não cobre consumo da Neon.

O orçamento deve incluir runtime, disco, IPv4/rede, backup, logs e uso contínuo do PostgreSQL. Definir alertas, procedimento de parada/migração antes do vencimento e comportamento quando a cota acabar. Alertas não são garantia de corte de cobrança; verificar os controles efetivos do plano.

Documentar início/parada, proprietário da sessão, saúde de banco/worker/socket, falhas de lease, credencial revogada, lock residual, entrega incerta, restore e rollback. Logs usam metadados mínimos e códigos fixos. Restaurar banco/sessão de forma coordenada, sem iniciar simultaneamente origem e cópia ou repetir mensagens incertas.

## 6. Rastreabilidade com o PRD-19

| Origem | Entrega deste PRD | Milestones locais |
| --- | --- | --- |
| M1.1 / R6 — runtime, dados e configuração | Distribuição Neon/AWS e acessos de operação | M1, M2, M3 |
| M1.2 / R6 — hospedagem gratuita persistente | Neon Functions/PG e worker AWS independente | M2, M3, M5 |
| M1.3 / R6 — canal M10 | Baileys e serviços/filas preservados, sem trocar canal | M3, M5 |
| M1.4 / R6 — reinício e retomada | Claims, atribuição, prazos, sessão e restauração | M3, M5 |
| M1.5 / R6 — operação sanitizada | Runbooks, observabilidade e reversão | M1, M3, M5 |
| M2.1 / R2 — acesso individual | Identidade e ciclo de credenciais | M4 |
| M2.2 / R1 — HTTPS/cliente externo | Transporte Functions e conexão real | M2, M4, M5 |
| M2.3 / R2 — proprietário | Autorização de todas as superfícies | M2, M4, M5 |
| M2.4 / R1 — ingresso e abuso | Exposição mínima, origem, métodos e limites | M4, M5 |
| M2.5 / R2 — isolamento/retomada | Dois usuários, rotação/revogação e reconexão | M4, M5 |
| R7, somente configuração de conexão | Instruções do cliente e estados de indisponibilidade | M4, M5 |

Os IDs M1–M5 abaixo pertencem ao PRD-20; não renumeram os milestones do PRD-19. A evidência retornará aos itens exatos da mãe, sem aceitar automaticamente M3–M6.

## 7. Milestones, submilestones e critérios de aprovação

Entrega e evidência entram em itálico junto ao item. Todas as caixas ficam desmarcadas até confirmação explícita do usuário.

### M1 — Integração administrativa Codex–AWS

**Objetivo:** permitir operação autenticada e delimitada do projeto por ferramentas AWS. **Dependências:** perfil escolhido, acesso humano ao projeto e login no navegador.

**Submilestones**

- [x] **M1.1** — Verificar Windows/rede, instalar uv e atualizar AWS CLI compatível, preservando instalações/configurações anteriores. *Nesta tarefa: uv 0.13.7 e AWS CLI 2.39.6 instalados por usuário; assinatura AWS do MSI verificada. Toolkit e protocolo verificados; aceite pendente.*
- [x] **M1.2** — Configurar `askhuman`/`us-east-2`, completar login humano e verificar acesso por STS. *Perfil/região, login e verificação STS concluídos. Identificadores privados não publicados; aceite pendente.*
- [x] **M1.3** — Instalar o Toolkit para Codex e vincular `AWS_MCP_PROXY_PROFILES=askhuman`, sem alterar outros MCPs. *Wizard concluído pelo usuário; 24 skills instaladas e perfil/UTF-8/PATH acrescentados ao MCP gerado. Outros oito MCPs preservados; protocolo conectado com oito ferramentas disponíveis.*
- [x] **M1.4** — Aplicar regras da nova experiência em bloco idempotente, com orientação média e regiões corretas. *Bloco aplicado no AGENTS.md, preservando o conteúdo anterior; us-east-2 para projeto e us-east-1 somente para serviço Toolkit.*
- [x] **M1.5** — Verificar catálogo, conexão MCP e operação somente de leitura; documentar renovação e reinício do Codex. *Catálogo remoto com 121 skills verificado após corrigir encoding do console para UTF-8; [guia operacional](../../aws-codex.md) entregue. Cliente MCP real conectou, descobriu oito ferramentas, buscou/carregou a skill oficial de autenticação e listou regiões, incluindo us-east-2. Reinício do Codex necessário para carregar a integração nesta interface; aceite pendente.*

**Critérios de aprovação**

- [x] CLI e MCP usam o perfil nomeado sem copiar chaves estáticas para o projeto.
- [x] A operação de leitura funciona; regiões de projeto/Toolkit e configurações anteriores são preservadas.
- [x] Instalar ferramentas não cria infraestrutura, concede aceite de produto ou muda o plano financeiro.

**Artefatos/evidências:** versões, recibo sanitizado de STS/catálogo/MCP, configuração não secreta e bloco do `AGENTS.md`; WORKLOG.

- [x] **M1 aprovado** — evidências verificadas e aceite explícito do usuário.

**Status/aceite em 06/11/2026:** configuração administrativa entregue e verificada por CLI e cliente MCP real, aguardando aceite explícito; reiniciar o Codex para ativação nesta interface. Nenhum serviço de produto foi provisionado. **Recorte — 06/11/2026:** implementação de infraestrutura era a meta futura; nesta tarefa o pedido autoriza documento e integração administrativa. Essa distinção preserva a autorização de release e o orçamento; evidência: WORKLOG, “Create hybrid launch PRD and configure AWS Agent Toolkit”.

**Revalidação M1 — 11/11/2026:** Windows/AMD64, HTTPS do instalador (200), uv 0.13.7, AWS CLI local 2.39.6, perfil `askhuman`/`us-east-2`, login temporário sem chaves estáticas no perfil, comando/args/ambiente MCP e bloco único de regras foram conferidos. A configuração privada do Codex não foi alterada; existem 25 diretórios de skills AWS no inventário local, sem reinstalação (as 24 skills são o recibo histórico do wizard). STS retornou `Your session has expired`; a inicialização do cliente MCP real falhou com `LoginRefreshRequired` e `The refresh token has expired`, antes de executar a busca de skill. Os oito tools/121 skills e a operação remota bem-sucedida acima continuam evidência de 06/11, não desta execução. Iniciado `aws login --region us-east-2 --profile askhuman`, aguardando autenticação humana; faltam repetir STS, catálogo e busca/retrieval de skill/operação somente de leitura, além de carregar o MCP em nova sessão do Codex e obter aceite explícito. O [guia operacional](../../aws-codex.md) agora orienta esse diagnóstico sem reinstalação nem mudança de permissões/região. Escopo/critério preservados; nenhuma caixa marcada. Evidência: WORKLOG, “Revalidate PRD-20 M1 administrative AWS integration”.

**Verificação M1 — 12/11/2026:** a pedido do usuário, o login foi repetido após a tentativa anterior expirar e concluído no navegador. STS passou sob `askhuman` em `us-east-2`; catálogo autenticado retornou 122 skills com contagem agregada em JSON. Cliente MCP real inicializou com oito ferramentas; `aws___search_documentation` (`agent_skills`), `aws___retrieve_skill` (ID retornado `signing-in-to-aws`) e `aws___list_regions` passaram com `isError=false`, incluindo `us-east-2`. A indisponibilidade autenticada de 11/11 foi resolvida. Configuração privada do Codex permaneceu idêntica por SHA-256; nenhuma reinstalação, alteração de permissões/plano ou recurso de produto foi necessária. O guia corrigiu a contagem do catálogo: saída `text` aplica a consulta por página; `json` retorna o total agregado. **M1 implementado e verificado no recorte administrativo; aceite explícito pendente**, todas as caixas preservadas. Reiniciar o Codex/carregar nova sessão continua necessário para disponibilizar as ferramentas nesta interface; o teste acima é de protocolo real por cliente SDK, não prova de carregamento nesta sessão. Evidência: WORKLOG, “Repeat M1 AWS browser authentication”; recibos sanitizados em `output/aws-toolkit-setup/*20261112.json`, privados/ignorados. Sem provisionamento/publicação de produto; M2–M5 permanecem pendentes.

**Aceite M1 — 12/11/2026:** usuário confirmou a conclusão e solicitou marcação/push e continuidade em M2 após os resultados acima. M1.1–M1.5, critérios e M1 aprovado aceitos no recorte administrativo CLI/SDK; necessidade de carregar as ferramentas em nova sessão permanece orientação operacional, sem confusão com MCP público. O aceite não provisiona produto nem aceita M1/M2 da mãe. Evidência: WORKLOG, “Accept and publish PRD-20 M1; start M2”.

### M2 — Base Neon e separação entre API e worker

**Objetivo:** preparar a fonte durável e o transporte serverless sem mover o daemon para Functions. **Dependências:** contratos de domínio e ambiente Neon isolado; M1 para operações AWS quando necessárias.

**Submilestones**

- [x] **M2.1** — Confirmar projeto/região/cotas Neon e separar desenvolvimento/publicação, roles e migrações sem seed. *Entregue: projeto Free dedicado `askhuman-interaction`, Ohio; `interaction-dev`/`askhuman_interaction_dev` com 29 migrations e zero registros de produto; `main` reservada com banco vazio; migrador/API/worker separados, API com pooling e worker direto. Sem alteração da landing ou seed.*
- [x] **M2.2** — Separar serviços de domínio/enfileiramento da construção de sockets e loops contínuos do aplicativo atual. *Entregue: `ChannelOutboxQueue`, composição `createFreeApiDomain` e adaptador de domínio MCP compartilhado; sem socket/lease/loops no produtor; envio/claims mantidos em `ChannelOutbox` no worker real.*
- [x] **M2.3** — Preservar conta/namespace, propriedade, claims, idempotência, atribuição e prazos no PostgreSQL. *Verificado: pin obrigatório sem substituição pela API, duas instâncias/replays concorrentes geram um comando, worker único envia, envio incerto não revive e deadline não reinicia; proprietário diferente é recusado. Fixtures de aceite e privacidade são sintéticas.*
- [x] **M2.4** — Adaptar MCP/API para Functions, sem expor o backend completo durante a preparação. *Entregue: `createFreeFunction` e transporte Web Standard Fetch do SDK, com initialize/list/tool real e pool restrito. Autorização/origem exigidas, limite de 16 KiB, somente POST `/mcp`, demais rotas recusadas. Não declarado no `neon.ts` da landing nem implantado; identidade/abuso públicos continuam M4.*
- [x] **M2.5** — Verificar falhas, concorrência e contrato API/worker em ambiente isolado, com fixtures identificadas. *Verificado: regressão inicial de 129 testes; após os ajustes finais, 68 testes locais afetados e oito testes na Neon, com login API real/pooling e worker direto. Números têm sobreposição e não são somados. Banco/test branch isolados; nenhum canal real ou modelo iniciado.*

**Critérios de aprovação**

- [x] API Functions não inicia Baileys/modelos nem executa migrations/seed por isolate.
- [x] Conexões com e sem pooling são usadas de acordo com o lease/transação exigidos.
- [x] Falha de comunicação não perde comandos nem produz envio duplicado ou sucesso aparente.

**Artefatos/evidências:** configuração Neon sanitizada, contratos/migrações, testes de separação e diagrama efetivamente implementado.

- [x] **M2 aprovado** — critérios verificados e aceite explícito do usuário.

**Status/aceite:** M2 concluído e explicitamente aceito em 12/11/2026 no recorte de preparação privada, pelo pedido “feche m2 e faça o commit”. M2.1–M2.5, seus três critérios e M2 aprovado marcados (nove caixas). A Function não foi hospedada; testes executam seu contrato Fetch com dados reais na Neon, não comprovam runtime Functions implantado. Worker AWS, MCP público e jornada real continuam M3–M5 e gates da mãe. Aceite e commit local não representam push ou deploy. Evidência: WORKLOG, “Accept and commit PRD-20 M2”.

**Escopo realizado — 12/11/2026:** planejado revisar 001–027 e separar produtor/worker; realizado 001–029, com 028 protegendo transições da outbox pela role API e 029 protegendo cancelamento de avisos de rascunho. As roles mínimas revelaram dependências indevidas de bloqueio/escrita financeira em despacho/encerramento gratuito; essas consultas agora só exigem mutação/bloqueio financeiro quando há capacidade/rodada paga. Sem ampliar privilégios para contornar erros. Autorizações, schemas MCP e dispatcher persistente preservados; nenhum aceite histórico alterado. Critérios mantidos e extensões verificadas pelos testes de permissões/cancelamento. Evidência: [runbook](../../neon-interaction.md) e WORKLOG, “Implement PRD-20 M2 private Neon API/worker separation”.

**Publicação anterior de M1:** `origin/feat/free-runtime-launch`, fonte `4129c1ff88fed03ee0ec7ec7f070f2a4d9f525ad`, SHA remoto idêntico conferido. A implementação M2 desta entrega permanece local; não se presume nova publicação ou deploy.

### M3 — Runtime Baileys persistente na AWS

**Objetivo:** executar o canal independentemente do computador do desenvolvedor. **Dependências:** M1/M2, orçamento real confirmado, aprovação específica da release e sessão/participantes autorizados.

**Submilestones**

- [ ] **M3.1** — Medir dimensão mínima e custo em `us-east-2`, confirmar plano/crédito/validade e preparar configuração reproduzível.
- [ ] **M3.2** — Provisionar somente runtime e dependências justificadas, com acesso privado, identidade de serviço e volume protegido.
- [ ] **M3.3** — Restaurar a sessão correta sob proprietário único e conectar o worker ao banco Neon por lease direto.
- [ ] **M3.4** — Verificar M10, canal/destinatário, confirmação, lembretes, recusa/encerramento e expiração dentro dos gates autorizados.
- [ ] **M3.5** — Exercitar restart/restore/lease perdido/lock residual e entrega incerta sem resetar prazo ou reenviar cegamente.

**Critérios de aprovação**

- [ ] Conexão/eventos são processados com a máquina do desenvolvedor desconectada, no recorte real autorizado.
- [ ] Sessão, credenciais, destinatário e deadlines sobrevivem ao restart; não há segundo owner nem movimento financeiro.
- [ ] Falhas e retomada são observáveis por metadados mínimos, com operação e reversão documentadas.

**Artefatos/evidências:** inventário e configuração sanitizados, origem/digest, custo, logs e recibos de restart/canal real sem conteúdo privado.

- [ ] **M3 aprovado** — critérios verificados e aceite explícito do usuário.

**Status/aceite:** não provisionado; nenhuma autorização de publicação ou gasto é inferida da instalação do Toolkit.

### M4 — MCP público e autorização por proprietário na Neon

**Objetivo:** entregar ingresso externo individual e isolado. **Dependências:** M2; M3 para fluxo conectado ao canal; definição do primeiro cliente e mecanismo de acesso.

**Submilestones**

- [ ] **M4.1** — Validar e fixar um contrato de acesso individual, com identidade estável, emissão/entrega, persistência, rotação, revogação e perda.
- [ ] **M4.2** — Disponibilizar HTTPS e verificar inicialização, descoberta e ferramenta permitida no cliente externo documentado.
- [ ] **M4.3** — Autorizar todos os recursos/efeitos por proprietário; proteger HTTP equivalente e excluir legados sem vínculo verificável.
- [ ] **M4.4** — Aplicar exposição mínima, origem/métodos/body, limites de abuso e erros sanitizados com parâmetros documentados.
- [ ] **M4.5** — Verificar dois usuários, acesso ausente/inválido/revogado, reconexão, rotação e tentativa de acesso cruzado em todas as superfícies.

**Critérios de aprovação**

- [ ] Cliente externo opera a ferramenta permitida sob identidade própria; segredo administrativo AWS não é entregue ao usuário.
- [ ] Outro proprietário não lê/consome respostas, altera histórico/feedback ou envia/encerra consultas alheias.
- [ ] Rotas internas, ausência de autorização e excesso de limites são recusados sem divulgar dados privados.

**Artefatos/evidências:** contrato de acesso, inventário de rotas/tools, configurações e testes MCP/HTTP reais com duas identidades.

- [ ] **M4 aprovado** — critérios verificados e aceite explícito do usuário.

**Status/aceite:** pendente; publicação continua sujeita a release específica e aos gates obrigatórios do lançamento.

### M5 — Verificação integrada, operação e retorno à mãe

**Objetivo:** comprovar o recorte entregue e reconciliar o lançamento sem extrapolar aceite. **Dependências:** M1–M4 e gates M3/M4/M5 da mãe para cenários de consulta real.

**Submilestones**

- [ ] **M5.1** — Verificar Neon → PostgreSQL → worker AWS → canal e retorno em ambiente identificado, sem terminal/túnel pessoal.
- [ ] **M5.2** — Exercitar concorrência, reconexão, restart e falhas, preservando atribuição, prazos e isolamento.
- [ ] **M5.3** — Comprovar bloqueio de despacho/entrega quando revisão, admissão, validade ou autorização estiverem indisponíveis.
- [ ] **M5.4** — Entregar conexão do cliente, runbooks, backup/restore, custos/cotas, alertas e plano antes do fim dos créditos.
- [ ] **M5.5** — Atualizar PRD-19/registro/WORKLOG por critério observado, distinguindo testes sintéticos, canal real, publicação e aceite.

**Critérios de aprovação**

- [ ] Evidências identificam fonte, ambiente, execução e limites; não confundem HTTP 200 ou login AWS com integração concluída.
- [ ] Nenhum envio, resposta ou consulta é liberado para contornar gates ainda pendentes na mãe.
- [ ] Custos e operação cabem no plano autorizado; falta de crédito não provoca migração/upgrade silencioso.

**Artefatos/evidências:** matriz final de cenários, recibos reais/sintéticos separados, runbooks e reconciliação dos dez submilestones de M1/M2 da mãe.

- [ ] **M5 aprovado** — critérios verificados e aceite explícito do usuário para o alcance entregue.

**Status/aceite:** pendentes. A infraestrutura pode ter verificação parcial antes dos gates restantes; isso não aceita integralmente M1/M2 ou o lançamento.

### Resumo e sequência

| Milestone | Depende de | Saída |
| --- | --- | --- |
| M1 | Acesso humano ao projeto | Codex autenticado e Toolkit verificado |
| M2 | Contratos/ambiente isolado | Neon e domínio separados do daemon |
| M3 | M1/M2, orçamento e release | Worker Baileys AWS persistente |
| M4 | M2; M3 para canal | MCP público com identidade/isolamento |
| M5 | Entregas anteriores e gates aplicáveis | Evidência integrada e retorno ao PRD-19 |

## 8. Definição de concluído

- [ ] Todos os critérios entregues, verificados e explicitamente aceitos no alcance correspondente.
- [ ] Neon hospeda capacidades compatíveis; cada recurso AWS tem justificativa e região corretas.
- [ ] Baileys, dados, sessão e deadlines persistem com destinatário correto e proprietário único.
- [ ] MCP/HTTP expostos respeitam identidade, revogação, origem e limites em todos os recursos.
- [ ] Revisor, admissão e validade permanecem gates efetivos; finanças continuam desativadas.
- [ ] Runbooks, custo, backup/restore e encerramento/migração por fim de crédito são exercidos e documentados.
- [ ] Nenhuma credencial ou conteúdo privado é publicado em código, log, relatório ou histórico Git.
- [ ] PRD-19, PRD-20, registro geral e WORKLOG refletem a mesma evidência; publicação e aceite são separados.

## 9. Decisões

| ID | Decisão | Estado |
| --- | --- | --- |
| D-20-1 | Neon por padrão; AWS somente para o que Neon não atende no recorte. | Determinação do usuário nesta tarefa. |
| D-20-2 | Preservar WhatsApp/Baileys. | Determinação anterior preservada. |
| D-20-3 | Projeto AWS em `us-east-2`, nova experiência, perfil `askhuman`, orientação média. | Informado/confirmado pelo usuário; não autoriza release. |
| D-20-4 | Serviço Agent Toolkit em `us-east-1`, conforme setup oficial. | Exceção administrativa documentada; sem recursos de produto fora de Ohio. |
| D-20-5 | EC2 Linux/x86 com volume persistente como base do worker. | Proposta; tamanho/custo dependem de medição e aprovação da release. |
| D-20-6 | Mecanismo de acesso individual e cliente externo. | Fechar em M4.1 com teste de compatibilidade; sem chave pública compartilhada. |
| D-20-7 | Zero de desembolso, crédito e validade reais verificados antes de release. | Restrição preservada; simulação anterior não é saldo autorizado. |

## 10. Riscos e tratamento

| Risco | Tratamento |
| --- | --- |
| Tratar Functions como daemon ou criar dois sockets por conta. | Separação API/worker, lease direto e testes de concorrência/restart. |
| Expor o backend AWS inteiro para evitar desacoplamento. | Entrada pública na Neon e contrato de filas/roles; rotas AWS privadas. |
| Identidade mudar após rotação ou recurso legado perder proprietário. | ID estável, migração com prova de vínculo e recusa explícita sem mapeamento. |
| Login ou catálogo do Toolkit ser confundido com produto publicado. | Recibos independentes e critérios próprios de M1/M2 da mãe. |
| Encerramento/eviction/cota alterar prazos ou duplicar efeitos. | Persistência antes de I/O, deadlines no banco e reconciliação sem retry cego. |
| Recursos indisponíveis no Free/nova experiência. | Ler plano/serviços suportados; não ativar plano pago ou advanced features por conta própria. |
| Custos AWS/Neon contínuos excederem cotas ou validade. | Medição real, orçamento por componente, alertas e plano de saída anterior ao vencimento. |

## 11. Referências e governança

- [PRD-19](PRD-Lancamento-Interacao-Gratuita.md), M1/R6 e M2/R1–R2.
- [Guia do runtime](../../free-runtime.md) e [interação](../../expert-agent-interaction.md).
- [Setup oficial Agent Toolkit](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/setup-instructions/setup.md), [troubleshooting](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/setup-instructions/setup-troubleshooting.md) e [regras da nova experiência](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/rules/aws-starter-rules.md).
- [Agent Toolkit para Codex](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/quick-start.html) e [configuração MCP do Codex](https://developers.openai.com/codex/mcp).
- [Neon Functions/MCP](https://neon.com/docs/compute/functions/mcp-server), [limites](https://neon.com/docs/compute/functions/reference/runtime-limits) e [planos](https://neon.com/docs/introduction/plans#functions).
- WORKLOG, “Create hybrid launch PRD and configure AWS Agent Toolkit”. Root `PRD.md` ausente; não recriado. Verificação de inventário é somente leitura e não comprova aceite ou operação externa.
