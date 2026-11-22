# Modelo — PRD de etapa

Esqueleto de `<pasta_prds>/PRD-EN-<tema>.md` (ex.: `PRD-E0-fundacao.md`). Trocar `EN`, `MN.x`, `<tema>` e os textos entre `<>`
(parâmetros na §0 do SKILL.md). Um PRD pode cobrir duas macroetapas: milestones `M3.x` e `M4a.x`,
decisões `D-E3-k` e `D-E4a-k`, uma branch e duas tags.

## Sumário

1. Cabeçalho
2. Seções 1–4 (objetivo, contexto, escopo, princípios)
3. Seção 5 (especificação técnica)
4. Seção 6 (rastreabilidade)
5. Seção 7 (milestones)
6. Seções 8–10 (Definition of Done, decisões, riscos)

---

## 1. Cabeçalho

```markdown
# PRD EN — <Título da macroetapa>

| Campo | Valor |
|---|---|
| Versão | 0.1 |
| Data | dd/mm/aaaa |
| Responsável | <responsavel> |
| PRD mãe | [<prd_mae>](<prd_mae>) — macroetapa **EN** (§<plano>), requisitos RF-aa a RF-bb (§7.x), RNF-cc, decisões Dxx |
| Pré-requisitos | E0 ([PRD-E0-fundacao.md](PRD-E0-fundacao.md)), … concluídas e aprovadas |
| Branch | `eN/<tema>`, a criar a partir de `<branch_integracao>` (tag `eN-<tema>` no commit de merge) |
| Status | **Rascunho** (dd/mm/aaaa), aguardando aprovação; nenhum código da etapa antes dela |

---
```

**Status acumulativo, o mais recente primeiro.** A cada evento, prefixar uma frase e rebaixar a
anterior com "Antes:". Ex.: `**M2.5 concluída e aprovada** (dd/mm/aaaa): <o que entrou>. Próximo:
M2.6. Antes: **M2.4 concluída e aprovada** (dd/mm/aaaa): …`. Ao encerrar: `**EN concluída**
(dd/mm/aaaa): <milestone final> aprovada e Definition of Done assinada pelo responsável
(“<citação>”); merge em <branch_integracao> e tag eN-<tema>.`

## 2. Seções 1–4

````markdown
## 1. Objetivo

Responder à pergunta da EN: **“<pergunta da etapa no plano do PRD mãe>”**

<Parágrafo: o que as etapas anteriores deixaram e o que falta.> Ao fim deste PRD:

```
<comando ou uso principal>     # o que faz
```

1. **<verbo>** …;
2. …

A EN **não** <o que fica para as etapas seguintes>. Isso é E(N+1).

## 2. Contexto (estado atual relevante)

### 2.1 Situação do projeto

| Item | Situação em dd/mm/aaaa | Consequência para este PRD |
|---|---|---|

### 2.2 Medições sem custo (dd/mm/aaaa)

<Fonte das medições; o que não foi gasto.>

| # | Achado | Medição | Consequência |
|---|---|---|---|
| 1 | **<título curto em negrito>** | <números> | <efeito no PRD; decisão citada> |

### 2.3 Medições da MN.1 (dd/mm/aaaa)
<mesma tabela, numeração continua>

### 2.4 Medições da MN.<último> (dd/mm/aaaa)
<idem, acrescentada no ensaio real>

## 3. Escopo

**Dentro**
- …

**Fora**
- <item> (E(N+1); D-EN-k).
- Alterar o <legado>: o processo atual continua funcionando até a etapa de virada.

## 4. Princípios

1. **<Regra em negrito.>** <Explicação curta.>
````

Achados: numeração única e contínua no PRD inteiro (nunca reinicia por subseção); cada rodada de
medição ganha subseção própria com a data; citar como "achado 23" ou "achados 22–29".

## 3. Seção 5 — Especificação técnica

````markdown
## 5. Especificação técnica

### 5.1 Estrutura de código
```
<pacote>/<etapa>/
├── modulo.py      responsabilidade
```
Nomes são indicativos; o critério é que cada responsabilidade tenha módulo e testes próprios.

### 5.2 Configuração
```yaml
<seção nova da configuração, com comentário citando decisão/achado>
```
- Regras que a validação de configuração passa a recusar.

### 5.x <Componente> (`<módulo>`) — RF-aa, RF-bb
### 5.y Estado / migração de esquema
| Tabela | Chave | Colunas principais |
### 5.z Dependências
### 5.w Segurança e robustez
````

