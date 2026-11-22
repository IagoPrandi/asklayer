"""Portão da etapa: confere se o PRD da etapa existe e foi aprovado antes de haver código e se os
milestones avançam em ordem, um fechado por vez.

Uso (na raiz do repositório do projeto):
    python verificar_portao.py [--etapa EN] [--milestone MN.x] [--sequencia] [--base <branch_integracao>]
                               [--prds docs/PRDs] [--prd <arquivo do PRD da etapa>]

Só biblioteca padrão (Python >= 3.8). Não altera nada. Regras (SKILL.md, "Portão"):

1. existe `<prds>/PRD-…EN…-<tema>.md` (ex.: `PRD-E1-ingestao.md`, `PRD-E3-E4a-gold.md`), ou o
   arquivo dado em `--prd` quando o projeto usa outro padrão de nome;
2. o PRD tem a seção `### MN.1 — …`. Quando ela é o reconhecimento, a linha
   `- [x] **MN.1 aprovado**` marcada significa PRD aprovado (o PRD é aprovado junto do
   reconhecimento). Quando o PRD não tem milestone de reconhecimento (o MN.1 já é uma entrega), a
   aprovação do PRD vem da linha Status do cabeçalho (`| Status | … vX.Y … aprovad… |`);
3. antes dessa aprovação, a branch da etapa só pode ter mudanças em `<prds>/` e `WORKLOG.md`
   (commits desde a `<base>` e arquivos não commitados, inclusive os novos);
4. com `--milestone MN.x`: o PRD tem a seção `### MN.x — …` (milestone fora do PRD = PRD primeiro)
   e o milestone anterior, na ordem do PRD, está fechado: a linha `- [x] **M… aprovado**` dele
   está marcada (aceite do responsável ou aprovação por critérios). Anterior aberto = FALHA:
   fechar o anterior antes de começar o seguinte, nunca em paralelo. Fechado inclui commitado: o
   milestone anterior precisa ter os commits de entrega e aprovação na branch atual (apenas
   aprovação para reconhecimento). A linha `[x]` do PRD e a entrada de aprovação no WORKLOG
   precisam estar no HEAD. Para um PRD local explicitamente ignorado pelo Git, a linha `[x]`
   precisa estar no PRD local e também no WORKLOG do HEAD. Outras edições locais não bloqueiam.
   Aprovado sem commit = FALHA: commitar antes de começar o seguinte;
5. com `--sequencia`: auditoria do PRD inteiro. Milestone com entrega registrada (item marcado ou
   com nota de evidência em itálico) cujo anterior não está fechado é FALHA ("avançou sem fechar
   o anterior"). Milestone fechado (`[x]`) sem commit que cite o id dele também é FALHA ("fechado
   sem commit"). Serve para achar o desvio depois de ele ter acontecido.

FALHA é para parar: não se reinterpreta o portão para seguir. Se o portão não descreve a estrutura
do PRD, corrija o script ou o PRD com o responsável antes de implementar.

A etapa sai de `--etapa` ou do nome da branch (`e1/ingestao` -> E1). A `<base>` sai de `--base`
ou da única branch local `feat/*`.

Saída: OK ou uma linha por FALHA. Código 1 com FALHA, 2 com erro de uso.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

PERMITIDOS_ANTES = ("WORKLOG.md",)
MARCO = re.compile(r"^### (M\d+[a-z]?\.\d+) — (.*)$", re.MULTILINE)
FIM_SECAO = re.compile(r"^#{2,3} ", re.MULTILINE)
STATUS_APROVADO = re.compile(
    r"^\|\s*Status\s*\|[^\n]*\bv\d+\.\d+\b[^\n]*(?<!não )(?<!nao )aprovad",
    re.MULTILINE | re.IGNORECASE,
)
ITEM_COM_EVIDENCIA = re.compile(r"^\s*- \[[ x]\] .*\*[^*\n]{8,}\*\s*$", re.MULTILINE)
ITEM_MARCADO = re.compile(r"^\s*- \[x\] ", re.MULTILINE)


def git(*args: str) -> list[str]:
    saida = subprocess.run(
        ["git", *args], capture_output=True, text=True, encoding="utf-8", check=True
    ).stdout
    return [x for x in saida.splitlines() if x.strip()]


def etapa_da_branch() -> str | None:
    branch = git("rev-parse", "--abbrev-ref", "HEAD")[0]
    m = re.match(r"^e(\d+[a-z]?)/", branch)
    return f"E{m.group(1)}" if m else None


def base_padrao() -> str | None:
    feats = [b.strip("* ").strip() for b in git("branch", "--list", "feat/*")]
    return feats[0] if len(feats) == 1 else None


def prd_da_etapa(pasta: Path, etapa: str) -> Path | None:
    for arq in sorted(pasta.glob("PRD-*.md")):
        codigos = re.match(r"^PRD-((?:E\d+[a-z]?-)+)", arq.name)
        if codigos and etapa.upper() in codigos.group(1).upper().rstrip("-").split("-"):
            return arq
    return None


def arquivos_alterados(base: str | None) -> set[str]:
    alterados = set()
    if base:
        alterados.update(git("diff", "--name-only", f"{base}...HEAD"))
    for linha in git("status", "--porcelain", "--untracked-files=all"):
        caminho = linha[3:].split(" -> ")[-1].strip('"')
        alterados.add(caminho)
    return alterados


def marcos(texto: str) -> list[tuple[str, str, str]]:
    """Milestones na ordem do PRD: (id, título, texto da seção)."""
    achados = list(MARCO.finditer(texto))
    resultado = []
    for m in achados:
        proximo = FIM_SECAO.search(texto, m.end())
        fim = proximo.start() if proximo else len(texto)
        resultado.append((m.group(1), m.group(2).strip(), texto[m.start() : fim]))
    return resultado


def fechado(texto: str, marco: str) -> bool:
    return bool(
        re.search(rf"^\s*- \[x\] \*\*{re.escape(marco)} aprovad[oa]\*\*", texto, re.MULTILINE)
    )


def commitado(marco: str, tipo: str | None = None) -> bool:
    """Procura o ID do marco inteiro no assunto de um commit alcançável pelo HEAD."""
    id_completo = re.compile(rf"(?<![\w.]){re.escape(marco)}(?![\w.])")
    prefixo = f"{tipo}({marco.split('.')[0].replace('M', 'e', 1)}):" if tipo else ""
    return any(
        assunto.startswith(prefixo) and id_completo.search(assunto)
        for assunto in git("log", "--format=%s", "-F", f"--grep={marco}")
    )


def texto_do_head(caminho: str) -> str:
    try:
        return "\n".join(git("show", f"HEAD:{caminho}"))
    except subprocess.CalledProcessError:
        return ""


def ignorado(caminho: str) -> bool:
    resultado = subprocess.run(["git", "check-ignore", "-q", "--", caminho], check=False)
    if resultado.returncode not in (0, 1):
        raise subprocess.CalledProcessError(resultado.returncode, resultado.args)
    return resultado.returncode == 0


def falhas_de_fechamento(prd: Path, marco: str, reconhecimento: bool) -> list[str]:
    falhas = []
    if not commitado(marco, "docs") or (not reconhecimento and not commitado(marco, "feat")):
        falhas.append(f"{marco} aprovado, mas faltam os commits exigidos de entrega/aceite na branch")

    caminho = prd.resolve().relative_to(Path.cwd().resolve()).as_posix()
    worklog = texto_do_head("WORKLOG.md")
    if ignorado(caminho):
        if not fechado(worklog, marco):
            falhas.append(f"{marco} aprovado em PRD local ignorado, mas falta a linha '[x] **{marco} aprovado**' no WORKLOG do HEAD")
    else:
        if not fechado(texto_do_head(caminho), marco):
            falhas.append(f"{marco} aprovado localmente, mas falta a linha de aprovação de {caminho} no HEAD")
        titulo_de_aceite = rf"^## [^\n]*\b{re.escape(marco)}(?: \([^\n)]*\))?(?:\s+—)? +(?:aprovad[oa]|approved)\b"
        if not fechado(worklog, marco) and not re.search(titulo_de_aceite, worklog, re.MULTILINE | re.IGNORECASE):
            falhas.append(f"{marco} aprovado, mas falta a entrada de aprovação no WORKLOG do HEAD")
    return falhas


def entregue(secao: str) -> bool:
    return bool(ITEM_MARCADO.search(secao) or ITEM_COM_EVIDENCIA.search(secao))


def main(argv: list[str]) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--etapa")
    p.add_argument("--milestone")
    p.add_argument("--sequencia", action="store_true")
    p.add_argument("--base")
    p.add_argument("--prds", default="docs/PRDs")
    p.add_argument("--prd")
    a = p.parse_args(argv)

    etapa = (a.etapa or etapa_da_branch() or "").upper()
    if not etapa:
        print("ERRO  branch não é de etapa (eN/<tema>); informe --etapa EN")
        return 2
    n = etapa[1:]
    base = a.base or base_padrao()
    pasta = Path(a.prds)
    falhas: list[str] = []
    notas: list[str] = []

    prd = Path(a.prd) if a.prd else prd_da_etapa(pasta, etapa)
    if prd is not None and not prd.is_file():
        prd = None
    aprovado = False
    if prd is None:
        falhas.append(
            f"sem PRD da {etapa} em {pasta.as_posix()}/ (PRD-{etapa}-<tema>.md): criar o PRD pelo modelo, "
            "entregar ao responsável e parar até a aprovação"
        )
    else:
        texto = prd.read_text(encoding="utf-8")
        lista = marcos(texto)
        primeiro = next((m for m in lista if m[0] == f"M{n}.1"), None)
        if primeiro is None:
            falhas.append(f"{prd.as_posix()}: sem a seção '### M{n}.1 — …'")
        else:
            reconhecimento = "reconhecimento" in primeiro[1].lower()
            if reconhecimento:
                aprovado = fechado(texto, f"M{n}.1")
            else:
                aprovado = fechado(texto, f"M{n}.1") or bool(STATUS_APROVADO.search(texto))
                notas.append(f"M{n}.1 não é reconhecimento; aprovação do PRD lida do Status")

        ids = [m[0] for m in lista]
        if a.milestone:
            if a.milestone not in ids:
                falhas.append(
                    f"{prd.as_posix()}: sem a seção '### {a.milestone} — …'; incluir o milestone no PRD "
                    "(proposta ao responsável) antes de implementar"
                )
            else:
                posicao = ids.index(a.milestone)
                anterior_id = ids[posicao - 1] if posicao > 0 else None
                if anterior_id and fechado(texto, anterior_id):
                    era_reconhecimento = anterior_id == f"M{n}.1" and "reconhecimento" in lista[posicao - 1][1].lower()
                    falhas.extend(falhas_de_fechamento(prd, anterior_id, era_reconhecimento))
                if posicao > 0 and not fechado(texto, ids[posicao - 1]):
                    falhas.append(
                        f"{ids[posicao - 1]} não está fechado (linha '**{ids[posicao - 1]} aprovado**' "
                        f"desmarcada): fechar com aceite do responsável ou aprovação por critérios antes "
                        f"de começar {a.milestone}; milestones não avançam em paralelo"
                    )
        if a.sequencia:
            for id_marco, titulo, _ in lista:
                if fechado(texto, id_marco):
                    era_reconhecimento = id_marco == f"M{n}.1" and "reconhecimento" in titulo.lower()
                    falhas.extend(falhas_de_fechamento(prd, id_marco, era_reconhecimento))
            for anterior, atual in zip(lista, lista[1:]):
                if not fechado(texto, anterior[0]) and entregue(atual[2]):
                    falhas.append(
                        f"{atual[0]} tem entrega registrada, mas {anterior[0]} não está fechado "
                        f"(avançou sem fechar o anterior)"
                    )

    if not aprovado:
        prefixo = pasta.as_posix().rstrip("/") + "/"
        fora = sorted(
            f
            for f in arquivos_alterados(base)
            if not f.startswith(prefixo) and f not in PERMITIDOS_ANTES
        )
        if fora:
            lista_arq = ", ".join(fora[:12]) + (f" … (+{len(fora) - 12})" if len(fora) > 12 else "")
            falhas.append(
                f"PRD da {etapa} não aprovado (M{n}.1 desmarcado) e a branch já tem "
                f"{len(fora)} arquivo(s) fora de {prefixo} e WORKLOG.md: {lista_arq}"
            )
        if not base:
            falhas.append(
                "base não identificada (nenhuma ou várias branches feat/*): commits não "
                "conferidos; informe --base <branch_integracao>"
            )

    if falhas:
        for f in falhas:
            print(f"FALHA {f}")
        return 1
    situacao = "aprovado" if aprovado else "em rascunho; só PRD e WORKLOG alterados"
    for nota in notas:
        print(f"NOTA  {nota}")
    print(f"OK    {etapa}: {prd.as_posix()} ({situacao})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
