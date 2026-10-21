# PRD — MVP: Integração do WhatsApp como canal do especialista

**Produto:** AskHuman
**Data:** 2026-10-21
**Transporte escolhido:** Baileys, conectado a uma conta WhatsApp existente como dispositivo vinculado.
**Status:** M0 concluído e confirmado pelo usuário em 2026-10-21: pareamento real, teste fixo recebido no celular, restauração após reinício, desconexão/reconexão controlada e revogação real. A sessão de teste está revogada, com envios bloqueados; um novo uso exige pareamento em outro diretório privado. As implementações locais de M1/M2 e suas verificações sintéticas foram confirmadas pelo usuário; a jornada de domínio no telefone e a validação integrada continuam pendentes. Cadastro/comandos e efeitos de consulta permanecem em M3/M4.

## 1. Decisão e contexto

O usuário decidiu em 2026-10-21 usar Baileys porque o onboarding empresarial solicitado pela Meta é inviável nesta fase do projeto. Essa é a decisão operacional do projeto; não redefine como requisito universal a constituição de empresa para todos os recursos de teste da Meta. A documentação consultada anteriormente mantém a isenção de método de pagamento dos ativos de teste.

Baileys substitui a Cloud API como direção da conexão e automação WhatsApp. A biblioteca usa a conexão de dispositivo vinculado de uma conta WhatsApp existente, com pareamento e credenciais próprias. O número de teste fornecido pela Meta, token Graph, App Secret, webhook HTTPS e MCP administrativo da Meta não fazem parte desse novo caminho.

A especificação anterior, todos os resultados da Meta e as marcações anteriormente confirmadas foram preservados no [arquivo histórico Cloud API](docs/whatsapp-cloud-api-archive.md). A troca de transporte não apaga essas evidências nem transfere uma verificação Cloud API para Baileys. O [registro M0 anterior](docs/whatsapp-m0.md) continua histórico. Procedimento atual: [Baileys development connection](docs/whatsapp-baileys.md).

A conexão não oficial não oferece garantia de disponibilidade ou de aceitação pela plataforma. Sessão revogada, mudança de protocolo e restrição da conta são estados operacionais explícitos. Não implementar rotação de contas, evasão de limites, disparos em massa ou tentativas para contornar restrições.

## 2. Objetivo e contratos preservados

Permitir ao especialista participar pelo WhatsApp, sem exigir Telegram, preservando autoria, privacidade, continuidade e controle financeiro. O comprador e o agente continuam usando HTTP/MCP.

Permanecem obrigatórios os contratos de [produto](PROJETO.md), [MVP Telegram](PRD-MVP-Hackathon-Telegram.md), [interação](PRD-Melhoria-Interacao-Especialista-Agente.md), [privacidade/cobrança](PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md) e [pagamentos Solana](PRD-MVP-Pagamentos-Solana.md):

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

As migrações aditivas 020/021 e o contrato ChannelTransport são bases existentes. M1 acrescenta 022; M2 acrescenta 023, normaliza eventos diretamente da sessão e separa as políticas de destino, janela e erro da Cloud API nas fronteiras de inbox/outbox. Não simula webhooks assinados da Meta. Cadastro, comandos, convites e efeitos de consulta ainda dependem dos serviços de domínio de M3/M4.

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

REGISTER, HELP, PROFILE, SETTINGS, CHARGE OFF, LINK e demais comandos usam inglês na interface e os serviços existentes, com revisão/confirmação. A jornada completa ainda não foi implementada em Baileys.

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

Evidências: [procedimento Baileys](docs/whatsapp-baileys.md), [testes de sessão/painel](test/whatsapp-baileys.test.ts) e [worklog](WORKLOG.md). A execução inicial passou 20 testes; o check de dependências e a prontidão HTTP do QR também foram observados. Esses registros iniciais eram sintéticos; as evidências reais e a verificação ampliada estão documentadas abaixo.

**Evidência real adicional em 2026-10-21:** `pair-success` seguido de `connected`; novo processo conectado sem QR; um envio manual fixo com estado `accepted` e recebimento confirmado pelo operador. A primeira rejeição de QR não teve causa conclusiva e desapareceu após reinício/nova tentativa, sem alterar a biblioteca. Corrigido o painel para bloquear páginas de uma execução anterior e preservar erros de ação, sem enfraquecer Host/Origin/token. Isso não comprova Reply/receipts nem o runtime durável de M2.

