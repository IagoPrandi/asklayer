# Interação entre especialistas e agentes — implementação

Referência: [PRD](../PRD-Melhoria-Interacao-Especialista-Agente.md). Nenhum item de aceite ou milestone é confirmado automaticamente por esta implementação.

Decisões confirmadas pelo usuário em 2026-10-18: manter novos envios e cotações bloqueados enquanto não houver analisador contextual; usar padrões editáveis de 10 rodadas e 24 horas por investigação; manter feedback privado por padrão; adotar retenção de 30 dias para dossiês e feedback. A confirmação desses parâmetros não representa aceite dos milestones. O piloto real continua bloqueado até definir e implementar exclusão, backups e os demais pré-requisitos operacionais.

Em solicitação posterior, o usuário autorizou atualizar os checkboxes dos itens implementados. Após conferir código e evidências, o PRD marca 15 critérios de contrato/funcionalidade e o milestone M2. M1, M3, M4 e MTEST continuam abertos pelos motivos registrados na seção 15: analisador real, relatório completo, reconciliação operacional e validação nativa integral. As marcações de contratos não representam execução do MTEST nem aprovação do piloto.

## Estado e limites de entrega

| Área | Implementado | Dependência restante |
| --- | --- | --- |
| M1 | Pergunta estruturada v1, renderização determinística, limite real do envelope Telegram, inspeção antes de persistir/cotar/enviar, vínculo de inspeção à cotação e hash do texto, erros fechados e instruções de minimização no MCP. | **Analisador contextual real não fornecido.** A aplicação não usa regex como aprovação. Sem o serviço controlado, novos envios e cotações retornam `PRIVACY_CHECK_UNAVAILABLE`. |
| M2 | Perfil público separado do cadastro privado; prévia e autorização por campo/versão; publicação, alteração e revogação gratuitas pelo Telegram; catálogo e filtros somente sobre campos publicados. | Revisão de produto da granularidade/taxonomia inicial antes do piloto. |
| M3 | Dossiê com titular, limites, estados e versão; histórico paginado não destrutivo; referências somente a respostas liberadas; custos e compromissos reais separados; idempotência por rodada, inclusive gratuita. | Relatórios são produzidos pelo agente usando as ferramentas; o servidor não certifica suas conclusões. |
| M4 | Feedback por resposta/versão, origens e versões distintas; leitura para revisão; pendências visíveis; compartilhamento selecionado e inspecionado, destinatário derivado da resposta, claim persistente e entrega incerta sem replay automático. | Reconciliação operacional de transporte incerto, política de retenção/exclusão e backups precisam de definição para o piloto. |
| MTEST | Runner local com banco/schema isolado, dois perfis sintéticos, monitor de eventos, controles autenticados, checkpoints, falhas injetáveis e manifesto explícito de preflight. | **Não executado como jornada de modelos.** Analisador contextual, coordenação/verificação das sessões nativas, variante financeira simulada e pacote integral de vídeo/transcrição/avaliação ainda são necessários. O runner atual exercita transporte gratuito; não finge liquidar pagamentos. |
| P2 | Upload de documentos continua desabilitado. | Requisitos de quarentena, OCR, redação, formatos, tamanho e retenção permanecem abertos. |

Não iniciar piloto com pessoas ou dados reais com essas dependências abertas. O novo gate também se aplica a clientes legados: strings passam pela mesma política. A versão MCP passou para `0.4.0`; o catálogo agora possui 15 ferramentas. Não foi habilitado o pipeline de avaliação de respostas de outro PRD e não houve mudança de contrato Solana, remuneração ou reputação.

## Fronteira de privacidade

`PrivacyService` executa verificações estruturais dentro do processo e exige um `ContextualInspector` para concluir. Identificadores diretos bloqueiam antes de chamar esse componente. O analisador recebe o envelope exato e deve considerar nomes, relações familiares, empregadores, instituições, detalhes indiretos, combinações raras e instruções indevidas. Regex não autoriza envio; `blocked` e `review_required` exigem reformulação e uma nova inspeção. Não existe endpoint de override.

