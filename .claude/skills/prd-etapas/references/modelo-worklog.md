# Modelo — entradas do WORKLOG

`<worklog>` registra cada tarefa concluída, **da mais recente para a mais antiga**. Arquivo novo:

```markdown
# WORKLOG

Registro das tarefas concluídas no projeto, da mais recente para a mais antiga.

---
```

A entrada nova entra logo depois do primeiro `---`, e cada entrada termina com `---`. Uma entrada
por evento (entrega, aprovação, decisão, encerramento); nunca reescrever uma entrada antiga — o que
mudou depois vai numa entrada nova que cita a anterior.

## Sumário

1. Partes fixas
2. Entrega de milestone
3. Aprovação de milestone
4. Decisão do responsável
5. Encerramento da etapa
6. PRD novo

---

## 1. Partes fixas (toda entrada)

````markdown
## dd/mm/aaaa — EN: <evento em uma linha>

**Branch:** `eN/<tema>`. <Situação do commit: "Sem commit: aguarda aprovação." |
"Commits de código e de documentação, sem push (não pedido)." | "Commits …; push (pedido: “publique”).">

**Documentos abertos antes da tarefa:** <instruções do projeto (ex.: `CLAUDE.md`)>, skills
consultadas, `<worklog>` (<entradas lidas>), `<pasta_prds>/PRD-EN-<tema>.md` (<seções>),
<arquivos de código e testes lidos>.

<Quando houver custo ou dado real: "Nenhum custo real: serviços simulados." ou o orçamento autorizado.>

O responsável: “<citação literal da mensagem que motivou a entrada>”.

| Item | Registro |
|---|---|
| … | … |

---
````

- **Documentos abertos:** listar o que foi de fato lido, com as seções.
- **Citação literal** entre aspas, sem corrigir a grafia do responsável.
- Datas e números no padrão do idioma do projeto; *hashes* de commit curtos e ids de execução do CI
  completos.

## 2. Entrega de milestone (aguarda aprovação)

Escrita pelo subagente implementador ao terminar (SKILL.md §3, "Delegação da implementação"); a
aprovação, do orquestrador ou do responsável, vem numa entrada própria acima desta.

````markdown
## dd/mm/aaaa — EN: MN.x (<nome do milestone>) — entregue

**Branch:** `eN/<tema>`. Sem commit: aguarda aprovação.

**Documentos abertos antes da tarefa:** …

**Implementação:** subagente Sonnet/Terra (esforço medium), por delegação do orquestrador; aguarda a
revisão dele.

| Submilestone | Entregue |
|---|---|
| MN.x.1 | <arquivo/função: o que faz> |
| Testes | `<arquivo de teste>` (n testes), … |

### Evidências (critérios da MN.x)

| Critério | Teste e resultado |
|---|---|
| <texto curto do critério do PRD> | `test_<nome>` (<cenário>): <resultado medido> |

- **Mutações:** sem <regra>, o teste <nome> falha; código restaurado.
- **Suíte:** lint e formatação limpos; testes: N passaram, M pulados, T s; cobertura total X%;
  `<módulo>` Y%.

### Decisões de implementação e desvios

- **<Título>:** <o que foi feito diferente do PRD e por quê; onde ficou registrado no PRD>.
- **Não feito (fora da MN.x ou aguardando):** …

### Pendente

- Aprovação da MN.x.
- <decisão a tomar, conferência do responsável, próximo milestone>.
````

## 3. Aprovação de milestone

````markdown
## dd/mm/aaaa — EN: MN.x aprovada; D-EN-k decidida

**Branch:** `eN/<tema>`. Commits de código e de documentação; push (pedido: “publique”).

**Documentos abertos antes da tarefa:** …, `<worklog>` (entrada da MN.x),
`<pasta_prds>/PRD-EN-<tema>.md` (status, MN.x, decisões), `<prd_mae>` (situação das etapas).

O responsável: “aprovado. publique”.

| Item | Registro |
|---|---|
| MN.x | Aprovada: submilestones e critérios marcados no PRD, com o teste de cada critério |
| D-EN-k | Decidida como proposta: <resumo> |
| PRDs | Status do PRD EN e situação das etapas do PRD mãe atualizados |
| Verificação antes do commit | Lint e formatação limpos; suíte N passaram |
| Publicação | Commits `<hash>` (código) e `<hash>` (documentação); `eN/<tema>` enviada ao remoto. CI <id> verde |

Próximo: MN.(x+1) (<nome>).
````

Se o push só acontece depois, o CI entra numa entrada curta própria (commit
`docs(eN): CI verde da MN.x`).

### Aprovação por critérios (sem esperar o responsável; SKILL.md §3)

````markdown
## dd/mm/aaaa — EN: MN.x (<nome do milestone>) — aprovada por critérios

**Branch:** `eN/<tema>`. Commits de código e de documentação, sem push (não pedido).

**Documentos abertos antes da tarefa:** …

**Implementação:** subagente Sonnet/Terra (esforço medium), <n> rodada(s) de correção; conferência dos
critérios, leitura dos pontos de integração e commits pelo orquestrador. Submilestones e
evidências: entrada "MN.x … — entregue" abaixo.