**Recuperação real em 2026-10-21:** `npm run whatsapp:baileys -- --verify-reconnect` restaurou as credenciais persistidas, fechou o WebSocket real e observou uma reconexão sem QR, com arquivo de vínculo idêntico e nenhum envio. O processo encerrou e liberou a trava; a execução normal seguinte restaurou a conexão novamente. O check falha se precisar parear, encontrar revogação, alterar o vínculo ou exceder o prazo. A verificação final passou 60 testes unitários, TypeScript e lint focado. Esse check cobre interrupção controlada do transporte; não comprova recuperação de toda indisponibilidade física da rede.

**Revogação real em 2026-10-21:** após o operador remover o dispositivo no WhatsApp, o painel registrou `logged_out`, `BAILEYS_SESSION_REVOKED`, `qrAvailable=false` e `canSendTest=false`. Uma chamada autenticada ao teste foi recusada com HTTP 409 / `BAILEYS_NOT_CONNECTED`, antes de qualquer envio. Após nova observação separada por 20 segundos, o estado continuava revogado e o contador de reconexões permanecia zero. Os arquivos de credenciais e vínculo continuam presentes; não houve exclusão, novo QR, troca de conta ou tentativa automática de pareamento. Isso encerra a verificação técnica de M0, sem comprovar o fluxo de domínio de M1–M4.

### M1 — Identidade e contratos compartilhados

**Pendência de validação real:** pode avançar com identidades/eventos sintéticos sem sessão ativa. M0 foi concluído; a conta, seus identificadores e a jornada de vínculo ainda precisam de verificação própria de M1 em uma nova sessão pareada antes de considerar este milestone concluído.

**Conclusão parcial confirmada pelo usuário em 2026-10-21:** os quatro itens de implementação local abaixo estão concluídos e verificados sinteticamente. As marcações não comprovam integração da jornada no telefone nem vínculo com conta real; M1 permanece aberto para essas pendências.

