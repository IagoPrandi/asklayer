---
name: prd-etapas
description: >
  Conduz projetos de software em etapas guiadas por PRD, do planejamento à entrega e ao
  encerramento, com milestones, evidências e aprovação conforme as regras aplicáveis. Use para
  planejar ou implementar uma etapa ou milestone, criar ou atualizar seus PRDs, registrar decisões,
  entregas e aceites, ou prosseguir após aprovação em projetos que usam etapas. Verifica o portão
  do PRD antes de implementar e orienta a delegação no Claude Code e no Codex. Não use para revisão
  de código ou documentação sem plano de etapas.
---

# PRDs por etapa — estrutura e ciclo de execução

Método para levar um projeto do diagnóstico à entrega em etapas pequenas, cada uma com critérios
verificáveis, aprovação explícita do responsável e rastro completo (PRD, WORKLOG, git). Esta skill
diz **como** os documentos são mantidos; os PRDs do projeto dizem **o quê**.

**Precedência.** Instruções da sessão e do responsável e regras aplicáveis do projeto prevalecem
sobre esta skill. A aprovação por critérios só se aplica aos marcos que as instruções vigentes
consideram elegíveis. Implementação, verificação, publicação e aceitação são estados distintos.
Esta skill não autoriza push ou publicação.

**Papéis.** A sessão que segue esta skill é o **orquestrador** (Opus 5.5 / Sol, esforço high): conduz
portão, MN.1, decisões, revisão, aprovação, PRD mãe, git e encerramento. Cada milestone, da MN.2
ao último, é preferencialmente executado por um **subagente implementador** (Sonnet / Terra,
esforço medium), sujeito às condições de "Delegação da implementação" (§3).

**Preferências de modelos por ambiente.** As famílias abaixo são preferências por papel, não
equivalências técnicas nem identificadores garantidos; confira os modelos e esforços disponíveis:

| Papel | Claude | GPT | Esforço | Faz | Não faz |
|---|---|---|---|---|---|
| Orquestrador | Opus | Sol | high | Portão, MN.1, decisões, revisão, aprovação, PRD mãe, git, encerramento | Código de produção e testes quando a delegação está disponível e autorizada |
| Implementador | Sonnet | Terra | medium | Código, testes, documentação operacional e entrega do milestone aberto | Decidir, aprovar, commitar, publicar |
| Leve (só leitura e conferência) | Haiku | Luna | medium | Buscas, rodar verificadores e suítes, coletar evidência, conferir links e consistência | Escrever código de produção, decidir, aprovar, editar PRD ou WORKLOG |

Regras: implementadores e agentes leves não aprovam nem decidem; agentes leves não implementam.
Instruções superiores e escolhas explícitas do usuário prevalecem. Não afirme que um modelo ou
esforço foi usado sem evidência. Consulte as instruções específicas de cada ambiente na §3.

Referências (ler quando for usar):
- `references/modelo-prd-mae.md` — esqueleto do PRD mãe. Ler ao iniciar um projeto ou quando ele
  ainda não tem PRD mãe.
- `references/modelo-prd-etapa.md` — esqueleto do PRD de etapa. Ler ao criar um PRD de etapa ou
  reorganizar seções.
- `references/modelo-worklog.md` — modelos de entrada do WORKLOG. Ler antes de escrever qualquer
  entrada.
- `references/modelo-briefing.md` — prompt do subagente implementador (milestone intermediário,
  último milestone, correção). Ler antes de delegar um milestone.
- `scripts/verificar_prd.py` — revisão automática de consistência (ver "Revisão final").
- `scripts/verificar_portao.py` — confere o portão abaixo (PRD da etapa existe e foi aprovado;
  sem código antes disso).

## Portão: PRD da etapa antes de qualquer código (inegociável)

**Nenhuma linha de código de uma etapa sem o PRD dela criado e aprovado.** Vale para todo pedido
que leve a implementar ("implemente a EN", "comece a EN", "prossiga" depois do encerramento da
etapa anterior, "faça a MN.x"), mesmo quando o PRD mãe já descreve a etapa e mesmo quando a
etapa parece pequena. O PRD mãe **não** substitui o PRD da etapa.