Subseção por componente com os requisitos do PRD mãe no título. A especificação é viva: quando a
implementação refina uma regra, anotar no ponto exato (`*MN.x:* …`) em vez de reescrever o texto.

## 4. Seção 6 — Rastreabilidade

```markdown
## 6. Rastreabilidade com o PRD mãe

| Requisito | Onde | Milestone |
|---|---|---|
| RF-22 <resumo> | §5.7 | MN.5 |
| Critério de saída EN: <texto do plano do PRD mãe> | §5.3, §5.6 | MN.2, MN.7 |
```

Todo RF/RNF citado no cabeçalho aparece aqui; o critério de saída da etapa no PRD mãe também.

## 5. Seção 7 — Milestones

```markdown
## 7. Milestones, submilestones e critérios de aprovação

A aprovação de cada milestone é dada pelo responsável depois de conferir os critérios; um milestone
intermediário (nem a MN.1 nem o último) que passa em todos eles, sem pendência nem decisão aberta,
é aprovado por critérios, commitado e seguido do próximo (SKILL.md da skill prd-etapas, §3). Um milestone
só fecha quando **todos** os seus critérios estão atendidos e as evidências foram registradas no
WORKLOG/commit (saída de comando, relatório de testes, consulta, captura).

### MN.1 — Reconhecimento (<o que mede>)

Objetivo: <fechar com dados reais o que a §2.2 não mede>. Nenhum código de produção; scripts
descartáveis em <rascunho>, resultados no WORKLOG. A aprovação da MN.1 é a aprovação deste PRD:
o código de produção da etapa começa depois dela (Portão do SKILL.md; `verificar_portao.py`).

- [ ] **MN.1 aprovado** — todos os submilestones entregues e todos os critérios de aprovação atendidos, com evidência

**Submilestones**

- [ ] **MN.1.1** — <entrega verificável>
- [ ] **MN.1.k** — Ajustes registrados neste PRD (§5.x, decisões)

**Critérios de aprovação**

- [ ] <condição observável e medível>
- [ ] Nenhuma alteração no <legado>; nenhum dado real nem segredo dentro do repositório.
```

O formato do título (`### MN.x — <nome>`), da linha de aprovação e dos submilestones
(`**MN.x.y**`) é o que `scripts/verificar_prd.py` lê.

Sequência típica (adaptar):

| Milestone | Conteúdo |
|---|---|
| MN.1 | Reconhecimento: medições reais, scripts descartáveis, decisões alimentadas por números |
| MN.2 | Configuração, estado (migração) e base do componente |
| MN.3 … MN.(k−2) | Um bloco funcional por milestone, com módulo e testes próprios |
| MN.(k−1) | Integração ao fluxo principal, ajuda/uso e documentação operacional |
| MN.k | Ensaio real e encerramento: execução real, comparação com o legado, todas as plataformas + CI, PRD mãe, merge e tag |

Critérios de encerramento recorrentes no último milestone: suíte verde em todas as
`<plataformas>`; CI verde; recursos dentro dos limites do projeto; nenhuma credencial em log,
relatório, banco ou histórico git; "Checklist da §8 completo e assinado pelo responsável".

Fechar a seção com:

```markdown
### Resumo e sequência

| Milestone | Depende de | Esforço estimado |
|---|---|---|
| MN.1 Reconhecimento | E(N−1); D-EN-1 | 0,75 d |
| **Total** | | **≈ X dias úteis** (o PRD mãe estimava Y d) |
```

## 6. Seções 8–10

```markdown
## 8. Definition of Done da EN

- [ ] Todos os critérios de MN.1–MN.k marcados, com evidência.
- [ ] <garantias centrais da etapa, uma por linha>
- [ ] Nenhuma credencial no código, na configuração, em log, relatório, banco ou histórico git.
- [ ] <legado> intocado.
- [ ] Documentação suficiente para iniciar a E(N+1) sem contexto adicional.
- [ ] Merge e tag realizados; PRD mãe atualizado.

## 9. Decisões

| # | Pergunta | Necessária em | Proposta padrão |
|---|---|---|---|
| D-EN-1 | <pergunta fechada, com o contexto que a motiva (achado k)> | MN.1 | **<proposta>**: <justificativa> |

## 10. Riscos

| Risco | Mitigação |
|---|---|
```

Decisão do PRD mãe que a etapa resolve entra com os dois nomes: `D-E4-2 (D15)`. A coluna
"Proposta padrão" acumula a história da decisão (SKILL.md, §6).
