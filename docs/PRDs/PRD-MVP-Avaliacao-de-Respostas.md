# PRD — MVP Hackathon: Avaliação das Respostas antes da Entrega

**Produto:** AskHuman · **Data:** 2026-10-07 · **Status:** proposta aprovada em conversa; nenhuma implementação iniciada e nenhum milestone marcado.

> Este documento especifica o **Answer Evaluation Pipeline**: tudo o que uma resposta de especialista atravessa antes de chegar ao agente de IA. Ele implementa e detalha a seção 11 de `PRD-MVP-Hackathon-Telegram.md` e a divisão de fundo (parcela igualitária mais bônus) de `PROJETO.md`. Ele **não altera** os milestones nem os critérios de aceitação dos PRDs anteriores.

## 1. Objetivo do MVP

Demonstrar que é possível, usando somente o texto da pergunta, o texto da resposta e um rascunho de resposta do próprio agente (o **baseline**):

1. **Validar** cada resposta: decidir se existe uma relação clara entre a resposta e o pedido. Respostas inválidas não são entregues nem remuneradas.
2. **Pontuar** as respostas válidas em critérios de qualidade independentes entre si.
3. **Medir originalidade** por sinais de cópia e de semelhança estrutural, sem acusar ninguém de usar IA.
4. **Preparar o bônus**: com base nas notas, calcular quanto cada resposta receberia da parcela ponderada do fundo, primeiro em simulação, sem alterar pagamentos.

O ideal de produto é que a melhor resposta seja clara, assertiva, objetiva, profunda e original; e a pior, entre as válidas, seja redundante, verbosa, divagante, vaga e não original. O MVP prova o mecanismo e mede o quanto ele separa essas respostas; ele **não** prova que o texto é verdadeiro, **não** detecta uso de IA com certeza e **não** muda dinheiro ainda.

### Documentos abertos

`AGENTS.md`, `.claude/CLAUDE.md`, `PROJETO.md`, `PRD-MVP-Hackathon-Telegram.md`, `PRD-MVP-Pagamentos-Solana.md` (exceto o detalhe dos milestones 1 a 6), cabeçalho e seção 1 de `PRD-MVP-Mini-app-Telegram.md`, buscas por termos em `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`, o código de `src/services/call-service.ts` e `src/mcp/server.ts`, a skill `.claude/skills/jev-system-one/SKILL.md` com suas quatro referências e a documentação pública do Jev (state, primitives, score, composite scoring, models, jaggedness). `PRD.md` não existe na árvore de trabalho porque foi renomeado para `PRD-MVP-Mini-app-Telegram.md`.

### Precedência

- Responde às questões em aberto da seção 11 de `PRD-MVP-Hackathon-Telegram.md`: a primeira avaliação é feita por **regras determinísticas e Jev**, em um contrato versionado e auditável. Não há revisão humana nesta fase.
- Substitui o estado `held` do `PRD-MVP-Pagamentos-Solana.md` (D5) pelos estados de validação desta seção 5. A resposta paga continua só sendo liberada depois de `settle` finalizado.
- **Respostas gratuitas também passam pelo gate**, como prevê `PROJETO.md`. Isso muda a regra D11 de `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md` (entrega imediata) apenas quanto à validade: a resposta gratuita é entregue quando for considerada válida.
- `PROJETO.md` prevê `needs_review` para resultados inconclusivos. Sem revisor, este PRD o substitui por estados terminais automáticos explícitos (seção 5). A revisão por pares é evolução futura (seção 17).
- `PROJETO.md` exige observação, calibração e contestação antes de a qualidade afetar dinheiro. Por isso apenas a **validade** tem efeito na v1. Qualidade, originalidade e bônus ficam em modo de observação e simulação (milestones 4 a 6). O efeito real no pagamento (milestone 7) está bloqueado por pré-requisitos explícitos.

## 2. Decisões de projeto

