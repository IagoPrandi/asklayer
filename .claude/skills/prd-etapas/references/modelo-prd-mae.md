# Modelo — PRD mãe

Esqueleto de `<prd_mae>`: o documento que diagnostica o problema, fixa requisitos e divide o
projeto em macroetapas. Cada macroetapa ganha depois um PRD próprio (`modelo-prd-etapa.md`).
Seções sem conteúdo no projeto podem sair; a ordem e os nomes das que ficam se mantêm, porque os
PRDs de etapa e o WORKLOG citam as seções pelo nome e pelo número.

## Sumário

1. Cabeçalho e histórico
2. Problema, objetivos e escopo
3. Diagnóstico e requisitos
4. Arquitetura
5. Plano por macroetapas
6. Riscos, decisões e referências

---

## 1. Cabeçalho e histórico

```markdown
# PRD — <Nome do projeto>

| Campo | Valor |
|---|---|
| Versão | 0.1 |
| Data | dd/mm/aaaa |
| Responsável | <nome> (<área>) |
| Status | Rascunho — diagnóstico e proposta |
| Repositório | `<url>` — branch de trabalho `<branch_integracao>` |
| Escopo de código | `<pastas>` |

**Histórico:** v0.1 diagnóstico e proposta · v0.2 decisões do responsável (<resumo>) · v0.3 …

---
```

Cada versão nova entra no fim da linha "Histórico" (`· vX.Y <o que mudou>`) e, no mesmo ato,
Versão, Data e Status do cabeçalho mudam. Versões típicas: decisões do responsável; plano por
macroetapas; uma versão por etapa concluída ("v0.5 E1 concluída; desvios em §13.4").

## 2. Problema, objetivos e escopo

```markdown
## 1. Contexto e problema
<O que existe hoje, quem usa, como o processo funciona (lista numerada das dores).>

**Problema central:** <uma frase>.

## 2. Objetivos e métricas de sucesso

| # | Objetivo | Métrica / critério |
|---|---|---|
| O1 | **<objetivo>** | <critério mensurável> |

## 3. Não-objetivos
- <o que o projeto deliberadamente não faz, com a decisão que o fixou>

## 4. Usuários e casos de uso

| Usuário | Caso de uso |
|---|---|

- **UC1 – <nome>:** <fluxo em uma frase>.
```

## 3. Diagnóstico e requisitos

```markdown
## 5. Diagnóstico do estado atual

### 5.1 Fluxo atual (reconstruído a partir do código)
### 5.2 O que funciona bem e deve ser preservado
### 5.3 Problemas encontrados (com evidência)

**<Área>**

| ID | Problema | Evidência | Impacto |
|---|---|---|---|
| T1 | <problema> | [arquivo.py:43](caminho/arquivo.py#L43) | <efeito> |

## 6. Fontes de dados / insumos (verificados em dd/mm/aaaa)

## 7. Requisitos funcionais

### 7.1 <Componente> (`<módulo>`)
- **RF-01** <requisito verificável>.

## 8. Requisitos não funcionais

| ID | Requisito |
|---|---|
| RNF-01 | **<tema>:** <requisito> |
```

Problemas com ID por área (letra + número) e evidência apontando para o código: são citados pelos
PRDs de etapa ("corrige T1, T2"). Requisitos `RF-nn` estáveis; requisito inserido depois ganha
sufixo (`RF-14a`) em vez de renumerar.

## 4. Arquitetura

```markdown
## 9. Arquitetura proposta
### 9.1 Fluxo            (diagrama mermaid)
### 9.2 Organização de pastas
### 9.3 Modelo de dados  (tabelas de controle: coluna | tipo | descrição)
```

Seções extras de detalhe (validação, automação, migração do legado) entram aqui como §10, §11…,
antes do plano.

## 5. Plano por macroetapas

````markdown
## 13. Plano de implementação — macroetapas

### 13.1 Visão geral

```mermaid
flowchart LR
  E0[E0 Fundação] --> E1[E1 <nome>]
```

| # | Macroetapa | Pergunta que responde | Entregáveis principais | Critério de saída | Esforço |
|---|---|---|---|---|---|
| **E0** | **Fundação** — detalhada em [PRD-E0-fundacao.md](PRD-E0-fundacao.md) | “Consigo rodar o projeto do zero em qualquer máquina?” | <lista> | <critério verificável> | 3 d |

### 13.2 Sequência e paralelismo
- **Caminho crítico:** E0 → E1 → …
- **Em paralelo:** <etapa que só depende da fundação>.

### 13.3 Marcos de valor

| Marco | Ao fim de | Valor entregue |
|---|---|---|

### 13.4 Situação das etapas

| Etapa | Situação (dd/mm/aaaa) | Onde |
|---|---|---|
| E0 Fundação | Concluída e aprovada em dd/mm/aaaa; merge em `<branch_integracao>`, tag `e0-fundacao`; CI verde | [PRD-E0-fundacao.md](PRD-E0-fundacao.md), WORKLOG |
| E1–En | Não iniciadas | — |

**Desvios da E0 em relação a este PRD** (detalhe no PRD da etapa e no WORKLOG):

- **<Tema> (RF-nn, D-E0-k):** <o que mudou e por quê>.
````

Regras do plano:
- Cada macroetapa responde a **uma pergunta** do usuário e tem **critério de saída** verificável.
- E0 é sempre a fundação (ambiente reprodutível, configuração, CLI/esqueleto, testes, CI).
- A linha de uma macroetapa aqui não autoriza código: cada etapa começa pelo PRD dela, aprovado
  antes de qualquer implementação (Portão do SKILL.md). "Situação das etapas" mostra "PRD em
  rascunho" até essa aprovação.
- A última etapa, quando há processo antigo, é paralelo + virada + descomissionamento do `<legado>`.
- "Situação das etapas" é atualizada a cada aprovação; "Desvios da EN" é escrito no encerramento
  da etapa e nunca apagado.

## 6. Riscos, decisões e referências

```markdown
## 15. Riscos e mitigação

| ID | Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|---|
| R1 | <risco> | Média | Alto | <mitigação> |

## 16. Decisões

**Tomadas**

| # | Decisão | Data | Efeito no PRD |
|---|---|---|---|
| D1 | <decisão> | dd/mm/aaaa | §x, Ey |

**Em aberto**

| # | Pergunta | Necessária em | Proposta padrão |
|---|---|---|---|
| D12 | <pergunta> | E6 | <proposta> |

## 17. Referências

## 18. Apêndice — mapeamento código atual → módulo novo

| Script atual | Destino | Observação |
|---|---|---|
```

Decisão em aberto que uma etapa resolve passa para "Tomadas" com a data e o nome da etapa
(`D15 … | dd/mm/aaaa | D-E4-2 do PRD E4`).
