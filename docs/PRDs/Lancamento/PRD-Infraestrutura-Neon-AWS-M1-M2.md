# PRD-20 — Infraestrutura Neon/AWS e acesso público do lançamento

**Fonte publicada no Git:** `origin/feat/free-runtime-launch`, commit `4aa34a6ab62b4ada03c6b8d2e4eeec6966fe64a0`, push e SHA remoto conferidos em 15/11/2026 por solicitação explícita do usuário. Inclui as fontes M2/M3/M4, política gratuita, testes, runbooks e PRDs atuais. Publicação da fonte não é aceite de milestone, promoção da main ou reativação AWS; API deployment 2 permanece e o worker foi removido após validação por escolha do usuário. WORKLOG, “Publish pending free-runtime changes to the existing Git branch”.

**Publicação documental na branch (11/11/2026):** especificação publicada em `origin/feat/free-runtime-launch`, fonte `e06761560e6c15c2c78ab07e5ee91ccb10a42f0d`, com SHA remoto conferido. Os checks e 69 testes do runtime herdado passaram localmente; isso não verifica nem implementa a integração híbrida, ingresso público ou operação externa. Sem novo aceite, provisionamento, merge na main ou deploy de produção. Recibo: WORKLOG, “Publish pending changes on a new branch”.

| Campo | Valor |
| --- | --- |
| Produto | AskHuman |
| Versão | 0.18 |
| Data | 20/11/2026 (America/Sao_Paulo) |
| Responsável pelo aceite | Usuário, como responsável pelo produto |
| PRD mãe | [PRD-19 — Lançamento da interação gratuita](PRD-Lancamento-Interacao-Gratuita.md), M1/R6 e M2/R1–R2; instruções de conexão de R7 |
| Registro geral | [PRD geral de implementação](../PRD-Geral-Implementacao.md), entrada PRD-20 |
| Região AWS do projeto | `us-east-2` (Ohio) |
| Experiência AWS | Nova experiência AWS, com projeto; orientação média |
| Branch | `feat/free-runtime-launch`; fontes M2/M3/M4 publicadas em `4aa34a6` |
| Status | M1/M2 aceitos; M3 encerrado/aceito no recorte ensaiado, dívida M5.6–M5.8 aberta; M4 publicado/verificado em interaction-dev, aceite pendente; sem worker ativo ou jornada real liberada |

**Status técnico:** parcial no PRD completo; M1/M2 e M3 aceitos nos respectivos recortes registrados. M3 provisionou EC2/EBS/SSM privada em Ohio e verificou a sessão renovada da mesma conta: antes das 09h, readiness 503 e zero sockets/leases worker; abertura automática às 09:00:04 com readiness 200 e lease único. Restart real recuperou readiness 200 sem QR, com pin idêntico. Sessão atualizada copiada de forma cifrada para pasta local privada e validada antes de remover a infraestrutura conforme escolha do usuário. Stack DELETE_COMPLETE, EC2 terminada, ambos os volumes, SG, role/profile, snapshots e chaves temporários ausentes; buckets/credenciais de transferência removidos/revogados. Não há worker hospedado ativo. Medições de 61,25/80,32 MiB são amostras pareadas ociosas, não carga. Restore de armazenamento anterior comparou 826 arquivos; backup atual tem 822 JSON. Canal/M10 com participantes, prazos reais/restore coordenado do banco, capacidade sob carga, cota Neon continuam pendentes; os controles obrigatórios do primeiro lançamento são os descritos na seção 5.6. A Function de verificação de M4 está publicada em interaction-dev (ver entrega atual); aceite de M3 em 15/11 limitado ao recorte implementado/ensaiado, com saldo original obrigatório em M5.6–M5.8.

**Baseline M4 hospedado (anterior à revisão do primeiro lançamento):** identidade individual com rotação/revogação/expiração e proprietário estável, ingresso Fetch HTTPS mínimo e limites SQL implementados e publicados em `interaction-dev`. Migração 030/grants/operador verificados em `askhuman_interaction_dev`; deployment 1, Node 24, com sobreposição explícita das conexões injetadas pela Neon pela role restrita da API e guarda de startup. 35 testes locais e 103 checks hospedados passaram: duas identidades SDK e Codex real, initialize/discovery/status, acesso cruzado, credenciais, gates fechados e limite de 30/minuto. Fixtures sintéticas de banco removidas; credencial individual do usuário entregue em arquivo local privado e testada no endpoint. O entrypoint não recebe gates sintéticos nem libera consulta/resposta/histórico/relatório sem as dependências reais. Aceite e jornada da mãe continuam pendentes; nenhuma reativação AWS, mudança de plano ou publicação em main/produção. [Runbook](../../public-access.md).