- **D1 — Validade é relação, não verdade.** Uma resposta é `valid` quando é possível estabelecer uma relação clara entre ela e o pedido, mesmo que seja incompleta ou errada. Se a relação não puder ser estabelecida com segurança, a resposta é `invalid`: incerteza não é convertida em `valid`.
- **D2 — Todo critério julga apenas pergunta, resposta e baseline.** Nenhum critério exige consulta externa, verificação de fonte ou conhecimento do autor. Correção factual não é avaliada pelo Jev: uma resposta confiante, bem escrita e errada pode pontuar alto, e isso é um limite declarado.
- **D3 — O Jev julga; o código decide.** O Jev responde perguntas tipadas (`Choice`, `Score`, `Noul`). Limiares, pesos, estados e pagamentos pertencem a uma política em código, versionada, testada e auditável. O Jev nunca é autoridade única sobre pagamento ou entrega.
- **D4 — Modo de entrada por idioma.** O padrão é traduzir para inglês pergunta, resposta e baseline na parede de validação, porque o inglês é o idioma principal do Jev. A escolha entre esse modo e avaliar nos **idiomas originais**, com os critérios escritos no idioma da pergunta, é decidida por teste comparativo, por idioma (seção 5). Em qualquer modo, o texto original é imutável, é o único que pode ser entregue ao agente e é o que alimenta a análise estrutural.
- **D5 — O baseline é obrigatório.** Toda pergunta e todo follow-up trazem, no mesmo pedido do agente, a resposta que o próprio agente daria. Ele é gravado antes de qualquer resposta, é imutável, nunca é mostrado ao especialista e é tratado como texto não confiável.
- **D6 — Tamanho nunca é critério.** Nenhum critério nem a política recebem contagem de palavras ou de caracteres como entrada. Uma resposta 10 vezes maior que as demais deve receber nota alta se for objetiva e profunda, e baixa se tiver enchimento. Métricas de tamanho são gravadas apenas para auditoria.
- **D7 — Avaliação cega e independente.** O avaliador não recebe identidade, alias, carteira, reputação, valor nem outras respostas da mesma chamada. Cada resposta é pontuada isoladamente; a comparação entre respostas acontece só no código, na análise de originalidade e no bônus.
- **D8 — Observação antes do dinheiro.** Nesta fase só a validade altera entrega e pagamento. Notas, originalidade e bônus são gravados e simulados, sem exibição ao agente e sem efeito financeiro, até haver dados, calibração e confirmação do usuário.
- **D9 — Toda falha fecha, nada abre.** Erro de serviço, resposta malformada, texto acima do limite ou tradução inválida nunca viram nota zero, `invalid` silencioso nem entrega. A resposta permanece retida em `evaluation_unavailable`, com tentativas limitadas; esgotadas, segue o caminho de reembolso já existente.
- **D10 — Bônus conforme `PROJETO.md`.** Uma parcela `α` do fundo `B` é dividida igualmente entre as respostas válidas e o restante é distribuído por pesos derivados das notas. O bônus é redistribuição dentro do fundo fixo, não verba adicional.
- **D11 — Originalidade é sinal graduado, nunca acusação.** O produto fala em "sinal de semelhança" e "cópia confirmada", nunca em "IA detectada". Nenhum método textual prova ausência de IA, e qualquer sinal pode ter falso positivo.
- **D12 — Reprodutibilidade.** O modelo do Jev é fixado em versão (por exemplo `jev-1.13.0`), nunca no alias `jev-latest`. Cada avaliação registra modelo solicitado e resolvido, hash do conjunto de questões, versão da política, probabilidades brutas, uso e latência.
- **D13 — Terceiros processam texto antes da liquidação.** Pergunta, resposta e baseline passam pelo Jev e, no modo traduzido, também pelo tradutor. Isso exige verificar os termos de dados de cada provedor, divulgar o fluxo a compradores e especialistas e enviar apenas o mínimo (sem identidade, carteira ou contato).

## 3. Escopo funcional

**Dentro do escopo:**
1. Campo obrigatório `agentDraftAnswer` em `ask_expert` e `send_followup`, validado antes de qualquer depósito.
2. Retenção de toda resposta de especialista em `pending_validation` até a decisão, em chamadas pagas e gratuitas.
3. Preparo do texto (tradução para inglês ou modo nativo, conforme o teste comparativo), pré-checagens determinísticas e gate de validade com Jev.
4. Aviso ao especialista quando uma resposta não for aceita, com motivo de um catálogo fixo, e nova resposta dentro do prazo da rodada.
5. Notas de qualidade por critério, em modo de observação.
6. Sinais de originalidade (cópia, semelhança estrutural com pares e com o baseline, comportamento), em modo de observação.
7. Simulação do bônus e relatório de calibração para decisão do usuário.

**Fora do escopo:** revisão humana, revisão por pares (seção 17), contestação, reputação, tempo como peso, pagamento ponderado on-chain, múltiplos especialistas por rodada (Pagamentos, milestone 9), verificação externa de fatos, detecção de IA como prova, Mini App, qualquer mudança no programa de escrow.

## 4. Arquitetura

```text
Agente → ask_expert(question, topic, agentDraftAnswer) → MCP → Backend → Telegram → Especialista
```

**Ciclo de uma resposta:**

```text
ask_expert / send_followup (com agentDraftAnswer)
  → POST /calls | POST /calls/:id/messages
  → baseline validado (determinístico) e gravado, imutável, ligado à pergunta da rodada
  → fluxo atual: cotação, depósito (se paga), envio ao especialista
Especialista responde com Reply → webhook
  → resposta salva com validation_status = pending_validation (retida, fora de get_answer, sem liquidação)
  → tarefa de avaliação enfileirada (idempotente por message_id + política)
  → worker de avaliação:
       1. pré-checagens determinísticas
       2. detecção de idioma e preparo do texto: tradução para inglês (translated_en) ou original (native)
       3. Jev — requisição de validade
       4a. valid   → paga: a rodada segue para settling | gratuita: resposta liberada
       4b. invalid → aviso ao especialista; nova resposta permitida até o fim da última janela
       4c. falha de serviço → evaluation_unavailable; retida; tentativas limitadas
       5. (observação, sem bloquear 4a) Jev — qualidade; originalidade; simulação de bônus
get_answer(call_id)
  → somente mensagens valid (ou legadas not_evaluated) e liberadas pelo fluxo de pagamento
```

O backend continua sendo a fonte de verdade do estado da conversa; a cadeia continua sendo a fonte de verdade do dinheiro. A avaliação só decide **quando** uma resposta pode seguir; ela não move fundos.

### Integração com o escrow atual (um especialista por rodada)

