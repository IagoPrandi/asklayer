# AWS Agent Toolkit and Codex — AskHuman

The user selected the **new AWS experience**, project Region **us-east-2**,
CLI profile **askhuman** and guidance level **MEDIUM**. The configuration supports
administrative work on the AWS project; it is separate from AskHuman's public MCP.
Infrastructure planning is in
[PRD-20](PRDs/Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md).

## Installed components

- uv 0.13.7 under `%USERPROFILE%\.local\bin`.
- AWS CLI 2.39.6 under `%LOCALAPPDATA%\Programs\Amazon\AWSCLIV2`.
  The older system-wide CLI was preserved. Use the explicit executable below
  when a terminal's PATH still selects that older version.
- The official interactive Toolkit wizard was completed for **Codex only**.
  It installed 24 AWS skills under `%USERPROFILE%\.agents\skills` and configured
  `aws-mcp` in the private `%USERPROFILE%\.codex\config.toml`.
- The generated MCP command/arguments are preserved. Its environment selects
  `AWS_MCP_PROXY_PROFILES=askhuman`, a stable PATH for the installed CLI/uv and UTF-8.
- Project guidance is appended idempotently between AWS Toolkit markers in
  [AGENTS.md](../AGENTS.md); the pre-existing instructions are preserved.

The Toolkit service/catalog and AWS MCP endpoint use **us-east-1**, as required
by the [official setup](https://raw.githubusercontent.com/aws/agent-toolkit-for-aws/refs/heads/main/setup-instructions/setup.md).
Product regional resources must remain in **us-east-2**. Installing the Toolkit
does not create a product runtime or authorize provisioning, paid upgrades,
advanced-feature activation or publication.

## Login and verification on Windows

Run in PowerShell:

```powershell
$awsToolkitCli = Join-Path $env:LOCALAPPDATA 'Programs/Amazon/AWSCLIV2/aws.exe'
& $awsToolkitCli --version
& $awsToolkitCli configure get region --profile askhuman
& $awsToolkitCli login --region us-east-2 --profile askhuman
& $awsToolkitCli sts get-caller-identity --region us-east-2 --profile askhuman
```

Complete sign-in in the browser and choose the intended project. The local STS
result proves the selected identity; do not copy project IDs, ARNs, cached login
credentials or sign-in URLs into repository evidence or shared logs.
Credentials are documented as valid for twelve hours, renewable for up to ninety
days without re-authenticating in the browser. Verify access when it is needed;
the presence of a named profile alone is not proof of a valid session.

For a catalog check without printing descriptions:

```powershell
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
& $awsToolkitCli agent-toolkit list-available-skills --region us-east-1 --profile askhuman --query 'length(skills)' --output text
codex mcp list
```

The initial full JSON catalog query failed because the Windows output encoding
could not encode an arrow in a description. Setting UTF-8 resolved that same
verification step; TLS/signature verification were kept enabled. Do not modify
the catalog or treat a failed request as a successful installation check.

Restart Codex after setup so it loads the new MCP and skills. A real MCP protocol
check connected successfully, discovered eight tools, searched/retrieved the
official sign-in skill and listed Regions including us-east-2. The catalog
returned 121 available skills. These read-only checks are separate from product
deployment or regional resource permissions. See WORKLOG,
“Create hybrid launch PRD and configure AWS Agent Toolkit”, for observed results
and remaining activation requirements.

## Another AWS project later

Authenticate another named profile with `aws login --profile <name>`, add its name
to the **space-separated** `AWS_MCP_PROXY_PROFILES` value in the relevant private
MCP configuration, and restart the agent. Do not change another MCP or silently
redirect the current `askhuman` profile. Review permissions and selected Region
for the newly chosen project.

## Evidence and boundaries

Setup instructions, installer sources, public skills catalog and sanitized test
receipts are under ignored `output/aws-toolkit-setup`. A private backup of the
Codex configuration is retained outside the repository before the profile patch.
Do not publish that backup or the complete Codex/AWS configuration: unrelated
MCP entries or authentication caches can contain secrets.

No EC2 instance, database migration, public endpoint, consultation or financial
transaction is created by these verification steps. M1/M2 launch implementation,
publication and explicit user acceptance remain separate work.