**Reativação do worker — 17/11/2026:** por pedido explícito do usuário (“Reativar”), após login AWS renovado no navegador: plano FREE/ACTIVE com US$ 119,93 em créditos; nenhuma stack/EC2/volume prévio. Reaproveitada a imagem verificada de 15/11 (archive SHA-256 `0032e837…`, config `sha256:8fd51b0e…`), porque a fonte de runtime não mudou desde `4aa34a6`. cfn-lint 1.60.1 e validação nativa passaram; change set com os mesmos seis recursos executado, stack `askhuman-m3-worker` CREATE_COMPLETE (mesma AMI `ami-0df8a753693e6366d`, us-east-2a, IMDSv2 obrigatório, ingress vazio). Volume novo cifrado de 4 GiB conferido vazio pelo serial antes da formatação; sessão `whatsapp-baileys-external-validated-20261115` (822 JSON, pin idêntico, sem lock) transferida cifrada por bucket Neon temporário com credencial só de storage. Readiness 200, política `free-connection-unreviewed-1`, sem inspetor contextual, 89,47 MiB/640 MiB, duas conexões e um único lease advisory do worker no banco. Objetos/bucket removidos, credencial revogada, payload/chave locais apagados. **Worker ativo**, operando na janela 09h–21h; nenhum especialista, consulta, envio ou registro financeiro criado. Custo base estimado de US$ 12,52/mês contra créditos; consumo Neon volta a ~90 CU-h/mês. Não quita M5.6–M5.8 nem gera aceite. Recibo privado `output/worker-reactivation-20261117/release-receipt.json`; WORKLOG, “Reactivate the WhatsApp worker on AWS”.

**Fonte atual do primeiro lançamento:** API deployment 2 completed/Node 24 publicada/verificada em interaction-dev na mesma URL; 33 checks HTTPS/SDK novos e a credencial pessoal confirmados. Worker compatível foi recriado na AWS após login especificamente autorizado: mesma conta, 822 JSON, pin idêntico, imagem imutável e volume novo cifrado/SSM sem ingress. Readiness real 200, política sem revisor e lease único confirmados; amostra ociosa 87,82 MiB/640 MiB, não carga. Ao escolher “Remover após a validação”, o usuário determinou encerrar esse worker e remover instância/disco. Sessão atualizada recuperada por backup cifrado para pasta local privada, com pin/pareamento verificados e sem iniciar outro owner. Estado final de infraestrutura consta no recibo de teardown; API/chave permanecem. Canal indisponível após descarte; real M10, capacidade/cota/recuperação coordenada e aceites continuam pendentes. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Aceite:** M1 deste PRD aceito em 12/11/2026: após a verificação administrativa, o usuário determinou “ao concluir m1, marcar como concluído e fazer o push, siga para m2”. M2 aceito em 12/11/2026 pelo pedido “feche m2 e faça o commit”, após a apresentação dos resultados e limites. M1/M2 têm seus submilestones, critérios e aprovação marcados no recorte entregue. Em 15/11/2026, após o relatório de pendências, o usuário determinou “marque o que foi concluído e faça o commit. deixe como dívida para m5 o que não foi implementado de m3”. M3 aceito e encerrado no recorte entregue: M3.1/M3.2/M3.3/M3.5 revisados, três critérios correspondentes e aprovação (oito caixas). M3.4 e o saldo original de M3.1/M3.5/critérios foram transferidos, sem marcação de execução, para M5.6–M5.8. M4/M5 e milestones do PRD-19 não foram aceitos; produção/reativação continuam sujeitos às próprias dependências.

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

**Fora:** credenciamento formal adicional, M4 (revisor contextual externo) e M5 (validade) posteriores do PRD-19; a implementação do cadastro/consentimento existente é reutilizada para M3 e a jornada real continua exigindo evidência em M6; troca para Meta Cloud API ou Telegram; compra de domínio; migração da landing Vercel; pagamentos/carteiras; novo painel; uso de modelos pelo backend; provisionamento AWS/publicação de produto fora da etapa especificamente autorizada. A limitação documental original de 06/11 foi superada pelo pedido de implementar M1/M2; o recorte realizado é registrado nos milestones correspondentes.

No recorte definido pelo usuário em 15/11/2026, a primeira conexão gratuita usa cadastro/prova de canal, consentimento, cobrança desligada, disponibilidade e M10 existentes, sem credenciamento formal adicional, revisão contextual ou avaliação automática de respostas. Esses componentes posteriores do PRD-19 não bloqueiam este lançamento. A autorização por proprietário, convites/aceite, confirmação pelo especialista, atribuição, prazos e limites continuam obrigatórios. Uma demonstração com fixtures não aceita a jornada real.

## 4. Princípios e decisões de arquitetura

1. **Neon por padrão.** PostgreSQL, MCP/API e operações HTTP finitas ficam na Neon quando compatíveis com as regiões, APIs e cotas verificadas. Não criar RDS, Lambda ou API Gateway como substitutos convenientes de capacidades atendidas pela Neon.
2. **AWS para persistência de processo.** Baileys e loops que precisam viver fora de requisições ficam em um único runtime AWS. Recursos associados, como disco e identidade da instância, devem ter necessidade documentada.
3. **Baileys obrigatório.** Não trocar de transporte, conta, destinatário ou provedor silenciosamente.
4. **Política explícita e controles efetivos.** Serviço, credencial ou permissão obrigatórios ausentes retornam erro explícito. O perfil `free-connection-unreviewed-1` informa a ausência de revisão/avaliação e vincula conteúdo por digest; não produz parecer fictício. O perfil revisado legado continua recusando trabalho sem seu revisor.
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

Os contratos de sessão M10 seguem [PRD-07](../PRD-Melhoria-Interacao-Especialista-Agente.md), com a exceção explícita do novo perfil gratuito; canal/consentimento seguem [PRD-08](../PRD-MVP-Integracao-WhatsApp.md); identidade privada segue [PRD-03](../PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md). Cadastro, prova de canal, consentimento vigente, cobrança desligada, disponibilidade, proprietário verificado, convite/aceite, rascunho/YES, atribuição e deadlines permanecem necessários. Rascunho não confirmado não é resposta entregue.