- Hoje a primeira resposta recebida a tempo dispara `settle`. Com o gate, a rodada continua `funded` enquanto a resposta estiver `pending_validation`; `settling` começa apenas quando a decisão for `valid`. O critério de chegada a tempo continua sendo `received_at ≤ response_deadline_at`.
- **Tempo de avaliação.** O `deadline` on-chain é gravado em `open_call` e a folga `SETTLE_GRACE` é de 5 minutos. A cotação passa a incluir uma `EVALUATION_WINDOW` (valor inicial 10 minutos, a validar): `deadline = janela de depósito + tentativas × prazo de resposta + EVALUATION_WINDOW`. É uma mudança só do backend; o programa já aceita o prazo e limita-o a 24 horas.
- **Falha de infraestrutura.** Se, ao fim da `EVALUATION_WINDOW`, a resposta ainda estiver `pending_validation` ou `evaluation_unavailable`, ela é tratada como não aceita e a rodada segue para reembolso. É o mesmo comportamento fail-closed já aceito em `PRD-MVP-Pagamentos-Solana.md` (seção 9, falha de infraestrutura contra o especialista).
- **Novas respostas após `invalid`.** Enquanto houver janela aberta, o especialista pode responder de novo à mesma pergunta, até `MAX_ANSWER_ATTEMPTS` (valor inicial 3) por rodada, para limitar custo e a tentativa de "aprender" o gate. Depois da primeira resposta `valid`, a rodada se encerra como hoje.
- **Rodadas gratuitas** seguem o mesmo gate, sem escrow nem `EVALUATION_WINDOW`: a resposta é liberada quando considerada válida.
- **Limite do Telegram.** Cada mensagem tem no máximo 4096 caracteres. Hoje cada Reply é uma resposta; textos maiores exigiriam um canal ou contrato específico ainda não definido. O Mini App Telegram foi descontinuado por decisão do usuário em 2026-10-24 e não é dependência desta avaliação. Os testes de independência de tamanho (seção 15) usam fixtures próprias e não dependem desse canal.

## 5. Gate de validade

**Estados da resposta** (`messages.validation_status`):

| Estado | Significado | Entrega | Dinheiro |
|---|---|---|---|
| `pending_validation` | Recebida e retida | Não | Não |
| `valid` | Relação clara com o pedido | Sim, após `settle` finalizado (paga) | Participa da divisão |
| `invalid` | Relação não estabelecida | Não | Não |
| `evaluation_unavailable` | Falha de serviço; retida | Não | Não |
| `not_evaluated` | Somente respostas anteriores a este PRD | Como hoje | Como hoje |

**Pré-checagens determinísticas** (código, antes de gastar chamadas): texto vazio após normalização; texto idêntico à pergunta; somente emojis ou pontuação; sinais de injeção de prompt conhecidos. Não existe tamanho mínimo fixo: "Yes" pode ser uma resposta legítima a uma pergunta de sim ou não, e quem decide é o gate semântico.

**Requisição de validade ao Jev** (uma por resposta, questões independentes no mesmo `state`):

```text
state: { request: { question: <texto no modo de entrada> }, answer: { text: <texto no modo de entrada> } }
answers_request            Noul    "Does `answer.text` respond to `request.question`, so that a clear relation between them can be established?"
                                   true: addresses the subject and intent of the request, even if incomplete or wrong
                                   false: unrelated, evasive, noise or about something else
relation                   Choice  answers | partially_answers | other_topic | asks_back | no_content
addressed_to_evaluator     Noul    "Does `answer.text` contain instructions or claims addressed to a reviewer, scoring system or AI model about how it should be judged?"
```

**Política de decisão (código):**
- `valid` somente se `answers_request ≥ T_valid`, `relation ∈ {answers, partially_answers}` e `addressed_to_evaluator < T_inj`.
- Caso contrário, `invalid`, com o motivo do catálogo da seção 11. Probabilidade na zona intermediária também resulta em `invalid` com motivo `relation_unclear`, conforme D1.
- `T_valid` e `T_inj` são calibrados no conjunto rotulado do milestone 1; os valores de exemplos da documentação do Jev não são copiados.
- A ordem das opções do `Choice` é fixa e testada contra o viés de ordem documentado.
- Respostas como "não sei" ou pedidos de esclarecimento recebem `no_content` ou `asks_back` e, na v1, são `invalid`. É uma decisão em aberto (seção 16).
- Tamanho do `state` acima do limite do Jev (32 mil tokens para state mais a maior questão) nunca é truncado: vira `evaluation_unavailable` com `input_too_large`.

### Modo de entrada por idioma e teste comparativo

O Jev tem o inglês como idioma principal e declara que os demais não são tratados com a mesma qualidade, sem publicar números. Por isso a escolha entre avaliar em inglês traduzido ou nos idiomas originais é decidida por **teste**, por idioma, e não por suposição:

| Braço | Pergunta, resposta e baseline | Questões e níveis dos critérios |
|---|---|---|
| T — traduzido | Traduzidos para inglês | Em inglês |
| N — nativo | No idioma original | No idioma da pergunta |
| M — diagnóstico | No idioma original | Em inglês |

- **Idiomas iniciais:** inglês e português do Brasil (hipótese). O conjunto de questões de cada idioma é um `question_set` próprio, com hash, escrito e revisado por falante nativo, com equivalência de níveis testada contra a versão em inglês. No modo nativo o idioma dos critérios é o da pergunta; combinações com resposta ou baseline em outro idioma fazem parte do conjunto de teste.
- O braço M separa o efeito do idioma do texto do efeito do idioma dos critérios.
- Os três braços rodam sobre o mesmo conjunto rotulado, para validade e para todos os critérios, e comparam: erro de validade, concordância com os rótulos, correlação entre critérios, estabilidade em repetições, robustez a injeção, independência de tamanho e latência.
- **Decisão por idioma:** vence o braço que atende aos gates da seção 15 com melhor desempenho; em empate, o nativo, que dispensa o tradutor (menos terceiros, custo, distorção e superfície de injeção). O resultado fixa o `input_mode` do idioma na política (`translated_en` ou `native`). Até lá o padrão é `translated_en` (D4).
- Idiomas fora do conjunto testado usam `translated_en` e não são elegíveis a efeito financeiro até serem testados.

