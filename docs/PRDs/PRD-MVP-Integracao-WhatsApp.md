# PRD — MVP: Integração do WhatsApp como canal do especialista


**Current interaction contract:** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions) supersedes the historical mandatory Reply, immediate answer submission and question-resend descriptions below. The revised session flow is implemented and verified locally; revised real-channel/financial validation and explicit user acceptance remain pending. Earlier checked criteria preserve their original accepted scope.

**Produto:** AskHuman
**Data:** 2026-10-21
**Transporte escolhido:** Baileys, conectado a uma conta WhatsApp existente como dispositivo vinculado.
**Status:** M0 concluído e confirmado pelo usuário em 2026-10-21: pareamento real, teste fixo recebido no celular, restauração após reinício, desconexão/reconexão controlada e revogação real. A sessão original está revogada e preservada. A nova sessão M1/M2 foi pareada em diretório separado e verificada no runtime durável real: conta/banco/vínculo consistentes, reconexão controlada e restauração sem QR, sem envio. As implementações locais de M1/M2 e suas verificações sintéticas foram confirmadas pelo usuário. O vínculo iniciado no Telegram agora dispõe de LINK durável no WhatsApp, revisão, confirmação e consulta de estado na origem; a conta externa já comprovou posse por LINK e o transporte real de M2 passou com envio único, entrega, leitura, Reply exato e persistência após reinício. M2 foi concluído e confirmado pelo usuário; o vínculo de M1 com um cadastro existente permanece pendente. M3 está implementado localmente: cadastro WhatsApp sem Telegram, revisão por Reply exato, participação gratuita confirmada, consentimento versionado, STOP/START e convites genéricos com aceite autenticado. O usuário aceitou a implementação de M3 em 2026-10-22, após cadastro, participação gratuita, consentimento, STOP/START e reinício reais. As etapas reais de convites M3 e consulta gratuita M4 foram verificadas em 2026-10-24 no recorte e limites registrados abaixo, incluindo inspeção nativa coordenada pelo agente do usuário; foram aceitas explicitamente em 2026-10-24 com essas ressalvas. The user accepted the completed local M4/M6 implementation and M5 operational preparation on 2026-10-23. Eight implementation criteria are checked; real free consultation acceptance was confirmed on 2026-10-24 within the documented limits; pilot and paid acceptance remain pending.

## 1. Decisão e contexto

O usuário decidiu em 2026-10-21 usar Baileys porque o onboarding empresarial solicitado pela Meta é inviável nesta fase do projeto. Essa é a decisão operacional do projeto; não redefine como requisito universal a constituição de empresa para todos os recursos de teste da Meta. A documentação consultada anteriormente mantém a isenção de método de pagamento dos ativos de teste.

Baileys substitui a Cloud API como direção da conexão e automação WhatsApp. A biblioteca usa a conexão de dispositivo vinculado de uma conta WhatsApp existente, com pareamento e credenciais próprias. O número de teste fornecido pela Meta, token Graph, App Secret, webhook HTTPS e MCP administrativo da Meta não fazem parte desse novo caminho.

A especificação anterior, todos os resultados da Meta e as marcações anteriormente confirmadas foram preservados no [arquivo histórico Cloud API](../whatsapp-cloud-api-archive.md). A troca de transporte não apaga essas evidências nem transfere uma verificação Cloud API para Baileys. O [registro M0 anterior](../whatsapp-m0.md) continua histórico. Procedimento atual: [Baileys development connection](../whatsapp-baileys.md).

A conexão não oficial não oferece garantia de disponibilidade ou de aceitação pela plataforma. Sessão revogada, mudança de protocolo e restrição da conta são estados operacionais explícitos. Não implementar rotação de contas, evasão de limites, disparos em massa ou tentativas para contornar restrições.

## 2. Objetivo e contratos preservados

Permitir ao especialista participar pelo WhatsApp, sem exigir Telegram, preservando autoria, privacidade, continuidade e controle financeiro. O comprador e o agente continuam usando HTTP/MCP.

Permanecem obrigatórios os contratos de [produto](../../PROJETO.md), [MVP Telegram](PRD-MVP-Hackathon-Telegram.md), [interação](PRD-Melhoria-Interacao-Especialista-Agente.md), [privacidade/cobrança](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md) e [pagamentos Solana](PRD-MVP-Pagamentos-Solana.md):

- Mesmo expert_id, alias, histórico, carteira e preferências; nenhum Telegram ID fictício.
- Destino e canal fixados por consulta; preferência afeta consultas futuras.
- Vinculação exige prova autenticada dos dois lados e confirmação da origem; telefone declarado não comprova posse.
- Exclusão de consultas abertas entre canais, incluindo corridas de aceite/convite.
- Inspeção contextual válida do envelope exato antes de compartilhar ou comprometer dinheiro.
- Reply atribuído à pergunta exata; texto solto nunca vira resposta da última consulta.
- Consentimento versionado, STOP/START, divulgação seletiva, feedback privado e recibos explícitos.
- Aceitação de transporte, entrega, leitura, resposta liberada e consumo pelo agente são fatos distintos.
- Pagamento, retenção, liquidação e reembolso mantêm os contratos existentes; fase paga separada.
- Falhas não trocam para Telegram ou Cloud API, não reenviam cegamente e não fabricam sucesso.

O piloto gratuito continua exigindo escolha autenticada de não cobrar em ambiente isolado. Não alterar PAYMENTS_ENABLED da instalação existente para viabilizá-lo.

## 3. Escopo

Primeiro recorte: uma conta WhatsApp do operador, um dispositivo vinculado ativo, conversas individuais de texto e Reply. Cadastro, comandos, convites e consultas devem usar os mesmos serviços de domínio.

Ficam fora: grupos, broadcasts, newsletters, campanhas, leitura/importação do histórico pessoal, mídia, chamadas, alterações de agenda/contatos, atendimento do comprador pelo WhatsApp e envio de consultas por ferramentas administrativas.

O M0 implementado neste momento é um diagnóstico local: pareamento, estado de conexão e uma mensagem fixa para a própria conta vinculada, solicitada pelo operador. Não cadastra especialistas, aceita consultas, responde automaticamente ou processa pagamentos.

## 4. Arquitetura alvo

```text
Agente / MCP / API
→ serviços de consulta, identidade, privacidade e finanças
→ consentimento + convite + outbox + mapeamento exato
→ adaptador Telegram ou adaptador Baileys explicitamente selecionado
→ especialista humano
→ evento da sessão Baileys autenticada
→ inbox durável
→ worker de domínio.
```

### Fronteiras