1. **Antes de tocar em qualquer arquivo**, na raiz do repositório:
   `python <pasta da skill>/scripts/verificar_portao.py [--etapa EN] [--milestone MN.x]`.
   (`--prd <arquivo>` quando o PRD da etapa não segue o nome `PRD-EN-<tema>.md`; `--base` quando
   não há uma única branch `feat/*`.) `FALHA` = parar e seguir os passos 2–4; não "adiantar"
   código enquanto o PRD é escrito. Com `--milestone MN.x`, o script também exige o milestone
   anterior fechado (`[x] **M… aprovado**`); com `--sequencia`, audita o PRD inteiro e aponta
   milestone que avançou sem o anterior fechado. Nunca reinterpretar uma FALHA do portão nem
   conferir a aprovação "por fora" para seguir: corrigir o script ou o PRD com o responsável.
2. **Sem PRD da etapa:** criar a branch `eN/<tema>`, medir (só leitura e scripts descartáveis
   em `<rascunho>`), escrever `<pasta_prds>/PRD-EN-<tema>.md` pelo modelo, registrar PRD mãe
   ("PRD em rascunho") e WORKLOG ("PRD … (rascunho)") — ciclo da §2, passo 1.
3. **Entregar e parar.** Apresentar o PRD ao responsável (objetivo, escopo, milestones,
   decisões abertas com proposta) e **encerrar a tarefa** pedindo a aprovação. Não emendar a
   implementação na mesma resposta.
4. **Aprovação** = mensagem explícita do responsável sobre o PRD ("aprovado", "aprovo o PRD",
   "concordo, pode seguir"). Registrar: `[x]` na linha `**MN.1 aprovado**` (o PRD é aprovado
   junto do reconhecimento), Status do PRD, "Situação das etapas" do PRD mãe, WORKLOG com a
   citação literal, commit `docs(eN): PRD da <tema> e MN.1 (reconhecimento) aprovada`. Só então
   o portão abre (o script passa a dar `OK`).