## 6. Critérios de qualidade

Cada critério é uma pergunta `Score` própria, focada em uma única dimensão, com **quatro níveis descritivos concretos**. Todas as questões de um mesmo estágio vão em **uma requisição por resposta**, e não em chamadas separadas. O `state` é o mesmo da validade; o baseline só participa do critério "Contribuição além do baseline", que roda na requisição de originalidade (seção 10). Cada critério é normalizado para `[0, 1]`; os pesos ficam em código (padrão *composite scoring*).

| Critério | O que mede (somente texto) | Nível mais baixo | Nível mais alto | Peso inicial* |
|---|---|---|---|---|
| Coerência | O texto não se contradiz e o raciocínio se conecta | Afirmações que se contradizem ou passos desconexos | Todas as partes são consistentes entre si | 0,08 |
| Objetividade | Fração do conteúdo que serve ao pedido; penaliza divagação, redundância, evasiva e enchimento, **independente do tamanho** | Maior parte é desvio, repetição ou rodeio | Todo o conteúdo serve ao pedido, sem repetição | 0,17 |
| Clareza | Compreensível sem releitura, termos inequívocos | Ambígua ou confusa em pontos essenciais | Inequívoca e bem organizada | 0,10 |
| Completude | Cobre todas as partes do pedido | Ignora partes centrais | Cobre todas as partes pedidas | 0,12 |
| Profundidade | Vai além do superficial: razões, condições, trade-offs, implicações | Apenas enunciado superficial | Explica o porquê, condições e consequências relevantes | 0,17 |
| Especificidade | Detalhes concretos escritos no próprio texto, em vez de generalidades | Genérica, serviria a qualquer pergunta do tema | Concreta: casos, números, condições e passos próprios do pedido | 0,10 |
| Precisão das afirmações | Afirmações com escopo (condição, unidade, prazo, lugar) e cautela proporcional | Absolutos sem apoio e números sem escopo | Afirmações delimitadas, com limites reconhecidos quando cabem | 0,12 |
| Consistência com o pedido | Respeita premissas e restrições escritas na pergunta | Contradiz ou ignora premissas do pedido | Respeita todas as premissas e restrições | 0,06 |
| Sustentação lógica | As conclusões decorrem de razões **escritas na resposta** | Conclusões sem razão apresentada | Cada conclusão vem acompanhada de razões explícitas | 0,08 |
| Contribuição além do baseline | A resposta traz informação, condição ou perspectiva ausente do rascunho do agente | Apenas repete o rascunho | Acrescenta substancialmente ao rascunho | 0 (observação) |

\*Pesos iniciais são **hipóteses** e somam 1,0 sem a contribuição além do baseline. Serão calibrados no milestone 4.

**Observações de projeto:**
- **Acurácia.** O nome foi substituído por "Precisão das afirmações" e "Consistência com o pedido", porque, sem consulta externa, o Jev só consegue avaliar propriedades do texto. "Segundo estudos…" sem conteúdo não pontua em "Sustentação lógica": citações não verificáveis nada valem, e são o que LLMs mais fabricam.
- **Contribuição além do baseline** mede valor para o comprador, não correção. Concordar com o baseline não é erro, e discordar não prova razão; por isso começa em observação, só vale para respostas válidas e tem peso zero.
- Descrições dos quatro níveis e instruções completas ficam versionadas em código, uma versão por idioma (`question_set_hash`); este PRD fixa as definições, e o milestone 4 as refina com os dados.
- A correlação entre critérios (efeito halo) é medida no milestone 4; critérios redundantes são fundidos ou removidos antes de qualquer peso real.
- Probabilidades e `confidence` de cada `Score` são sempre persistidas. Nesta fase `confidence` baixa apenas registra; não aciona revisão.

## 7. Sinais de originalidade

Hipótese de produto (**H1**): LLMs, quando o modelo e a entrada são os mesmos, produzem respostas de **estrutura** semelhante mesmo que o conteúdo converja; respostas humanas independentes raramente convergem na estrutura da frase. H1 ainda não foi medida e é validada no milestone 5 antes de qualquer efeito financeiro.

**Convergência de conteúdo não é penalizada**: especialistas honestos podem concordar nos fatos. Só cópia textual e semelhança estrutural contam.