| Superfície | Contrato |
| --- | --- |
| Processo Baileys | Processo persistente com ciclo de conexão/desconexão; nenhum webhook público necessário. |
| Sessão | Credenciais e chaves privadas fora do repositório; um proprietário do estado por vez. QR é credencial temporária, exibida somente ao operador local. |
| Conta | Namespace de sessão estável e identidade da conta vinculada fixados. Reparear outra conta não herda especialistas ou consultas. |
| Identificadores | JIDs de telefone e LID são opacos; sem converter Cloud IDs, reconstruir telefone ou associar identidades por heurística. |
| Entrada | Eventos da sessão correta; somente mensagens novas, individuais e suportadas. Histórico e mensagens próprias não são respostas de especialistas. |
| Reply | Validar stanzaId, contexto, conta, chat e autor contra o mapeamento persistido. Convites/avisos não são perguntas respondíveis. |
| Saída | Outbox durável e gates de domínio antes de sendMessage; nenhum envio direto de consulta pelo painel M0. |
| Evidência | Receipt/status exatos, sem deduzir aceite ou resposta a partir de leitura. Eventos antecipados aguardam reconciliação. |
| Falha | Reconexão limitada, sessão revogada explícita, envio incerto sem reenvio automático e desligamento controlado. |

As migrações aditivas 020/021 e o contrato ChannelTransport são bases existentes. M1 acrescenta 022; M2 acrescenta 023, normaliza eventos diretamente da sessão e separa as políticas de destino, janela e erro da Cloud API nas fronteiras de inbox/outbox. Não simula webhooks assinados da Meta. M3 acrescenta a migração aditiva 024, serviços de participação/convites e respostas duráveis a comandos autenticados. M4/M6 add migration 025 for single-use invitation consumption, pinned consultations, domain output, answer provenance, feedback receipts and operator controls. Shared consultation and financial services remain authoritative; paid Baileys capability requires its own explicit flag.

## 5. Autenticação, operação e segurança

M0 usa QR em uma página HTTP ligada apenas a 127.0.0.1. O operador escaneia pelo menu Linked devices do próprio WhatsApp. Nenhum pareamento acontece por token Graph, telefone de teste Meta ou credencial publicada no chat.

- Diretório privado de desenvolvimento fora do projeto, protegido pelo perfil de usuário do sistema.
- Trava exclusiva de processo sobre a sessão; trava órfã exige verificar o proprietário antes de removê-la.
- Persistir atualizações de credenciais; falha de gravação bloqueia a conexão.
- Não apagar credenciais automaticamente após logout, erro ou troca de conta.
- QR apenas em memória, sem logs, arquivos de imagem, screenshots ou evidência compartilhada.
- Painel local sem CORS amplo, com validação de Host/Origin, token por ação, no-store e proteção de enquadramento.
- Sem sincronização deliberada de histórico completo, presença online automática ou auto-resposta.
- Reconectar apenas erros reconhecidos, com espera e limite; revogação exige ação do operador.
- Parar o teste fecha o socket sem fazer logout da conta principal; revogação é uma operação distinta.
- Nenhum túnel público para o painel de pareamento.

O armazenamento multi-file desta primeira conexão é de desenvolvimento. Antes de piloto com participantes, são necessários armazenamento de chaves adequado à operação, exclusividade entre processos, recuperação, backup protegido e retenção/exclusão documentadas.

## 6. Convites e ciclo de consulta

As regras técnicas de template aprovado e janela de 24 horas da Cloud API não são transportadas como requisitos técnicos de Baileys. Isso não elimina consentimento ou regras de uso da plataforma e não autoriza spam.

O contrato de produto é um convite de texto genérico, sem conteúdo da pergunta, com referência opaca, expiração e aceite autenticado/correlacionado. O primeiro recorte exige esse aceite antes de uma nova consulta. Follow-up de consulta ativa revalida o consentimento e todas as autorizações aplicáveis.

Texto proposto em inglês: “A new AskHuman consultation is available. Reply to review it. Send STOP to pause invitations.” Não depender de botões ou templates da Cloud API.

1. Agente prepara pergunta; inspeção contextual aprova o envelope/destino/finalidade.
2. Serviço persiste convite vinculado ao proprietário, requestId, identidade, versão/digest e prazo.
3. Outbox envia apenas o convite genérico; repetição recupera a mesma operação.
4. Especialista aceita por Reply ao convite correto; mensagem solta ou read não bastam.
5. Serviço revalida proprietário, consentimento, disponibilidade, prazo, versão e inspeção.
6. Cria consulta/pergunta real com destino fixado; na fase paga, preserva cotação/autorização/depósito anteriores ao envio.
7. Outbox envia a pergunta e persiste o ID externo exato. Resultado incerto exige reconciliação.
8. Reply da identidade correta é atribuído à pergunta mapeada e passa pelos gates de domínio.
9. get_answer, histórico, retomada e relatório expõem somente resposta liberada e divulgação vigente.
10. Interrupção, feedback e follow-up mantêm autoria e referência originais.

Sem aceite, convite expira sem consulta fictícia, pergunta de domínio ou escrow. STOP revoga novos convites/despachos, inclusive itens pendentes; não muda cobrança, apaga histórico ou liquida fundos. START exige revisão e confirmação de novo consentimento. Respostas atrasadas preservam origem e prazos originais.

M3 implementa REGISTER, REGISTER RESTART, HELP, PROFILE, SETTINGS, BACK, CANCEL, CHARGE OFF, START, STOP e CONFIRM em inglês, com `/` opcional. Campos e CONFIRM exigem Reply ao prompt/revisão atual; comandos globais são enviados sem Reply. LINK <code> continua usando a prova durável e a revisão/confirmação na origem Telegram. Operações pagas e checkout de identidade não são habilitados por este recorte.

## 7. Dados, privacidade e contratos públicos

Identidade de transporte, telefone, JID/LID, nome de perfil e chaves ficam privados; não entram no catálogo MCP/API ou nos relatórios públicos. O aviso de participação deve explicar trânsito pelo WhatsApp/Meta, tratamento local da sessão e compartilhamento autorizado da resposta com o agente. Não prometer confidencialidade entre especialista e agente nem exclusão de cópias externas.

Persistir apenas eventos mínimos necessários e conteúdo autorizado. Antes de participantes reais, verificar retenção, tombstones, descarte, backups e acesso de suporte. Sessão de dispositivo vinculado pode receber dados pessoais além do escopo do produto; não importar ou reutilizar esses dados.

Preservar nomes/argumentos existentes de API/MCP. Convite pode retornar awaiting_expert_acceptance, invitationId opaco e expiresAt, sempre restritos ao proprietário. Nunca retornar call_id fictício. Status de transporte não substitui estado de domínio. Baileys não altera o orçamento do comprador, preços, carteiras ou autorizações financeiras.

## 8. Milestones atuais

As confirmações anteriores e seus limites permanecem no arquivo histórico. Nenhuma prova Cloud API é transferida automaticamente para o novo adaptador. Marcar itens somente após confirmação do usuário.

**Avanço sem sessão ativa:** após a conclusão de M0 e a revogação da sessão de teste, implementação e testes sintéticos de M1–M4 podem continuar. Identidades, adaptador, persistência, consentimento, convites e o ciclo gratuito podem ser desenvolvidos com sockets/eventos simulados e banco isolado. A validação integrada continua exigindo nova sessão ativa e suas próprias evidências reais antes de declarar o fluxo pronto. M5 exige conta pareada e participantes/ambiente autorizados. Componentes financeiros de M6 também podem receber preparação e testes isolados, mas não constituem liberação paga ou substituto para a validação real anterior.