PRD-19 M4/M5 e credenciamento formal adicional ficam posteriores ao primeiro lançamento. API e worker usam a mesma política explícita `free-connection-unreviewed-1`, sem modelo, revisor ou avaliador. O recibo de conteúdo registra política/digest, não parecer de privacidade ou qualidade. Erros estruturais, consentimento ausente, política divergente e acesso inválido continuam recusados. Finanças ficam desligadas, e suas ferramentas não são anunciadas no MCP deste perfil. O perfil revisado legado é preservado separadamente.

A fonte local teve regressão de 85 testes/11 suítes e caso adicional do catálogo. A API atual foi publicada no deployment 2 e passou 33 checks hospedados; a chave pessoal foi verificada. O worker compatível conectou à mesma conta na AWS e passou readiness 200, política e lease único. O usuário escolheu removê-lo após validação; backup da sessão atualizado/pin/pareamento foi verificado antes do descarte. A API permanece externa, mas o canal requer nova ativação autorizada. Jornada com participantes, carga/cota e recuperação coordenada continuam sem prova; nenhum aceite é inferido. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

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

**Correção derivada de M3 — 12/11/2026:** planejado para M2: fluxo gratuito sem privilégios financeiros. A composição completa do worker revelou mais duas consultas com `FOR UPDATE` incondicional em confirmação de resposta e follow-up, não cobertas pela fronteira isolada M2. Realizado: bloqueio financeiro somente com serviço de pagamentos; sem ampliar grants, mantendo bloqueios pagos. Motivo: erro real de permissão sob login restrito durante regressão M10. Verificação complementar local com socket/revisão sintéticos; nenhum aceite original de M2 removido ou estendido automaticamente ao runtime hospedado. Critérios de M3/aceite complementar permanecem abertos. WORKLOG, “Prepare PRD-20 M3 dedicated AWS worker and release candidate”.

### M3 — Runtime Baileys persistente na AWS

**Nova release e destino dos recursos — 15/11/2026:** previsto atender ao pedido “prossiga para que seja disponível externamente” com API/worker compatíveis. Após confirmação específica “Sim, renovar o login AWS”, realizado login, inventário vazio e Free/ACTIVE com US$119,93, validade 07/05/2027 UTC. AMI/rota/preço de t3.micro, lint e validação nativa conferidos; seis recursos recriados em Ohio. Worker conectou sem QR à mesma conta e passou readiness 200/política/lease único, sem participante/envio/consulta/finança. Em seguida o usuário escolheu “Remover após a validação”: essa escolha muda o resultado operacional para API disponível e canal encerrado, sem operação contínua. Worker parado/desabilitado, sessão atualizada exportada cifrada/restaurada localmente com ACL, pareamento/pin válidos, sem lock/lease/owner duplicado; volume desmontado antes do descarte. Previsto disponibilidade contínua do recorte inicial; realizado ensaio hospedado e descarte solicitado. Aceite M3 anterior preservado; esta release e dívidas M5 não receberam aceite novo. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Objetivo:** executar o canal independentemente do computador do desenvolvedor. **Dependências:** M1/M2, orçamento real confirmado, aprovação específica da release e sessão/participantes autorizados.

**Submilestones**

- [x] **M3.1** — Preparar configuração reproduzível, dimensão/custo candidatos e verificar plano/crédito/validade. *AWS Free/ACTIVE/US$100 e Ohio verificados; candidato t3.micro/16 GiB/IPv4, base US$12,522/mês em créditos, template/imagem por digest. Supervisor 09h–21h e abertura real verificados; amostras pareadas ociosas 61,25/80,32 MiB, sem aprovação de carga. Medição mínima sob carga e uso/cota reais passam a M5.7. Recorte aceito em 15/11; sem upgrade ou operação recorrente autorizada.*
- [x] **M3.2** — Provisionar somente runtime e dependências justificadas, com acesso privado, identidade de serviço e volume protegido. *Provisionamento/instalação privada e segurança EC2/EBS/SSM verificados em Ohio; zero ingress, IMDSv2, CPU Standard e volumes cifrados. Após ensaio, stack/recursos removidos por escolha explícita do usuário, incluindo volume retido após backup verificado. Aceito em 15/11 como entrega reproduzível e ensaio privado; nenhum worker ativo.*
- [x] **M3.3** — Restaurar a sessão correta sob proprietário único e conectar o worker ao banco Neon por lease direto. *Mesma conta renovada por QR autorizado, pin idêntico, 822 JSON transferidos por AES-256-GCM privado. Role direta restrita, abertura 09:00:04/readiness 200 e lease único reais; restart sem QR. Parada liberou pool/lease/lock e estado atualizado foi recuperado localmente antes do descarte. Aceito em 15/11, sem segundo owner ou mensagem de teste.*
- **M3.4 — Transferido para M5.6, não executado:** verificar M10, canal/destinatário, confirmação, lembretes, recusa/encerramento e expiração dentro dos gates autorizados. *Regressão local sintética preservada; nenhum fluxo com participantes inferido como verificado. Obrigação integral segue aberta em M5.6.*
- [x] **M3.5** — Exercitar restart/restore de sessão e operação segura no recorte implementado. *Restart real AWS recuperou sessão/pin/readiness; parada final deixou zero conexões/leases/lock. Backup cifrado pós-ensaio recuperou 822 JSON/credenciais válidas localmente; snapshot anterior comparou 826 arquivos/conteúdo/permissões em volume somente de leitura. Perda de lease, lock residual e entrega incerta têm testes locais históricos. Aceito em 15/11 nesse alcance; recuperação coordenada de banco/M10, deadlines/destinatário e eventos externos passam a M5.8, sem afirmar sua execução.*