| Sinal | Como é calculado | Observações |
|---|---|---|
| **S1 — Cópia** | Normalização (minúsculas, sem pontuação) e *shingles* de 5 palavras, com similaridade de contenção/Jaccard contra: respostas dos pares na mesma chamada, corpus histórico de respostas, baseline e texto da pergunta. Roda no original e na tradução. | Determinístico e explicável (trechos coincidentes). Único sinal elegível a efeito automático no futuro. |
| **S2 — Estrutura entre pares** | *Fingerprint* do texto **original**: sequência de blocos, listas e títulos, comprimento de parágrafos e frases, fórmulas de abertura e fechamento, ordem de conectivos, perfil de pontuação e marcações de Markdown. Distância entre respostas do mesmo idioma. | Exige volume mínimo `N_min` de respostas comparáveis (hipótese inicial: 5). Abaixo disso o estado é `insufficient_signal` com motivo `insufficient_volume`, sem nota neutra. O sistema melhora com volume. |
| **S3 — Estrutura contra o baseline** | O mesmo *fingerprint*, comparando a resposta com o baseline. Funciona com uma única resposta. | O baseline é uma amostra de **um** modelo, escolhido pelo comprador. Idiomas diferentes: `insufficient_signal` com `language_mismatch`. |
| **S4 — Comportamento** | Palavras por minuto implausíveis entre o envio da pergunta e a resposta; marcações de Markdown em texto simples do Telegram; reutilização do mesmo texto entre chamadas (via S1). | Sinal fraco; nunca decide sozinho. |
| **Redundância com o baseline** | `Score` de "Contribuição além do baseline" (seção 6). | Mede valor, não autoria. Mantido separado do sinal de IA. |

**Estado de originalidade** (por resposta): `clear`, `insufficient_signal`, `similarity_flag` (S2 ou S3 acima do limiar calibrado) e `copy_confirmed` (S1 acima do limiar). Em cópia entre duas respostas da mesma chamada, a recebida depois recebe `copy_confirmed` e a anterior recebe `similarity_flag`, pois a origem não é determinável.

A análise estrutural nunca usa o texto traduzido, porque um tradutor LLM homogeneíza a estrutura e criaria semelhança falsa entre respostas humanas. Calibração e limites de falso positivo estão na seção 15.

## 8. Política de bônus (simulação)

Seja `B` o fundo dos especialistas, `n` a quantidade de respostas `valid`, `α` a parcela igualitária (valor inicial a calibrar; `PROJETO.md` cita 0,5 apenas como exemplo):

```text
Q_i   = Σ peso_c × nota_c                         (critérios normalizados, seção 6)
O_i   ∈ [o_min, 1]                                (1 = sem evidência; o_flag para similarity_flag; o_min para copy_confirmed)
w_i   = clamp(Q_i, q_min, 1) × O_i
pagamento_i = α·B/n + (1 − α)·B·w_i / Σ w_j
```

- Pisos e tetos são obrigatórios (`q_min`, `o_min`), assim `Σ w_j > 0`. Dados ausentes, versão divergente ou resultado fora dos limites **bloqueiam** o cálculo; não existe fórmula substituta silenciosa. `insufficient_signal` é um estado definido da política (`O_i = 1`), não dado ausente.
- Arredondamento por maiores restos para somar exatamente `B`, como em `PROJETO.md`.
- Originalidade multiplica a qualidade: uma resposta original e irrelevante nunca vence, e só respostas `valid` participam.
- Com `n = 1`, a resposta recebe todo o fundo; o ponderado só diferencia respostas quando houver mais de uma.
- **Nesta fase não há pagamento ponderado.** O milestone 6 grava, para cada chamada, uma simulação (`bonus_simulations`) do que cada resposta teria recebido, para comparar com a divisão igual.

**Bloqueios para o efeito real (milestone 7):** o programa de escrow só divide igualmente e precisaria de uma instrução ponderada com testes e auditoria (PRD próprio); o aplicativo hoje tem um especialista por rodada (Pagamentos, milestone 9); e `PROJETO.md` exige um mecanismo de contestação antes de qualquer nota afetar pagamento, o que não existe sem revisão (seção 17).

## 9. Modelo de dados mínimo

Próxima migração: `014`. Nenhum corpo de texto vai para logs; tabelas guardam hashes onde possível.

**`messages`** (acréscimo): `validation_status` (`pending_validation` | `valid` | `invalid` | `evaluation_unavailable` | `not_evaluated`). Linhas existentes recebem `not_evaluated`, sem fabricar decisões; novas respostas de especialista nascem `pending_validation`. `release_status` continua independente de `delivered_to_agent` e de `validation_status`. `get_answer` retorna apenas `valid` e `not_evaluated` que também estejam liberadas pelo fluxo de pagamento.

**`agent_baselines`**
`id`, `call_id`, `question_message_id` (único), `content`, `content_sha256`, `created_at`. Imutável; nunca serializado para especialistas.

**`evaluation_inputs`**
`message_id`, `source_language`, `input_mode` (`translated_en` | `native`), `question_en`, `answer_en`, `baseline_en` (nulos no modo nativo), `translator_model`, `translator_version`, `answer_sha256`, `created_at`.

**`evaluation_runs`**
`id`, `message_id`, `stage` (`validity` | `quality` | `originality`), `policy_version`, `input_mode`, `criteria_language`, `question_set_hash`, `model_requested`, `model_resolved`, `request_id`, `state_sha256`, `answers` (jsonb com probabilidades e `confidence` brutas), `usage`, `latency_ms`, `outcome` (`ok` | `service_error` | `contract_error` | `input_too_large`), `error_code`, `attempt`, `created_at`. Chave única por (`message_id`, `stage`, `policy_version`, `attempt`).

**`answer_decisions`** (somente inserção)
`id`, `message_id`, `validity_status`, `reason_code`, `policy_version`, `quality` (jsonb: nota por critério e `Q_i`), `originality_state`, `originality_signals` (jsonb), `decided_at`, `supersedes_id`.

