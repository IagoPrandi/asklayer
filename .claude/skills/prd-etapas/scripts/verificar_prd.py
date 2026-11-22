"""Confere a consistência interna de PRDs escritos nas convenções da skill prd-etapas.

Uso: python verificar_prd.py <pasta_prds>/*.md   (PRD mãe e PRDs de etapa, em qualquer projeto)

Só biblioteca padrão (Python ≥ 3.8). Lê os formatos dos modelos em references/: cabeçalho em
tabela, linha "**Histórico:**", "### MN.x — <nome>", "- [ ] **MN.x aprovado** — …",
"**MN.x.y**", decisões "| D-EN-k |" ou "| Dnn |" e achados "| n | **título** |".

Verifica, sem alterar nada:
- cabeçalho com Versão, Data e Status; no PRD mãe, Versão = última versão do Histórico;
- milestone marcado como aprovado com item desmarcado sem "pendente" nem "transferido";
- milestone com todos os itens marcados e a aprovação desmarcada;
- submilestone com número de outro milestone;
- decisão da própria etapa citada no texto e ausente da tabela de decisões;
- achados com numeração repetida ou com lacuna, e achado citado acima do último;
- milestone da própria etapa citado e sem seção.

Saída: uma linha por problema (FALHA ou AVISO, com a linha do arquivo). Código 1 com FALHA.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

CHECK = re.compile(r"^\s*- \[( |x)\] (.*)$")
APROVACAO = re.compile(r"^\*\*(M[\w.]+) aprovad[oa]\*\*")
SUBMILESTONE = re.compile(r"^\*\*(M[0-9a-z]+(?:\.\d+)+)\*\*")
MILESTONE = re.compile(r"^### (M\d+[a-z]?\.\d+) — ")
DECISAO_REF = re.compile(r"\bD-E(\d+[a-z]?)-(\d+)\b")
DECISAO_LINHA = re.compile(r"^\| (D-E\d+[a-z]?-\d+|D\d+)\b")
ACHADO_LINHA = re.compile(r"^\| (\d+) \| \*\*")
ACHADO_REF = re.compile(r"\bachados? (\d+)(?:\s*[–-]\s*(\d+))?(?! do PRD)")
MILESTONE_REF = re.compile(r"\b(M\d+[a-z]?\.\d+)(?!\.?\d)")
VERSAO_HIST = re.compile(r"(?:\*\*Histórico:\*\*|·)\s*v(\d+)\.(\d+)\b")


class Relatorio:
    def __init__(self, arquivo: Path) -> None:
        self.arquivo = arquivo
        self.problemas: list[tuple[str, int, str]] = []

    def falha(self, linha: int, msg: str) -> None:
        self.problemas.append(("FALHA", linha, msg))

    def aviso(self, linha: int, msg: str) -> None:
        self.problemas.append(("AVISO", linha, msg))


def cabecalho(linhas: list[str], rel: Relatorio) -> None:
    campos = {}
    for i, linha in enumerate(linhas[:20], 1):
        m = re.match(r"^\| (Versão|Data|Status) \| (.*) \|$", linha)
        if m:
            campos[m.group(1)] = (i, m.group(2))
    for campo in ("Versão", "Data", "Status"):
        if campo not in campos:
            rel.falha(1, f"cabeçalho sem o campo {campo}")
    hist = next((i for i, x in enumerate(linhas, 1) if x.startswith("**Histórico:**")), None)
    if hist and "Versão" in campos:
        versoes = [(int(a), int(b)) for a, b in VERSAO_HIST.findall(linhas[hist - 1])]
        ultima = max(versoes) if versoes else None
        linha_v, valor = campos["Versão"]
        m = re.match(r"(\d+)\.(\d+)", valor)
        if ultima and m and (int(m.group(1)), int(m.group(2))) != ultima:
            rel.aviso(
                linha_v,
                f"Versão {valor} diferente da última do Histórico (v{ultima[0]}.{ultima[1]}); "
                "atualizar Versão, Data e Status juntos",
            )


def secoes_de_milestone(linhas: list[str]) -> list[tuple[str, int, int]]:
    inicios = [(m.group(1), i) for i, x in enumerate(linhas) if (m := MILESTONE.match(x))]
    secoes = []
    for mid, ini in inicios:
        fim = next(
            (j for j in range(ini + 1, len(linhas)) if linhas[j].startswith(("### ", "## "))),
            len(linhas),
        )
        secoes.append((mid, ini, fim))
    return secoes


def milestones(linhas: list[str], rel: Relatorio) -> set[str]:
    ids = set()
    for mid, ini, fim in secoes_de_milestone(linhas):
        ids.add(mid)
        aprovacao = None
        itens = []
        for j in range(ini + 1, fim):
            m = CHECK.match(linhas[j])
            if not m:
                continue
            marcado, texto = m.group(1) == "x", m.group(2)
            if APROVACAO.match(texto):
                aprovacao = (j + 1, marcado)
                continue
            itens.append((j + 1, marcado, texto))
            sub = SUBMILESTONE.match(texto)
            if sub and not sub.group(1).startswith(mid + "."):
                rel.falha(j + 1, f"submilestone {sub.group(1)} dentro de {mid}")
        if aprovacao is None:
            rel.falha(ini + 1, f"{mid} sem a linha '- [ ] **{mid} aprovado** — …'")
            continue
        linha_ap, aprovado = aprovacao
        abertos = [(n, t) for n, ok, t in itens if not ok]
        if aprovado:
            for n, t in abertos:
                if not any(p in t.lower() for p in ("pendente", "transferid")):
                    rel.falha(
                        n,
                        f"{mid} aprovado com item desmarcado sem 'pendente' ou "
                        f"'transferido': {t[:70]}",
                    )
        elif itens and not abertos:
            rel.aviso(linha_ap, f"{mid}: todos os itens marcados e a aprovação desmarcada")
    return ids


def decisoes(linhas: list[str], rel: Relatorio) -> None:
    definidas = {m.group(1) for x in linhas if (m := DECISAO_LINHA.match(x))}
    prefixos = {d.rsplit("-", 1)[0] for d in definidas if d.startswith("D-E")}
    vistas = set()
    for i, linha in enumerate(linhas, 1):
        for m in DECISAO_REF.finditer(linha):
            ident = m.group(0)
            if (
                ident.rsplit("-", 1)[0] in prefixos
                and ident not in definidas
                and ident not in vistas
            ):
                vistas.add(ident)
                rel.aviso(i, f"{ident} citada e ausente da tabela de decisões")


def achados(linhas: list[str], rel: Relatorio) -> None:
    numeros = [
        (int(m.group(1)), i) for i, x in enumerate(linhas, 1) if (m := ACHADO_LINHA.match(x))
    ]
    if not numeros:
        return
    vistos: dict[int, int] = {}
    for n, i in numeros:
        if n in vistos:
            rel.falha(i, f"achado {n} repetido (também na linha {vistos[n]})")
        vistos[n] = i
    maximo = max(vistos)
    faltando = sorted(set(range(1, maximo + 1)) - set(vistos))
    if faltando:
        rel.aviso(numeros[0][1], f"achados sem linha: {faltando}")
    for i, linha in enumerate(linhas, 1):
        for m in ACHADO_REF.finditer(linha):
            alto = int(m.group(2) or m.group(1))
            if alto > maximo:
                rel.falha(i, f"achado {alto} citado; o último é o {maximo}")


def referencias_a_milestones(linhas: list[str], ids: set[str], rel: Relatorio) -> None:
    prefixos = {i.split(".")[0] for i in ids}
    vistas = set()
    for i, linha in enumerate(linhas, 1):
        for m in MILESTONE_REF.finditer(linha):
            ref = m.group(1)
            if ref.split(".")[0] in prefixos and ref not in ids and ref not in vistas:
                vistas.add(ref)
                rel.aviso(i, f"{ref} citado e sem seção '### {ref} — …'")


def verificar(arquivo: Path) -> Relatorio:
    linhas = arquivo.read_text(encoding="utf-8").splitlines()
    rel = Relatorio(arquivo)
    cabecalho(linhas, rel)
    ids = milestones(linhas, rel)
    decisoes(linhas, rel)
    achados(linhas, rel)
    referencias_a_milestones(linhas, ids, rel)
    return rel


def main(argv: list[str]) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if not argv:
        print(__doc__)
        return 1
    codigo = 0
    for nome in argv:
        rel = verificar(Path(nome))
        if not rel.problemas:
            print(f"OK    {nome}")
            continue
        for nivel, linha, msg in sorted(rel.problemas, key=lambda p: p[1]):
            print(f"{nivel} {nome}:{linha}: {msg}")
            if nivel == "FALHA":
                codigo = 1
    return codigo


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