**Critérios de aprovação**

- [x] Runtime dedicado hospedado respeita a abertura 09h e recusa fora da janela, com conta confirmada e lease único; prova de eventos com máquina do desenvolvedor desconectada permanece M5.8.
- [x] Sessão, credenciais e pin sobrevivem ao restart e backup de sessão observado; parada libera proprietário/lease, sem movimento financeiro. Destinatário/deadlines e restore de banco permanecem M5.6/M5.8.
- [x] Falhas e retomada do recorte ensaiado são observáveis por metadados mínimos, com operação e reversão documentadas.

**Artefatos/evidências:** inventário e configuração sanitizados, origem/digest, custo, logs e recibos de restart/canal real sem conteúdo privado.

- [x] **M3 aprovado** — recorte implementado/ensaiado verificado e explicitamente aceito em 15/11/2026; dívidas M5.6–M5.8 abertas e obrigatórias antes do fechamento integrado.

**Status/aceite:** M3 encerrado e aceito em 15/11/2026 no recorte de implementação/ensaio entregue, por determinação explícita após o relatório de pendências. Oito caixas marcadas; M3.4 não foi marcado como executado. Todo saldo original permanece obrigatório, rastreado e aberto em M5.6–M5.8. Não há infraestrutura de worker ativa após descarte solicitado, nem aceite do lançamento/PRD-19 ou autorização de nova release.

**Escopo realizado — 12/11/2026:** previsto executar Baileys persistente na AWS; realizado worker dedicado sem monólito/Telegram, Docker target, infraestrutura reproduzível e runbook de ativação/reversão, com validação local e consultas AWS somente de leitura. Corrigidas a parada/limpeza após perda de lease e duas dependências indevidas de bloqueio financeiro em confirmação/follow-up gratuitos, mantendo bloqueios pagos e sem novos grants. Motivo do recorte: a operação atual ativa Neon por ~180 CU-h/30 dias e não cabe nas 100 gratuitas; créditos AWS não cobrem Neon. Aumentar intervalo de polling não garante suspensão compatível com o lease. Critérios originais preservados; real load, release, orçamento recorrente, sessão correta, restore e prova sem computador do desenvolvedor seguem abertos. Um teste hospedado com duração limitada precisa de aprovação própria e não equivale a aceitar 24/7. Evidência: [runbook AWS](../../aws-worker.md), testes `free-worker`/`free-runtime`, template `infra/aws/free-worker.json` e WORKLOG, “Prepare PRD-20 M3 dedicated AWS worker and release candidate”. Nenhuma caixa de M3 ou aceite histórico alterado.

**Mudança de escopo autorizada — 12/11/2026:** após avaliar o custo 24/7, o usuário determinou “então vamos fazer para ser entre 9h e 21h”. Previsto antes: runtime contínuo sem janela definida e orçamento incompatível com Neon Free. Atual: operação diária, inclusive fins de semana, das **09:00 às 21:00 em America/Sao_Paulo**; baseline 90/93 CU-h em 30/31 dias a 0,25 CU, acrescido de drenagem/suspensão e outras ativações. Implementado supervisor sem pool/socket à noite, encerramento com lease/lock liberados, nova aquisição às 09h, gate Fetch/domínio antes de SQL e inicialização preguiçosa da Function. Convites novos até 20h30; perguntas/follow-ups até 20h40, reservando aceite/resposta e margem sem alterar a janela de resposta de 15 minutos. Enfileiramento/claim repetem o gate; trabalho não enviado de janela anterior é cancelado, sem reenviar ou reiniciar prazo. Motivo: adequar o produto ao orçamento zero. Critérios de independência/canal/restore aplicam-se à janela escolhida; não há compromisso de resposta noturna. Requisições fora da janela recebem indisponibilidade explícita em inglês. O supervisor e EC2 permanecem ligados sem consultas PostgreSQL à noite, portanto o custo-base AWS permanece o mesmo. A escolha de horário está aprovada; verificação/aceite da entrega e M3 completo continuam separados e pendentes. Ainda verificar uso/cota restante reais, sessão e ambiente hospedados; sem publicação, mudança de plano ou recurso novo. Escopo anterior e aceites M1/M2 preservados. Evidência: [runbook](../../aws-worker.md), testes de horário/API/worker e WORKLOG, “Implement daily 09:00–21:00 interaction operating window”.

**Continuidade da implantação — 12/11/2026:** o usuário solicitou prosseguir com M3 após a preparação e escolha do horário. Preflight autenticado confirmou AWS Free/ACTIVE, US$100, rede e AMI atual Ohio, ainda sem EC2/stack no inventário inicial. Template e snapshot do candidato agora distinguem commit-base de digest das mudanças locais; imagem revisada empacotada com hash. cfn-lint e oito verificações de segurança passaram. A credencial AWS expirou durante a tentativa de criar o change set; a criação não foi confirmada e nenhuma execução/provisionamento foi efetuada. Renovação do login aguarda confirmação específica exigida pela skill de autenticação; depois é obrigatório descrever o estado antes de repetir a criação. Seleção da sessão também aguarda resposta, com lock residual verificado apenas por metadados e sem alteração/transferência. Neon recusou a API de faturamento no Free (403; requer Launch); contadores de CPU/atividade não serão tratados como cota faturável restante. Sem upgrade, recurso adicional, consulta real, aceite ou marcação de M3. Evidência: [runbook](../../aws-worker.md) e WORKLOG, “Advance M3 hosted preflight and package the reviewed release”.