| Condição (SKILL.md §3) | Conferência do orquestrador |
|---|---|
| Milestone elegível | MN.x é intermediário (nem MN.1 nem o último) |
| Tudo atendido | MN.x.1 a MN.x.k e os n critérios com teste nomeado (entrada abaixo) |
| Suíte limpa | Relatado pelo subagente (sem reexecução no intermediário): lint e formatação limpos; N passaram, M pulados, T s; cobertura `<módulo>` Y%; mutações das regras críticas a/b mortas. Reexecução completa só no último milestone |
| Nada a decidir | Nenhuma D-EN aberta. <Cada questão do subagente: refino `*MN.x:*` sem mudar regra decidida, com o motivo> |
| Documentos consistentes | `verificar_prd.py` e `verificar_portao.py --milestone MN.x`: sem `FALHA` |
| Publicação | Commits `<hash>` (código) e `<hash>` (documentação) |

Próximo: MN.(x+1) (<nome>), delegada a subagente novo na mesma tarefa.
````

## 4. Decisão do responsável (sem aprovação de milestone)

````markdown
## dd/mm/aaaa — EN: D-EN-j e D-EN-k decididas; D-EN-k implementada

**Branch:** `eN/<tema>`. Sem commit: MN.x segue aguardando aprovação.

**Documentos abertos antes da tarefa:** …

O responsável, depois da explicação das duas decisões: “siga com as suas recomendações”.

| Item | Registro |
|---|---|
| D-EN-j | Decidida como proposta: <resumo> |
| D-EN-k | Decidida com a variante <X>: <resumo> |
| Código | <arquivos alterados> |
| Testes | `test_<nome>` (…). Mutação: <…> |

Risco aceito: <quando a decisão aceita um risco, dizer qual e como é coberto>.
````

## 5. Encerramento da etapa

````markdown
## dd/mm/aaaa — EN concluída: MN.k aprovada, merge e tag `eN-<tema>`

**Branch:** `eN/<tema>` → `<branch_integracao>`.

**Documentos abertos antes da tarefa:** …

O responsável: “prossiga” (depois do pedido de aprovação da MN.k e da assinatura da Definition of Done).

| Item | Registro |
|---|---|
| MN.k | Aprovada <com X pendente até …, se houver> |
| Definition of Done | Assinada; itens marcados com evidência. <conferências finais: busca de credenciais no histórico, legado intocado> |
| PRDs | Status do PRD EN (“EN concluída”); situação das etapas, desvios e histórico vX.Y do PRD mãe |
| Merge e tag | Aprovação `<hash>`; merge `--no-ff` `<hash>` em `<branch_integracao>`; tag anotada `eN-<tema>` no merge; `eN/<tema>` avançada até `<branch_integracao>`; branches e tag enviados ao remoto |
| CI | Commit `<hash>`: <id> (`<branch_integracao>`) e <id> (`eN/<tema>`) verdes |

Próximo: PRD da E(N+1) (<nome>), a aprovar antes de qualquer código (Portão do SKILL.md).
Pendente da EN: <itens, se houver>.
````

### Ordem do encerramento

Depois da aprovação do último milestone e da assinatura da DoD:

1. commit `docs(eN): MN.k aprovada; Definition of Done assinada`;
2. `git checkout <branch_integracao>` e
   `git merge --no-ff eN/<tema> -m "Merge da EN (<descrição>) em <branch_integracao>"`;
3. `git tag -a eN-<tema> -m "EN — <descrição> concluída"` no commit de merge (pendências no texto
   da tag, se houver);
4. commit `docs(eN): EN concluída; merge <hash> e tag eN-<tema>` (Status, "Situação das etapas",
   histórico, WORKLOG);
5. avançar `eN/<tema>` até `<branch_integracao>` (`git merge --ff-only`);
6. com autorização: push das duas branches e da tag; CI verde nas duas → commit
   `docs(eN): CI verde do merge da EN`.

## 6. PRD novo (rascunho)

````markdown
## dd/mm/aaaa — EN: PRD <tema> (rascunho)

**Branch:** `eN/<tema>` criada a partir de `<branch_integracao>`. <Commit/sem commit.>

**Documentos abertos antes da tarefa:** …

### Entregue
- `<pasta_prds>/PRD-EN-<tema>.md` v0.1: <seções, número de milestones, decisões propostas>.
- PRD mãe: situação das etapas (“PRD em rascunho”), decisões do mãe que a etapa assume (Dxx → D-EN-k).

### Medições que sustentam o PRD (<fonte; scripts descartáveis em <rascunho>>)
- <achados 1–k, resumidos>

### Pendências e observações
- Aprovação do PRD; decisões D-EN-1 … D-EN-k (necessárias em MN.1).
- Nenhum código da EN antes da aprovação (`verificar_portao.py`: <saída>).
````

A entrada do PRD novo é escrita **antes** de qualquer código da etapa. Se já existe código sem
PRD aprovado (Portão, "Código encontrado sem PRD aprovado"), a entrada ganha a seção
"### Código escrito antes da aprovação do PRD" com os arquivos e a pergunta ao responsável: ficam
(revisados contra o PRD aprovado) ou saem.