### M0 — Conectar e validar a sessão de desenvolvimento — Concluído

**Conclusão confirmada pelo usuário em 2026-10-21:** infraestrutura, testes sintéticos e ciclo real foram verificados. O operador confirmou pareamento, recebimento do teste fixo e remoção do dispositivo, e autorizou marcar os três itens restantes e M0 como concluído. Foram observados restauração após reinício sem QR, desconexão/reconexão controlada e revogação terminal. O transporte registrou `accepted`, sem receipt de entrega/leitura observado; o recebimento foi confirmado separadamente no celular. O painel local permanece ativo em `logged_out`, com envios bloqueados e credenciais revogadas preservadas. A conclusão não comprova o fluxo integrado dos milestones seguintes.

- [x] Registrar decisão, versão/dependências e procedimento de pareamento/encerramento.
- [x] Preparar sessão privada fora do projeto, trava exclusiva e página local de QR.
- [x] Parear a conta escolhida pelo operador e observar conexão real.
- [x] Executar teste fixo para a própria conta e distinguir aceitação de entrega/observação no telefone.
- [x] Verificar em testes sintéticos desconexão, revogação, gravação de credenciais, reconexão limitada, envio incerto e isolamento do painel.
- [x] Verificar na conta pareada restauração de sessão, desconexão/reconexão, revogação e persistência efetiva das credenciais.
- [x] Registrar evidência mínima de preflight, testes sintéticos e prontidão local do QR, sem QR, chaves, conversa ou identificador pessoal.

Evidências: [procedimento Baileys](../whatsapp-baileys.md), [testes de sessão/painel](../../test/whatsapp-baileys.test.ts) e [worklog](../../WORKLOG.md). A execução inicial passou 20 testes; o check de dependências e a prontidão HTTP do QR também foram observados. Esses registros iniciais eram sintéticos; as evidências reais e a verificação ampliada estão documentadas abaixo.

**Evidência real adicional em 2026-10-21:** `pair-success` seguido de `connected`; novo processo conectado sem QR; um envio manual fixo com estado `accepted` e recebimento confirmado pelo operador. A primeira rejeição de QR não teve causa conclusiva e desapareceu após reinício/nova tentativa, sem alterar a biblioteca. Corrigido o painel para bloquear páginas de uma execução anterior e preservar erros de ação, sem enfraquecer Host/Origin/token. Isso não comprova Reply/receipts nem o runtime durável de M2.

**Recuperação real em 2026-10-21:** `npm run whatsapp:baileys -- --verify-reconnect` restaurou as credenciais persistidas, fechou o WebSocket real e observou uma reconexão sem QR, com arquivo de vínculo idêntico e nenhum envio. O processo encerrou e liberou a trava; a execução normal seguinte restaurou a conexão novamente. O check falha se precisar parear, encontrar revogação, alterar o vínculo ou exceder o prazo. A verificação final passou 60 testes unitários, TypeScript e lint focado. Esse check cobre interrupção controlada do transporte; não comprova recuperação de toda indisponibilidade física da rede.

**Revogação real em 2026-10-21:** após o operador remover o dispositivo no WhatsApp, o painel registrou `logged_out`, `BAILEYS_SESSION_REVOKED`, `qrAvailable=false` e `canSendTest=false`. Uma chamada autenticada ao teste foi recusada com HTTP 409 / `BAILEYS_NOT_CONNECTED`, antes de qualquer envio. Após nova observação separada por 20 segundos, o estado continuava revogado e o contador de reconexões permanecia zero. Os arquivos de credenciais e vínculo continuam presentes; não houve exclusão, novo QR, troca de conta ou tentativa automática de pareamento. Isso encerra a verificação técnica de M0, sem comprovar o fluxo de domínio de M1–M4.

### M1 — Identidade e contratos compartilhados

**Estado da validação real:** conta/namespace fixados e restauração foram verificados no runtime durável. A segunda conta comprovou posse por LINK autenticado; seu identificador observado é LID e participou do envio, receipts e Reply exato registrados em M2. A identidade criada é uma fixture de diagnóstico consentida, sem Telegram ID. Falta verificar a jornada de vínculo autenticado com um cadastro existente e confirmação na origem para concluir M1. O usuário confirmou que este especialista usará somente WhatsApp e não possui cadastro Telegram a vincular; essa prova entre canais exige outro cenário elegível. O cadastro WhatsApp completo pertence a M3 e não exige criar Telegram para este participante. A exclusão de mensagens próprias permanece ativa; a prova de posse da fixture não equivale ao vínculo entre cadastros.

**Conclusão parcial confirmada pelo usuário em 2026-10-21:** os quatro itens de implementação local abaixo estão concluídos e verificados sinteticamente. As marcações não comprovam integração da jornada no telefone nem vínculo com conta real; M1 permanece aberto para essas pendências.