**Implantação privada e limite encontrado — 12/11/2026:** após as respostas explícitas “Sim, renovar o login” e “Usar a sessão de desenvolvimento existente”, login concluído e estado anterior reconciliado sem stack/change set. Criado, validado e executado uma vez o change set revisado; stack `askhuman-m3-worker` em CREATE_COMPLETE. Imagem/configuração instaladas por transferência privada cifrada, com conta original preservada e preflight real da role/banco aprovados. WhatsApp recusou a sessão existente como revogada: readiness 503 antes da parada; serviço agora parado/desabilitado, sem pool/lease/lock residual. Previsto restaurar canal utilizável; realizado armazenamento e inicialização, sem canal saudável. Renovação por QR da mesma conta e decisão de retenção dos recursos aguardam usuário. Restore de snapshot cifrado em volume separado somente de leitura comparou 826 arquivos, conteúdo e permissões iguais; volume/snapshot de teste e bucket/credencial/chave temporários removidos. A medição de 68,93 MiB refere-se a sessão revogada ociosa, não capacidade pareada. Nenhum envio, Function pública, mudança de plano ou aceite. Critérios reais de canal/M10, capacidade, restore funcional e cota Neon seguem pendentes. Evidência: [runbook](../../aws-worker.md), recibos privados em `output/m3-hosted` e WORKLOG, “Deploy M3 private AWS worker and verify storage recovery”. Esta entrega sucede os recortes históricos de preparação acima; não altera os aceites anteriores.

**Renovação e descarte autorizados — 13/11/2026:** usuário respondeu “Sim, renovar o pareamento da mesma conta” e “Remover após a validação”. Criada pasta privada nova fora do repositório, copiando somente o pin original; QR escaneado pelo usuário, estado connected sem erro, um reconnect observado e teste not_sent. Pin permaneceu byte a byte igual e credenciais pareadas salvas. Painel encerrado, sem listener/processo/lock residual; origem revogada preservada. Previsto renovar e transferir sob proprietário único; realizado pareamento local, com transferência/validação AWS ainda não executadas. MCP AWS indisponível e CLI confirmou sessão expirada; login previamente autorizado iniciado, aguardando navegador. EC2 e volume devem ser removidos ao encerrar a validação; autorização registrada, sem afirmar exclusão antes de observá-la. Critérios M3 e aceites permanecem abertos. Evidência: WORKLOG, “Renew M3 same-account pairing and record teardown choice”, e recibo privado `output/m3-hosted/pairing-renewal-receipt.json`.

**Validação hospedada e descarte — 13/11/2026:** login concluído após resposta “feito”; MCP AWS voltou a funcionar. EC2 encontrada parada desde 12/11 às 22:42, iniciada para ensaio limitado, com serviço ainda desabilitado e parada de segurança em 45 minutos. Supervisor iniciado antes das 09h: readiness 503, zero TCP externo/lock e zero conexões/leases worker na Neon. Sem antecipar relógio/janela, abertura real às 09:00:04 retornou 200; restart também 200, pin idêntico e lease único. Primeiro probe de restart correu antes da criação do container e falhou; observação posterior verificou o mesmo restart concluído, sem repeti-lo cegamente. Amostras ociosas 61,25/80,32 MiB; nenhuma consulta/envio/escrow. Após parar, recuperar sessão cifrada localmente e desmontar volume por serial verificado, stack removida; volume Retain excluído separadamente após confirmar ownership e ausência de attachments. Estado final verificado: EC2 terminada e volumes/SG/role/profile/snapshots/chaves ausentes. Objetos/buckets e credenciais temporários removidos/revogados; fontes e banco Neon preservados. Previsto canal persistente; realizado ensaio privado bem-sucedido e descarte solicitado. Isso preserva código/evidência, mas não fornece serviço em operação nem verifica M10/carga/uso recorrente. Critérios originais e aceites preservados. Evidência: WORKLOG, “Validate M3 scheduled AWS session and remove test infrastructure”, e recibos privados em `output/m3-hosted`.

**Replanejamento e aceite — 15/11/2026:** previsto originalmente fechar em M3 tanto a implementação/ensaio quanto fluxo M10 real, capacidade/cota e recuperação de prazos/eventos externos. Realizado: worker/supervisor/infra reproduzíveis, segurança privada, sessão renovada, abertura 09h, restart/lease/backup e descarte verificados. Por pedido explícito do usuário após conhecer as lacunas, M3 fecha nesse recorte e as obrigações originais não verificadas passam a M5: M3.4 → M5.6; dimensão mínima/carga/uso/cota de M3.1 → M5.7; saldo de M3.5 e dos dois primeiros critérios originais (destinatário, deadlines, recuperação coordenada e eventos sem computador do desenvolvedor) → M5.8. Motivo: aceitar o entregue e concentrar a dívida no milestone integrado. Não se presume implementação/verificação da dívida, nem autorização para participantes, modelos ou nova hospedagem. M5 não pode ser aprovado sem sua quitação e aceite próprio; gates da mãe permanecem. Escopo original e evidências históricas acima preservados. WORKLOG, “Accept M3 delivered scope and carry remaining obligations into M5”.