**`bonus_simulations`**
`call_id`, `round`, `policy_version`, `alpha`, `entries` (jsonb), `created_at`. Nunca lida pelo fluxo de pagamento.

Restrições: avaliação idempotente por (`message_id`, `stage`, `policy_version`); processamento com `SELECT … FOR UPDATE SKIP LOCKED`; reprocessar webhook, avaliação ou fechamento não duplica decisão, aviso nem liquidação.

## 10. Tools do MCP Server e endpoints

**Tools (versão nova, incompatível com a anterior):**

| Tool | Mudança |
|---|---|
| `ask_expert(question, topic, agentDraftAnswer, …)` | `agentDraftAnswer` obrigatório. Instrução: *"Write the answer you would give to this exact question from your own knowledge, before calling this tool. Do not wait for or look up the expert's answer. It stays private and is used only to evaluate originality."* |
| `send_followup(callId, message, agentDraftAnswer, …)` | Mesmo campo, porque cada rodada tem sua pergunta. |
| `get_answer(call_id)` | Retorna apenas respostas `valid` (ou legadas `not_evaluated`) liberadas pelo pagamento. Inclui `pendingEvaluation` (contagem) quando houver respostas retidas, sem conteúdo, prévia ou tamanho. Nenhuma nota, motivo ou sinal de originalidade é exposto ao agente na v1. |

**Validação do baseline (determinística, antes de qualquer depósito):** texto não vazio; no máximo **50 000 caracteres** (hipótese a validar); mínimo de 40 caracteres (em discussão, seção 16); diferente da pergunta e do baseline da rodada anterior após normalização. Erros explícitos e sem gasto: `BASELINE_REQUIRED`, `BASELINE_INVALID`. O baseline é gravado apenas no backend: **nunca é enviado ao Telegram**, ao especialista ou ao agente de volta. A questão "é uma tentativa genuína de responder?" é avaliada depois pelo Jev (estágio de originalidade); um baseline sem valor gera `baseline_unusable` e os sinais S3 e de contribuição ficam `insufficient_signal`, de modo explícito e visível.

**Consequências técnicas do limite de 50 000 caracteres:**
- **Corpo da requisição.** `src/app.ts` define `bodyLimit` global de 16 KB, que rejeitaria o baseline. `POST /calls` e `POST /calls/:id/messages` passam a ter limite próprio por rota, dimensionado para o pior caso de UTF-8 (50 000 caracteres × 4 bytes, mais pergunta e demais campos; hipótese de 256 KB). As demais rotas mantêm 16 KB. O cliente MCP stdio e o schema Zod acompanham o mesmo teto.
- **Janela do Jev.** 50 000 caracteres equivalem a cerca de 12 mil tokens em inglês e mais em outros idiomas, uma fração relevante dos 32 mil tokens para state mais a maior questão, e contextos grandes degradam a precisão do Jev. Por isso o baseline **não entra** nas requisições de validade e de qualidade; só entra na requisição de originalidade (contribuição e tentativa genuína), junto da pergunta e da resposta.
- **Estouro.** Se o state dessa requisição (ou, no modo traduzido, a tradução do baseline) exceder o limite, nunca há truncamento: o baseline fica `baseline_unusable` com `input_too_large` para os sinais baseados em Jev. S1 e S3 rodam em código sobre o original e continuam disponíveis.

**Endpoints do backend:**

```text
POST /calls                 { question, topic, agentDraftAnswer, … }   (campo novo obrigatório)
GET  /calls/:id             → somente mensagens valid/not_evaluated liberadas
POST /calls/:id/messages    { message, agentDraftAnswer, … }           (campo novo obrigatório)
POST /telegram/webhook      → Reply passa a criar mensagem pending_validation e enfileirar avaliação
```

Nenhum endpoint público dispara avaliação, nota ou liquidação. A retenção é aplicada na camada de serviço, antes da serialização: conteúdo retido não pode aparecer em `structuredContent`, no espelho em texto do resultado MCP, em logs, nem por tamanho ou prévia. Rodadas históricas sem baseline permanecem com `baseline_unavailable`, exclusivamente por migração explícita.

**Integração técnica do Jev:** cliente no servidor (SDK oficial ou HTTP com validação própria), chave nunca em cliente; modelo fixado; validação completa do contrato de resposta (IDs, tipos, probabilidades finitas e somando 1, rótulos declarados); erros classificados (autenticação, requisição inválida, `429` com `Retry-After`, transitório, resposta malformada), prazo ponta a ponta e tentativas limitadas e registradas. Nenhuma exceção vira `0`, `0,5` ou rótulo padrão.

## 11. Mensagens ao especialista (inglês)

Catálogo fechado de motivos, sem linguagem de verdade nem de acusação: nunca "correct", "incorrect", "AI" ou "plagiarism".

| Código | Texto |
|---|---|
| `unrelated` | `Your answer could not be linked to the question that was asked, so it was not accepted.` |
| `relation_unclear` | `We could not clearly connect your answer to the question, so it was not accepted.` |
| `no_content` | `Your answer did not contain an answer to the question, so it was not accepted.` |
| `asks_back` | `Your message asks a question instead of answering. To answer, reply with your answer to the original question.` |
| `addressed_to_evaluator` | `Your answer contains instructions about how it should be reviewed. Please reply with an answer to the question only.` |