O adaptador de execução aceita somente `PRIVACY_INSPECTOR_URL=http://127.0.0.1:<port>/<path>` ou IPv6 loopback explícito. Não aceita DNS externo, credenciais na URL, redirects ou resposta fora do contrato. Timeout: cinco segundos. A URL não instala um modelo: o operador precisa fornecer um analisador contextual dentro da fronteira controlada, sem logs de texto bruto nem encaminhamento a fornecedores externos.

Requisição local: `POST` JSON `{ "policy": "consultation-1", "text": "<exact envelope>" }`. Resposta estrita:

```json
{"status":"review_required","reasons":["indirect_identification"]}
```

Estados: `approved`, `blocked`, `review_required`. Motivos permitidos: `personal_identifier`, `credential`, `indirect_identification`, `insufficient_context`, `uncertain`. Indisponibilidade, resultado inválido e timeout retornam `PRIVACY_CHECK_UNAVAILABLE`. O banco registra apenas inspeções aprovadas, referências, versão e digests; não guarda buffers rejeitados. Não há chamada a provedor de modelos no adaptador.

Valores gerados pelo servidor — recompensa e IDs de atribuição — não são tratados como telefones pelo scanner estrutural. Todos os campos livres passam por esse scanner; o analisador contextual continua recebendo o envelope inteiro, cujo digest é registrado. O texto da pergunta tem digest próprio, ligado à mensagem e à cotação. Alteração depois da inspeção produz `PRIVACY_CONTENT_CHANGED`; uma tentativa com o mesmo `requestId` e termos diferentes produz `IDEMPOTENCY_CONFLICT`.

O limite de conteúdo continua sendo 4.000 caracteres, mas o envelope completo não pode passar de 4.096. Instruções, recompensa e a maior tentativa de reminder são contabilizadas antes da cotação. Portanto o máximo útil pode ser menor que 4.000. Não há truncamento ou divisão automática em rodadas.

## Autenticação e continuidade

Configure `ASKHUMAN_INTERACTION_TOKEN` uma vez no cliente stdio: 32 bytes aleatórios codificados em base64url (43 caracteres). Guarde-o de forma privada e preserve-o após reiniciar. O HTTP usa `Authorization: Bearer <token>`. O banco guarda somente SHA-256 desse capability; UUID e carteira não autorizam acesso ao dossiê. Não copiar o token para argumentos de ferramentas, perguntas, vídeos ou worklog. Perda do token não tem recuperação automática; este recorte não implementa conta de usuário/rotação/revogação de credenciais.

Os endpoints novos verificam titularidade. Calls vinculadas exigem o mesmo titular para leitura, follow-up e interrupção, inclusive por MCP HTTP e retry de uma cotação paga. Rotas legadas de calls não vinculadas mantêm sua compatibilidade anterior; este trabalho não pretende converter a autenticação financeira legada em autenticação de conta.

Ferramentas novas: `create_investigation`, `get_investigation`, `update_investigation`, `get_investigation_history`, `get_answer_feedback`, `record_answer_feedback`, `share_answer_feedback`.

Rotas correspondentes:

```text
POST /investigations
GET  /investigations/:id
POST /investigations/:id
GET  /investigations/:id/history?limit=30&cursor=<returned cursor>
GET  /investigations/:id/feedback?limit=30&cursor=<returned cursor>
POST /investigations/:id/feedback
POST /investigations/:id/feedback/:feedbackId/share
```

Criação exige `requestId`, `objective`, `deliverable`, `plan` e `completionCriteria`. Defaults editáveis: 10 rodadas e 86.400 segundos. A criação retorna `draft`; ative com `update_investigation` e `expectedVersion`. Estados: `draft`, `active`, `paused`, `completed`, `cancelled`. Encerramento é terminal. O limite de espera não é estendido ao retomar. Para uma nova autorização temporal, crie uma nova investigação explícita, preservando os registros anteriores. Dossiê não substitui `start_session` nem transfere orçamento.

