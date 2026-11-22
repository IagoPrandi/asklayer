# Modelo — briefing do subagente implementador

O subagente só sabe o que está no prompt: tudo o que ele precisa (caminhos, comandos, armadilhas
do ambiente, o que ler, o que entregar, o que não tocar, como relatar) vai escrito. Preencher os
`<…>` com valores concretos do projeto; nada de "ver o PRD" sem dizer qual seção. Base: os
*briefings* da M2.4 e da M2.6 do tema `gn` (16/11/2026), que rodaram sem nenhuma correção.

## Sumário

1. Milestone intermediário
2. Último milestone (até a entrega)
3. Correção (SendMessage ao mesmo subagente)

---

## 1. Milestone intermediário

````markdown
Você implementa o milestone **MN.x — <nome>** de `<projeto/tema>` (<uma linha sobre o projeto>).
Um orquestrador revisa seu trabalho e faz os commits; você **não** faz commit, push nem operação
git que altere o repositório (só leitura: `git status`, `git diff`, `git log`).

## Onde
- Repositório: `<caminho absoluto>` (branch `eN/<tema>`, já correta; não troque).
- Ambiente: <variáveis a exportar antes dos comandos e por quê>. Comandos: `<testes com
  cobertura>`, `<lint>`, `<formatação>`.
- Shell: <qual>; <armadilhas já vistas no harness, ex.: heredoc com aspas quebra — gravar arquivo
  e rodar>.
- Rascunho para scripts descartáveis (fora do repositório): `<rascunho>` (<scripts-modelo que já
  estão lá: mutação do milestone anterior, medições da MN.1 com os caminhos do legado>).

## Leia antes de codar (registre no WORKLOG que leu)
1. Instruções do projeto: `<CLAUDE.md …>` (<regras que mais pesam: idioma da UI, sem fallback que
   esconde erro, sem arquivo inútil>).
2. Skill `prd-etapas`: `SKILL.md` (§3, §5, §7) e `references/modelo-worklog.md` (§2).
3. `<pasta_prds>/PRD-EN-<tema>.md` inteiro — em especial <seções da especificação>, `### MN.x`,
   decisões <D-EN-k…>, achados <n…>, anotações `*MN.(x-1):*` já feitas.
4. Entrada(s) do milestone anterior no `<worklog>` (formato a seguir).
5. Código de partida: <arquivo: o que interessa nele; o que reaproveitar>.
6. Testes de partida: <arquivos; fixtures e helpers existentes>.

## O que entregar (conforme o PRD)
- **MN.x.1** `<arquivo>`: <o que faz, com as regras e decisões que o PRD fixa>.
- **MN.x.2** …
- Integração: <onde entra no fluxo; textos ou desvios provisórios a remover>.
- Testes sem `<custo_real>` e sem rede: <dados de teste, fixtures (tamanho máximo, gerados por
  script no rascunho), ajustes no `conftest`>.
- Escopo da mutação (SKILL.md §7): só as **regras críticas** deste milestone (acesso,
  isolamento, elegibilidade, integridade, segredos, auditoria), no máximo cerca de 5, cada uma
  rodando só os arquivos de teste do módulo afetado. O orquestrador **não** reexecuta suíte nem
  mutações nos milestones intermediários: seu relatório e as saídas no rascunho são a evidência,
  então registre números exatos e qualquer verificação não executada. Suíte rápida (sem os testes
  lentos) durante o trabalho; teste novo que passe de <limite> s leva o marcador de lento.
- QA visual (se houver interface): só capturas nos idiomas suportados, uma largura móvel e uma de
  desktop, com erros de console e overflow; a varredura completa é do último milestone.
- Critérios: <cada critério do PRD, com o cenário>. Cada regra nova com teste; as críticas também
  com **mutação** (remover a regra, ver o teste falhar, restaurar) num script `mutar_mN_x.py` no
  rascunho; registre mortas/total. Cobertura dos módulos novos ≥ <meta>; suíte, lint e formatação
  verdes.
- Conferência com dados reais só em pasta temporária (<como apontar a configuração para ela>);
  **nunca** contra `<estado real>` (isso é o último milestone). Dado real que reprova: não alterar
  `<dados versionados>`; registrar com números no relatório.