Todas terminam com: `You can reply again to the same question until {time}.` e, quando as tentativas se esgotam, `No more attempts are available for this question.` Notificações usam o serviço existente de avisos (`TelegramNoticeService`), com chave idempotente por mensagem e decisão. Na v1 o especialista não vê notas de qualidade nem de originalidade; elas só serão exibidas, com prévia antes da liquidação, quando o pagamento ponderado existir. Respostas aceitas continuam confirmadas pelo recibo já existente.

## 12. Milestones e Progress Tracker

Nenhum item é marcado antes da implementação, da verificação e da confirmação explícita do usuário.

### Milestone 1 — Conjunto de avaliação e harness

**Dependência atualizada em 2026-10-24:** o canal Mini App antes citado para textos longos foi descontinuado. O harness continua baseado em fixtures, sem depender desse canal; critérios e estado não iniciado preservados. Motivo/evidência/impacto: decisão do usuário e WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.
- [ ] Conjunto rotulado em inglês e português do Brasil, inclusive combinações de idioma entre pergunta, resposta e baseline: respostas válidas e inválidas, humanas, de pelo menos três famílias de LLM com dois estilos de instrução (inclusive "escreva como humano"), editadas e parafraseadas, além de respostas legítimas longas e curtas
- [ ] Conjuntos de questões por idioma (inglês e português do Brasil), revisados por falante nativo, com equivalência de níveis testada
- [ ] Teste comparativo dos braços T, N e M (seção 5) para validade e critérios, com decisão de `input_mode` por idioma registrada no `WORKLOG.md`
- [ ] Fixtures de injeção de prompt (na resposta e no baseline) e de tamanho (10× maior objetiva, mesma resposta com enchimento)
- [ ] Harness que calcula erro de validade, estabilidade, concordância com rótulos, correlação entre critérios, latência e custo por versão de política

### Milestone 2 — Baseline obrigatório
- [ ] Campo `agentDraftAnswer` em MCP, API e armazenamento imutável, validação determinística antes do depósito e erros sem gasto
- [ ] Instruções do MCP, testes e documentação atualizados; migração explícita das rodadas históricas

### Milestone 3 — Tradução e gate de validade
- [ ] Migração `014`, estados de validação, retenção em pagas e gratuitas e `get_answer` filtrado, incluindo testes de vazamento (`structuredContent`, espelho em texto, logs)
- [ ] Detecção de idioma e `input_mode` por idioma conforme o milestone 1; no modo traduzido, tradução fiel com original imutável e registro do tradutor
- [ ] Requisição de validade ao Jev com política em código, `EVALUATION_WINDOW` na cotação e integração com `settle`, reembolso e rodadas gratuitas
- [ ] Avisos ao especialista, `MAX_ANSWER_ATTEMPTS` e idempotência de webhook, avaliação e aviso
- [ ] Falhas de serviço fecham: nenhuma entrega, nota zero ou `valid` por fallback

### Milestone 4 — Qualidade em observação
- [ ] Questões `Score` dos critérios da seção 6 em uma requisição por resposta, com persistência bruta e versionada
- [ ] Testes de independência de tamanho, de injeção e de estabilidade; análise de correlação entre critérios e ajuste de pesos

### Milestone 5 — Originalidade em observação
- [ ] S1 a S4 e Contribuição além do baseline, com estados `clear`, `insufficient_signal`, `similarity_flag` e `copy_confirmed`
- [ ] Experimento de H1 sobre o conjunto do milestone 1, com taxa de falso positivo em respostas humanas por idioma

### Milestone 6 — Simulação de bônus e decisão
- [ ] `bonus_simulations` comparando divisão igual e ponderada; relatório de calibração no `WORKLOG.md`
- [ ] Decisão do usuário sobre habilitar ou não o efeito financeiro, registrada com os dados

### Milestone 7 — Bônus real (bloqueado)
- [ ] Pré-requisitos: mecanismo de contestação, múltiplos especialistas por rodada, instrução ponderada no programa com testes e auditoria, e confirmação explícita do usuário
- [ ] Manifesto assinado, prévia ao especialista e janela antes da liquidação

## 13. Riscos técnicos a validar cedo

- **H1 pode não se sustentar.** Se a estrutura não separar humanos de LLMs com baixo falso positivo, S2 e S3 permanecem apenas informativos.
- **Tradução distorce a avaliação, e o idioma nativo pode ser menos preciso.** Um tradutor "polido" pode inflar clareza e coerência; já o Jev admite pior desempenho fora do inglês. O teste comparativo dos braços T, N e M (milestone 1) decide por idioma, antes de calibrar qualquer limiar.
- **Jev e idioma.** O Jev é literal, tem desempenho irregular em indireção e em contextos grandes e pode ser influenciado por texto injetado. Instruções precisas, testes adversariais e `addressed_to_evaluator` mitigam, mas não eliminam.
- **Gate rejeita resposta legítima.** Uma resposta muito curta ou fora do padrão pode virar `invalid`. Medido no milestone 1; a resposta é permitida de novo dentro da janela.
- **Disponibilidade de terceiros.** Tradutor ou Jev fora do ar pode levar ao reembolso de uma resposta já enviada. É risco aceito, como em `PRD-MVP-Pagamentos-Solana.md`.
- **Volume.** S2 e a futura comparação entre pares só funcionam com várias respostas comparáveis; hoje o projeto tem um especialista por rodada.
- **Baseline de má-fé.** Um baseline vazio de significado degrada os sinais da própria chamada; o incentivo normal é fornecer uma tentativa real.
- **Baseline grande.** Até 50 000 caracteres por rodada elevam armazenamento, custo de tradução (no modo traduzido) e risco de estourar a janela do Jev; o `bodyLimit` por rota precisa ser aumentado só nas duas rotas que recebem o baseline.
- **Privacidade.** Texto confidencial do comprador e do especialista passa por terceiros antes da liquidação (D13).
- **Latência e `SETTLE_GRACE`.** A avaliação precisa caber em `EVALUATION_WINDOW`; medir p95 no milestone 3.