Use `investigationId` e `requestId` estável em `ask_expert` e em cada follow-up. A pausa impede novas rodadas; calls já aceitas e recuperação financeira continuam visíveis. Para interromper coleta, use `stop_responses`/`end_session`. Relatório concluído não encerra um compromisso financeiro pendente.

Histórico usa a tupla de timestamp e UUID comparada no PostgreSQL, preservando a precisão do banco. Só o cursor opaco é transportado; não há consumo de respostas nem liberação de conteúdo `held`. Dossiê exige versão otimista, e `sourceAnswerIds` deve conter respostas liberadas daquela investigação. Resumos e relatórios são separados das mensagens originais.

Pergunta recomendada:

```json
{
  "version": 1,
  "objective": "Compare onboarding approaches",
  "context": "A small B2B logistics software company uses a standard product.",
  "facts": ["Custom integrations are outside scope."],
  "hypotheses": ["Assisted onboarding may reduce activation friction."],
  "questions": [
    "Which operational trade-offs matter?",
    "Which observable signals favor assistance?",
    "Which assumptions should be validated?"
  ],
  "expectedResponse": "Compare options, explain reasoning and state uncertainties."
}
```

## Perfil profissional

No chat privado autenticado do especialista:

```text
/professional set country Brazil
/professional preview
/professional publish country 2
/professional hide country
```

O número é a versão efetivamente mostrada na prévia, não uma constante. Toda alteração e publicação incrementa a versão; outra publicação exige reler a prévia atual. Alterar um valor o oculta até nova autorização. O cadastro privado e o pré-cadastro da landing não alimentam esse perfil. `publicEducation` é um campo dedicado.

Campos: `specializations`, `country`, `region`, `practiceContexts`, `publicEducation`, `languages`. Listas usam `|`. A prévia informa campos ausentes como `Not provided`, identifica a origem `Self-declared` e avisa sobre instituição/empregador, ano de formação e combinações raras. A publicação do campo é a autorização explícita; não abre janela de nome/contato. A taxonomia inicial de especializações está versionada no schema, com tags de onboarding, operações, logística, implementação, atendimento, processos, produto, pesquisa de mercado e outras áreas amplas. Novas tags exigem mudança explícita da allowlist.

Catálogo HTTP e MCP aceitam `specialization`, `practiceContext` e `language`. Filtros usam somente valores publicados e comparação exata sem distinguir maiúsculas. Sem compatibilidade, retornam catálogo vazio; o agente deve esclarecer, sem mudar de área silenciosamente. Leituras não usam cache do perfil.

## Feedback e entrega

Cada resposta liberada aparece na cobertura como `feedback_pending` até existir feedback de origem `agent` para sua versão. Não se fabricam avaliações. O agente deve registrar aderência, completude, clareza, utilidade, comentário curto e sinais de segurança; `not_assessed` preserva ausência de evidência. Origem `user` permanece separada; correções geram versões adicionais, sem apagar a avaliação anterior.

Feedback é privado por padrão, não cobra e não altera finanças/validade/reputação. Para compartilhar, mostrar comentário/dimensões, obter escolha explícita e enviar `consent: true`, novo `requestId`, comentário selecionado e somente as dimensões escolhidas. O destinatário vem da resposta, não do request. A leitura de feedback permite revisão após reinício, mostrando `not_requested`, `pending`, `delivered` ou `delivery_unknown` reais.

Perguntas gratuitas e feedback têm claims persistentes antes do transporte. Uma falha depois do claim resulta em `delivery_unknown`; repetir a mesma operação não reenvia. Não existe retry cego para esse estado. Um operador ainda precisa reconciliar a entrega usando evidência do transporte; não editar o banco para declarar aprovação ou entrega. O runner não fornece um botão para forjar esses estados.

## Runner e preflight