## Regras
- Não alterar: `<legado>`, `<dados versionados>`, outros projetos, dependências
  (`<pyproject.toml / lock>`), CI.
- Escolha que mude a especificação (regra, escopo, configuração) ou que o PRD não cobre: **não
  decida**. Implemente o que o PRD diz e descreva a questão com proposta e números no relatório.
- Refino que não muda a regra: anotar no ponto da especificação do PRD com `*MN.x:*`.

## Ao terminar
- PRD da etapa: notas de evidência em itálico ao lado de cada submilestone e critério da MN.x,
  **caixas desmarcadas**; Status: na frente "**MN.x entregue, aguardando aprovação**
  (dd/mm/aaaa): …", o anterior vira "Antes: …". Não mexer no PRD mãe.
- `<worklog>`: entrada nova no topo "## dd/mm/aaaa — EN: MN.x (<nome>) — entregue", pelo modelo
  §2 de `references/modelo-worklog.md`.
- Rodar `python <pasta da skill>/scripts/verificar_prd.py <pasta_prds>/*.md` (sem `FALHA`).

## Relatório final (sua última mensagem)
Curto: arquivos criados/alterados (uma linha cada); suíte (aprovados, pulados, tempo); cobertura
dos módulos alterados; mutações (mortas/total; as vivas, se houver) e o caminho do script;
conferência com dados reais; critérios um a um com o teste que os prova; questões abertas e
desvios que precisam de decisão.
````

## 2. Último milestone (até a entrega)

Mesmas seções do §1, com estas diferenças:

- **Abertura:** "Você executa o milestone **MN.x — Ensaio real e encerramento** … **até a
  entrega**." Push, CI, merge `--no-ff`, tag e Definition of Done dependem do responsável e ficam
  fora da tarefa.
- **Leia antes:** acrescentar a Definition of Done do PRD da etapa, o cabeçalho e a "Situação das
  etapas" do PRD mãe (só leitura), `references/modelo-worklog.md` §5 (para preparar, sem
  executar) e o workflow de CI.
- **O que fazer:**
  - ensaio real com `<estado real>`: comandos exatos (com o filtro de bases ou módulos do
    escopo), códigos de saída esperados em cada execução, o que registrar (versões, contagens,
    tempos, caminhos);
  - ida e volta pedida pelo PRD (ex.: editar um dado versionado, conferir, **restaurar byte a
    byte** com cópia e hash, `git diff --exit-code <pasta>` limpo);
  - suíte em todas as `<plataformas>` disponíveis sem instalar nada no sistema; o que não houver
    localmente fica "pelo CI após o push autorizado"; CI pendente do push;
  - segredos: busca literal (§7 da skill) em código, configuração, logs da execução e
    `git log --all -p`, só com contagens no relatório;
  - `<legado>` intocado: hash dos arquivos de origem igual ao registrado.
- **Documentos:** evidências também ao lado de cada item da Definition of Done; item que depende
  de autorização (push, CI, merge, tag) com `***Pendente de autorização do responsável***`;
  Status "**MN.x entregue, aguardando aprovação e assinatura da DoD** (dd/mm/aaaa): …"; PRD mãe
  intocado.
- **Regras:** não alterar código, testes, configuração nem dados versionados (a edição de ida e
  volta é restaurada). Ensaio que reprova ou falha: **não corrigir** — registrar a saída exata e
  os números, dizer qual seria a correção e parar. Proibir os comandos que sairiam do escopo
  (ex.: execução sem filtro que incluiria uma fonte com pendência separada).

## 3. Correção (SendMessage ao mesmo subagente)

````markdown
Revisão da MN.x: <n> problema(s) a corrigir antes da aprovação.

1. <arquivo:linha> — <o que está errado>; evidência: <comando e saída, ou trecho do PRD>.
   Esperado: <comportamento pelo PRD>.

Corrija, rode de novo a suíte, as mutações das regras tocadas e `verificar_prd.py`, atualize as
notas de evidência e a entrada "— entregue" do WORKLOG (sem entrada nova) e responda com o mesmo
formato de relatório. Mesmas regras do briefing (sem git, sem decidir especificação).
````
