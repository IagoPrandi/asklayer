# Historical Cloud API specification — superseded on 2026-10-21

The user selected Baileys on 2026-10-21. This document preserves the previous specification, evidence and user-confirmed checkboxes; it is not the current transport plan. See the [current WhatsApp PRD](PRDs/PRD-MVP-Integracao-WhatsApp.md). Existing Meta account findings remain historical facts, not prerequisites for the Baileys development connection.

# PRD — MVP: Integração do WhatsApp como canal do especialista

> Este documento amplia o canal do especialista definido em [PRD-MVP-Hackathon-Telegram.md](PRDs/PRD-MVP-Hackathon-Telegram.md) e segue a estrutura de [PRD-MVP-Pagamentos-Solana.md](PRDs/PRD-MVP-Pagamentos-Solana.md): objetivo, decisões, escopo, arquitetura, dados, protocolo, contratos, milestones, riscos, ameaças, sucesso e próximos passos. Preserva os contratos de identidade, privacidade, interação e pagamento dos PRDs vigentes. Com WhatsApp desabilitado, o comportamento do Telegram permanece como especificado; as migrações aditivas necessárias à base atual continuam obrigatórias.

**Produto:** AskHuman

**Data:** 2026-10-21

**Status:** M0 em andamento: ativos de teste identificados, perfil básico preenchido e callback HTTPS/inscrição de mensagens salvos na Meta após confirmação do usuário. Receptor isolado validado com 32 testes e evento real assinado `failed` correlacionado ao novo envio. Recepção comprovada; entrega ao destinatário falhou. Há evidência anterior de restrição de país 130497; elegibilidade e demais requisitos operacionais pendentes. App em desenvolvimento; M1/M2 em andamento. Jornada WhatsApp ainda indisponível. Nenhum milestone aprovado.

**Prioridade:** P0 para identidade, consentimento, privacidade e correlação; P1 para piloto gratuito; P2 para rodadas pagas.

## 1. Objetivo do MVP

Provar que um agente de IA consegue consultar um especialista humano pelo **WhatsApp Business Platform, usando a Cloud API oficial da Meta**, com o mesmo controle de autoria, privacidade e continuidade já exigido no Telegram.

Hoje, participar do AskHuman exige Telegram. O MVP deve permitir que o especialista se cadastre ou vincule sua conta pelo WhatsApp, receba um convite quando necessário, aceite, responda à pergunta usando Reply e continue a consulta sem perder a referência da pergunta original.

O agente e o comprador continuam usando HTTP/MCP. O primeiro recorte demonstra a consulta gratuita completa; a expansão paga integra o contrato Solana existente em um milestone separado. Infraestrutura sintética não comprova elegibilidade na Meta, entrega real ou disponibilidade do piloto.

## 2. Decisão de arquitetura: Cloud API oficial, domínio compartilhado e escopo mínimo

### O que o WhatsApp precisa provar

| # | Prova | Como é demonstrada | Evidência |
|---|---|---|---|
| 1 | **Participação sem Telegram:** um especialista pode usar somente WhatsApp. | Cadastro mínimo e identidade de canal verificada, sem Telegram ID fictício. | Cadastro/revisão/consentimento e entrada no catálogo; M1/M3. |
| 2 | **Pergunta e autoria exatas:** cada Reply responde à mensagem correta. | Mapeamento de canal, conta empresarial, remetente, ID externo e pergunta de domínio. | Pergunta inicial, follow-up, resposta atrasada e remetente incorreto; M4. |
| 3 | **Convite sem exposição antecipada:** janela fechada não libera conteúdo da consulta. | Template aprovado genérico, aceite autenticado e gates revalidados antes da pergunta. | Janela aberta/fechada, expiração, cancelamento e conteúdo alterado; M3/M4. |
| 4 | **Falha observável sem duplicação:** perda de confirmação não dispara reenvio cego. | Inbox/outbox persistentes, claim e reconciliação por evidência. | Replay, reinício, timeout e eventos fora de ordem; M2/M4. |
| 5 | **Compatibilidade com o produto:** outro canal não redefine identidade, privacidade ou finanças. | Serviços de domínio compartilhados e destino fixado na consulta. | Regressão Telegram e bloqueios de privacidade; M1–M4. Na fase paga, depósito/retenção/liquidação/reembolso; M6. |
| 6 | **Operação verificável:** o piloto usa ativos, regras e custos conhecidos. | Evidência da conta/Meta, consentimentos, limites, retenção e suporte. | Inventário M0 e demonstração controlada M5, separando fixtures de entrega real. |

**O que este MVP não prova:** qualidade ou veracidade das respostas, identidade profissional verificada, demanda, disponibilidade de produção, aprovação automática da Meta, custo zero ou segurança financeira em mainnet. Consentimento não resolve sozinho restrições de uso da plataforma.

### Decisões de projeto

- **D1 — Cloud API direta.** Uma WABA e um número empresarial próprios no primeiro recorte. WhatsApp Web, QR de sessão e bibliotecas não oficiais ficam fora do escopo; nenhum BSP é obrigatório por decisão arquitetural.
- **D2 — Um domínio, dois adaptadores.** O backend continua como fonte de verdade de consultas, perguntas, respostas, consentimentos, preferências e finanças; o canal transporta mensagens e evidências. IDs externos são strings opacas com namespace.
- **D3 — Identidade de transporte privada.** Conta WhatsApp e Telegram são vinculadas por prova autenticada dos dois lados, preservando o mesmo especialista. Nome, telefone declarado ou conhecimento do alias não comprovam posse.
- **D4 — Canal fixado por consulta.** Preferência afeta consultas futuras. Falha de WhatsApp não troca canal ou especialista; a exclusão de consultas abertas vale entre todos os canais.
- **D5 — Janela e convite explícitos.** Fora da janela permitida, somente template aprovado genérico. Aceite correlacionado precede a criação da nova pergunta/rodada; entrega ou leitura não equivalem a aceite.
- **D6 — Reply como atribuição.** Somente Reply a uma pergunta mapeada pode originar resposta. Texto solto não é atribuído à última consulta; resposta atrasada preserva a origem e as regras financeiras vigentes.
- **D7 — Privacidade antes do compartilhamento e do compromisso.** Exigir inspeção contextual válida do envelope exato, inclusive no worker. Alteração de conteúdo, destino, canal ou aviso exige aprovação correspondente; nenhuma falha libera conteúdo.
- **D8 — Aceitação, entrega e consumo separados.** Aceite HTTP, status `sent`/`delivered`/`read`, resposta liberada e consumo pelo agente são fatos distintos. Resultado incerto exige reconciliação, sem nova chave para contorná-lo.
- **D9 — Gratuito primeiro; pago em M6.** Piloto isolado exige escolha autenticada de não cobrar; não altera `PAYMENTS_ENABLED` da instalação existente. Fase paga mantém cotação, autorização, cofre, retenção e liquidação do produto.
- **D10 — Configuração explícita.** WhatsApp desabilitado preserva o Telegram. Habilitado sem configuração obrigatória falha no startup; sem capacidade de consulta pronta, retorna indisponibilidade explícita.
- **D11 — M0 antes de piloto real.** Elegibilidade, versão, ativos, templates, mercados e custos precisam de evidência. Desenvolvimento sintético pode avançar com M0 aberto; não equivale a concluir M0 ou liberar participantes reais.
- **D12 — MCP da Meta como apoio administrativo.** Setup e diagnóstico podem usar WhatsApp Business Tools MCP; runtime continua Cloud API + webhook, independente da sessão OAuth do operador.

### Simplificações em relação a `PROJETO.md`

| Tema | Produto previsto | Este MVP |
|---|---|---|
| Participação | Rede de especialistas qualificados e verificados | Cadastro declarado ou vínculo de conta existente; sem selo de verificação |
| Canal | Infraestrutura de consulta humana para agentes | WhatsApp adicional para especialistas; comprador permanece HTTP/MCP |
| Interação | Conteúdo e licenças com formatos evolutivos | Chat individual, texto e botões de convite; Reply por pergunta |
| Seleção | Router, matching e múltiplos participantes | Seleção pelos contratos existentes; sem ativar matching automático ou fundo compartilhado |
| Validação e conhecimento | Answer Validation Gate, reputação e Knowledge Objects | Mantém os gates vigentes; não ativa o pipeline futuro de avaliação/reutilização |
| Pagamento | Remuneração verificável na Solana | Primeiro recorte gratuito; integração paga separada em M6 |
| Interface | Experiência completa do especialista | Comandos no chat; sem pressupor painel portátil ou autenticação Telegram no navegador WhatsApp |

### Precedência e contratos preservados

Este PRD altera somente a dependência do canal Telegram: identidade de transporte, envio, recebimento, cadastro, comandos e avisos passam a admitir WhatsApp. Preserva:

- ID do especialista, alias, projeção pública e autorização de nome/contato;
- cotação por rodada, autorização financeira, orçamento, escrow, liquidação e reembolso;
- atribuição à pergunta exata e tratamento de respostas atrasadas;
- inspeção contextual antes do compartilhamento e de novos compromissos financeiros;
- dossiê, histórico recuperável e feedback privado por padrão;
- distinção entre resposta recebida, financeiramente liberada e consumida pelo agente.

As referências de produto são [PROJETO.md](../PROJETO.md), [MVP Telegram](PRDs/PRD-MVP-Hackathon-Telegram.md), [pagamentos Solana](PRDs/PRD-MVP-Pagamentos-Solana.md), [privacidade e cobrança](PRDs/PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md) e [interação especialista–agente](PRDs/PRD-Melhoria-Interacao-Especialista-Agente.md). Milestones desses documentos permanecem intactos. O [Mini App](PRDs/PRD-MVP-Mini-app-Telegram.md) não é pressuposto como painel portátil. A base técnica em andamento está descrita em [WhatsApp channel foundation](../docs/whatsapp-channels.md).

## 3. Escopo funcional

### Público

- Especialista novo que quer participar pelo WhatsApp.
- Especialista existente que quer vincular WhatsApp à mesma conta.
- Operador que precisa diagnosticar cadastro, convites, entrega e respostas sem acessar conteúdo desnecessário.
- Agente que consulta o mesmo catálogo e recebe respostas sem conhecer números ou IDs de transporte.

### Dentro do escopo