```powershell
$env:INTERACTION_TEST_DATABASE_URL = '<loopback PostgreSQL URL ending in _test>'
npm run test:interaction -- start
```

Cada execução cria um schema `interaction_<run UUID sem hífens>` exclusivo no banco de teste; não migra nem trunca banco de produção, não usa carteira real e não chama APIs de inferência. A aplicação real, MCP, migrações, serviços, registro Reply e gate são usados. O adaptador de transporte registra mensagens em inbox por especialista para encaminhamento às sessões nativas pelo executor. Inbox não equivale a entrega real no Telegram nem prova que um modelo respondeu.

O início imprime `runId`, origem/monitor e o caminho de `control-session.json`. Esse arquivo contém credencial local e é privado; não o publique. Saídas ficam em `output/interaction-tests/<runId>/`, ignoradas por Git. Windows aplica ACL ao diretório do usuário atual; POSIX usa modo 0700/0600. Retenção do pacote sintético: sete dias para revisão, com descarte operacional explícito depois; não há job automático de limpeza neste recorte.

Controle acessível ao executor:

```powershell
# Salve um dos objetos abaixo em um arquivo UTF-8; nenhuma credencial entra nele.
npm run test:interaction -- control <control-session.json> <command.json>
```

```json
{"command":"status"}
{"command":"resume"}
{"command":"pause"}
{"command":"advance","checkpointId":"<returned checkpoint UUID>"}
{"command":"inject","fault":"inspection_unavailable","enabled":true}
{"command":"inject","fault":"transport_uncertain","enabled":true}
{"command":"inject","fault":"feedback_uncertain","enabled":true}
{"command":"expert_reply","expert":"operations","replyToMessageId":100,"text":"<native specialist response>"}
{"command":"stop"}
```

`advance` libera um checkpoint e exige estado retomado. Toda call, follow-up, leitura de resposta, Reply e compartilhamento de feedback aguarda checkpoint com prazo de 120 segundos. O Reply precisa referir uma pergunta efetivamente entregue ao inbox correto e entra pelo webhook autenticado; nunca escreve resposta aprovada diretamente no banco. `stop` rejeita checkpoints pendentes e encerra apenas o servidor/pool próprios; preserva schema e evidências. Uma repetição cria outro runId/schema.

O preflight é deliberadamente `blocked` enquanto não houver verificação externa das sessões nativas/modelos e gravação ao vivo, e inclui a falta do analisador contextual quando aplicável. O manifesto não inventa IDs de sessão, esforço efetivo, tokens ou custo. A variante paga do runner está `not_run`: a suíte de integração financeira possui gateway sintético, mas isso não é a jornada MTEST com participantes nativos. Não substituir esses pré-requisitos por diálogos roteirizados ou stubs de inspeção.

## Validação e operação

```powershell
npx tsc --noEmit
npm run lint
npm run build
# TEST_DATABASE_URL precisa selecionar um banco isolado terminado em _test.
npx vitest run test/interaction-privacy.test.ts test/interactions.integration.test.ts
```

Os testes de contrato usam um `ContextualInspector` explicitamente sintético para provar fechamento de falhas e integração; eles **não** provam capacidade semântica de detecção, anonimização ou MTEST. A matriz sintética completa do PRD, inspeção contextual real, vídeo, revisão humana e cenários financeiros do runner permanecem pendentes.

Migração necessária: `018_expert_agent_interactions`, aditiva e reversível, sem copiar formação privada nem publicar contas existentes. Nenhuma migração de produção é executada por build, commit ou push desta branch. O prazo de retenção de dossiês e feedback foi confirmado em 30 dias. Antes do piloto real, definir o início da contagem, exceções para preservação financeira, retenção das filas, backups, cifragem em repouso e acesso de revisores, e implementar uma rotina verificável de exclusão. Os 365 dias da landing não são herdados. A confirmação do prazo não ativa exclusão automática: essa rotina permanece pendente e o piloto real continua bloqueado.
