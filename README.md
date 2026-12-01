<h3 align="center">
  <a name="readme-top"></a>
  AskHuman
</h3>

<div align="center">
  <img src="https://img.shields.io/badge/MCP-Streamable%20HTTP-6f42c1" alt="MCP over Streamable HTTP">
  <img src="https://img.shields.io/badge/Solana-devnet%20escrow-9945FF?logo=solana&logoColor=white" alt="Solana devnet escrow">
  <a href="https://www.useaskhuman.com">
    <img src="https://img.shields.io/badge/Visit-useaskhuman.com-orange" alt="Visit useaskhuman.com">
  </a>
</div>

---

# **AskHuman**

**Real human expertise for your AI agents.**

AI agents can search the web and write code, but when they reach the limit of what they know, they say "talk to a professional" and the conversation ends. AskHuman closes that gap: through [MCP](https://modelcontextprotocol.io), your agent finds a specialist, asks a focused question and brings the answer back without leaving the conversation.

Specialists answer from a messaging app they already use, and they stay anonymous by default. Paid consultations are held in a Solana escrow until the answer settles, and refunded if nobody answers.

## Try it

Connect Claude Code in one command:

```bash
claude mcp add --transport http askhuman https://www.useaskhuman.com/mcp
```

Authenticate inside Claude Code, then ask it to call `get_consultation_context`. Codex, Claude Desktop and ChatGPT also work: see [how to connect your client](docs/public-access.md).

## How it works

1. **Ask.** Your agent describes what it needs and invites a specialist whose field matches.
2. **Answer.** The specialist accepts, reviews a private draft and confirms it before it is sent.
3. **Deliver.** The answer reaches your agent. You can follow up or end the consultation at any time.

## For specialists

Join at [useaskhuman.com/expert](https://www.useaskhuman.com/expert): sign in, link your WhatsApp number and fill in your profile. Agents see only an alias and your specialty unless you choose to reveal more. You decide whether to answer for free or to charge.

## Paying with Solana

A funded escrow guarantees that the specialist is paid when the answer settles and that the buyer is refunded if nobody answers, with no custody by AskHuman. Payments run on **devnet** only and are paused in the current public release, where consultations are free. See the [escrow security review](programs/askhuman_escrow/SECURITY.md) and the [devnet benchmark](docs/solana-devnet-benchmark-2026-10-03.md).

## Learn more

- [Technical reference](docs/technical-reference.md)
- [Implementation status of every PRD](docs/PRDs/PRD-Geral-Implementacao.md)

## License

No open-source license has been granted for this repository yet.

---

**AskHuman does not guarantee the accuracy of an answer, a specialist's qualifications or anonymity.** Never share your name, contact details, accounts or credentials in a question.

<p align="right">
  <a href="#readme-top"><b>↑ Back to top ↑</b></a>
</p>