### M4 — MCP público e autorização por proprietário na Neon

**Revisão de escopo M4 — MCP na Vercel, 18/11/2026.** D-20-6 previa bearer individual na Neon Function. A branch do [PRD-21](PRD-Contas-Conexao-MCP-Portais.md) liga o MCP à Vercel, com OAuth além das chaves individuais e o PostgreSQL de interação na Neon. Motivo: permitir autoatendimento em clientes externos com descoberta OAuth e separar consultas da disponibilidade de login e conexão. Impacto: M4.2–M4.5 preservam suas evidências na Neon. O ingresso Vercel foi publicado com autorização em 18/11 e passou as verificações de rotas, metadados e chave individual no domínio oficial. O endpoint Neon segue em operação durante a validação. O worker existente recebeu a imagem do PRD-21, com sessão preservada, prontidão 200 e lease único. OAuth público nos clientes, cota e jornada de um participante seguem pendentes. Evidência em [WORKLOG](../../../WORKLOG.md), “E21: authorized portal release and WhatsApp worker update”.

**Publicação da fonte — 15/11/2026:** ingresso/política/testes/runbooks e fontes M2/M3 anteriores enviados na branch em `4aa34a6ab62b4ada03c6b8d2e4eeec6966fe64a0` e SHA remoto verificado. Sem alteração de requisitos, nova execução hospedada, reativação AWS ou aceite; itens continuam no estado técnico/operacional descrito abaixo. WORKLOG, “Publish pending free-runtime changes to the existing Git branch”.

**Continuação autorizada — 15/11/2026:** o usuário pediu “prossiga para que seja disponível externamente”. Previsto publicar API e worker compatíveis; realizado até aqui deploy 2 da API gratuita, 33 checks hospedados e pacote imutável do worker. Plano Neon Free verificado e diff somente da Function existente; sem migração adicional, mudança de main/landing ou pagamentos. A sessão administrativa AWS expirou; skill de autenticação requer confirmação específica antes de aws login, solicitada e depois concedida explicitamente; a ativação/validação e o descarte estão registrados em M3 e no status atual. A senha do migrador apareceu por erro de parsing do script e foi imediatamente rotacionada na branch; nova autenticação aprovada e senha antiga recusada, sem alteração de API/worker/usuário. Impacto: conexão/criação/leitura já disponíveis externamente, porém envio/recepção WhatsApp e jornada dependem da ativação AWS e participantes. Nenhum aceite ou checkbox alterado. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Revisão de escopo — 15/11/2026:** previsto ingresso com as dependências amplas de admissão/revisão/validade da mãe. Por correção explícita do usuário, realizado na fonte local o perfil de conexão gratuita sem essas camadas adicionais: catálogo de especialistas WhatsApp gratuitos e consentidos, investigações/convites/perguntas/respostas/follow-up/histórico/encerramento, política explícita sem revisão e ferramentas financeiras retiradas da descoberta. API e worker compartilham a política, sem modelos ou pareceres fictícios; isolamento/consentimento/YES/prazos preservados. Evidência nova: 85 testes em 11 suítes; fluxo sintético completo e 0 registros financeiros. A release 1 e os 35/103 checks abaixo são o baseline histórico anterior, não prova hospedada desta revisão. Impacto: publicar/verificar a nova composição e quitar M5 continuam pendentes; aceite anterior não ampliado, nenhuma caixa marcada. WORKLOG, “Align the first free connection launch with the user's intended scope”.


**Objetivo:** entregar ingresso externo individual e isolado. **Dependências:** M2; M3 para fluxo conectado ao canal; definição do primeiro cliente e mecanismo de acesso.

**Submilestones**

- [ ] **M4.1** — Validar e fixar um contrato de acesso individual, com identidade estável, emissão/entrega, persistência, rotação, revogação e perda. *Implementado/verificado localmente e na Neon: bearer individual de 256 bits, digest SHA-256, validade de 30 dias, proprietário/capability interno estável separado; emissão/rotação transacionais por operador restrito, entrega privada/ACL Windows e revogação a cada requisição. Perda operacional exige prova independente; sem reivindicação por ID. Credencial do usuário emitida e verificada no endpoint, com segredo somente no arquivo privado. [Contrato](../../public-access.md); aceite pendente.*
- [ ] **M4.2** — Disponibilizar HTTPS e verificar inicialização, descoberta e ferramenta permitida no cliente externo documentado. *Publicado em interaction-dev, deployment 1: `https://br-spring-shape-bdymwa4p-askhuman.compute.c-8.us-east-2.aws.neon.tech/mcp`. SDK e Codex CLI 0.160.0 reais verificaram initialize/discovery/get_service_status no URL hospedado, sem modelo ou bypass TLS. Policy separada da landing; main preservada. API/migrador/operador/worker segregados, inclusive variáveis DATABASE_URL injetadas. Aceite pendente.*
- [ ] **M4.3** — Autorizar todos os recursos/efeitos por proprietário; proteger HTTP equivalente e excluir legados sem vínculo verificável. *Fronteira pública cobre investigações/convites/consultas/leitura/consumo/histórico/feedback/follow-up/stop, mantendo os checks aninhados do domínio. Matriz hospedada recusou todos os efeitos cruzados; a resposta fixture continuou não consumida e a consulta aberta. REST/interno não montado, legados e finanças recusados. Gate de validade também bloqueia leituras do proprietário, histórico e relatório enquanto indisponível. Sem envio/finança; aceite pendente.*
- [ ] **M4.4** — Aplicar exposição mínima, origem/métodos/body, limites de abuso e erros sanitizados com parâmetros documentados. *POST /mcp HTTPS, sem query, JSON 16 KiB/5 s, origens exatas, erros fixos; recusas de origem/método/body/rotas internas verificadas na Neon. Limites SQL por minuto: global 600, credencial 30, proprietário 60, Origin 120 quando presente; concorrência/reinício/buckets locais e 30 sucessos/cinco 429 em 35 requisições hospedadas com paralelismo limitado. Sem IP confiável no Fetch ou confiança em X-Forwarded-For; sem CORS/browser. [Parâmetros](../../public-access.md). Log unfiltered: 196 INFO, sem truncamento ou severidade de erro; aceite pendente.*
- [ ] **M4.5** — Verificar dois usuários, acesso ausente/inválido/revogado, reconexão, rotação e tentativa de acesso cruzado em todas as superfícies. *35 testes locais/seis suítes e 103 checks hospedados passaram: duas identidades, SDK/Codex, ausente/inválido/expirado/desabilitado/revogado, rotação com owner estável, reconexão, todas as superfícies cruzadas e resposta não consumida. Fixture de conteúdo/recursos no banco, sem gates sintéticos na Function: admissão e validade ausentes recusaram operações do proprietário. Limpeza escopada restaurou tabelas vazias antes da emissão da credencial do usuário. Aceite pendente.*