1. Uma WABA e um número empresarial do AskHuman no primeiro recorte.
2. Conversas individuais, mensagens de texto e respostas a botões de convite.
3. Cadastro mínimo no chat, revisão e confirmação do especialista.
4. Vinculação autenticada de uma conta existente, sem associação por telefone declarado.
5. Consentimento para receber convites, recusa e interrupção desses envios.
6. Template de convite sem conteúdo da consulta quando a janela estiver fechada.
7. Pergunta inicial, Reply, follow-up, interrupção e avisos privados.
8. Preferências e perfil profissional usando os serviços de domínio existentes.
9. Webhook autenticado, deduplicação persistente, processamento assíncrono e estados observáveis.
10. Migração compatível com Telegram e regressão dos contratos HTTP/MCP.

### Fora do escopo

Conversas do comprador pelo WhatsApp; grupos; áudios/transcrição; imagens, arquivos e OCR; chamadas de voz/vídeo; WhatsApp Flows; campanhas; catálogo ou pagamento nativo no WhatsApp; chatbot de propósito geral; onboarding de WABAs de terceiros/Embedded Signup; migração ou coexistência com WhatsApp Business App; substituição do Telegram; painel web completo; autenticação por link que carregue credenciais de Telegram.

Integrações por WhatsApp Web, QR de sessão, Baileys, whatsapp-web.js ou WAHA não fazem parte desta especificação oficial.

### Fases propostas

- **Piloto gratuito:** somente especialistas com cobrança efetiva desligada por escolha autenticada, em ambiente isolado. Não alterar `PAYMENTS_ENABLED` da instalação existente para viabilizar o piloto. Rodadas sem pagamento continuam submetidas à inspeção de privacidade.
- **Expansão paga:** depois de validar o convite, o relógio de resposta, as tentativas e o comportamento de falha contra o contrato financeiro existente. Depende também do enquadramento da Meta. Não há transferência real autorizada por este documento.

## 4. Arquitetura

```text
Agente / MCP / API
        |
Serviços de consulta, privacidade, preferências e finanças
        |
Identidade de canal + convites + outbox + mapeamento de mensagens
        |                                  |
Adaptador Telegram                 Adaptador WhatsApp Cloud API
                                           |
                                Especialista humano (Reply)
                                           |
                             Webhook assinado -> inbox durável
                                           |
                             Worker -> resposta de domínio
```

O contrato legado `ExpertMessenger` em `src/telegram/client.ts` recebe `telegramUserId` e retorna `number`. A base iniciada em M1/M2 já adiciona `ChannelTransport` com IDs em string e resultado de aceitação, mantendo métodos numéricos de compatibilidade Telegram. A extração dos consumidores de domínio ainda precisa ser concluída; o legado não deve receber IDs `wamid...` convertidos para número.

| Superfície | Contrato a concluir/verificar |
| --- | --- |
| `src/app.ts` e configuração | Injetar os adaptadores habilitados e serviços de canal; registrar a rota WhatsApp sem tornar API/MCP públicos. |
| `src/telegram/client.ts` | Preservar implementação Telegram atrás da nova interface; IDs externos tratados como strings opacas. |
| `src/services/call-service.ts` | Resolver identidade/canal fixado e atribuição genérica; remover dependência do Telegram para operações comuns. |
| `src/telegram/registration.ts`, preferências e perfil | Extrair contexto autenticado genérico; manter parser e autenticação de cada provedor separados. |
| Avisos, feedback e janela de identidade | Destino por identidade de canal, consentimento, janela e política de entrega; sem envio direto que burle a outbox. |
| `src/payments/*` | Adaptar despacho sem redefinir preço, destinatário financeiro, liquidação ou reembolso. Cobertura obrigatória antes da fase paga. |
| Schema e testes | Migrações aditivas, backfill Telegram verificável, referências externas com namespace e fixtures de ambos os canais. |
| Launcher/túnel local | `npm run whatsapp:receive-test` expõe somente GET/POST do webhook em banco de teste local explícito, sem worker ou consultas. O launcher Telegram permanece separado. |