**Implementação local em 2026-10-21:** migração aditiva 022, namespace aleatório `baileys:<uuid>` e conta fixados na sessão, JIDs/LIDs distintos, serviço de vínculo autenticado nos dois sentidos, substituição explícita de identidade WhatsApp e preferência futura com auditoria privada. Substituição exige encerrar consultas existentes e reconciliar envios em andamento/incertos; mantém referências históricas e cancela saídas ainda pendentes. Envios, Replies e recibos Telegram usam a identidade fixada na consulta. O banco serializa criações por especialista e preserva a exclusão de consultas abertas entre canais. O complemento abaixo conecta os comandos de origem Telegram ao inbox de M2; cadastro, comandos de origem WhatsApp e aceite de convites continuam em M3. A fronteira de identidade não cria um fluxo de consultas Baileys. Procedimento e limites: [contratos M1](../whatsapp-baileys.md#m1-identity-and-shared-contracts).

**Evidência sintética:** 287 testes passaram em 14 suítes, em banco PostgreSQL local recém-criado e isolado, incluindo regressões de Telegram, pagamentos, privacidade e interações. TypeScript, lint geral, build completo e preflight Baileys passaram. Migrações 020/021 foram preservadas; as quatro marcações locais de M1 foram autorizadas pelo usuário após essa verificação. Resultados e limites estão no [worklog](../../WORKLOG.md); não comprovam conta pareada ou vínculo real.

**Complemento de implementação em 2026-10-21:** `/link`, `/link_review`, `/link_confirm` e `/link_status` no chat privado autenticado do Telegram usam o serviço de identidade e deduplicam o update na mesma transação. O inbox Baileys admite remetente sem consentimento somente para um código LINK válido e não respondido por Reply; grava apenas seu hash e o worker revalida a prova. A confirmação continua na origem e não ativa consentimento, preferência ou consultas. Código/avisos recebem uma tentativa de envio, sem persistir o segredo em notices; falha de aviso é explícita e `/link_status` permite verificar uma confirmação já salva. O fluxo inverso iniciado no WhatsApp e comandos de substituição permanecem em M3. A verificação no telefone e a aceitação destas mudanças ainda não foram realizadas.

**Evidência real parcial em 2026-10-21:** a nova sessão autenticou e manteve o mesmo namespace/conta em disco e no banco isolado durante a reconexão e a restauração do runtime M2. O identificador da própria conta observado é do tipo PN; nenhum LID/remetente externo ou vínculo de duas contas foi presumido. Corrigida a prontidão de QR em rc14 para usar `me`/conta assinada, com decodificação protobuf dos campos persistidos, comparação ao vínculo e autenticação real obrigatória; `registered=false` não indica ausência de pareamento QR. Nenhuma credencial foi alterada manualmente e nenhuma checkbox foi marcada.

- [x] Preservar as migrações/backfill já confirmados, com regressão Telegram.
- [x] Implementar namespace e conta fixados por sessão, JIDs/LIDs e troca autenticada de identidade, com verificação sintética.
- [x] Integrar nos serviços de domínio vínculo de dois lados, preferência futura e exclusão de consultas entre canais, com testes sintéticos de concorrência.
- [x] Migrar consumidores legados de consulta sem IDs Telegram artificiais ou associação por telefone, mantendo os comandos específicos do provedor até M3.
- [ ] Integrar os eventos duráveis de M2 e os comandos LINK/revisão/confirmação de M3 à jornada de vínculo no telefone; o aceite de convites também permanece em M3.
- [x] Após o pareamento de M0, validar namespace/conta fixados, JIDs/LIDs efetivamente observados e posse da conta externa por LINK autenticado.
- [ ] Validar vínculo autenticado dos dois lados com um cadastro existente e confirmação na origem.

### M2 — Transporte Baileys durável — Concluído

**Ajuste de escopo em 2026-12-03 — reconexão com espera crescente (decisão do responsável):** previsto: no máximo três tentativas rápidas (1, 3 e 10 s) por vida da sessão, e depois o estado `disconnected` até o fechamento da janela às 21:00, sem aviso. O contador nunca zerava: depois de três reconexões na vida da sessão o worker parava de vez até a janela seguinte. Isso é compatível com os `BAILEYS_CONNECTION_CLOSED` do journal de 23/11 (23:10 UTC) e 25/11 (23:09 UTC, depois de exatamente três reconexões nesse dia), que deixaram o canal parado até as 21:00 (Brasília); é uma inferência, pois o código do fechamento não era registrado. O mesmo silêncio tornou o incidente de 01 a 03/12 mais longo (até 12 h por fechamento). Pedido: “prossiga com as pendências”, com a escolha explícita de **tentar de novo com espera crescente**. Agora, nos fechamentos que podem acabar sozinhos (reinício exigido, conexão fechada ou perdida, tempo esgotado, serviço indisponível), a sessão espera 1, 3 e 10 s, depois 1, 5 e 15 min, e depois 15 min entre tentativas enquanto viver; a parada das 21:00 cancela a espera. O contador volta ao início só depois de 60 s de conexão aberta, para uma conexão que fecha de novo logo não martelar o WhatsApp. Cada tentativa registra o próprio resultado no journal. Continuam **sem nova tentativa**: logout (`BAILEYS_SESSION_REVOKED`), conta aberta em outro aparelho ou processo (440, agora `BAILEYS_CONNECTION_REPLACED`, para não disputar a conexão), versão do cliente recusada (405, que repetir não corrige) e os demais códigos, inclusive fechamento sem código. Verificação local: 5 testes novos e 24 de 24 no arquivo, 16 arquivos e 251 testes de WhatsApp, worker e runtime, 4 de 4 mutações mortas (a quinta, `clearTimeout` no `stop()`, é equivalente porque `connect()` já recusa sessão parada), `tsc`, `lint` e `build` limpos. Nenhum alerta ativo foi criado: o responsável escolheu só a nova tentativa. **Publicado em 03/12/2026 às 14:32 (Brasília) na imagem do worker** `sha256:ef2549ad…` (commit `7bfb37f`, autorizado pelo responsável): `/ready` 200, `BAILEYS_CONNECTED` com a mesma sessão e sem QR, pin inalterado, um lease e 0 erros em 5 min; não exercitado com queda real. **Sem aceite**; o aceite histórico do transporte M2 fica preservado. Evidência: WORKLOG, “Reconexão do WhatsApp com espera crescente”.

**Ajuste de escopo em 2026-12-03 — versão do cliente WhatsApp (defeito em produção):** o previsto era o Baileys anunciar a versão do WhatsApp Web embutida na biblioteca (7.0.0-rc14). Em 01/12/2026 o WhatsApp passou a recusar essa versão no handshake com o status 405; o worker na AWS, com sessão válida e banco saudável, fez `BAILEYS_CONNECTING` e `BAILEYS_CONNECTION_CLOSED` na abertura de cada janela (01, 02 e 03/12) e não conectou mais (última conexão em 30/11/2026 às 23:50 UTC; `/ready` 503 e nenhuma consulta entregue por WhatsApp no período). Medição: com a versão embutida o handshake sem conta deu 405; com `[2, 3000, 1056491763]` o servidor aceitou e entregou o QR. Agora o produto e o painel anunciam uma versão fixada (`WHATSAPP_WEB_VERSION`), o 405 vira o código `BAILEYS_CLIENT_VERSION_REJECTED` (antes caía em `BAILEYS_CONNECTION_CLOSED`, sem causa) e `npm run whatsapp:baileys -- --check-handshake` prova o aceite sem conta nem sessão. Motivo: a recusa não era da conta nem da sessão, então o pareamento por QR não a resolveria. Verificação local: 86 testes de 4 suítes, `tsc` e `lint` limpos, handshake real aceito e mutação (sem a versão) recusada com exit 1. **Publicado em 03/12/2026 às 11:51 (Brasília) na imagem do worker** `sha256:4f83696f…` (commit `3d7906a`, autorizado por “prossiga”): `/ready` 200, `BAILEYS_CONNECTED` com a mesma sessão e sem QR, pin inalterado, um lease e 0 erros em 10 min; entrega real de mensagem e estabilidade na próxima janela **não verificadas**. **Sem aceite**; o aceite histórico do transporte M2 fica preservado. Evidência: WORKLOG, “Incidente: worker WhatsApp sem conexão por versão do cliente rejeitada”.

**Ajuste de escopo em 2026-10-24 — metadados da inspeção:** o contrato anterior enviava conta/destinatário brutos no envelope contextual da outbox. A primeira validação nativa M7 bloqueou esse identificador antes do envio. Agora o envelope usa `destinationBinding` versionado com digest do canal, conta e destinatário exatos, mantendo todo o conteúdo e os controles de autorização/claim. Motivo: minimizar identificadores privados também na sessão revisora do agente do usuário. A rota efetiva continua privada no transporte e é recalculada antes do envio; qualquer alteração invalida o vínculo. Digests antigos incompatíveis não são migrados/reaprovados nem causam reenvio automático. O aceite histórico do transporte M2 é preservado; a correção tem verificação/aceite próprios em M7, sem novo aceite presumido. Evidência: [implementação](../../src/channels/privacy.ts), testes de mutação/minimização, convite/aceite real e reinício sem reenvio; WORKLOG, “Prepare real interaction M7/M8 execution”.

**Conclusão parcial confirmada pelo usuário em 2026-10-21:** os cinco itens de implementação local abaixo estão concluídos e verificados sinteticamente. As marcações registram aquele aceite parcial; a evidência real posterior está abaixo e também foi aceita pelo usuário.

**Implementação local em 2026-10-21:** adaptador `ChannelTransport`, eventos da sessão autenticada, migração aditiva 023, inbox transacional, ID externo pré-gravado no claim, reconciliação por conta/chat/mensagem e ciclo integrado de worker/dispatcher/encerramento. A política Baileys não aplica janela, IDs ou erros Cloud API. Receipts não criam respostas; Reply referencia somente a saída exata de propósito `question`, sem liberar efeitos de domínio de M3/M4. Mensagens pessoais de remetentes sem identidade ativa e consentida não são importadas. O runtime pode carregar uma sessão M0 já pareada, com travas de arquivo/banco, mas permanece desabilitado na instalação; o gate de domínio recusa consultas até M3/M4. Cache e reenvios automáticos da biblioteca estão desabilitados. Procedimento e limites: [transporte M2](../whatsapp-baileys.md#m2-durable-transport).

**Evidência sintética:** 336 testes passaram em 16 suítes, incluindo 49 novos casos de transporte e regressões de Telegram, pagamentos, identidade e privacidade, em PostgreSQL local recém-criado e isolado. TypeScript, lint geral, build completo e preflight sem socket passaram. A migração de evidências antigas preserva o horário original de recepção, inclusive microssegundos; a reconciliação não inventa um timestamp do provedor. Resultados e limites estão no [worklog](../../WORKLOG.md). Isso não comprova pareamento, envio ou Reply real.

**Validação real concluída e aceita pelo usuário em 2026-10-21:** a nova sessão comprovou restauração e reconexão do runtime durável. Com a segunda conta autorizada, um único envio foi aceito; receipts reais de entrega e leitura e o Reply VERIFIED à mensagem exata foram persistidos. Após novo reinício, a mesma saída e suas evidências permaneceram, sem reenvio. O usuário confirmou o resultado e autorizou marcar a última checkbox e publicar na branch.

**Verificação operacional realizada em 2026-10-21:** `npm run whatsapp:verify-session` exige diretório de sessão explícito e banco loopback isolado separado das fixtures que truncam tabelas. Após o novo pareamento, o comando passou no runtime M2 real: conta registrada, vínculo em disco idêntico, uma reconexão controlada e restauração em nova instância sem QR e com zero reconexões adicionais. As duas instâncias liberaram suas travas. Não enviou mensagens nem criou especialista, consulta, consentimento ou pagamento. `--check` passou sem migrar ou abrir socket. O painel em 3114 restaurou a sessão depois do check. Reply, receipts, envio durável e vínculo externo continuam exigindo outra conta; não são comprovados por este check. O teste fixo M0 para si próprio não substitui essas provas.

**Executor de duas contas preparado em 2026-10-21:** o operador informou ter uma segunda conta disponível. `npm run whatsapp:verify-transport` apresenta código LINK textual, prova do remetente por evento autenticado, confirmação local de consentimento para um teste, revisão explícita do envelope exato pelo operador autorizado e um único envio fixo pela outbox de M2. Usa fixture de diagnóstico identificada como tal no banco isolado, sem Telegram ID fictício, cadastro real, consulta ou pagamento. O consentimento e a inspeção têm versões próprias de diagnóstico; essa revisão não é apresentada como inspeção independente pelo modelo nativo. O aplicativo normal mantém os gates e não recebe essa extensão de teste. O executor observa Reply/receipts exatos sem fabricá-los e não reenvia um resultado aceito/incerto. A prova de posse e o vínculo à fixture não equivalem ao vínculo autenticado entre cadastros existentes de M1 nem concluem M3. Procedimento: [teste de segunda conta](../whatsapp-baileys.md#verify-a-second-whatsapp-account-without-telegram). Resultados reais e seus limites estão registrados abaixo; checkboxes preservadas.

**Evidência real de duas contas em 2026-10-21:** o participante enviou LINK pelo WhatsApp e autorizou o teste fixo. Uma única operação durável chegou a accepted, delivered e read, com receipts separados. O primeiro Reply foi rejeitado por contexto inválido; a correção passou a reconhecer somente o LID próprio capturado da mesma sessão autenticada e fixada, normalizando o autor citado para a conta própria canônica. O participante repetiu VERIFIED por Reply à mesma mensagem e a referência exata de saída/autor/chat foi persistida. Reinício posterior restaurou conexão e as mesmas evidências: uma saída, um Reply mapeado e nenhuma consulta de domínio. A rejeição original foi preservada; não houve reconstrução privada, novo envio, associação de identidades por telefone ou operação financeira. Evidência mínima privada: output/whatsapp-m1m2/real-transport-evidence.json. M2 foi aceito tecnicamente pelo usuário; isso não conclui o vínculo entre cadastros de M1 nem o fluxo de consulta de M3/M4.

- [x] Implementar adaptador no ChannelTransport e normalização de eventos autenticados da sessão.
- [x] Adaptar inbox/outbox, erro de envio, claims e reconciliação sem regras Cloud API implícitas.
- [x] Persistir eventos antes de efeitos de domínio; cobrir crash, reinício, duplicatas e status antecipados.
- [x] Impedir histórico, grupos, autores incorretos, conta trocada e mídia de originarem respostas.
- [x] Integrar ciclo de worker/dispatcher e encerramento, com observabilidade sem conteúdo privado.
- [x] Após o pareamento de M0, comprovar envio/recepção, Reply e receipts reais, restauração de sessão e recuperação após desconexão/reinício.

### M3 — Cadastro, consentimento e convites — Concluído no recorte aceito

**Scope change (2026-10-24):** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md) supersedes the historical mandatory Reply and immediate answer submission with ordinary authenticated ACCEPT/DECLINE and private draft/YES confirmation. Answered sessions retain exclusivity; persisted response windows produce one reminder at 50% and one at 80%, then close at expiry without question resend. Reason: the user's explicit session UX request. Routing, owner/consent/privacy and payment finality gates remain enforced. Original accepted M3/M4 evidence remains historical; the revision has separate tests and pending real-channel/user acceptance. Evidence/criteria/pending work: M10, migration 026 and WORKLOG, "Improve specialist session conversation".

**Implementação local de 2026-10-21 aceita pelo usuário em 2026-10-22:** cadastro de cinco campos com validação compartilhada com Telegram, rascunho privado de 30 minutos e ativação apenas por CONFIRM em Reply à revisão atual. Cadastro novo mantém cobrança ligada, identidade oculta e convites desligados. CHARGE OFF e START têm revisões/confirmações separadas; STOP revoga convites e cancela saídas pendentes, sem reativá-las por START. Respostas a comandos são duráveis, limitadas ao remetente autenticado e não repetem envios incertos. Conteúdo processado de cadastro sai do inbox; conteúdo enviado dos avisos é descartado, preservando digest/proveniência. O perfil confirmado segue privado no banco e sujeito à política de retenção do piloto. O usuário autorizou marcar os itens concluídos e publicar a implementação na branch, mantendo a etapa real de convites e seu pré-requisito de inspeção explicitamente pendentes.

Convites pertencem ao proprietário de uma investigação ativa e sua versão, requestId, identidade e geração de consentimento. A inspeção contextual vincula pergunta, destino, finalidade e prazo; a outbox inspeciona novamente o convite genérico exato. Aceite exige ACCEPT por Reply ao convite exato e revalida consentimento, disponibilidade, versão, prazo, limite de rodadas e inspeção. Reserva disponibilidade entre canais até cancelamento/expiração; não cria call_id, pergunta de domínio ou escrow. O consumo da reserva, envio da pergunta e liberação de resposta pertencem a M4. A API HTTP autenticada permite criar, consultar e cancelar o convite, sem alterar ferramentas MCP existentes nem disponibilizar envio arbitrário.

**Validação real parcial:** cadastro de cinco campos, revisão e CONFIRM por Reply foram confirmados no telefone e no banco isolado, com perfil completo sem Telegram e identidade oculta. CHARGE OFF foi confirmado por Reply e o banco registra cobrança desligada e um evento charge_off. O opt-in versionado foi confirmado, STOP foi executado e um novo START exigiu outra revisão/CONFIRM: a auditoria registra opt_in, stop, stop, opt_in. O estado final tem consentimento ativo na versão atual, cobrança desligada e nenhuma revisão pendente.

Em 2026-10-22, um reinício controlado da mesma sessão/banco restaurou conexão e preservou exatamente essas preferências e eventos, sem duplicar efeitos de domínio. O perfil também havia sobrevivido ao reinício anterior após desconexão terminal. Há zero consultas, convites e avisos pendentes/em envio/incertos. O teste de STOP/reconsentimento não teve convite pendente a cancelar; esse cenário real continua no teste de convites.

**Critério real de M3 — convites:** envio genérico sem pergunta, bloqueio de aceite solto/autor ou referência incorretos, cancelamento por STOP, expiração, ACCEPT por Reply exato e persistência sem reenvio/duplicação após reinício. A verificação de 2026-10-24 está abaixo, com aceite explícito confirmado em 2026-10-24. Aceitar convite reserva disponibilidade; perguntas/respostas e efeitos de consulta continuam em M4. A fixture diagnóstica M1/M2 não é cadastro de produto nem evidência dessa etapa.

**Verificação para interação M7 em 2026-10-24:** o mesmo runtime/banco/sessão foi recuperado em `http://127.0.0.1:3114`, com participante somente WhatsApp e cobrança desligada. O usuário confirmou a conta/disponibilidade e autorizou o revisor nativo independente como parte do fluxo do seu agente. O primeiro envelope foi bloqueado, sem convite/envio; a correção de minimização descrita em M2 e no PRD-07 preserva conteúdo e vínculo exatos. Após nova inspeção nativa, convite/Reply ACCEPT, reinício com o mesmo ID/saída sem reenvio e cancelamento pelo proprietário passaram no canal real. O Reply ao convite antigo não criou outra reserva; STOP cancelou o segundo convite pendente e revogou o consentimento sem alterar a cobrança. START/CONFIRM exigiu aviso novo; um terceiro convite expirou pelo relógio real de 120 segundos e o quarto foi aceito e consumido por uma call gratuita. Cada convite tem uma única saída, genérica sem a pergunta, e evidências de transporte. O participante confirmou envio de ACCEPT solto e o MCP permaneceu sem aceite; a admissão não guarda corpo/linha individual desse texto ignorado, limitação explicitada no PRD-07. Critério real verificado e aceito pelo usuário em 2026-10-24 nesse recorte, com o checkbox correspondente marcado. Evidência: `output/m7m8-2026-10-24/m7-evidence.json`, seção 15.1 do [PRD de interação](PRD-Melhoria-Interacao-Especialista-Agente.md) e WORKLOG, “Prepare real interaction M7/M8 execution”.

**Inspeção contextual real dessa etapa:** a integração antes pendente foi exercitada pelo agente do usuário em interação M7, com revisor nativo independente, bloqueio inicial sem envio e pareceres novos para os envelopes corrigidos. A evidência acima substitui a ausência de validação desse pré-requisito, sem dispensar sessão ativa a cada novo envio. Configuração, testes sintéticos e publicação de branch isoladamente não provam disponibilidade nem concluem o aceite real de M3. Ver seção 15.1 do PRD-07 e WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

**Verificação local:** regressão ampliada com 481 testes aprovados em 19 arquivos, seguida de 32 casos M3 aprovados sobre a versão final, incluindo aplicação/socket/worker simulados, fronteiras de proprietário, rollback, geração de consentimento substituída e identidade histórica inativa. TypeScript, lint completo, build e preflight sem socket passaram. Somente bancos loopback novos e isolados foram migrados/truncados; nenhuma mensagem real foi enviada. Evidências e limites no [worklog](../../WORKLOG.md).

- [x] Cadastro/revisão/confirmação e participação gratuita autenticada, validados no WhatsApp real e preservados após reinício.
- [x] Implementar opt-in versionado, STOP/START, cancelamento e comandos por serviços de domínio; opt-in/STOP/reconfirmação reais validados, cancelamento de convites coberto por testes isolados.
- [x] Implementar convite de texto genérico, idempotência, expiração e aceite por Reply exato, validados em testes isolados.
- [x] Revalidar gates antes de criar trabalho, compartilhar conteúdo ou comprometer dinheiro, incluindo bloqueio sem inspeção válida, validados em testes isolados.
- [x] Concluir a etapa real de convites: configurar a inspeção contextual no executor e validar envio, STOP/cancelamento, expiração, ACCEPT por Reply exato e recuperação, sem confundir entrega/leitura com consentimento.

### M4 — Consulta gratuita completa — Concluído no recorte aceito

**Revisão de mensagens M22.1 (20/11/2026).** O fluxo aceito instruía `ACCEPT`, `DECLINE`, `YES` e `NO`. Após o primeiro ensaio real do MCP, o fluxo local passou a instruir os comandos do idioma fixado na consulta e a aceitar as palavras em inglês. `NÃO` acompanha o estado de convite ou revisão. A alteração tem verificação e aceite próprios no PRD-22 e preserva o aceite anterior. Evidência no [WORKLOG](../../WORKLOG.md#2026-11-20--prd-22-m221-local-messaging-delivery).

**Exceção de escopo do primeiro lançamento — 15/11/2026:** o usuário determinou conectar usuários e especialistas pelo fluxo local gratuito, sem revisão contextual, avaliação automática de respostas ou pagamentos. O perfil explícito `free-connection-unreviewed-1` registra vínculo de conteúdo/destinatário, não um parecer aprovado. Aplicável somente à composição gratuita de lançamento; o perfil revisado legado e seu aceite histórico permanecem. Preservados cadastro/prova de canal, consentimento/CHARGE OFF, isolamento, convite/aceite, rascunho/YES, prazos e encerramento. A revisão formal adicional de qualificações fica posterior. Novo recorte exige verificação/aceite próprios; código local não publica/reabre a sessão removida. Previsto anteriormente revisor obrigatório; realizado perfil sem revisão por decisão de produto, sem aprovações sintéticas. Evidência/impacto: PRD-19 e WORKLOG, “Align the first free connection launch with the user's intended scope”.


**Scope change (2026-10-24):** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md) supersedes the historical mandatory Reply and immediate answer submission with ordinary authenticated ACCEPT/DECLINE and private draft/YES confirmation. Answered sessions retain exclusivity; persisted response windows produce one reminder at 50% and one at 80%, then close at expiry without question resend. Reason: the user's explicit session UX request. Routing, owner/consent/privacy and payment finality gates remain enforced. Original accepted M3/M4 evidence remains historical; the revision has separate tests and pending real-channel/user acceptance. Evidence/criteria/pending work: M10, migration 026 and WORKLOG, "Improve specialist session conversation".

**Verificação real para interação M8 em 2026-10-24:** uma call gratuita consumiu o convite aceito, com três perguntas/respostas atribuídas e um follow-up respondido cerca de 23 minutos depois. Retry não duplicou a call; histórico recuperou resposta consumida e feedback após reinício. Três feedbacks foram registrados, somente o primeiro explicitamente compartilhado, uma tentativa e entrega real sem confirmação humana. O usuário solicitou encerramento no limite original; `stop_responses` fechou a call, sem pergunta pendente. Relatório final versão 5 concluído, três fontes e custo zero. A variante adicional de complemento antigo com outra pergunta pendente não ocorreu como previsto; não se afirma parada com pergunta pendente. Ambas têm cobertura isolada, sem inventar evidência real. Critério real deste recorte e correção de feedback abaixo aceitos explicitamente em 2026-10-24; somente o checkbox real correspondente foi acrescentado aos já aceitos. Os 78 testes após minimização e os 36 após a correção de UX passaram em bancos temporários removidos; falhas históricas permanecem registradas, sem diagnóstico financeiro. Evidências: seção 15.1 do PRD-07, `output/m7m8-2026-10-24/` e WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

**Correção solicitada pelo usuário em 2026-10-24 — planejado versus realizado:** o aviso anterior acrescentava um recibo opcional e o roteiro pediu Reply RECEIVED, apesar de afirmar que o feedback não solicitava resposta. O usuário pediu corrigir essa incoerência. Novos feedbacks terminam em “No response or additional work is requested.”, sem `/feedback_received` ou orientação RECEIVED; Replies ao feedback não geram novo pedido de confirmação. Confirmações legadas autenticadas continuam aceitas silenciosamente, sem serem exigidas. A entrega pode ser reconciliada pelas evidências do transporte; entrega/leitura não comprovam compreensão humana. A mensagem já enviada e seu digest foram preservados, sem edição retroativa ou reenvio. Evidência: serviços de feedback/WhatsApp, 36 testes afetados aprovados em banco temporário removido e entrega real com uma tentativa, cinco receipts de transporte e zero confirmações humanas. Impacto: preserva o aceite histórico de M4; a correção de UX tem verificação própria e foi aceita explicitamente em 2026-10-24, sem criar obrigação ao participante. WORKLOG, “Close real M7/M8 evidence and remove feedback acknowledgement requests”.

**Implementação aceita pelo usuário em 2026-10-23:** os quatro critérios de implementação abaixo foram concluídos e verificados em ambiente isolado. A validação real foi posteriormente verificada e aceita em 2026-10-24 no recorte e limites acima.

**Local implementation, 2026-10-22:** single-use accepted invitation consumption, approved outbox, authenticated exact Reply, pinned follow-up, late attribution, get_answer/history/report preservation, interruption and explicit feedback sharing. The integrated MCP -> HTTP -> worker -> synthetic socket -> inbox test proves local behavior only. Real M4 acceptance was subsequently confirmed on 2026-10-24 within the documented scope and limits. See [consultation and operations](../whatsapp-operations.md).

**Validação real e aceite:** o ciclo gratuito foi observado no participante somente WhatsApp conforme a evidência acima; vínculo Telegram não se aplica a ele. O usuário confirmou explicitamente em 2026-10-24 a marcação do critério real, com os limites declarados. Não representa piloto, transação real ou aceite de M6.

- [x] Pergunta, Reply, follow-up, texto solto, autor errado e respostas atrasadas, verificados em testes isolados.
- [x] Implementar inspeção contextual do envelope final e bloqueio em falha/alteração, verificados com inspetor sintético; inspeção real posteriormente verificada e aceita em 2026-10-24 no recorte registrado.
- [x] get_answer, histórico, retomada, relatório, interrupção e feedback preservados, verificados em testes isolados.
- [x] Demonstrar em testes isolados concorrência entre canais e ausência de duplicação após falha/reinício.
- [x] Repetir o ciclo gratuito completo com envio, Reply e follow-up reais na conta pareada, mantendo autoria, privacidade e recuperação observáveis.

**Aceite explícito em 2026-10-24:** após a apresentação dos resultados e da ressalva de M8, o usuário respondeu “confirmo, pode marcar e publicar na branch”. Foram aceitos M7/M8, os critérios reais WhatsApp M3/M4 e a correção de feedback sem pedido de RECEIVED, no recorte documentado. O aceite de M7 inclui a minimização de roteamento verificada durante essa execução. Permanecem os limites de evidência de ACCEPT solto, do complemento à pergunta antiga com outra pendente e da parada sem pergunta pendente; não são convertidos em testes reais aprovados. A autorização de publicação limita-se à branch atual. WORKLOG, “Accept and publish interaction M7/M8”.

### M5 — Piloto controlado

**Preparação aceita pelo usuário em 2026-10-23:** controles operacionais e procedimento estão implementados e testados. Os quatro critérios do piloto real abaixo permanecem abertos; a preparação não conclui M5.

**Operational preparation, 2026-10-22:** explicit-database private CLI, pinned account, minimized status, admission pause/resume, pending-work counts, safeToStop and limited processed-input pruning. The runbook covers protected storage/restore, retention/deletion, support, shutdown and cost review. No pilot, production-storage attestation, protected real backup/restore, participant authorization or cost/retention/owner decision was performed. These acceptance stages remain open.

**Bloqueio operacional:** não iniciar piloto sem nova sessão pareada ativa e validação real integrada de M1–M4. A conclusão de M0 não substitui essas condições. Preparação de retenção/operação pode continuar sem participantes reais.

- [ ] Reunir M0–M4, participantes consentidos e autorização específica para o ambiente.
- [ ] Verificar armazenamento de sessão, retenção/exclusão, backups e acesso de suporte.
- [ ] Observar o fluxo real e o desligamento sem abandono de pendências.
- [ ] Revisar riscos, custos de infraestrutura e documentação com o usuário.

### M6 — Rodadas pagas

**Current scope and verification (2026-10-25):** [PRD-07 M10](PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions) replaces immediate Reply-based submission and question retries with private draft/YES confirmation, threshold reminders and session closure at the original response deadline. Verified deposit, held answers, finality and refund proof remain mandatory. Current isolated payment/session and WhatsApp consultation suites pass under this revised protocol, including the former local settlement scenario with explicit confirmation and its bounded reconciliation wait. This is new synthetic evidence, not a diagnosis of the historical 2026-10-24 failure or real paid-channel acceptance. Original M6 acceptance is preserved; revised real financial validation remains pending. Planned-versus-actual reason, evidence and impact: the user's requested session structure, M10 and WORKLOG, "Improve specialist session conversation".

**Implementação aceita pelo usuário em 2026-10-23:** os quatro critérios de implementação abaixo foram concluídos e verificados em ambiente isolado. Transações e validação no transporte real permanecem abertas; o milestone completo ainda não está concluído.

**Local implementation, 2026-10-22:** WHATSAPP_PAID_ENABLED defaults to false independently of PAYMENTS_ENABLED. Public WALLET and reviewed CHARGE ON preserve existing quotes. Accepted paid invitations still require buyer authorization and verified deposit. The durable send claim starts the response clock; reconnects/receipts do not reset deadlines. Uncertain sends are not blindly repeated. Tests cover held answers/finality, separate paid follow-ups, STOP/refund, late answers and financial recovery with the WhatsApp runtime disabled. No paid capability or real transaction was activated.

**Pendência de transporte real:** componentes financeiros podem receber testes isolados, mas o uso pago pelo WhatsApp depende do pareamento e da comprovação real dos milestones anteriores. Isso não concede autorização para transações reais.

**Verificação incidental em 2026-10-24:** durante o fechamento de feedback M4 do [PRD de interação](PRD-Melhoria-Interacao-Especialista-Agente.md#fechamento-de-m4--feedback), o teste existente “quotes without sending, verifies deposit, starts clock at claim and holds answers until finalized settlement” falhou na asserção de liberação após liquidação sintética (`test/whatsapp-consultations.integration.test.ts:275`). A resposta permaneceu retida. Os demais 52 testes da execução, incluindo feedback WhatsApp, passaram; não se declara regressão ampla aprovada. Evidência: `output/m4-review-2026-10-24/results.json`, com fonte identificada em `verification.json`, e WORKLOG, “Review M4 feedback closure”. Causa ainda não confirmada; investigar/revalidar este cenário antes de usar essa execução como evidência de M6. Nenhum runtime financeiro, requisito ou checkbox foi alterado; o aceite histórico de implementação em 2026-10-23 é preservado e não representa aprovação deste resultado novo.

- [x] Implementar capacidade paga explicitamente e preservar cotação/autorização/depósito, verificados em testes isolados; a capacidade permanece desativada na instalação.
- [x] Fixar em testes isolados a evidência de início do relógio e recuperação em desconexão/entrega incerta.
- [x] Demonstrar em testes isolados retenção até liquidação e recuperação/reembolso nos prazos originais.
- [x] Testar integração isolada e regressão Telegram; transação real exige autorização própria.
- [ ] Comprovar os cenários financeiros sobre o transporte Baileys real, após as validações anteriores e com autorização específica para os testes/transações aplicáveis.

Campos de mercados, moeda, teto e responsável individual não definidos continuam adiados conforme orientação anterior do usuário. Não inventar valores nem transformar essa omissão em autorização de gasto.

## 9. Estado implementado e limites

- Infraestrutura compartilhada anterior: identidades, migrações 020/021, referências fixadas e serviço interno de vínculo. M1 acrescenta 022 e os contratos de sessão/identidade; M2 acrescenta 023 e o transporte durável; M3 acrescenta 024 para cadastro, consentimento, respostas a comandos e convites. M4/M6 add migration 025. Previous migrations are preserved. Domain questions require accepted invitations, enabled runtime and valid contextual inspection.
- M0 Baileys: launcher local, QR privado, trava de sessão, estado observável, gravação de credenciais e um teste manual fixo para a própria conta.
- Runtime principal: WhatsApp permanece desabilitado na instalação. A habilitação explícita de baileys exige sessão previamente pareada, migrações e exclusividade, sem webhook Meta ou QR público. Inbox/worker/dispatcher now connect participation, invitations, consultations and answers with domain authorization. Content stays blocked without contextual inspection. Paid Baileys capability additionally requires WHATSAPP_PAID_ENABLED and the existing financial configuration; neither was enabled.
- Cloud API: adaptador e testes históricos retidos para referência, acessíveis somente por seleção explícita cloud_api; não são fallback para Baileys.
- Nenhum pareamento, envio, consulta ou milestone inteiro concluído é presumido a partir de testes sintéticos. As sete marcações de M0 foram confirmadas pelo usuário com as evidências sintéticas e reais documentadas acima; os milestones seguintes mantêm suas próprias pendências.

## 10. Verificação e critério de sucesso

M0 separa testes sem rede, preflight de dependências/configuração, pareamento real, envio aceito e observação da mensagem. Testes da sessão cobrem revogação, espera/limite de reconexão, persistência falha, envio incerto, receipts fora de ordem e isolamento local.

O sucesso do MVP continua sendo: especialista participa sem Telegram → consente → recebe convite genérico → aceita → recebe pergunta aprovada → usa Reply → resposta é atribuída/liberada → agente recupera e envia follow-up → encerramento e feedback respeitam privacidade. A fase paga acrescenta os gates financeiros existentes; conexão simples não comprova esse fluxo.

## 11. Referências consultadas em 2026-10-21

- [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys): transporte WebSocket, versão 7 com mudanças incompatíveis e ausência de afiliação oficial com WhatsApp.
- [Quickstart dos mantenedores](https://github.com/WhiskeySockets/docs/blob/main/quickstart.mdx): pareamento, eventos de conexão e persistência de credenciais.
- Versão instalada: @whiskeysockets/baileys 7.0.0-rc14, fixada no manifest/lockfile; é prerelease. QR, estado de sessão e APIs devem ser verificados contra essa versão.
- [Especificação Cloud API preservada](../whatsapp-cloud-api-archive.md), [inventário/diagnóstico Meta](../whatsapp-m0.md), [contratos legados](../whatsapp-channels.md) e [procedimento Baileys atual](../whatsapp-baileys.md).