**Critérios de aprovação**

- [ ] Cliente externo opera a ferramenta permitida sob identidade própria; segredo administrativo AWS não é entregue ao usuário.
- [ ] Outro proprietário não lê/consome respostas, altera histórico/feedback ou envia/encerra consultas alheias.
- [ ] Rotas internas, ausência de autorização e excesso de limites são recusados sem divulgar dados privados.

**Artefatos/evidências:** [contrato/rotas/tools/conexão](../../public-access.md), [policy Neon](../../../infra/neon-interaction/neon.ts), [ingresso](../../../src/runtime/public-function.ts), migração 030 e [testes](../../../test/public-access.integration.test.ts). Local: 35 testes/seis suítes, incluindo 15 casos M4 integração e seis unitários, TypeScript/lint/build. Hospedado: deployment 1 e 103 checks, sem gates permissivos no entrypoint, fixtures de banco sintéticas e sem atividade externa/financeira. Recibos privados em output/m4-public-20261115; WORKLOG, “Publish and verify PRD-20 M4 on Neon development”.

- [ ] **M4 aprovado** — critérios verificados e aceite explícito do usuário.

**Status/aceite:** API gratuita atual publicada/verificada em interaction-dev, deployment 2; 33 checks novos e chave pessoal válida. Worker atual também conectado/verificado, depois encerrado e removido conforme escolha explícita do usuário. Não há atendimento WhatsApp ativo após o descarte. Aceite M4, canal/jornada real recorrente e dívidas M5.6–M5.8 continuam pendentes; nenhuma caixa marcada.

**Escopo previsto versus realizado — 15/11/2026:** previsto ingresso HTTPS com identidade e prova externa. A primeira entrega preparou/validou localmente; após “prossiga”, realizado deploy de verificação em interaction-dev, migração/grants/operador, cliente externo, matriz de duas identidades e emissão privada para o usuário. O preflight constatou conexões automáticas da Neon: realizado override das duas variáveis DATABASE_URL pela role API, com guarda de startup/teste, para manter o menor privilégio previsto. Motivo: continuar a release de desenvolvimento e cumprir o contrato sem instalar credencial de migrador. Impacto: M4.2 e repetição externa M4.5 entregues/verificadas, com aceite ainda aberto; main/landing/AWS e aceites históricos preservados. Nenhum gate da mãe foi declarado implementado; o status sem efeito prova conectividade sem consulta. Cota Free sem métrica Scale permanece dívida M5.7; logs consultados sem filtro após o backend recusar minimum_severity. Evidência: WORKLOG, “Publish and verify PRD-20 M4 on Neon development”.

### M5 — Verificação integrada, operação e retorno à mãe

**Evidência parcial — 15/11/2026:** deployment 2 elimina as dependências posteriores de revisão/avaliação do primeiro fluxo e verifica 33 checks HTTP/SDK sobre a Neon. Não há worker ativo ou participante registrado; esta evidência não quita M5.1/M5.6–M5.8. A ativação foi verificada e depois encerrada por escolha do usuário; não houve consulta com participantes ou novo aceite. WORKLOG, “Publish and validate the free external runtime; remove AWS after user choice”.

**Objetivo:** comprovar o recorte entregue e reconciliar o lançamento sem extrapolar aceite. **Dependências:** M1–M4 deste PRD e cadastro/consentimento/disponibilidade de M3 da mãe. Revisão contextual, avaliação automática e credenciamento formal adicional posteriores não são pré-requisitos do primeiro lançamento.

**Submilestones**