Chamada externa proposta: `POST https://graph.facebook.com/{version}/{phone_number_id}/messages`, documentada na [referência oficial de envio](https://www.postman.com/meta/whatsapp-business-platform/request/8gvd47s/send-text-message). A versão fica explicitamente configurada e testada; não escolher `latest` em runtime. Não instalar o antigo SDK arquivado para viabilizar a integração.

### Ciclo de uma consulta pelo WhatsApp

```text
ask_expert / send_followup
  → resolver especialista, identidade/canal e capacidade operacional
  → preparar envelope e obter inspeção contextual válida
  → janela aberta: continuar pelos gates da consulta
  → janela fechada: persistir convite do proprietário + versão/digest
      → outbox envia somente template aprovado genérico
      → retornar awaiting_expert_acceptance + invitationId + expiresAt
      → aceite autenticado e correlacionado, antes de expirar/cancelar
  → revalidar dono, consentimento, disponibilidade, versão, prazo e autorização
  → criar consulta/pergunta de domínio com destino fixado
  → M6 apenas: cotar rodada, verificar depósito e revalidar janela antes do envio
  → outbox envia pergunta completa como mensagem própria para Reply
  → persistir ID externo e vínculo exato; acompanhar status separadamente
  → especialista usa Reply → webhook assinado → inbox durável → worker
  → resolver origem/remetente; aplicar gates e prazos de domínio
  → get_answer / histórico / relatório exibem somente conteúdo liberado
  → follow-up repete o ciclo no mesmo canal; fase paga usa nova rodada/cofre
```

Sem aceite, o convite expira sem pergunta de domínio ou escrow. Falha depois do aceite não equivale a consulta criada; o estado da operação informa o resultado. Na fase paga, falha depois do depósito segue o caminho financeiro de recuperação já existente.

### Parâmetros iniciais (configuráveis, a validar)

| Parâmetro | Valor inicial/contrato | Situação |
|---|---|---|
| Ativos | 1 WABA e 1 número empresarial | Confirmar os ativos reais em M0. |
| Janela de atendimento | 24 h após mensagem válida do especialista, conforme referência datada | Entrega/leitura não renovam; reconfirmar regras/payloads em M0. |
| Validade do convite | 15 min, limitada pelo prazo da investigação | Proposta; não é prazo de resposta da rodada. |
| Desafio de vínculo | 10 min, uso único e tentativas limitadas | Serviço interno iniciado; falta jornada autenticada completa. |
| Versão Graph | Explícita e suportada pela conta | Sem `latest` ou versão presumida a partir de fixture. |
| Acknowledgement do webhook | p95 inferior a 2 s em carga do piloto | Meta de engenharia; após persistência e sem esperar inspeção externa. |
| Conteúdo | Envelope completo dentro do limite da versão/tipo | Base sintética usa limite conservador de 4.096 unidades UTF-16; validar em M0. Sem truncamento/divisão. |
| Cópias de transporte | Eliminação após conclusão; máximo proposto de 30 dias até processamento/reconciliação | Retenção, tombstones e backups ainda exigem definição/implementação. |
| Gasto com mensagens | Teto operacional separado do orçamento do comprador | Valor e controle ainda pendentes; nenhuma tarifa presumida. |
| Rodadas pagas | Indisponíveis até M6 | Prazos, tentativas, cotação e liquidação seguem o contrato financeiro vigente. |

## 5. Modelo de dados mínimo

Modelo alvo e invariantes mínimos. A base M1/M2 já contém as migrações aditivas `020/021` para identidades, destinos fixados, mapeamentos e transporte; o quadro não declara todas as entidades/campos como implementados. Consentimento, convites e jornadas completas continuam pendentes, conforme a seção 8 e o guia técnico.

| Entidade | Campos e invariantes mínimos |
| --- | --- |
| `expert_channel_identities` | `id`, `expert_id`, `channel`, `business_account_id`, `business_phone_number_id`, `external_subject_id`, `subject_type`, `status`, verificação e datas. Destinos privados; chave única por provedor/escopo/sujeito. Não presumir que ID WhatsApp seja sempre telefone nem inferir ligação com Telegram. |
| `expert_channel_consents` | Identidade, finalidade, versão do texto, origem, `granted_at`, `revoked_at`, evidência mínima sem copiar conversa. Consentimento independente de perfil público, cobrança e tratamento do conteúdo. |
| `channel_link_challenges` | Hash, conta de origem, destino proposto, validade, tentativas, confirmação e consumo. Desafio nunca é credencial de consulta. |
| `whatsapp_service_windows` | Identidade/conta empresarial, última mensagem válida do especialista e expiração derivada. Timestamp validado; replay ou evento antigo não prolonga a janela. Status de entrega não renova a janela. |
| `expert_invitations` | Proprietário/requestId, identidade de destino, operação inicial/follow-up, consulta quando existente, digest/versão aprovada, template/idioma, expiração e estado. Payload só guarda conteúdo previamente aprovado, com acesso restrito. Aceitação e cancelamento transacionais. |
| `channel_message_mappings` | Canal, conta empresarial, destinatário, ID externo, `expert_id`, `call_id`, `source_message_id`, finalidade e tentativa. Apenas finalidade `question` pode originar resposta de domínio. |
| `channel_inbox_events` | Chave de deduplicação por evento/mensagem/status, contexto autenticado, recebimento, processamento e erro. Persistir somente dados mínimos necessários ao trabalho, sob acesso e retenção restritos. |
| `channel_outbox` | Operação idempotente, destino fixado, finalidade, envelope aprovado/digest, referência de inspeção, claim persistente, tentativa, ID externo e estados de aceitação/entrega. Cópias de conteúdo seguem a política da seção 10. |

Adicionar referência de canal/identidade às consultas e preferência de canal ao especialista. Manter IDs, estados e relações já existentes. A migração deve relaxar `experts.telegram_user_id NOT NULL` para permitir contas somente WhatsApp, preservando unicidade dos valores não nulos e exigindo identidade ativa verificada para roteamento. Nenhum ID Telegram sintético.

O backfill cria identidades Telegram a partir dos registros atuais e preserva o significado de `telegram_messages`. Não alterar tabelas históricas destrutivamente nem inferir correlação ausente. Só remover compatibilidade antiga em entrega posterior com evidência de migração completa.

Um especialista continua submetido à exclusão de concorrência existente **entre todos os canais**. Convites concorrentes e aceite fazem reserva/rechecagem atômica para que Telegram e WhatsApp não criem duas consultas abertas indevidamente.

IDs WhatsApp são strings opacas. A versão escolhida deve verificar suporte e formato de identificadores de usuário, inclusive eventuais business-scoped IDs. Formato não suportado gera indisponibilidade explícita; nunca reconstruir telefone ou identidade por heurística.

## 6. Protocolo WhatsApp e operação na Meta

### Entrada pública

- `GET /whatsapp/webhook`: validar `hub.mode=subscribe` e verify token; retornar somente o challenge válido. Token de verificação é separado do app secret.
- `POST /whatsapp/webhook`: capturar corpo bruto com limite de tamanho e verificar HMAC-SHA256 de `X-Hub-Signature-256` usando app secret, com comparação constante, antes do processamento do JSON. A [referência oficial](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/) fundamenta a distinção de autenticação.
- Validar objeto, WABA e `phone_number_id` configurados. Assinatura válida de outro ativo do mesmo app não autoriza este destino.
- Processar todos os itens de `entry/changes/messages/statuses`, sem assumir somente posição zero. Um evento de status não é mensagem do especialista.
- Retornar 2xx só depois de persistir o evento suportado duravelmente ou reconhecer duplicata. Falha transitória do banco retorna erro para retry do provedor. Evento autenticado incompatível vai para resultado explícito, com alerta e metadados mínimos; não é anunciado como processado com sucesso.
- O worker usa lock/claim persistente e deduplicação transacional. Falha de domínio após recebimento não perde o evento nem duplica resposta.
- Se um Reply chegar antes de o envio correspondente estar mapeado, manter o evento em reconciliação limitada por prazo. Só processar após evidência que comprove o vínculo; nunca inferir a pergunta pela última consulta. Expiração dessa reconciliação gera ocorrência operacional explícita.
- Meta de engenharia proposta: p95 do acknowledgement inferior a dois segundos em carga do piloto. Inspeção contextual e chamadas externas não bloqueiam esse acknowledgement.

### Estados distintos

Convite: `pending` → `sending` → `awaiting_acceptance` → `accepted` | `declined` | `expired` | `cancelled`; falhas de transporte registram `failed` ou `delivery_unknown`.

Saída: `pending` → `sending` → `accepted` | `failed` | `delivery_unknown`. `sent`, `delivered` e `read` são evidências assíncronas do provedor, armazenadas com timestamp; não são sinônimos de `accepted`. Estado da resposta de domínio e `delivered_to_agent` permanecem separados.

- HTTP 2xx com ID externo significa aceitação da API; não comprova leitura, disponibilidade humana ou trabalho concluído.
- Aceitação de convite e despacho têm estados separados. Se o convite for aceito, mas a nova inspeção, disponibilidade ou autorização falhar, a operação registra a falha específica e não apresenta `accepted` como consulta criada. Erros expostos ao especialista não revelam o conteúdo recusado.
- Duplicatas e eventos fora de ordem não fazem `read` regredir para `sent`; manter histórico de evidências e tratar falha posterior contraditória para reconciliação, sem sobrescrever fatos.
- Timeout após envio ou perda da confirmação deixa `delivery_unknown`. Não reenviar cegamente nem criar nova operação/requestId para contornar incerteza. Aplicar claim e reconciliação existentes, usando evidência autenticada quando disponível.
- Rejeição que comprove não aceitação pode ter retry limitado, com backoff, depois de revalidar janela, consentimento, prazo e orçamento de mensagens. A classificação precisa de evidência documentada; não tratar todo 5xx como certeza de não envio.
- Token inválido/revogado, template indisponível, qualidade reduzida e limite de envio aparecem no estado operacional. Nenhum transporte alternativo automático.

### Limites de conteúdo

O envelope renderizado completo inclui instrução de Reply e qualquer aviso. Validar o limite suportado pela versão/tipo antes de comprometer dinheiro e antes do despacho. Não truncar, dividir em mensagens ou resumir automaticamente: isso altera o conteúdo inspecionado e a correlação. No MVP, conteúdo excessivo retorna `WHATSAPP_MESSAGE_TOO_LONG` para reformulação e nova inspeção.

### Preparação operacional na Meta

Checklist técnico proposto, a executar em ambiente de teste. Procedimentos exatos dependem do Get Started autenticado e da versão escolhida:

1. Criar/selecionar business portfolio, app com WhatsApp, WABA e número de teste, conforme o fluxo oficial; confirmar propriedade administrativa do AskHuman.
2. Usar destinatários permitidos pelo ambiente de teste. Para número empresarial real, verificar registro, proteção adicional exigida e elegibilidade no painel; não prometer coexistência com Business App.
3. Configurar token adequado para execução, permissões mínimas e rotação. `whatsapp_business_messaging` para mensagens e `whatsapp_business_management` quando a operação de gerenciamento exigir; `business_management` só com necessidade comprovada. A [coleção oficial](https://www.postman.com/meta/whatsapp-business-platform/collection/wlk6lh4/whatsapp-cloud-api) documenta essas permissões.
4. Disponibilizar HTTPS público para webhook, validar GET, configurar assinatura e inscrição do app/WABA para mensagens/status. Não expor `/calls`, `/mcp` ou rotas internas no túnel.
5. Submeter convite em inglês e registrar categoria, versão, idioma, aprovação e eventuais alterações pela Meta. Template de teste genérico não substitui aprovação para piloto real.
6. Validar necessidade real de business verification, app mode, permissões avançadas/App Review e faturamento para a conta/escopo. Usar ativos próprios e prestar serviço a terceiros são cenários diferentes; não declarar revisão dispensada nem obrigatória em todos os casos.
7. Configurar perfil empresarial, contato de suporte acessível e política de privacidade publicada; concluir a decisão de elegibilidade da seção 9.

Configuração implementada na base de M1/M2: `WHATSAPP_ENABLED`, `WHATSAPP_GRAPH_API_VERSION`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WABA_ID` e `WHATSAPP_PHONE_NUMBER_ID`. Permanecem propostos, sem implementação: `WHATSAPP_INVITATION_TEMPLATE`, `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_INVITATION_TTL_SECONDS` e limite operacional de gasto com mensagens. Definir nomes e validações não comprova que os valores ou ativos operacionais tenham sido configurados.

WhatsApp desabilitado preserva Telegram. Habilitado sem configuração obrigatória falha explicitamente no startup. Secrets ficam no servidor e não aparecem em CLI, logs, telas ou documentos. O piloto não deve utilizar número pessoal já em uso como se fosse descartável.

### WhatsApp Business Tools MCP para setup e diagnóstico

**Decisão proposta:** usar o [MCP oficial da Meta](https://developers.facebook.com/documentation/mcp/whatsapp-business-tools-mcp) como ferramenta administrativa do operador durante M0 e preparação do ambiente. O backend mantém o adaptador Cloud API, a inbox/outbox e o webhook das seções 4–7. Essa separação é uma decisão arquitetural do AskHuman: a ferramenta de envio do MCP existe, mas não substitui os gates de consulta, consentimento e finanças da aplicação.

| Conexão documentada | Valor |
| --- | --- |
| Nome | `WhatsApp Business Tools` |
| Endpoint remoto | `https://mcp.facebook.com/whatsapp_business_tools` |
| Transporte | Streamable HTTP |
| Autenticação | OAuth com conta de desenvolvedor Meta e seleção dos negócios/apps autorizados |
| Pré-requisitos | Papel MANAGE no negócio, administração do app habilitado para WhatsApp e termos Cloud API aceitos por administrador |
| Permissões solicitadas pelo MCP | `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging` |

Os escopos acima pertencem à conexão administrativa MCP. Não ampliam automaticamente as permissões mínimas do token usado pelo backend. A sessão OAuth do operador e o token de serviço da aplicação têm ciclos de vida separados; a documentação informa nova autenticação ao reiniciar o cliente.

Ferramentas documentadas, a conferir no catálogo efetivamente exposto durante o beta:

| Atividade | Ferramentas oficiais |
| --- | --- |
| Descobrir e selecionar ativos | `whatsapp_biz_businesses`, `whatsapp_biz_accounts`, `whatsapp_biz_phone_numbers` |
| Adicionar/verificar/registrar número | `whatsapp_biz_add_phone_number`, `whatsapp_biz_send_verification_code`, `whatsapp_biz_verify_phone_number`, `whatsapp_biz_register_phone_number` |
| Inspecionar e manter templates | `whatsapp_biz_list_templates`, `whatsapp_biz_get_template`, `whatsapp_biz_create_template`, `whatsapp_biz_update_template`, `whatsapp_biz_delete_template` |
| Configurar recepção | `whatsapp_biz_configure_webhooks`, `whatsapp_biz_subscribe_webhook` |
| Preparar conta | `whatsapp_biz_verify_business`, `whatsapp_biz_configure_payments`, `whatsapp_biz_system_user_token` |
| Envio controlado | `whatsapp_biz_send_message` |

`whatsapp_biz_system_user_token` fornece um link para geração do token em Business Settings; não retorna um token pronto. `whatsapp_biz_configure_payments` trata do faturamento de mensagens da Meta, separado do escrow e da remuneração Solana do especialista.

Sequência proposta para o operador:

1. Conectar o endpoint com OAuth no cliente MCP que suporte Streamable HTTP; selecionar somente os ativos pertinentes. Não guardar sessão OAuth ou códigos de verificação no repositório.
2. Conferir o catálogo e começar pelas três consultas de descoberta. Selecionar explicitamente negócio, WABA, app e número corretos; não escolher o primeiro resultado automaticamente. Registrar os IDs operacionais na configuração privada apropriada.
3. Inspecionar estado de onboarding, templates e pré-requisitos. Preparar as alterações concretas antes de executar registro de número, criação/edição de template, mudança de webhook ou faturamento, dentro da autorização específica do operador.
4. Confirmar que a URL proposta recebe GET/POST autenticados antes de configurar e inscrever a WABA. Essa configuração não implementa o handler, não substitui a configuração do app secret e não comprova persistência ou correlação de Reply.
5. Usar envio pelo MCP apenas em teste explicitamente solicitado, com destinatário e conteúdo exatos confirmados; a documentação da ferramenta exige confirmação do alvo. Não encaminhar perguntas reais por esse caminho administrativo, contornando o domínio. Preservar as regras de janela/template e distinguir aceitação de entrega observada.
6. Registrar resultado e erros por operação, sem secrets. Ferramenta ausente, OAuth inválido, rollout indisponível ou limite de chamadas são resultados explícitos. O procedimento manual/API do checklist anterior continua disponível ao operador; não há troca automática de meio ou repetição de mutação incerta.

A autenticação administrativa não valida identidade profissional de especialistas, consentimento de convites ou elegibilidade do produto na Meta. A documentação não oferece aqui uma inbox persistente de respostas do AskHuman; receber e correlacionar respostas continua sob responsabilidade do webhook.

**Evidência registrada na consulta original de 2026-10-19:** o documento foi lido, mas nenhum servidor foi conectado ou autenticado e nenhuma ferramenta `whatsapp_biz_*` estava exposta no catálogo daquela sessão. A reorganização deste PRD não revalidou o catálogo ou o acesso à conta. Não foram criados ativos, alterados webhooks, aceitos termos ou enviadas mensagens. O MCP é um apoio opcional de operação; sua ausência não deve se tornar dependência de startup da aplicação.

## 7. Contratos de API e MCP

Preservar nomes e argumentos existentes de consulta. Adições propostas são campos opcionais, documentados em schema e instruções MCP, sem remover estados antigos:

- Catálogo pode indicar `contactReadiness: ready | invitation_required | unavailable`, sem número, ID externo ou horário detalhado de atividade.
- `ask_expert` ou `send_followup`, quando precisarem de aceite, retornam estado de operação `awaiting_expert_acceptance`, `invitationId` opaco e `expiresAt`. Não retornar `call_id` fictício nem afirmar que a pergunta foi enviada.
- Nova consulta de estado `get_expert_invitation(invitationId)` e equivalente HTTP autenticado permitem obter `accepted`, `expired`, falha ou o `callId` real após criação. Mesmo controle de proprietário da investigação/solicitação; identificador não basta para acesso.
- Cancelamento autenticado de convite é idempotente e invalida despacho ainda não realizado. Aceite tardio não ressuscita operação cancelada.
- A criação real após aceite reutiliza a autorização existente do dono, com correlação persistente e revalidação. Se expirada, falha explicitamente; a mensagem do especialista não cria autorização do comprador.
- `get_answer`, histórico e relatório continuam expondo somente respostas liberadas pelos gates vigentes e identidade permitida na leitura.

Na fase paga, o tempo aguardando aceite ocorre **antes** da cotação/depósito da nova rodada. Cotação válida e depósito verificado continuam anteriores ao envio da pergunta. Revalidar janela também no despacho após depósito; se ela fechar, usar o caminho explícito de falha/reconciliação financeira e não reter fundos indefinidamente esperando nova conversa.

O relógio de resposta e o limite on-chain preservam as regras do PRD de pagamentos. Convite, template entregue e mensagem lida não iniciam esse relógio. A implementação deve fixar qual evidência de envio da pergunta inicia a tentativa e cobrir atraso/falha de entrega; não aumentar deadline, tentativas ou orçamento automaticamente para acomodar WhatsApp.

O primeiro recorte gratuito não habilita operações pagas por esse adaptador. O bloqueio é capacidade explícita do canal, com erro legível, sem mudar a preferência financeira do especialista nem selecionar outra modalidade silenciosamente.

### Jornada do especialista e regras de produto

#### Entrada e cadastro

1. O especialista abre o contato oficial e envia uma mensagem. Abrir um link de WhatsApp sem enviar nada não ativa cadastro nem consentimento.
2. O bot identifica AskHuman, informa a finalidade e apresenta aviso de privacidade e como interromper convites.
3. `REGISTER` inicia ou retoma cadastro; `BACK`, `CANCEL` e `CONFIRM` controlam revisão e conclusão. Nome, especialidade, formação privada, e-mail e telefone seguem as validações do cadastro atual. Dados são declarados, sem selo de verificação.
4. O sistema mostra a revisão antes de gravar o perfil definitivo. Nome/e-mail/telefone não são publicados nem usados como contato público por migração.
5. O especialista confirma separadamente o recebimento de convites e a participação gratuita do piloto. Ausência de consentimento deixa o perfil indisponível para novos convites.
6. Cadastro não ativa cobrança nem compra janela de identidade. Os padrões existentes permanecem; o piloto exige a escolha explícita de participação gratuita.

Formação pública continua separada da formação privada. Perfil publicado exige prévia e confirmação por campo/versão, conforme o PRD de interação. Landing pre-registration não é conta ativa nem prova de posse do WhatsApp.

#### Vinculação de especialista existente

A vinculação exige prova dos dois lados: ação autenticada na conta atual e confirmação no WhatsApp de destino. Usar desafio aleatório de uso único, armazenado como hash, com validade proposta de dez minutos, limite de tentativas e consumo transacional. O código não deve aparecer em logs, relatórios ou URLs públicas.

Exemplo: a conta autenticada pede a vinculação, recebe um código privado e envia `LINK <code>` ao contato oficial; a conta de origem confirma o destino mascarado antes da ativação. Uma mensagem iniciada por alguém que apenas conhece nome/e-mail/telefone não vincula contas. Se o destino já estiver associado a outro especialista, o processo para com conflito explícito; não mesclar históricos ou criar transferência automática.

Preservar ID, alias, carteira, preferências e histórico da conta. Desvincular ou trocar destino exige nova autenticação, revoga desafios pendentes e não redireciona consultas abertas. Recuperação após perda do canal fica bloqueada até procedimento próprio; não usar telefone declarado como recuperação.

#### Disponibilidade e escolha do canal

O especialista escolhe um canal preferido, mas cada consulta fixa o canal e a identidade de destino ao iniciar. Um WhatsApp vinculado precisa estar ativo, com consentimento e configuração operacional válida. Janela fechada com template aprovado permite o estado `invitation_required`; não significa entrega imediata.

A seleção considera a disponibilidade real e a homogeneidade de cobrança exigida pelo domínio. IDs de transporte nunca aparecem no catálogo público. Trocar preferência só afeta consultas futuras. Falha no WhatsApp não dispara mensagem pelo Telegram nem troca de especialista automaticamente.

#### Convite, aceitação e envio

1. O agente prepara a pergunta; o conteúdo passa pelo gate existente antes de ser persistido como material compartilhável ou causar compromisso financeiro.
2. Se não houver janela aberta, o sistema cria um convite vinculado ao proprietário da solicitação, especialista, canal e versão/digest da pergunta aprovada. Repetir o mesmo `requestId` recupera o mesmo convite.
3. O template aprovado contém apenas aviso genérico e referência opaca. Não contém nome do comprador, pergunta, tópico sensível, resposta, saldo, credencial ou token de acesso. Exemplo autoral de texto proposto: **“A new AskHuman consultation is available. Reply to review it. Send STOP to pause invitations.”** Categoria, idioma e botões dependem de aprovação real da Meta.
4. O botão `Review request`, ou Reply ao convite correspondente, registra a aceitação autenticada e abre/renova a janela após mensagem do especialista. Payload do botão é opaco, vinculado ao destinatário e de uso único; não confere autorização financeira.
5. Antes de criar/enviar a rodada, revalidar consentimento, prazo, disponibilidade, versão, proprietário, inspeção e autorização financeira quando aplicável. Uma aceitação não autoriza conteúdo alterado nem restaura orçamento expirado.
6. A pergunta completa só sai depois dessas verificações, como mensagem própria para Reply. Na fase paga, também exige depósito verificado antes do envio. O convite não promete fundos garantidos.
7. Sem aceitação, o convite expira; não nasce uma pergunta de domínio nem compromisso financeiro apenas por envio do template. Prazo proposto: quinze minutos, configurável e limitado pelo prazo da investigação; não é prazo de resposta de uma rodada gratuita.

Com janela já aberta, uma pergunta pode seguir diretamente após os mesmos gates. Fora dela, não enviar texto livre para pedir aceitação. Template pausado/rejeitado ou inexistente bloqueia o convite. Leitura ou entrega do template não abre janela de atendimento. Mensagem sem correlação pode renovar a janela, mas não aceita um convite específico.

#### Resposta e follow-up

- Toda pergunta orienta: **“Use Reply on this question to submit your answer.”** A referência consultada descreve `context.id`; o adaptador deve validar o formato real da versão usada.
- Resolver canal + conta empresarial + identidade do remetente + ID respondido → pergunta de domínio → especialista e consulta. Referência de convite, aviso ou feedback não vira pergunta respondível.
- Mensagem solta não é atribuída à última consulta, mesmo se houver apenas uma pendente. Para remetente conhecido, enviar orientação idempotente; desconhecidos não recebem dados de consultas.
- Reply de outro especialista, outra conta empresarial ou mensagem não mapeada não grava resposta nem altera a consulta.
- Resposta atrasada mantém a pergunta original como origem e não encerra a pergunta atual. Aceite financeiro continua dependente dos prazos vigentes.
- Follow-up usa a mesma consulta e canal fixado, cria nova pergunta e, se pago, nova rodada autorizada. Janela fechada exige novo convite antes da criação/envio da rodada.
- Mensagens de edição/exclusão, reações e mídia não sobrescrevem respostas. Correções no MVP chegam como novo Reply, preservando os registros anteriores e as regras de versão existentes.

#### Preferências, interrupção e feedback

O adaptador oferece comandos em inglês para `HELP`, `PROFILE`, `SETTINGS`, `CHARGE OFF`, configuração de identidade/contato e perfil profissional. Traduzir comandos para serviços existentes; nunca reutilizar `telegram_user_id` com um número fictício. Alteração por consulta exige Reply a uma mensagem daquela consulta. Comandos de conta não viram respostas.

`STOP` e pedido inequívoco equivalente revogam convites e novos despachos imediatamente, inclusive itens em fila ainda não enviados. Não mudam cobrança, não fecham escrows e não apagam histórico. `START` exibe revisão de consentimento; a retomada exige confirmação. Resposta espontânea a pergunta já recebida pode ser processada conforme prazo/estado, sem reativar convites. Se houver rodada paga, aplicar a interrupção/reconciliação financeira existente; não prometer reembolso antes da verificação.

Interrupção da consulta continua sendo operação de domínio distinta do opt-out do canal. Avisos finais ou feedback aguardam uma janela permitida ou template específico aprovado; não contornam o opt-out.

Feedback continua privado e só é compartilhado após seleção e inspeção exatas. Um `read` do WhatsApp não equivale ao recibo explícito de feedback existente. Eventual `FEEDBACK RECEIVED <reference>` deve derivar o autor da resposta e validar remetente/canal, sem aceitar confirmação enviada pelo agente/comprador.

## 8. Milestones

As camadas vão da preparação operacional aos contratos compartilhados, transporte, jornada e prova de uso. Cada milestone exige implementação, evidência e confirmação do usuário antes de receber marcação. **M0 é a prioridade atual**; M1–M4 podem avançar apenas com dados sintéticos enquanto ele estiver aberto. M5 exige M0–M4; M6 exige os gates operacionais e financeiros, sem alterar milestones de outros PRDs.

### Milestone 0 — Confirmar elegibilidade e operação (M0)

Execução e evidências atuais: [WhatsApp M0](../docs/whatsapp-m0.md). Em 2026-10-20, o usuário orientou reutilizar as decisões existentes e ignorar, nesta preparação, mercados, moeda, teto e responsável individual que ainda não estejam definidos no projeto. Esses campos ficam adiados, sem valores inventados ou novas perguntas; não constituem autorização de gasto nem comprovação de elegibilidade na Meta.

- [ ] Ler Get Started autenticado e registrar versão Graph suportada, payloads, IDs de usuário e erros efetivamente disponíveis na conta.
- [ ] Documentar enquadramento do fluxo humano/agente, compartilhamento de conteúdo, mercados e remuneração externa, com evidência atual e responsável; resolver as pendências da seção 9 antes de participantes/dados reais.
- [ ] Selecionar business portfolio, app, WABA, número e destinatários de teste; comprovar administração, registro e permissões aplicáveis.
- [x] Verificar acesso ao MCP oficial da Meta ou painel/API e registrar ferramentas/ativos observados ou indisponibilidade; MCP administrativo não é dependência de runtime.
- [ ] Confirmar categoria, idioma e aprovação do convite; registrar preços/faturamento e teto operacional de mensagens.
- [ ] Preparar configuração privada, HTTPS restrito ao webhook, assinatura/inscrição, política de privacidade e suporte; distinguir proposta de alteração realmente executada.

### Milestone 1 — Extrair canais e migrar identidades (M1)

- [ ] Concluir interface genérica de transporte com IDs opacos e aceitação/entrega distintas, migrando consumidores legados de preferências, cadastro, pagamentos, avisos e feedback.
- [x] Verificar migrações aditivas/backfill Telegram, incluindo várias tentativas da mesma pergunta, sem perda de IDs, histórico ou correlação.
- [ ] Permitir especialista somente WhatsApp sem Telegram ID fictício; manter destinos fixados por consulta e exclusão de consultas abertas entre canais.
- [ ] Integrar a jornada autenticada de pedir, comprovar, revisar e confirmar vínculo; testar expiração, reuso, conflitos e consumo atômico.
- [ ] Demonstrar regressão de cadastro, comandos, consultas, identidade, perfil, feedback e pagamentos Telegram, com WhatsApp habilitado/desabilitado conforme ambiente.

### Milestone 2 — Implementar Cloud API e webhook (M2)

- [x] Verificar cliente direto com versão explícita, limites do envelope e classificação de aceitação, rejeição e resultado incerto.
- [x] Validar GET/POST autenticados, corpo bruto, assinatura, WABA/número, lotes completos e formatos incompatíveis; falha de banco não confirma recebimento.
- [ ] Concluir inbox/outbox duráveis, claims, deduplicação e ciclo de worker com recuperação após reinício.
- [x] Demonstrar reconciliação de ID não mapeado, timeout/crash e status fora de ordem/contraditório, sem reenvio cego ou nova chave para contornar claim.
- [ ] Preparar dispatcher integrado ao domínio, desligamento controlado e operação observável; não habilitar envios antes dos gates M3/M4.

### Milestone 3 — Cadastro, consentimento e convites (M3)

- [ ] Implementar cadastro com revisão/confirmação e participação gratuita autenticada, preservando dados privados e preferências existentes.
- [ ] Registrar opt-in versionado; STOP revoga convites/novos despachos em fila e START exige nova confirmação, sem mudar cobrança ou apagar histórico.
- [ ] Implementar comandos de conta, preferências e perfil via serviços de domínio; comandos por consulta exigem origem exata.
- [ ] Implementar template genérico aprovado, janela de atendimento e aceite autenticado/correlacionado; entrega/leitura/mensagem solta não aceitam convite.
- [ ] Implementar convite inicial/follow-up com requestId, digest, expiração e cancelamento, polling restrito ao dono e transições atômicas.
- [ ] Revalidar inspeção, consentimento, disponibilidade, prazo e autorização após aceite; falha não retorna call fictícia nem cria compromisso financeiro.

### Milestone 4 — Consulta gratuita completa (M4)

- [ ] Integrar pergunta, Reply e follow-up com canal fixado, mensagem de origem e identidade exatos, incluindo respostas atrasadas e duas tentativas mapeadas quando aplicáveis.
- [ ] Cobrir remetente errado, texto solto, Reply a convite/aviso, mídia e Reply anterior ao mapeamento, sem inferir a última consulta.
- [ ] Aplicar inspeção contextual ao envelope final e ao despacho assíncrono; indisponibilidade, conteúdo alterado ou limite excedido bloqueiam antes de envio/compromisso.
- [ ] Demonstrar get_answer, histórico, retomada, relatório e fechamento com autoria e divulgação vigentes a cada leitura.
- [ ] Integrar interrupção e feedback privado/selecionado, destinatário derivado da resposta e recibo autenticado; read não confirma feedback.
- [ ] Validar falhas, reinício, duplicatas e concorrência com Telegram, sem mistura ou duplicação de operação.

### Milestone 5 — Validar piloto controlado (M5)

- [ ] Reunir evidência M0–M4 e autorização específica para ambiente/participantes; tamanho sugerido de dois a cinco especialistas consentidos.
- [ ] Implementar e verificar retenção, tombstones, exclusão, backups, acesso de suporte e reconciliação antes de dados reais.
- [ ] Executar a matriz da seção 11, distinguindo teste sintético de observação real, inclusive template fora da janela.
- [ ] Medir convites, aceite, resposta, entrega, erros, fila, opt-outs, privacidade e custo confirmado por categoria/mercado, sem conteúdo nos labels.
- [ ] Revisar riscos, documentação e evidências com o usuário; demonstrar desativação sem abandono de pendências. Produção depende de solicitação/aprovação próprias.

### Milestone 6 — Habilitar rodadas pagas (M6)

- [ ] Resolver elegibilidade financeira na Meta e confirmar capacidade paga do canal antes de habilitá-la; bloqueio explícito enquanto indisponível.
- [ ] Implementar aceite antes de cotação/depósito, autorização do comprador e depósito verificado antes do envio; preservar modo/preço/destinatários fixados.
- [ ] Fixar e testar evidência de início do relógio, janela fechada após depósito, atraso/falha/entrega incerta e todas as tentativas, sem ampliar prazo ou orçamento automaticamente.
- [ ] Verificar resposta held até liquidação finalizada, recibos e recuperação/reembolso, incluindo término de sessão e interrupção concorrentes.
- [ ] Executar integração financeira em ambiente isolado e regressão Telegram; uso/transação real requer autorização específica e não é autorizado por este PRD.

### Estado de M0 — evidências registradas em 2026-10-19

M0 não foi concluído nem aprovado. A revisão registrada após o início técnico de M1/M2 estabeleceu sua prioridade antes de ampliar a integração. Os 593 testes locais relatados naquela entrega não substituem a evidência operacional. O inventário abaixo é histórico: esta reorganização documental não reinspecionou conta, ambiente privado ou execução de testes.

| Parte de M0 | Evidência registrada em 2026-10-19 | Pendência para concluir |
| --- | --- | --- |
| Acesso administrativo | Nenhuma ferramenta `whatsapp_biz_*` exposta no catálogo daquela sessão. Nenhum painel autenticado foi inspecionado. | Verificar acesso pelo MCP oficial ou painel Meta e selecionar os ativos corretos. |
| Business, app, WABA e número | Ativos da conta ainda não consultados. Não inferir que inexistem. | Comprovar administração, registro, permissões e destinatários de teste autorizados. |
| Configuração local | Nenhuma variável `WHATSAPP_*` consultada está preenchida no `.env` ou no ambiente do processo; foram verificados somente indicadores de presença, sem imprimir valores. | Configurar os valores operacionais no ambiente privado após verificar os ativos. |
| Versão e contratos | Versão usada em fixture é sintética; comportamento da versão escolhida não foi verificado na conta. | Get Started autenticado, versão suportada e payloads/identificadores efetivamente disponíveis. |
| Elegibilidade e mercados | Decisão da seção 9 permanece pendente. | Registrar o enquadramento aplicável ao fluxo humano/agente, mercados e remuneração externa, com evidência atual e responsável. |
| Templates, preços e limite | Nenhuma aprovação, tarifa da conta ou teto operacional foi verificado. | Confirmar categoria/idioma/aprovação do convite, faturamento e teto de gasto. |
| Webhook público e suporte | Evidência existente é exclusivamente local e sintética. | URL HTTPS restrita ao webhook, inscrição dos ativos, política publicada e suporte verificáveis. |

Essa verificação não conectou contas, aceitou termos, criou ativos, alterou configuração privada, submeteu templates ou enviou mensagens. M0 continua aberto. Até sua conclusão, o código existente permanece base de desenvolvimento sintético; nenhum piloto real é declarado disponível.

### Execução de M0 — 2026-10-20

O [registro operacional](../docs/whatsapp-m0.md) atualiza o inventário histórico acima. Get Started, termos Meta/WhatsApp atuais, preços técnicos, política de AI Providers, modelo de contas, texto e categorização de templates foram lidos publicamente. Após a escolha do usuário, o servidor oficial foi cadastrado na configuração global local do Codex e o OAuth concluído com sucesso. O catálogo real expôs 24 ferramentas; cinco consultas autenticadas de descoberta/diagnóstico verificaram o negócio e o app AskHuman, perfil incompleto, verificação empresarial ausente, modo de desenvolvimento e callback não configurado. Existe uma conta/número de teste, cujos IDs e destinatários o MCP não expõe; não há número operacional listado. Evidência privada sem tokens em `output/whatsapp-m0/authenticated-inventory.json`.

A inspeção de presença confirmou as sete variáveis `WHATSAPP_*` ausentes no `.env` e no processo, sem imprimir valores. O aviso público de privacidade respondeu HTTP 200 e contém o suporte existente, mas trata de pré-cadastro e não comprova o aviso de participação WhatsApp. Foram preparados texto genérico de convite e sequência concreta de configuração/HTTPS/inscrição; não houve submissão de template, configuração de runtime ou exposição pública.

As referências atuais corrigem duas premissas a verificar na conta: a documentação técnica de preços registra mudanças vigentes desde 2026-10-01 e o modelo de contas distingue Messaging account de WhatsApp account/número. Não presumir mensagens gratuitas, copiar versões dos exemplos ou substituir IDs automaticamente. M0 permanece em andamento e sem nova marcação.

Diagnóstico posterior nesta data: o usuário forneceu um evento de entrega `failed` com erro 130497, restrição da conta ao país do destinatário. Consultas direcionadas ao ID do remetente fornecido resolveram a conta de teste (`Approved`) e confirmaram número registrado; as listas gerais omitem esses ativos, mas essas consultas direcionadas funcionam. Aprovação/registro não comprovam elegibilidade por país. O motivo específico da restrição exige health status/painel Meta; nenhum reenvio ou ajuste arbitrário de categoria foi feito nessa inspeção. Evidência sanitizada e limites no [registro M0](../docs/whatsapp-m0.md#test-delivery-diagnosis-follow-up--2026-10-20).

### Configuração e teste real de recepção — 2026-10-21

Implementado receptor M0 isolado (`npm run whatsapp:receive-test`), restrito a GET/POST do webhook e banco PostgreSQL local de teste explicitamente selecionado. App secret e token de envio foram fornecidos pelo usuário no `.env` privado. O receptor não depende de token de saída, não inicia worker/consultas e mantém o canal principal desabilitado. Os 32 testes focados, tipos, lint de escopo e build passaram; challenge, assinatura, deduplicação e isolamento também foram verificados por HTTP/HTTPS.

Após apresentar o callback temporário e receber confirmação explícita, o MCP oficial salvou/verificou o callback HTTPS no app AskHuman e inscreveu a conta de teste para `messages`. Nova consulta autenticada confirmou ambas as etapas. O template `jaspers_market_plain_text_v1`/`en_US` estava APPROVED. Um único envio adicional ao destinatário já autorizado foi aceito pela Graph v25.0; o receptor persistiu um status real assinado `failed` com o mesmo ID de saída. A recepção está comprovada para esse teste, mesmo com app em desenvolvimento; isso não comprova entrega bem-sucedida ou requisitos de produção. O parser conserva status/correlação, sem detalhes de erro; o código 130497 anterior não foi atribuído automaticamente ao novo evento.

Health permanece BLOCKED, com conta de teste 141006 e business LIMITED/141010. A isenção documentada de método de pagamento para ativos de teste continua válida; não foi adicionado cartão nem criado número de produção. Restrição/diagnóstico exigem resolução na Meta. O túnel temporário só funciona enquanto seus processos locais estiverem ativos. Nenhuma nova checkbox foi marcada; M0 continua aberto. Evidência e procedimentos no [registro M0](../docs/whatsapp-m0.md#isolated-receiver-and-confirmed-meta-setup--2026-10-21).

### Estado de M1/M2 — base iniciada em 2026-10-19

Implementados os contratos de transporte, migrações aditivas `020/021`, identidades e referências fixadas por consulta, backfill/compatibilidade Telegram e serviço interno de vinculação com desafio, prova do destino e revisão/confirmação da origem. O cliente Cloud API, webhook assinado com persistência de lotes, worker de inbox, evidências de status e primitivas de outbox/claim/reconciliação estão disponíveis para desenvolvimento com dados sintéticos. O guia [WhatsApp channel foundation](../docs/whatsapp-channels.md) descreve contratos, configuração, testes e limitações.

M1 continua em andamento: os consumidores legados de preferências, cadastro, pagamentos e feedback ainda usam a compatibilidade Telegram, e a interface autenticada da origem para pedir/revisar/confirmar o vínculo ainda precisa ser integrada. Contas somente WhatsApp são possíveis no schema, mas seu cadastro/ativação é M3. Preferência WhatsApp ainda produz indisponibilidade explícita para novas consultas; consultas Telegram existentes mantêm o destino.

M2 continua em andamento: o runtime processa recepção e status, mas não inicia dispatcher de saída. Texto de consulta recebido fica explicitamente em reconciliação sem virar resposta; associação ao domínio, templates/convites e cancelamento dependem de M3/M4. Retenção e reconciliação operacional precisam ser concluídas antes de dados reais. Evidência sintética não comprova versão suportada, aceite da Meta ou entrega real. Na entrega inicial de 2026-10-19, nenhum critério ou milestone recebeu marcação; a confirmação posterior de itens está registrada abaixo.

### Auditoria dos milestones após a reestruturação — 2026-10-20

A revisão dos itens da seção 8 contra o código, os testes e o relatório preservado confirma: **nenhum milestone deste PRD está integralmente concluído**. A reestruturação detalhou os requisitos; não produziu novas entregas de runtime nem evidência operacional da Meta.

| Milestone | Situação verificada | O que impede concluir |
| --- | --- | --- |
| M0 — Elegibilidade e operação | Em andamento; OAuth, ativos de teste, Graph v25.0, perfil básico, template de exemplo aprovado e callback/inscrição verificados. Receptor com 32 testes e status real assinado `failed` do novo envio; app em desenvolvimento. | Resolver restrição de país e discrepância de diagnóstico de faturamento de teste; comprovar entrega bem-sucedida, elegibilidade, convite do piloto, privacidade/suporte e operação. Campos de planejamento ausentes adiados por orientação do usuário. |
| M1 — Canais e identidades | Parcial: contrato genérico, migração/backfill, destinos fixados e serviço interno de vínculo implementados. | Migrar consumidores legados, integrar a jornada autenticada de vínculo e comprovar o fluxo entre canais; conta WhatsApp no schema ainda não é cadastro ativo. |
| M2 — Cloud API e webhook | Parcial: cliente, autenticação, lotes, persistência, worker de inbox e primitivas de outbox/reconciliação implementados. | Dispatcher integrado ao domínio, recuperação operacional completa, desligamento controlado e observabilidade do fluxo; contratos reais da versão dependem de M0. |
| M3 — Cadastro, consentimento e convites | Pendente como jornada WhatsApp; existem apenas bases de identidade/janela e verificações internas. | Cadastro/revisão, opt-in/STOP/START, comandos, templates e ciclo de convites. |
| M4 — Consulta gratuita completa | Pendente no WhatsApp. | Pergunta/Reply/follow-up no domínio, histórico, interrupção e feedback pelo canal; o worker ainda registra texto como `channel_workflow_not_enabled`. |
| M5 — Piloto controlado | Pendente. | Evidências M0–M4, retenção/exclusão, operação, métricas e autorização específica. |
| M6 — Rodadas pagas | Pendente no WhatsApp. | Elegibilidade e despacho financeiro pelo novo canal; regressão de pagamentos Telegram não comprova M6. |

**Entregas técnicas já verificadas em testes sintéticos:** backfill Telegram com duas tentativas da mesma pergunta; preservação de IDs e origem; serviço interno de desafio/vínculo e destino fixado; cliente com IDs opacos, limite de envelope e resultado incerto; GET/POST com assinatura no corpo bruto, validação de ativos/lotes e erro de banco sem confirmação; deduplicação persistente, status fora de ordem e proteção contra reenvio cego nos componentes internos. Esses resultados sustentam partes de M1/M2, sem concluir os marcos inteiros.

A evidência relida foi `output/whatsapp-m1m2/verified-regression-results.json`: 593 testes aprovados, zero falhas e 11 opcionais não executados, incluindo 28 casos de WhatsApp. Trata-se da execução histórica de 2026-10-19 no horário de São Paulo; esta auditoria não executou testes novamente nem verificou a conta Meta. As pendências foram corroboradas por [contratos e serviço de vínculo](../src/channels/identities.ts), [outbox interna](../src/channels/outbox.ts), [worker de recepção](../src/whatsapp/inbox.ts) e composição em [src/app.ts](../src/app.ts). A auditoria inicial preservou as checkboxes abertas; a solicitação explícita posterior do usuário autoriza as marcações dos itens comprovados abaixo. Nenhum milestone inteiro está concluído.

### Itens concluídos confirmados pelo usuário — 2026-10-20

Após a auditoria, o usuário solicitou marcar as checkboxes concluídas. Foram marcados cinco itens das listas de milestones e quatro critérios de aceitação; itens parciais continuam abertos.

| Marcação | Evidência e limite da conclusão |
| --- | --- |
| M0 — Inventário de acesso/ferramentas | Catálogo desta sessão novamente inspecionado: nenhuma ferramenta administrativa WhatsApp exposta. A indisponibilidade está registrada; não representa autenticação, seleção de ativos ou aprovação da conta. |
| M1 — Migrações/backfill | Testes de migração, histórico com duas tentativas da mesma pergunta e referências fixadas em `test/whatsapp.integration.test.ts`. Cadastro WhatsApp e jornada de vínculo permanecem pendentes. |
| M2 — Cliente, webhook e demonstração de falhas/reconciliação | Onze testes unitários e dezessete de integração WhatsApp, com transporte sintético, banco isolado e HTTP loopback. Incluem limite de envelope, assinatura/ativos/lotes, erro de banco, ID ainda não mapeado, interrupção simulada e status contraditório sem reenvio. Não concluem dispatcher ou recuperação operacional integrada. |
| A4 — Compatibilidade Telegram | Regressão preservada de cadastro, comandos, consultas, identidade, perfil, feedback e pagamentos; teste de follow-up mantém destino após mudança de preferência. Não comprova a jornada WhatsApp nem a matriz operacional completa exigida por M1. |
| C1/C2 — Segurança e durabilidade de entrada | Testes do webhook autenticado, rejeição de ativos estrangeiros, lotes/reentrega, deduplicação persistente, nova instância de worker e erro do banco sem confirmação prematura. |
| D7 — Procedimento administrativo | Seção 6 distingue MCP administrativo, runtime Cloud API e credenciais; registra indisponibilidade observada e preserva os gates. Nenhum envio administrativo foi executado. |

As marcações técnicas usam a evidência sintética permitida pelo PRD e não significam entrega na Meta, elegibilidade, escolha de versão real, piloto ou uso financeiro real. C5 permanece aberto para a comprovação completa do fluxo integrado; os testes internos de falha já demonstrados não substituem essa integração. M0 segue prioritário; M1/M2 continuam parciais e M3–M6 pendentes.

## 9. Riscos técnicos a validar cedo

- **Elegibilidade e termos atuais:** o enquadramento do fluxo humano/agente e da remuneração externa ainda não foi resolvido. M0 exige evidência atual aplicável antes do piloto; testes sintéticos não substituem essa decisão.
- **Acesso à conta e rollout:** permissões, ativos, versão e disponibilidade do MCP administrativo não foram comprovados. Indisponibilidade é registrada; nenhum ativo é considerado inexistente por falta de inspeção.
- **Templates e custos:** categoria/aprovação, limites, qualidade do número e preços dependem da conta/mercado. Template genérico de teste não habilita piloto; teto operacional separado bloqueia saídas cobradas ao ser atingido.
- **Janela contra trabalho assíncrono:** aceite pode expirar antes da criação/envio e a janela pode fechar após depósito. Revalidar no despacho; na fase paga, recuperar pelo contrato financeiro em vez de imobilizar fundos esperando nova conversa.
- **Entrega incerta e correlação tardia:** perda de acknowledgement ou Reply anterior ao mapeamento exige reconciliação limitada por prazo. Sem evidência, manter incerteza e ocorrência explícita; não reenviar ou atribuir por heurística.
- **Migração e consumidores legados:** contas WhatsApp-only não podem depender de Telegram fictício. Completar a extração dos consumidores e preservar backfill, tentativas e exclusão entre canais; migrações aditivas são necessárias mesmo com WhatsApp desabilitado.
- **Inspeção contextual indisponível:** a sessão nativa exigida pelo produto precisa estar ativa; o backend não inicia o revisor autonomamente. Sem parecer válido, novos compartilhamentos/compromissos permanecem bloqueados.
- **Retenção e suporte incompletos:** definir trinta dias no PRD não implementa descarte, backups ou recuperação de conta. M5 exige operação e exclusão verificáveis antes de dados reais.
- **Amostra e versão sintéticas:** fixtures validam contratos locais, sem provar entrega da Meta, suporte de IDs ou disponibilidade de produção. Evidência de transporte real deve ser identificada separadamente.

### Evidência externa e pendências da Meta

Referências atualizadas em **2026-10-20**. A pesquisa original encontrou login/erros no leitor web; nesta execução o Firecrawl, com leitura pública solicitada sem cache, retornou o conteúdo integral de Get Started e dos termos atuais. Essa leitura resolve a lacuna documental; separadamente, o OAuth e as consultas autenticadas descritas no registro M0 comprovam acesso administrativo. Nenhuma dessas evidências, isoladamente, comprova elegibilidade do produto ou aceite de novos termos. Detalhes e limites no [registro M0](../docs/whatsapp-m0.md).

| Tema | Evidência e consequência para o PRD |
| --- | --- |
| Entrada oficial | O [Get Started indicado pelo usuário](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started), atualizado em 2026-06-16, foi lido integralmente via Firecrawl. Descreve app, portfolio, Messaging account, número/destinatário de teste, webhook e token de system user. Exemplos não comprovam a versão efetiva da conta. |
| MCP oficial de operação | A documentação de [WhatsApp Business Tools MCP](https://developers.facebook.com/documentation/mcp/whatsapp-business-tools-mcp), atualizada em 2026-09-03 e relida nesta execução, descreve setup e diagnóstico. Em 2026-10-20, OAuth concluído, catálogo real de 24 ferramentas e cinco leituras do negócio/app AskHuman verificados. Runtime continua independente; nenhuma ferramenta administrativa de mutação foi chamada. |
| Consentimento e janela | A [Business Messaging Policy](https://business.whatsapp.com/policy) exige opt-in, respeito ao opt-out e template aprovado fora da janela de atendimento de 24 horas, renovada por mensagem do usuário. Recebimento ou leitura de um convite não equivale a resposta. |
| Transporte | A [referência oficial de Messages](https://www.postman.com/meta/whatsapp-business-platform/folder/13382743-ba8d099d-007e-4b52-b9f2-3cf3c60e4fbc) documenta envio por `/{Phone-Number-ID}/messages`, IDs próprios e status via webhook. O [Context Object](https://www.postman.com/meta/whatsapp-business-platform/folder/hysdhqs/context-object), disponível no índice oficial pesquisado, descreve `context.id` para Reply; validar o payload da versão escolhida em teste real. |
| Autenticidade | A [referência oficial de webhook](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/) distingue verify token no GET e assinatura com app secret no POST. O SDK está arquivado; a referência não é recomendação para instalá-lo. |
| Custos | A [documentação técnica de preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), atualizada em 2026-09-30, registra cobrança de service além de franquia mensal e de utility dentro da janela desde 2026-10-01. A página comercial ainda descreve gratuidade e não basta para estimar o piloto. A [política de AI Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers), atualizada em 2026-10-15, tem regime próprio. Faturamento/enquadramento da conta não verificados. |
| Termos atuais | Os [termos Meta](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) e [termos WhatsApp](https://www.whatsapp.com/legal/WhatsApp-Terms-for-WhatsApp-Business-Platform), de 2026-09-23, foram lidos via Firecrawl. Compartilhamento com terceiros (Meta 4.1), AI Providers/treinamento (4.7) e a política de mensagens exigem avaliar o fluxo concreto; leitura não constitui aceite nem autorização para AskHuman. |
| Modelo de contas | A [evolução das contas](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution), atualizada em 2026-09-22, separa ativos de telefone de templates/faturamento/inscrição. IDs WABA existentes passam a designar Messaging accounts; confirmar a fase efetiva da conta antes de alterar configuração ou endpoints. |

**Pendência de produto antes de dados reais:** documentar o enquadramento do fluxo de consulta humana diante das regras de AI Providers, compartilhamento de conteúdo entre participantes e remuneração externa em Solana. A política pública contém restrições sobre compartilhamento entre clientes e facilitação de moedas virtuais. Não se conclui que consentimento, resposta humana ou checkout externo resolvam essas restrições. A decisão deve registrar evidência atual aplicável ao caso, mercados autorizados, restrições e responsável; se necessário, confirmação da Meta.

Essa pendência permite desenvolver e testar contratos com dados sintéticos. Não permite declarar o piloto elegível, prometer aprovação de conta/template ou presumir gratuidade. Não se reutiliza uma exceção territorial de termos antigos como regra vigente.

## 10. Modelo de ameaças resumido

**Ativos:** identidade/destino dos especialistas, conteúdo de perguntas/respostas, autorizações de compartilhamento, consentimentos, credenciais Meta, estados de entrega e, em M6, fundos/autorizações financeiras.

**Atores:** comprador/agente, especialista, operador, backend/workers, Meta e atacante externo ou participante malicioso.

**Fronteiras de confiança:** agente → HTTP/MCP → serviços; serviços → banco/outbox; backend → Graph API; Meta → webhook/inbox; identidade de canal → conta do especialista; operador → MCP administrativo/painel; finanças → Solana.

| Ameaça | Mitigação exigida |
|---|---|
| Webhook forjado ou de outro ativo | HMAC do corpo bruto antes do JSON, validação de WABA/número e verify token separado no GET. |
| Vinculação por impostor, código reutilizado ou disputa de destino | Duas provas autenticadas, hash, expiração, tentativas limitadas, revisão da origem e consumo transacional; conflito não mescla contas. |
| Reply atribuído a outro especialista/pergunta | Namespace + remetente + ID mapeado + finalidade question + especialista/call fixados; sem inferir última consulta. |
| Replay, corrida ou reinício duplica consulta/envio/resposta | Inbox/outbox duráveis, chaves de domínio, claim e locks; nova requestId não contorna resultado incerto. |
| Convite/worker contorna privacidade ou autorização | Envelope exato e digest, dono/versão/prazo revalidados, inspeção contextual vigente antes de persistir como compartilhável/enviar/comprometer. |
| Conteúdo em template, erro ou log expõe dados | Template genérico, logs com códigos/metadados mínimos e projeção pública independente de identidade de transporte. |
| Revogação ou cancelamento perde corrida com fila | Revalidar consentimento e estado no claim/despacho; cancelar itens não enviados sem reativação por aceite tardio. |
| Status read usado para fabricar aceite/feedback/trabalho | Estado de domínio separado; aceite correlacionado e recibo autenticado do autor real. |
| Token/sessão administrativa vazam ou envio administrativo burla gates | Secrets somente no servidor, permissões mínimas, rotação e OAuth separado; nenhum conteúdo real de consulta por caminho administrativo. |
| Dois canais criam trabalho ou pagamento concorrente | Mesmo expert_id, reserva/rechecagem atômica e canal fixado; contrato financeiro existente preservado. |
| Desativação abandona operações/fundos | Parar novos despachos mantendo recepção/reconciliação de operações iniciadas; recuperação financeira explícita em M6. |

**Suposições e riscos residuais:** conta do especialista pode ser comprometida; a Meta é um provedor externo e pode restringir ativos; conteúdo autorizado entregue ao agente pode ser copiado. Autenticação do canal não certifica qualificação profissional. Registrar responsáveis e revisão das decisões operacionais em M0/M5.

### Privacidade, retenção e custos

Identidade de canal é dado privado de transporte. Número, `wa_id`, nome de perfil WhatsApp e IDs empresariais não passam para MCP/API pública, feedback, relatório ou inferência de identidade. A preferência de divulgar contato não publica o destino WhatsApp automaticamente.

O aviso de participação deve explicar que perguntas/respostas transitam pela Meta e que o texto autorizado de uma resposta pode ser entregue ao agente externo, conforme os gates e termos aplicáveis. Consentimento para convites não é licença irrestrita do conteúdo nem autorização para treinamento de modelos. Não alegar confidencialidade ponta a ponta entre especialista e agente, eliminação de cópias externas ou conformidade integral apenas por usar Cloud API.

Preservar o analisador contextual nativo já exigido pelo produto. Sem revisor ativo ou parecer válido, novos envios e compromissos permanecem bloqueados. Mudança de canal, template, destinatário, aviso ou conteúdo invalida a aprovação que não cubra o envelope final. O template genérico também requer revisão do envelope/política; não carregar conteúdo rejeitado em variáveis de template ou erros.

Proposta para novos dados de transporte: não guardar o corpo bruto do webhook após a validação; inbox/outbox mantêm somente o conteúdo mínimo aprovado/necessário até processamento/reconciliação, por no máximo trinta dias. Na conclusão, eliminar cópias de transporte e reter chaves/tombstones mínimos de deduplicação pelo horizonte de retry/reconciliação documentado. Retenção de cadastro, consentimentos, histórico e evidência financeira segue políticas próprias, sem herdar automaticamente esse prazo.

Antes de dados reais, definir início dos prazos, exceções de disputa, retenção de tombstones, backups, acesso do operador, exclusão verificável e tratamento do ambiente nativo. Os trinta dias já confirmados para dossiê/feedback não comprovam implementação de descarte dos novos dados. Nenhuma exclusão automática é ativada por este PRD.

O custo operacional é separado do fundo do especialista:

`custo do canal = mensagens cobradas por categoria/mercado + infraestrutura + eventual tarifa contratada de provedor`

O recorte usa Cloud API direta, sem BSP obrigatório por decisão arquitetural. A [tabela técnica vigente da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) deve ser consultada para os mercados efetivamente usados; registrar versão/data da tarifa e conferir faturamento. Verificar também o regime específico de [AI Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers) quando aplicável. Não assumir custo zero com base na janela de atendimento ou na página comercial divergente. Campos de planejamento não definidos ficam adiados nesta preparação conforme orientação do usuário de 2026-10-20, sem autorizar gasto ou alterar o orçamento do comprador.

Limite de gasto com mensagens é do operador, separado de `ASKHUMAN_TOTAL_BUDGET` e da autorização financeira do comprador. Atingi-lo bloqueia novos convites/saídas cobradas explicitamente; não deduz USDC do especialista, altera cotação ou fecha uma investigação silenciosamente. Não inferir custo real apenas do número de tentativas HTTP.

## 11. Critério de sucesso

Demonstrar, após resolver M0 e obter autorização para o piloto, o ciclo completo sem intervenção manual no transporte:

Agente escolhe especialista → convite genérico se a janela estiver fechada → aceite autenticado → revalidação dos gates → pergunta enviada → especialista usa Reply → resposta atribuída e liberada → agente consulta, retoma e envia follow-up → histórico/relatório preservam autoria → encerramento e feedback seletivo mantêm as regras de privacidade.

No cenário alternativo, convite não aceito expira sem call fictícia, pergunta de domínio ou escrow. Entrega incerta permanece explícita até reconciliação, sem reenvio cego. Em M6, repetir com depósito verificado, retenção até liquidação e recuperação/reembolso conforme o contrato financeiro.

### Critérios de aceitação

Cada critério exige implementação, verificação e confirmação explícita do usuário. A4, C1, C2 e D7 foram marcados após a solicitação de 2026-10-20, com evidências e limites registrados na seção 8; os demais permanecem abertos.

#### Conta, consentimento e compatibilidade

- [ ] A1 — Conta somente WhatsApp pode concluir cadastro, confirmar participação gratuita e entrar no catálogo sem Telegram fictício; dados privados não se tornam públicos.
- [ ] A2 — Vinculação exige as duas provas, rejeita desafio expirado/reutilizado e destino já vinculado; mantém conta, alias, carteira, preferências e histórico.
- [ ] A3 — Opt-in tem evidência versionada; STOP interrompe convites e despachos pendentes; retomada exige consentimento novo.
- [x] A4 — Telegram mantém cadastro, comandos, consultas, pagamentos, identidade, perfil e feedback; nenhuma consulta muda de canal silenciosamente.

#### Convites, janela e privacidade

- [ ] B1 — Fora da janela, somente template aprovado é enviado; entrega/leitura não libera pergunta; aceite autenticado correlacionado permite continuar.
- [ ] B2 — Convite duplicado, cancelado, expirado, de outro especialista ou de versão anterior não cria rodada; mudança de pergunta exige nova inspeção.
- [ ] B3 — Sem parecer contextual válido nenhum conteúdo é compartilhado nem novo compromisso financeiro criado, inclusive por caminho assíncrono.
- [ ] B4 — Template sem aprovação, idioma incompatível, limite operacional ou capacidade indisponível produzem erro explícito e não acionam outro canal.

#### Transporte e atribuição

- [x] C1 — GET inválido e POST sem assinatura/com assinatura inválida são rejeitados; WABA/número estrangeiros não processam resposta.
- [x] C2 — Lote com vários itens, reentrega e reinício resultam em uma gravação por evento; falha do banco não produz confirmação prematura.
- [ ] C3 — Reply da pergunta inicial e do follow-up preservam origem; resposta atrasada não encerra pergunta atual; remetente errado não passa.
- [ ] C4 — Texto solto, Reply a convite/aviso, mídia, reação e ID não suportado não viram resposta; orientação não duplica em retry.
- [ ] C5 — Timeout após aceite HTTP, crash antes de gravar ID e eventos fora de ordem preservam incerteza/evidência sem reenvio cego; claim não pode ser burlado com novo requestId.
- [ ] C6 — Envelope excessivo falha antes do envio/compromisso sem truncamento; dois canais respeitam a exclusão de consultas abertas por especialista.

#### Domínio, operação e piloto

- [ ] D1 — Convite pendente não retorna call fictícia nem cria escrow; polling/cancelamento exigem dono correto e são idempotentes.
- [ ] D2 — Fluxo gratuito completo passa por consulta, Reply, get_answer, follow-up, retomada e fechamento, mantendo privacidade/atribuição.
- [ ] D3 — Feedback só sai após seleção e inspeção; status read não substitui recibo autenticado nem transforma feedback privado em compartilhado.
- [ ] D4 — Secrets e identificadores privados não aparecem em logs/MCP/relatórios; retenção, exclusão, suporte e limites operacionais têm evidência verificável.
- [ ] D5 — Piloto real tem enquadramento documentado, templates/ativos aptos, consentimentos e preço vigente verificados; pendências impedem declaração de aprovação.
- [ ] D6 — Na fase paga, aceitação precede cotação/depósito; pergunta exige depósito verificado; falha/expiração segue recuperação existente e resposta paga permanece retida até liquidação.
- [x] D7 — Procedimento administrativo distingue o MCP da Meta do MCP AskHuman e do token de runtime; registra catálogo/acesso observados ou indisponibilidade explícita, e não usa envio administrativo para contornar os gates do backend.

### Validação, métricas e liberação

Testes de integração usam banco isolado terminando em `_test`, nunca o banco real. Fixtures exercitam payloads assinados, duas identidades empresariais, especialistas distintos, ambos os canais e falhas de entrega. Testes controlados de transporte não são apresentados como prova de entrega real na Meta.

Antes de concluir o piloto:

1. Executar cadastro novo e vínculo de conta, recusa/retomada de consentimento e conflito de identidade.
2. Demonstrar janela aberta e fechada, template aprovado, aceite, expiração e template pausado/rejeitado. O relógio derivado pode ser simulado em testes; o cenário real fora da janela precisa de evidência própria.
3. Demonstrar pergunta inicial, follow-up, resposta atrasada, mensagem solta e especialista incorreto, sem misturar consultas.
4. Repetir webhook, reiniciar worker e simular perda de acknowledgement/status fora de ordem; comprovar ausência de resposta/convite/pagamento duplicados.
5. Demonstrar bloqueio por inspeção ausente, conteúdo alterado, limite de envelope, consentimento revogado e teto de mensagens.
6. Conferir histórico/relatório e feedback seletivo; verificar que telefone, nome de perfil e IDs não vazam.
7. Para M6, usar ambiente financeiro isolado antes de transação real; cobrir aceite demorado sem fundos presos, depósito seguido de janela fechada, entrega incerta, resposta fora do prazo, liquidação e reembolso.
8. Revisar o diff e documentação para divergências entre comportamento implementado, evidência sintética e resultado observado na Meta. Seguir `askhuman-post-change` para código/preview afetados.

Métricas: convites solicitados/aceitos/expirados/recusados, latência até aceite, tempo até resposta, status de saída, falhas por código, idade da fila, duplicatas suprimidas, mensagens sem Reply, bloqueios de privacidade, opt-outs e custo confirmado por categoria/mercado. Não usar corpo de mensagem como label nem coletar recibos de leitura como prova de trabalho humano.

Meta de correção do piloto: nenhuma mistura de destinatários/perguntas, exposição indevida, operação duplicada ou falha ocultada. Amostra pequena não demonstra taxa de disponibilidade de produção. Tamanho sugerido: dois a cinco especialistas consentidos, após autorização e dependências resolvidas; não garante proteção contra restrição de conta.

Desativação operacional deve parar novos convites e despachos, preservando recebimento/reconciliação das operações já iniciadas. Não redirecionar pendências ao Telegram nem abandonar escrows. Deploy e migração em produção são entregas separadas, somente mediante solicitação e aprovação expressas para a release concreta.

## 12. Próximos passos fora desta fase

Fora desta fase: comprador pelo WhatsApp, mídia/OCR/áudio, grupos e chamadas, WhatsApp Flows, painel web completo, múltiplas WABAs/Embedded Signup, coexistência com Business App e integração por transportes não oficiais. Answer Validation Gate, reputação, Knowledge Objects, matching automático e evoluções financeiras continuam nos PRDs próprios; mainnet e remuneração real não são habilitadas por esta reorganização.

### Decisões ainda necessárias

- Quem registra o enquadramento vigente da Meta e resolve o uso de conteúdo entre especialista e agente externo?
- Quais ativos e mercados serão usados e qual será o teto de gasto operacional em moeda fiduciária?
- Qual categoria a Meta aprovará para o convite, e quais status/eventos a versão fixada realmente entrega?
- Os valores propostos de quinze minutos por convite e dez minutos por desafio são adequados ao piloto?
- Quais horizontes de retry, reconciliação, tombstones e backups permitem exclusão verificável sem duplicação?
- Quem oferece suporte/recuperação de conta e reconcilia entregas incertas antes de M5?

Essas perguntas não impedem revisar ou desenvolver a especificação com dados sintéticos. Respostas, implementação e evidências devem atualizar este documento e `WORKLOG.md`; checkboxes só recebem marcação após confirmação do usuário.