**Implementação local em 2026-10-21:** migração aditiva 022, namespace aleatório `baileys:<uuid>` e conta fixados na sessão, JIDs/LIDs distintos, vínculo autenticado nos dois sentidos, substituição explícita de identidade WhatsApp e preferência futura com auditoria privada. Substituição exige encerrar consultas existentes e reconciliar envios em andamento/incertos; mantém referências históricas e cancela saídas ainda pendentes. Envios, Replies e recibos Telegram usam a identidade fixada na consulta. O banco serializa criações por especialista e preserva a exclusão de consultas abertas entre canais. Comandos de vínculo/revisão no telefone, cadastro e aceite de convites continuam pertencendo a M2/M3; a fronteira de identidade não cria um fluxo de consultas Baileys. Procedimento e limites: [contratos M1](docs/whatsapp-baileys.md#m1-identity-and-shared-contracts).

**Evidência sintética:** 287 testes passaram em 14 suítes, em banco PostgreSQL local recém-criado e isolado, incluindo regressões de Telegram, pagamentos, privacidade e interações. TypeScript, lint geral, build completo e preflight Baileys passaram. Migrações 020/021 foram preservadas; as quatro marcações locais de M1 foram autorizadas pelo usuário após essa verificação. Resultados e limites estão no [worklog](WORKLOG.md); não comprovam conta pareada ou vínculo real.

- [x] Preservar as migrações/backfill já confirmados, com regressão Telegram.
- [x] Implementar namespace e conta fixados por sessão, JIDs/LIDs e troca autenticada de identidade, com verificação sintética.
- [x] Integrar nos serviços de domínio vínculo de dois lados, preferência futura e exclusão de consultas entre canais, com testes sintéticos de concorrência.
- [x] Migrar consumidores legados de consulta sem IDs Telegram artificiais ou associação por telefone, mantendo os comandos específicos do provedor até M3.
- [ ] Integrar os eventos duráveis de M2 e os comandos LINK/revisão/confirmação de M3 à jornada de vínculo no telefone; o aceite de convites também permanece em M3.
- [ ] Após o pareamento de M0, validar namespace/conta fixados, JIDs/LIDs efetivamente observados e vínculo autenticado dos dois lados.

### M2 — Transporte Baileys durável

**Conclusão parcial confirmada pelo usuário em 2026-10-21:** os cinco itens de implementação local abaixo estão concluídos e verificados sinteticamente. As marcações não comprovam eventos, entrega, Reply ou recuperação da conta real; M2 permanece aberto para essa validação após M0.

**Implementação local em 2026-10-21:** adaptador `ChannelTransport`, eventos da sessão autenticada, migração aditiva 023, inbox transacional, ID externo pré-gravado no claim, reconciliação por conta/chat/mensagem e ciclo integrado de worker/dispatcher/encerramento. A política Baileys não aplica janela, IDs ou erros Cloud API. Receipts não criam respostas; Reply referencia somente a saída exata de propósito `question`, sem liberar efeitos de domínio de M3/M4. Mensagens pessoais de remetentes sem identidade ativa e consentida não são importadas. O runtime pode carregar uma sessão M0 já pareada, com travas de arquivo/banco, mas permanece desabilitado na instalação; o gate de domínio recusa consultas até M3/M4. Cache e reenvios automáticos da biblioteca estão desabilitados. Procedimento e limites: [transporte M2](docs/whatsapp-baileys.md#m2-durable-transport).

**Evidência sintética:** 336 testes passaram em 16 suítes, incluindo 49 novos casos de transporte e regressões de Telegram, pagamentos, identidade e privacidade, em PostgreSQL local recém-criado e isolado. TypeScript, lint geral, build completo e preflight sem socket passaram. A migração de evidências antigas preserva o horário original de recepção, inclusive microssegundos; a reconciliação não inventa um timestamp do provedor. Resultados e limites estão no [worklog](WORKLOG.md). Isso não comprova pareamento, envio ou Reply real.

**Pendência de validação real:** sockets e receipts simulados permitem implementar o transporte, mas não comprovam os eventos, entrega e recuperação efetivos da conta neste runtime durável. M0 foi concluído; a aprovação de M2 exige nova sessão ativa e evidências próprias do transporte integrado.

- [x] Implementar adaptador no ChannelTransport e normalização de eventos autenticados da sessão.
- [x] Adaptar inbox/outbox, erro de envio, claims e reconciliação sem regras Cloud API implícitas.
- [x] Persistir eventos antes de efeitos de domínio; cobrir crash, reinício, duplicatas e status antecipados.
- [x] Impedir histórico, grupos, autores incorretos, conta trocada e mídia de originarem respostas.
- [x] Integrar ciclo de worker/dispatcher e encerramento, com observabilidade sem conteúdo privado.
- [ ] Após o pareamento de M0, comprovar envio/recepção, Reply e receipts reais, restauração de sessão e recuperação após desconexão/reinício.

### M3 — Cadastro, consentimento e convites

**Pendência de validação real:** cadastro, comandos e convites podem ser implementados e testados com transporte simulado. A jornada no telefone continua pendente até M0 e o transporte real de M2 estarem validados.

- [ ] Cadastro/revisão/confirmação e participação gratuita autenticada.
- [ ] Opt-in versionado, STOP/START, cancelamento e comandos por serviços de domínio.
- [ ] Convite de texto genérico, idempotência, expiração e aceite por Reply exato.
- [ ] Revalidar gates antes de criar trabalho, compartilhar conteúdo ou comprometer dinheiro.
- [ ] Com a conta pareada, validar no WhatsApp cadastro/revisão, STOP/START e aceite por Reply ao convite exato, sem confundir entrega/leitura com consentimento.

### M4 — Consulta gratuita completa

**Pendência de validação real:** o ciclo completo pode ser exercitado sinteticamente, mas a demonstração final especialista–WhatsApp–agente exige pareamento e as validações reais de M1–M3. Teste simulado não encerra o milestone.

- [ ] Pergunta, Reply, follow-up, texto solto, autor errado e respostas atrasadas.
- [ ] Inspeção contextual do envelope final e bloqueio em falha/alteração.
- [ ] get_answer, histórico, retomada, relatório, interrupção e feedback preservados.
- [ ] Demonstrar concorrência entre canais e ausência de duplicação após falha/reinício.
- [ ] Repetir o ciclo gratuito completo com envio, Reply e follow-up reais na conta pareada, mantendo autoria, privacidade e recuperação observáveis.

### M5 — Piloto controlado

**Bloqueio operacional:** não iniciar piloto sem nova sessão pareada ativa e validação real integrada de M1–M4. A conclusão de M0 não substitui essas condições. Preparação de retenção/operação pode continuar sem participantes reais.

- [ ] Reunir M0–M4, participantes consentidos e autorização específica para o ambiente.
- [ ] Verificar armazenamento de sessão, retenção/exclusão, backups e acesso de suporte.
- [ ] Observar o fluxo real e o desligamento sem abandono de pendências.
- [ ] Revisar riscos, custos de infraestrutura e documentação com o usuário.

### M6 — Rodadas pagas

**Pendência de transporte real:** componentes financeiros podem receber testes isolados, mas o uso pago pelo WhatsApp depende do pareamento e da comprovação real dos milestones anteriores. Isso não concede autorização para transações reais.

- [ ] Implementar capacidade paga explicitamente e preservar cotação/autorização/depósito.
- [ ] Fixar evidência de início do relógio e recuperação em desconexão/entrega incerta.
- [ ] Demonstrar retenção até liquidação e recuperação/reembolso nos prazos originais.
- [ ] Testar integração isolada e regressão Telegram; transação real exige autorização própria.
- [ ] Comprovar os cenários financeiros sobre o transporte Baileys real, após as validações anteriores e com autorização específica para os testes/transações aplicáveis.

Campos de mercados, moeda, teto e responsável individual não definidos continuam adiados conforme orientação anterior do usuário. Não inventar valores nem transformar essa omissão em autorização de gasto.

## 9. Estado implementado e limites

- Infraestrutura compartilhada anterior: identidades, migrações 020/021, referências fixadas e serviço interno de vínculo. M1 acrescenta 022 e os contratos de sessão/identidade; M2 acrescenta 023 e o transporte durável. As migrações anteriores permanecem intactas; consultas de domínio ainda não estão habilitadas.
- M0 Baileys: launcher local, QR privado, trava de sessão, estado observável, gravação de credenciais e um teste manual fixo para a própria conta.
- Runtime principal: WhatsApp permanece desabilitado na instalação. A habilitação explícita de baileys exige sessão previamente pareada, migrações e exclusividade, sem webhook Meta ou QR público. Inbox/worker/dispatcher estão integrados; o gate de domínio recusa enfileirar/despachar consultas até M3/M4. Nenhuma configuração financeira foi alterada.
- Cloud API: adaptador e testes históricos retidos para referência, acessíveis somente por seleção explícita cloud_api; não são fallback para Baileys.
- Nenhum pareamento, envio, consulta ou milestone inteiro concluído é presumido a partir de testes sintéticos. As sete marcações de M0 foram confirmadas pelo usuário com as evidências sintéticas e reais documentadas acima; os milestones seguintes mantêm suas próprias pendências.

## 10. Verificação e critério de sucesso

M0 separa testes sem rede, preflight de dependências/configuração, pareamento real, envio aceito e observação da mensagem. Testes da sessão cobrem revogação, espera/limite de reconexão, persistência falha, envio incerto, receipts fora de ordem e isolamento local.

O sucesso do MVP continua sendo: especialista participa sem Telegram → consente → recebe convite genérico → aceita → recebe pergunta aprovada → usa Reply → resposta é atribuída/liberada → agente recupera e envia follow-up → encerramento e feedback respeitam privacidade. A fase paga acrescenta os gates financeiros existentes; conexão simples não comprova esse fluxo.

## 11. Referências consultadas em 2026-10-21

- [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys): transporte WebSocket, versão 7 com mudanças incompatíveis e ausência de afiliação oficial com WhatsApp.
- [Quickstart dos mantenedores](https://github.com/WhiskeySockets/docs/blob/main/quickstart.mdx): pareamento, eventos de conexão e persistência de credenciais.
- Versão instalada: @whiskeysockets/baileys 7.0.0-rc14, fixada no manifest/lockfile; é prerelease. QR, estado de sessão e APIs devem ser verificados contra essa versão.
- [Especificação Cloud API preservada](docs/whatsapp-cloud-api-archive.md), [inventário/diagnóstico Meta](docs/whatsapp-m0.md), [contratos legados](docs/whatsapp-channels.md) e [procedimento Baileys atual](docs/whatsapp-baileys.md).