- [ ] **M5.1** — Verificar Neon → PostgreSQL → worker AWS → canal e retorno em ambiente identificado, sem terminal/túnel pessoal.
- [ ] **M5.2** — Exercitar concorrência, reconexão, restart e falhas, preservando atribuição, prazos e isolamento.
- [ ] **M5.3** — Comprovar bloqueio por autorização/consentimento/canal ausentes, conta/política divergentes, resposta sem confirmação, prazo encerrado e tentativa financeira; informar que o perfil inicial não revisa nem avalia conteúdo.
- [ ] **M5.4** — Entregar conexão do cliente, runbooks, backup/restore, custos/cotas, alertas e plano antes do fim dos créditos.
- [ ] **M5.5** — Atualizar PRD-19/registro/WORKLOG por critério observado, distinguindo testes sintéticos, canal real, publicação e aceite.
- [ ] **M5.6 — Dívida de M3.4:** verificar M10 real com canal/destinatário corretos, confirmação, lembretes, recusa/encerramento e expiração. Exigir participantes autorizados e os controles de cadastro/consentimento/canal, acesso, sessão e política explícita da seção 5.6; testes sintéticos/readiness não quitam esta dívida.
- [ ] **M5.7 — Dívida de M3.1:** medir capacidade/dimensão mínima sob carga e histórico/sync reais, consumo/cota restante Neon e orçamento recorrente da janela 09h–21h. Incluir drenagem/suspensão/outras ativações e limites AWS/créditos, sem upgrade silencioso. Amostras pareadas ociosas e estimativas não quitam esta dívida; articular com custos/alertas/plano de saída de M5.4.
- [ ] **M5.8 — Dívida de M3.5 e critérios originais:** provar eventos com computador do desenvolvedor desconectado e recuperar banco/sessão de forma coordenada, preservando destinatário/atribuição/deadlines em concorrência, lease perdido, lock residual e entrega incerta, sem segundo owner, reset de prazo ou reenvio cego. Preservar a distinção entre restart de sessão já verificado, testes locais históricos e cenários reais ainda não executados.

**Evidência complementar de M5.8 (20/11/2026):** o incidente do `LINK` fora da janela motivou recuperação local de vinculação, com fila privada limitada e retomada do proprietário após falha de persistência ou perda de lease. Os testes locais verificam os fluxos simulados. A janela de operação e os critérios reais de recuperação coordenada e M10 permanecem. Ver [WORKLOG](../../../WORKLOG.md#2026-11-20--recover-whatsapp-link-messages-after-database-outages).

**Publicação complementar de M5.8 (20/11/2026):** a imagem autorizada reconectou a sessão existente e manteve um único lease no banco hospedado. A fila privada foi inicializada. O ensaio coordenado com indisponibilidade real, destinatário, atribuição e prazos permanece pendente. Ver [WORKLOG](../../../WORKLOG.md#2026-11-20--publish-whatsapp-link-recovery-on-the-existing-worker).

**Critérios de aprovação**

- [ ] Evidências identificam fonte, ambiente, execução e limites; não confundem HTTP 200 ou login AWS com integração concluída.
- [ ] Nenhum envio, resposta ou consulta contorna os controles obrigatórios do recorte inicial; componentes posteriores não são apresentados como implementados.
- [ ] Custos e operação cabem no plano autorizado; falta de crédito não provoca migração/upgrade silencioso.
- [ ] Dívidas M5.6–M5.8 originadas em M3 quitadas com evidência própria e aceite explícito; encerramento de M3 não é prova de execução dessas obrigações.

**Artefatos/evidências:** matriz final de cenários, recibos reais/sintéticos separados, runbooks e reconciliação dos dez submilestones de M1/M2 da mãe.

- [ ] **M5 aprovado** — critérios verificados e aceite explícito do usuário para o alcance entregue.

**Status/aceite:** pendentes. Além do escopo integrado original, M5 recebe em 15/11 a dívida explícita M5.6–M5.8, por escolha do usuário. Reativar o ambiente removido exige autorização/budget próprios; não se infere operação contínua. Nenhuma dívida quitada ou caixa de M5 marcada nesta tarefa. Seu aceite e o de M1/M2 da mãe/lançamento continuam separados do aceite limitado de M3.

### Resumo e sequência

| Milestone | Depende de | Saída |
| --- | --- | --- |
| M1 | Acesso humano ao projeto | Codex autenticado e Toolkit verificado |
| M2 | Contratos/ambiente isolado | Neon e domínio separados do daemon |
| M3 | M1/M2, orçamento e release | Implementação/ensaio privado do worker aceitos; saldo original em M5.6–M5.8 |
| M4 | M2; M3 para canal | MCP público com identidade/isolamento |
| M5 | Entregas anteriores e gates aplicáveis | Evidência integrada e retorno ao PRD-19 |

## 8. Definição de concluído

- [ ] Todos os critérios entregues, verificados e explicitamente aceitos no alcance correspondente.
- [ ] Neon hospeda capacidades compatíveis; cada recurso AWS tem justificativa e região corretas.
- [ ] Baileys, dados, sessão e deadlines persistem com destinatário correto e proprietário único.
- [ ] MCP/HTTP expostos respeitam identidade, revogação, origem e limites em todos os recursos.
- [ ] Cadastro/consentimento/canal, autorização, convite/aceite, rascunho/YES, atribuição e prazos são efetivos; política sem revisão/avaliação explícita e finanças desativadas.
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
| D-20-6 | Codex/Streamable HTTP e bearer individual opaco de 256 bits, expiração 30 dias, proprietário estável e emissão/rotação/revogação operacionais. | Implementado, publicado e verificado em interaction-dev; aceite pendente. Sem OAuth paralelo ou chave compartilhada. |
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