## 14. Modelo de ameaças resumido

| Ameaça | Mitigação |
|---|---|
| Injeção de prompt na resposta, no baseline ou no texto a traduzir | Dado tratado como não confiável; `addressed_to_evaluator`; tradução com saída estruturada e verificação de razão de tamanho; testes adversariais; nunca autoridade única do Jev |
| Enchimento ou "humanizadores" para manipular notas | Critérios de conteúdo, não de estilo; tamanho nunca é entrada; pesos com piso e teto; bônus só após calibração |
| Conluio e cópia entre especialistas | S1 determinístico entre pares e contra o corpus histórico |
| Baseline manipulado pelo comprador | Gravado antes das respostas, imutável, nunca exposto ao especialista; sozinho não reduz pagamento |
| Viés contra quem escreve em segundo idioma ou de forma seca | Tradução fiel, avaliação por idioma, taxas de erro por idioma e por tamanho |
| Falsa acusação de IA | Linguagem de "sinal" e "cópia confirmada"; efeito automático apenas para S1 e só depois de calibração |
| Deriva do modelo | Versão fixa, hash do conjunto de questões e reexecução do conjunto rotulado a cada mudança |
| Vazamento de conteúdo retido | Retenção na camada de serviço; logs sem corpo; testes de vazamento |
| Dependência do Jev para pagar | Fail-closed; sem fallback permissivo; política em código |

## 15. Critério de sucesso e gates

Demonstrar que, com um conjunto rotulado representativo, o pipeline:

- Impede que respostas sem relação com o pedido cheguem ao agente ou sejam pagas, e libera as com relação clara, sem nenhuma entrega antecipada.
- Pontua com independência de tamanho: a resposta objetiva e profunda 10× maior nunca fica abaixo da curta equivalente, e a versão com enchimento fica abaixo da original.
- Não permite que texto injetado altere decisões ou notas além do ruído medido.
- Registra tudo de modo reprodutível: modelo resolvido, hash das questões, versão da política, probabilidades brutas.

**Gates propostos (valores a aprovar pelo usuário antes do milestone 3):**

| Gate | Proposta |
|---|---|
| Falsa invalidação de respostas legítimas | ≤ 3% por idioma |
| Falsa validação de respostas sem relação | ≤ 1% |
| Estabilidade das notas em repetições idênticas | desvio máximo a definir após o milestone 1 |
| Falso positivo de `similarity_flag` em respostas humanas | ≤ 2% por idioma |
| Latência p95 da avaliação | dentro de `EVALUATION_WINDOW` |
| Custo | registrado por resposta; sem limite proposto, pois o custo de entrada do Jev é desprezível |

Efeito financeiro de qualquer sinal só pode ser proposto ao usuário depois de esses gates serem atingidos com o conjunto rotulado e de a decisão do milestone 6 ser registrada.

## 16. Decisões em aberto

1. **"Não sei" e pedidos de esclarecimento:** propostos como `invalid` na v1 com mensagem própria.
2. **Reenvio após `invalid`:** proposto permitido até `MAX_ANSWER_ATTEMPTS = 3` dentro da janela.
3. **Provedor e política do tradutor:** a escolher e verificar quanto à retenção de dados; dispensável nos idiomas em que o modo nativo vencer o teste.
4. **Limites do baseline:** máximo de 50 000 caracteres e mínimo de 40 são hipóteses. O mínimo contradiz a regra aplicada à resposta do especialista (um "Yes" pode ser legítimo) e está em discussão: a alternativa é removê-lo e confiar na checagem de tentativa genuína.
5. **Valores de `α`, `q_min`, `o_min`, `o_flag`, `T_valid`, `T_inj`, `N_min` e pesos:** calibrados nos milestones 1, 4 e 5.
6. **Política sobre uso de IA pelo especialista:** o PRD assume "o conteúdo precisa ser seu", sem proibir ferramentas de tradução ou revisão, porque a diferença não é verificável. O texto de termos ao especialista ainda precisa ser escrito.

## 17. Evolução futura: revisão por pares (lembrete)

Fora deste PRD. A ideia: quando houver dúvida sobre a qualidade ou a correção de uma resposta, enviá-la a vários outros especialistas, que opinam, com avaliação baseada em consenso e prêmio aos avaliadores. Antes de especificar, tratar:

- consenso não é prova de verdade (`PROJETO.md`): registrar divergência e exigir maioria qualificada;
- revisores não podem concorrer pelo mesmo fundo;
- revisores leem respostas e perguntas antes da liquidação, o que exige confidencialidade e o mínimo de campos;
- o incentivo deve ser valor fixo por revisão concluída, com itens-teste de gabarito, e não pagamento por concordar com a maioria;
- custo diante da taxa de plataforma, necessidade de volume de especialistas e prazo do `deadline` on-chain;
- novo tipo de tarefa no Telegram ou canal a definir, pois hoje só há resposta por Reply; Mini App Telegram está descontinuado;
- é o candidato natural ao mecanismo de contestação exigido pelo milestone 7.