| Antes da aprovação do PRD — permitido | Antes da aprovação do PRD — proibido |
|---|---|
| Ler código, dados e documentação | Criar ou alterar `src/`, `tests/`, configuração, `pyproject.toml`/*lock*, CI, documentação operacional |
| Medições sem `<custo_real>`; scripts descartáveis em `<rascunho>` (MN.1) | Instalar ou atualizar dependência do projeto |
| Escrever o PRD da etapa, o PRD mãe e o WORKLOG | Código "de prova" dentro do repositório, mesmo que seja apagado depois |

**Milestone fora do PRD:** antes de implementar algo que não está em nenhuma seção
`### MN.x — …` do PRD aprovado, incluir o milestone (ou o submilestone) no PRD como proposta e
pedir aprovação — o PRD vem primeiro também no meio da etapa.

**Código encontrado sem PRD aprovado** (sessão anterior pulou o portão): não continuar a
implementação. Escrever ou completar o PRD a partir do que foi medido; registrar o código já
escrito como desvio ("código escrito antes da aprovação do PRD") no PRD de etapa e no WORKLOG,
sem commit; perguntar ao responsável se o código fica (revisado contra o PRD aprovado,
milestone a milestone) ou é descartado. Nada desse código entra em commit antes da aprovação.

Só o responsável dispensa o portão, por ordem explícita para aquela etapa; registrar no WORKLOG
como "Risco aceito: implementação sem PRD aprovado" com a citação literal.

## 0. Parâmetros do projeto

Antes de qualquer ação, descobrir os valores abaixo no próprio repositório (`CLAUDE.md`, guia de
contribuição, README, PRDs e WORKLOG existentes, `git branch -a`, `git tag`, `git log`, workflow de
CI). Convenção já em uso no projeto vence o padrão. Valor ausente e sem padrão razoável: perguntar
ao responsável uma vez e registrar no PRD mãe.

| Parâmetro | Padrão quando o projeto não define |
|---|---|
| `<pasta_prds>` | `docs/PRDs/` |
| `<prd_mae>` | `<pasta_prds>/PRD_<projeto>.md` |
| PRD de etapa | `<pasta_prds>/PRD-EN-<tema>.md` (código da etapa no nome; ex.: `PRD-E0-fundacao.md`; PRD que cobre duas macroetapas: `PRD-E3-E4a-<tema>.md`) |
| `<worklog>` | `WORKLOG.md` na raiz |
| `<responsavel>` | quem aprova; nome no cabeçalho do PRD mãe |
| `<branch_integracao>` | `feat/<projeto>`; recebe o merge de cada etapa |
| `<branch_estavel>` | `main`; só recebe a integração quando o responsável pedir |
| Branch / tag de etapa | `eN/<tema>` / `eN-<tema>` |
| Commits | *Conventional Commits* no idioma do projeto |
| `<legado>` | código ou processo atual que não pode ser alterado até a etapa de virada (pode não existir) |
| `<rascunho>` | pasta fora do repositório para scripts descartáveis (ex.: diretório temporário do sistema) |
| `<plataformas>` | onde a suíte precisa passar (SO local, outros SOs, contêiner, CI) |
| `<custo_real>` | o que gasta dinheiro ou cota (APIs pagas, nuvem); só com orçamento decidido |
| Idioma | o dos documentos existentes; um idioma só em todos os documentos |

## 1. Hierarquia e identificadores

| Nível | Onde | Identificador | Exemplo |
|---|---|---|---|
| Macroetapa | PRD mãe, plano de implementação | `EN` (`E4a` para etapa paralela) | E2 Transformação |
| Requisito | PRD mãe | `RF-nn`, `RF-nna`, `RNF-nn` | RF-24, RF-35a |
| Problema do diagnóstico | PRD mãe | letra da área + número | T2, G1 |
| Decisão do PRD mãe | PRD mãe, Decisões | `Dnn` | D15 |
| Milestone | PRD de etapa | `MN.x` | M2.5 |
| Submilestone | dentro do milestone | `MN.x.y` | M2.5.2 |
| Achado | PRD de etapa, Contexto | número contínuo no PRD | achado 23 |
| Decisão da etapa | PRD de etapa, Decisões | `D-EN-k` | D-E2-7 |

Regras: identificadores nunca são reaproveitados nem renumerados; decisão do mãe resolvida na etapa
leva os dois nomes (`D-E4-2 (D15)`); um PRD pode cobrir duas macroetapas (milestones `M3.x` e
`M4a.x`, decisões `D-E3-k` e `D-E4a-k`, uma branch, duas tags).

## 2. Ciclo de uma etapa

1. **PRD em rascunho.** Criar a branch `eN/<tema>` a partir de `<branch_integracao>`. Medir antes de
   especificar, sem `<custo_real>`: achados 1–k. Escrever o PRD pelo modelo; decisões abertas com
   proposta padrão. PRD mãe, "Situação das etapas": "PRD em rascunho". WORKLOG: entrada "PRD …
   (rascunho)". **Parar e pedir aprovação do PRD** (Portão). O PRD vai para o git junto da
   primeira aprovação (`docs(eN): PRD da <tema> e MN.1 (reconhecimento) aprovada`).
2. **MN.1 Reconhecimento.** Dados reais, scripts descartáveis em `<rascunho>`, nenhum código de
   produção. `<custo_real>` só dentro do orçamento de uma decisão do responsável. Achados novos em
   subseção própria ("Medições da MN.1"). Aprovar a MN.1 é aprovar o PRD: só depois disso existe
   código de produção da etapa.
3. **Milestones intermediários.** Um bloco funcional por milestone, com módulo e testes próprios
   (ciclo da §3), implementado pelo subagente. Delegar só milestones que já estão no PRD
   aprovado.
4. **Penúltimo milestone.** Integração ao fluxo principal (comando, rota, job), ajuda/uso e
   documentação operacional (manual de operação, referência de configuração, dicionário de dados).
5. **Último milestone — ensaio real e encerramento.** Execução real, comparação com o `<legado>`
   (se houver), suíte em todas as `<plataformas>`, CI, PRD mãe, Definition of Done, merge e tag
   (§7). O subagente executa até a entrega (ensaio real, suíte nas `<plataformas>` locais,
   segredos, `<legado>` intocado, evidências da DoD), sem alterar código; `<custo_real>` só com o
   orçamento decidido escrito no *briefing*. Push, CI, assinatura da DoD, PRD mãe, merge e tag
   ficam com o orquestrador.

Escopo: o que pertence a outra etapa fica em "Fora" no PRD, com a etapa e a decisão que o levou;
o `<legado>` não é alterado antes da etapa de virada.

## 3. Ciclo de um milestone

| Passo | Quem | O que acontece |
|---|---|---|
| Conferir o portão | Orquestrador | `verificar_portao.py --milestone MN.x` dá `OK`: PRD da etapa aprovado, seção `### MN.x — …` existente e milestone anterior fechado. `FALHA`: parar (Portão). Milestones nunca avançam em paralelo nem com o anterior aberto, mesmo que o responsável peça "paralelo" para a execução dos subagentes dentro de um milestone |
| Delegar | Orquestrador | Subagente novo com o *briefing* de `references/modelo-briefing.md` (abaixo) |
| Implementar | Subagente | Código + testes + documentação operacional do milestone; mutações; nenhum `<custo_real>` fora do orçamento |
| Entregar | Subagente | Notas de evidência em itálico ao lado de cada item no PRD, **caixas ainda desmarcadas**; refinos `*MN.x:*`; Status "MN.x entregue, aguardando aprovação"; entrada "— entregue" no WORKLOG; `verificar_prd.py`; **sem commit** |
| Revisar | Orquestrador | Milestone intermediário: conferência leve (abaixo), sem reexecutar a suíte; último milestone: conferência completa. Correções devolvidas ao subagente |
| Conferir os critérios | Orquestrador | Conferir cada submilestone e critério contra a evidência registrada. Se aprovação por critérios for permitida e todas as condições forem atendidas, seguir para o registro; caso contrário, apresentar a entrega ao responsável e esperar confirmação |
| Propor | Orquestrador | Toda escolha que muda a especificação (inclusive dúvida levantada pelo subagente) vira decisão `D-EN-k` com proposta e números; nunca decidir sozinho o que é do responsável |
| Aprovar | Responsável ou critérios permitidos | Mensagem explícita do responsável como "aprovado", "aprovo e confirmo", "prossiga"; ou "Aprovação por critérios" somente onde permitida |
| Registrar aprovação | Orquestrador | Marcar `[x]` (submilestones, critérios e a linha `**MN.x aprovado** (data)`, ou `(data, por critérios)`); Status do PRD de etapa; "Situação das etapas" do PRD mãe; entrada "MN.x aprovada" (ou "MN.x aprovada por critérios") no WORKLOG |
| Publicar | Orquestrador | **Obrigatório, antes de qualquer passo seguinte:** commit `feat(eN): MN.x — …` (código, testes, docs) e `docs(eN): MN.x aprovada; …`; push **só** com autorização ("publique", "pode publicar"); depois do CI, registrar o id (entrada própria e commit `docs(eN): CI verde da MN.x` se o push veio depois) |
| Avançar | Orquestrador | **Só com os commits do passo Publicar feitos** (o portão do MN.(x+1) dá FALHA sem eles). Depois de aprovação por critérios: seguir para o MN.(x+1) na mesma tarefa, começando por conferir o portão e delegando a um subagente novo. Depois de aprovação do responsável: seguir quando ele pedir ("prossiga") |

### Commit é condição para fechar o milestone

Milestone **fechado = aprovado + commitado**. Aprovar (marcar `[x]`, por responsável ou por
critérios) sem commitar deixa o milestone aberto. Regras sem exceção:

1. Os dois commits do passo "Publicar" saem **na mesma tarefa da aprovação**, antes de conferir o
   portão, delegar ou escrever qualquer linha do MN.(x+1). Não depende de o responsável pedir
   "commit"; "publique" só autoriza o **push**.
2. É proibido acumular milestones aprovados no mesmo working tree sem commit, inclusive quando
   o responsável pede "continue", "prossiga" ou "em paralelo".
3. O `verificar_portao.py --milestone MN.x` exige os commits de entrega e aceite que citam o ID
   do marco anterior. O reconhecimento inicial exige apenas o commit de aprovação. O portão confere
   o aceite no PRD e no WORKLOG do HEAD. Se o PRD estiver explicitamente ignorado pelo Git,
   registre também a linha `- [x] **MN.x aprovado**` no WORKLOG commitado. Outras edições locais
   podem coexistir com o registro commitado. Uma FALHA interrompe o avanço.
4. A resposta ao responsável que informa uma aprovação cita os hashes dos commits. Sem hash, o
   milestone não foi fechado.
5. Antes de encerrar a tarefa (e antes de declarar a etapa pronta), rodar
   `verificar_portao.py --sequencia`; "fechado sem commit" é FALHA a corrigir.
6. Mudanças de outra sessão no mesmo working tree (Revisão, passo 1) não dispensam o commit: o
   commit do milestone leva só os arquivos do escopo dele (`git add` por caminho).

### Delegação da implementação

**Condições comuns.** Delegue cada milestone da MN.2 ao último a um implementador novo quando
a delegação estiver disponível e autorizada pelas instruções da sessão. Confira o portão antes de
delegar e forneça o briefing abaixo. Quando uma instrução superior proibir delegação ou o ambiente
não a oferecer, execute o trabalho autorizado diretamente e informe a limitação; não invente
ferramentas nem interrompa trabalho independente. Se um modelo ou esforço expressamente exigido
estiver indisponível, informe a limitação e peça orientação apenas se ela impedir a execução.

**Claude Code.** Use a ferramenta `Agent` se disponível e permitida, com o tipo
`general-purpose` quando existir. Prefira `sonnet` para implementação e `haiku` para leitura,
com esforço `medium` quando suportado. O parâmetro de esforço por chamada requer Claude Code
2.1.292 ou posterior; uma definição de subagente pode configurar `effort`, sujeito à precedência
das configurações do ambiente. Confira o esquema real antes de invocar. As preferências desta
skill não alteram, por si só, o modelo ou o esforço da sessão ou de um subagente.

**Codex.** Use o mecanismo de subagentes exposto pela sessão, quando disponível e permitido.
Nesta interface ele é `collaboration.spawn_agent`: exige nome e tarefa, e pode aceitar `model`,
`reasoning_effort` e `fork_turns`; os identificadores e condições vêm da descrição ativa da
ferramenta. Prefira Terra/`medium` para implementação e Luna/`medium` para leitura somente se
oferecidos e se as instruções da sessão permitirem configurá-los. Quando não for permitido
sobrescrever modelo ou esforço, respeite a configuração vigente e relate os valores efetivos
apenas quando conhecidos. Outras interfaces podem expor mecanismos diferentes; não presuma que
tenham o mesmo nome ou esquema. Agentes personalizados podem configurar `model` e
`model_reasoning_effort` em TOML quando suportado; não altere configurações sem necessidade e
autorização.

**Sequência e contexto.** Nunca trabalhe em dois milestones em paralelo. Dentro do milestone
aberto, subagentes podem trabalhar em paralelo em arquivos distintos, quando permitido; aguarde a
conclusão antes da revisão e não altere os mesmos arquivos em paralelo. A MN.1 fica com o
orquestrador. O contexto herdado varia conforme o ambiente e a configuração: inclua no briefing
o necessário para a tarefa, sem presumir que o subagente recebeu toda a conversa.

Fontes: [subagentes no Codex](https://developers.openai.com/codex/multi-agent) e
[subagentes no Claude Code](https://code.claude.com/docs/en/sub-agents).

| Fica com o orquestrador | Fica com o subagente |
|---|---|
| Portão, MN.1, decisões `D-EN-k`, PRD mãe | Código de produção, testes, documentação operacional, mutações |
| Revisão, aprovação (`[x]`, linha de aprovação, Status "aprovada", entrada de aprovação no WORKLOG) | Entrega: notas de evidência, refinos `*MN.x:*`, Status "entregue", entrada "— entregue" no WORKLOG |
| Commits, push, CI, DoD, merge, tag | Último milestone: ensaio real, plataformas locais, segredos, `<legado>`, evidências da DoD |
| Levar ao responsável as questões abertas | Relatar dúvidas e desvios com proposta e números, sem decidir |

**Briefing** — não dependa do contexto herdado. Escrever pelo
`references/modelo-briefing.md` (§1 intermediário, §2 último milestone), com valores concretos:
caminho do repositório e branch; variáveis de ambiente e comandos de lint, formatação, testes e
cobertura; armadilhas do *shell* já vistas; `<rascunho>` com os scripts-modelo (mutação do
milestone anterior, medições da MN.1); o que ler, com seções, decisões e achados; o que entregar
por submilestone e critério; o que não tocar; a regra de não decidir; os documentos a atualizar
ao terminar; o formato do relatório final.

**Revisão** — proporcional ao milestone (pedido do responsável em 17/11/2026: a verificação
rigorosa fica para o milestone final). Ao receber a notificação:
1. `git status` e `git diff --stat`: só arquivos do escopo da MN.x mudaram; `<legado>`, dados
   versionados, dependências e CI intocados. Mudança que não veio do subagente (outra sessão no
   mesmo repositório): identificar a origem antes de qualquer commit; nunca descartar.
2. **Milestone intermediário:** o orquestrador **não reexecuta** lint, formatação, suíte nem
   mutações quando o subagente concluiu a entrega com essas verificações verdes; usa os números
   do relatório e das notas de evidência (citados como “relatado pelo subagente”, com as saídas
   em `<rascunho>`). Roda só `verificar_prd.py` e `verificar_portao.py --milestone MN.x`, que são
   rápidos. **Último milestone:** o orquestrador roda lint, formatação e a suíte inteira (com os
   lentos), reexecuta os scripts de mutação de toda a etapa e o QA completo; esses números entram
   no Status e na entrada de aprovação. Se o relatório de um intermediário trouxer falha, número
   incoerente ou verificação não executada, o orquestrador investiga ou devolve antes de aprovar.
3. Ler o diff dos pontos de integração (fluxo principal, configuração, CLI, regras de acesso e
   segurança) contra a seção `### MN.x` e as decisões citadas.
4. Classificar cada questão do relatório: refino anotado como `*MN.x:*` que não muda regra
   decidida (não impede a aprovação por critérios; citar na resposta ao responsável, com a oferta
   de reabrir) ou mudança de especificação (vira `D-EN-k` com proposta — passo "Propor" — e o
   milestone espera o responsável).
5. Defeito: devolver ao **mesmo** subagente (SendMessage, modelo §3 do `modelo-briefing.md`); o
   orquestrador não corrige código. Duas rodadas sem fechar: apresentar a entrega ao responsável
   com o problema descrito, sem aprovação por critérios. Defeito achado depois da aprovação (CI,
   ensaio real, encerramento): subagente novo com *briefing* curto (defeito, teste de regressão,
   mutação), commit `fix(eN): …`.

### Aprovação por critérios

**Somente quando as instruções aplicáveis permitirem.** Se as instruções da sessão exigirem
confirmação explícita para todo milestone, apresente a evidência e espere essa confirmação; não
marque nem avance com base apenas nos critérios abaixo.

O milestone pode ser marcado como aprovado, commitado e avançado **sem esperar o responsável**
quando a implementação passa nos critérios de aprovação do PRD. Vale só se **todas** as condições
abaixo forem verdadeiras; basta uma falhar para voltar ao caminho normal (entregar e esperar):

1. **Milestone elegível:** não é a MN.1 (aprovar a MN.1 é aprovar o PRD — Portão) nem o último
   milestone (Definition of Done assinada pelo responsável, merge e tag — §7).
2. **Tudo atendido:** cada submilestone e cada critério de aprovação tem evidência objetiva
   (teste com nome, número medido, saída de comando) e passou; nenhum item fica `[ ]`, pendente ou
   transferido — pendência e transferência são decisões do responsável.
3. **Suíte limpa:** lint, formatação e suíte rápida passam; mutação feita para as regras críticas
   do milestone (§7); cobertura do módulo na meta do PRD; quando um critério exige CI, CI verde —
   tudo relatado pelo subagente (saídas no rascunho, mutações todas mortas), sem reexecução pelo
   orquestrador nos milestones intermediários (Revisão, passo 2).
4. **Nada a decidir:** nenhuma decisão `D-EN-k` aberta da qual o milestone dependa; nenhum desvio
   da especificação que mude comportamento, escopo ou configuração (refino registrado como
   `*MN.x:*` sem mudar a regra não impede); nenhum `<custo_real>` fora do orçamento decidido.
5. **Documentos consistentes:** `verificar_prd.py` e `verificar_portao.py --milestone MN.x` sem
   `FALHA`.

Ao aprovar por critérios: linha `- [x] **MN.x aprovado** (dd/mm/aaaa, por critérios)`; Status
`**MN.x concluída e aprovada por critérios** (dd/mm/aaaa)`; WORKLOG pelo modelo "Aprovação por
critérios" (`references/modelo-worklog.md` §3), com a tabela de conferência do orquestrador no
lugar da citação;
commits `feat(eN): MN.x — …` e `docs(eN): MN.x aprovada por critérios`; push continua exigindo
autorização. Na resposta ao responsável, listar os milestones aprovados por critérios com os
commits. Se ele reprovar depois, o milestone volta a `[ ]` com a justificativa
(`**Reaberto pelo responsável em dd/mm/aaaa:** …`), e a correção entra em commit novo
(`fix(eN): …`), nunca reescrevendo o histórico.

Item que não fecha: não marcar. Deixar `[ ]` com a justificativa em itálico negrito e quem decidiu:
`- [ ] **M4.7.3** — … ***Pendente até a produção** (responsável, dd/mm/aaaa): …*` ou
`**Transferido para a M2.8** na aprovação da M2.4 (dd/mm/aaaa)`. O milestone pode ser aprovado
"com a MN.x.y pendente" — escrito na própria linha de aprovação.

## 4. O que atualizar em cada evento

| Evento | PRD de etapa | PRD mãe | WORKLOG | Git |
|---|---|---|---|---|
| PRD criado (antes de qualquer código) | arquivo novo, Status "Rascunho" | "Situação das etapas"; decisões do mãe assumidas | "PRD … (rascunho)" | branch; PRD commitado com a MN.1 aprovada |
| PRD aprovado (abre o portão) | `[x]` em `**MN.1 aprovado**`; Status "PRD vX.Y e MN.1 aprovados" | "Situação das etapas" | "PRD … e MN.1 aprovados" com citação | `docs(eN): PRD da <tema> e MN.1 (reconhecimento) aprovada` |
| Achado medido | linha na tabela da rodada + efeito na especificação/decisões | — | números e scripts | — |
| Decisão tomada | Decisões (história da decisão) + regra propagada à especificação e aos critérios | Decisões, se for do mãe; "Situação das etapas" | "D-EN-k decidida" com citação | junto do próximo commit ou `docs(eN): D-EN-k decidida — …` |
| Milestone entregue | notas de evidência; Status | — | "MN.x … — entregue" | nenhum |
| Milestone aprovado | `[x]` + linha de aprovação com data; Status | "Situação das etapas" | "MN.x aprovada" | `feat(eN)` + `docs(eN)`; push se autorizado |
| Milestone aprovado por critérios (§3) | `[x]` + linha `(data, por critérios)`; Status | "Situação das etapas" | "MN.x aprovada por critérios" com evidências | `feat(eN)` + `docs(eN): MN.x aprovada por critérios`; push se autorizado |
| Desvio da especificação | anotação no ponto da especificação | "Desvios da EN em relação a este PRD" | "Decisões de implementação e desvios" | — |
| Etapa encerrada | Definition of Done marcada; Status "**EN concluída**" | Versão, Data, Status e Histórico (versão nova); "Situação das etapas"; desvios; Decisões | entrada de encerramento | merge, tag, push, CI (§7) |

Ao mexer no PRD mãe, atualizar **juntos** os campos Versão, Data e Status do cabeçalho e a linha
"Histórico" (`· v0.9 EN concluída (…); desvios em <seção>`).

## 5. Anotações

- **Evidência num item de checklist:** itálico depois do texto — teste, número medido, data.
  ``- [x] Segunda execução não refaz nada *`test_repetir_nao_faz_nada`: 0 operações, 5 s*``.
- **Refino da especificação durante a implementação:** prefixo do milestone em itálico, no ponto
  exato, sem apagar o texto original: `*M4.5:* a fila já o deixa de fora (motivo …)`.
- **Mudança intencional em relação ao `<legado>`:** prefixo da etapa:
  `*E4:* erro 422 não repete a chamada (o processo atual repete, achado 8)`.
- **Ligações:** toda afirmação nova cita a origem — achado (`achado 15`), decisão (`D-E4-6`),
  requisito (`RF-24`), seção (`§5.4`) ou código (link relativo para o arquivo e a linha).
- **Achados:** tabela `| # | Achado | Medição | Consequência |`, título curto em negrito, numeração
  contínua; cada rodada de medição ganha subseção datada ("Medições da M4.7 (dd/mm/aaaa)").
- **Status do PRD de etapa:** acumulativo, o mais recente primeiro; o anterior vira "Antes: …".
- **Formato:** datas e números no padrão do idioma do projeto; termos estrangeiros em itálico
  quando o texto não é em inglês; um idioma só.

## 6. Comentários e decisões do responsável

- **Citação literal** no WORKLOG: `O responsável: “concordo com as propostas e aprovo m4.6”.`
  Sem corrigir grafia, entre aspas.
- **No PRD**, a decisão guarda a história na coluna "Proposta padrão", sem apagar a proposta:
  - proposta: `**Proposta**: <texto>` com justificativa e números;
  - decidida: ``**Decidido em dd/mm/aaaa** (responsável confirmou a proposta); implementado na MN.x (`test_…`)``;
  - variante: `**Decidido … com a variante recomendada:** <o que muda>`;
  - recusada: `Proposta (…) **recusada pelo responsável em dd/mm/aaaa**. <o que vale>`;
  - alterada depois: `**Alterado pelo responsável em dd/mm/aaaa:** <novo valor> (feito, achado k)`.
- Risco aceito pelo responsável fica escrito ("Risco aceito: …") na decisão e no WORKLOG.
- Pedido do responsável que muda o comportamento sem ser decisão formal vira linha "Pedido do
  responsável" no WORKLOG e anotação `*MN.x (responsável, data):*` no PRD.

## 7. Testes, evidência e merge

**Testes como critério.** Cada critério de aprovação é observável e aponta para teste(s) com nome
descritivo (`test_segunda_execucao_nao_faz_nada`). **Mutação** (remover a regra, ver o teste
falhar, restaurar) só para as **regras críticas** do milestone — acesso e autorização,
isolamento entre donos, elegibilidade, integridade de dados, segredos e auditoria —, no máximo
cerca de 5 por milestone intermediário; as demais regras ficam provadas pelos testes normais.
Cada mutação roda só os arquivos de teste do módulo afetado (nunca a suíte inteira nem as
mutações de milestones anteriores). No último milestone, o orquestrador reexecuta os scripts de
mutação da etapa.

**QA visual proporcional:** nos milestones intermediários, só capturas (idiomas suportados, uma
largura móvel e uma de desktop) e registro de erros de console e overflow horizontal. A varredura
completa (todas as larguras, foco, alvos de toque, fluxos de ponta a ponta) fica para o último
milestone.

**Sem `<custo_real>` em teste.** Serviços externos simulados (servidor local ou transporte falso),
rede bloqueada nos testes que provam "sem chamada", credenciais falsas. Dado real que não pode
entrar no repositório roda só local, por variável de ambiente, e é pulado no CI (evidência no
WORKLOG). Testes lentos marcados para rodar à parte.

**Suíte a cada entrega:** lint, formatação e suíte rápida com cobertura do projeto (os testes
marcados como lentos ficam de fora) — registrar aprovados, desmarcados, tempo e cobertura do
módulo da etapa (meta do PRD). No último milestone e no CI: a suíte inteira, com os lentos, em
todas as `<plataformas>` (id da execução do CI).

**Segredos:** busca literal dos valores reais das credenciais (sem exibi-los) em logs, relatórios,
bancos, backups e `git log --all -p` = 0 ocorrências.

**Git:**
- *Conventional Commits*: `feat(eN): MN.x — <resumo>` com corpo em tópicos (arquivo: o quê e por
  quê; PRD/WORKLOG atualizados), `docs(eN): MN.x aprovada; D-EN-k decidida`, `test(eN): …`,
  `fix(eN): …`, `chore: …`. Nunca contornar *hooks* (`--no-verify`).
- Push só com autorização explícita na conversa.
- Encerramento da etapa (commit da DoD, merge `--no-ff`, tag, avanço da branch, push, CI): passos
  em ordem em `references/modelo-worklog.md` §5. Ler antes de encerrar.
- `<branch_estavel>` só recebe merge da integração quando o responsável pedir.

## 8. Revisão final (toda tarefa)

1. Rodar `python <pasta da skill>/scripts/verificar_prd.py <pasta_prds>/*.md`. Corrigir toda
   `FALHA` introduzida pela tarefa; avaliar cada `AVISO`. Inconsistência antiga (que a tarefa não
   criou) é relatada ao responsável, não corrigida por conta própria. Na branch de uma etapa,
   rodar também `verificar_portao.py`: `FALHA` aqui significa código sem PRD aprovado — relatar
   ao responsável e tratar como "Código encontrado sem PRD aprovado" (Portão).
2. Conferir à mão o que o script não vê:
   - Status do PRD de etapa, "Situação das etapas" e cabeçalho do PRD mãe contam a mesma história
     (mesmas datas, mesmos milestones aprovados);
   - toda decisão citada como "decidida" no WORKLOG está decidida no PRD, e vice-versa;
   - regra decidida propagada à especificação, à configuração, aos critérios e à documentação
     operacional;
   - nenhum `[x]` sem evidência; nenhum `[ ]` sem justificativa num milestone aprovado;
   - todo milestone aprovado por critérios cumpre as cinco condições da §3;
   - código e testes do milestone vieram do subagente e passaram pela revisão do orquestrador
     (§3, "Delegação da implementação").
3. Entrada no WORKLOG com "Documentos abertos antes da tarefa".
