# PRD — Telegram Mini App do Especialista e Readequação do Frontend

**Produto:** AskHuman · **Data:** 2026-10-05 · **Status:** Arquivado — Mini App Telegram descontinuado por decisão explícita do usuário em 2026-10-24. M1 permanece concluído e aprovado em 2026-10-06; M2–M5 foram retirados do escopo ativo, sem implementação ou aceite.

**Vigência:** a especificação abaixo é histórica. O Mini App não integra o roadmap ativo e não é dependência da interação agente–especialista. Não há sucessor de interface definido; os fluxos de chat existentes mantêm seus contratos próprios. O arquivamento preserva o protótipo, os assets e o aceite de M1, sem concluir M2–M5 ou alterar o checkout existente. Evidência: instrução do usuário e WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.

## 1. Objetivo e relação com o produto atual

Criar um Telegram Mini App para especialistas realizarem seu cadastro como pessoa física ou empresa e acompanharem saldo, ganhos, histórico de respostas e configurações. A experiência deve traduzir as referências artísticas fornecidas pelo usuário em uma interface editorial inspirada em gravuras, livros antigos e ornamentação renascentista, sem comprometer legibilidade ou operação em celular.

Este PRD documenta um recorte descontinuado. Na elaboração original, foram abertos `AGENTS.md`, `.claude/CLAUDE.md`, `PROJETO.md`, os três PRDs existentes, `WORKLOG.md` e a skill `.claude/skills/develop-frontend/SKILL.md` com sua checklist. `PRD.md` não existia na leitura inicial; o documento histórico hoje permanece neste caminho.

### Precedência

- Substitui a decisão de não haver interface web para especialistas em `PRD-MVP-Hackathon-Telegram.md` e a exclusão de interface web de preferências em `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`, somente para este novo recorte.
- Acrescenta autocadastro, perfil individual/empresa e APIs privadas do especialista. O Telegram continua sendo o canal de notificação e de resposta via **Reply**; o Mini App gerencia a conta.
- Preserva alias, três níveis de divulgação, janela paga, expiração, sobrescritas por chamada, cotação por rodada, escrow, retenção, liquidação e reembolso definidos nos PRDs anteriores.
- Não transforma as propostas de `PROJETO.md` em funcionalidades existentes: credenciamento, Answer Validation Gate, reputação, múltiplos especialistas e Knowledge Objects permanecem fora deste recorte.
- Nenhum milestone anterior é alterado. Os novos milestones só recebem marcação após implementação, verificação e confirmação explícita do usuário.

## 2. Inventário e impacto no frontend existente

O repositório usa Fastify, TypeScript, PostgreSQL e esbuild. Não foi encontrado dashboard ou aplicação React/Next.js. O frontend existente é o checkout HTML de janela de identidade, com CSS embutido e integração Phantom por Wallet Standard.

| Superfície existente | Responsabilidade atual | Readequação necessária |
|---|---|---|
| `src/identity-windows/checkout-page.ts` | HTML/CSS da página de pagamento | Aplicar a identidade visual compartilhada, hierarquia mobile e estados acessíveis |
| `src/identity-windows/checkout-browser.ts` | Carteira, consentimento, envio, polling e recibo | Preservar contrato financeiro; melhorar duração/data, retorno e mensagens de compatibilidade |
| `checkout-payment.ts`, `checkout-types.ts`, `transaction-policy.ts` | Contrato e verificação da transação | Reutilizar; nenhuma mudança financeira motivada apenas pelo redesign |
| `src/identity-windows/routes.ts` | Checkout, status e pedido Solana Pay | Manter URLs existentes; separar regras de segurança do checkout e do Mini App |
| `src/preferences/service.ts`, `domain.ts`, `public-expert.ts` | Preferências, identidade efetiva e projeção pública | Reutilizar como fonte única; ampliar auditoria para ações do Mini App |
| `src/telegram/preference-commands.ts` | `/settings`, identidade, cobrança, contato e carteira | Preservar comandos e sincronizar estado com o painel; adicionar entrada para o Mini App |
| `src/services/call-service.ts` | Consulta e consumo de respostas pelo agente | Acrescentar consultas próprias de histórico, sem consumir respostas |
| `src/payments/*`, tabelas `call_escrows` e `payouts` | Compromissos e pagamentos por rodada | Alimentar visões financeiras privadas sem novo saldo custodiado |

O escopo de readequação inclui checkout, shell do Mini App, cadastro, painel e mensagens do bot relacionadas à entrada/configuração. Não inclui um site público de marketing.

## 3. Público e proposta de valor

1. **Especialista individual:** compartilha experiência profissional para receber por respostas ou gerar oportunidades comerciais.
2. **Representante de empresa:** responde em nome de uma empresa, identifica seu vínculo profissional e escolhe a mesma estratégia de participação.
3. **Especialista existente:** mantém sua conta, alias, carteira, preferências, janela e histórico, e complementa os novos campos sem recadastro destrutivo.

"Ganhar clientes" significa permitir identificação e contato sob consentimento. Não promete leads, contratação ou conversão. Cadastro concluído não equivale a identidade ou credenciais verificadas.

## 4. Escopo

### Incluído

- Acesso pelo menu do bot e botão de onboarding no chat privado.
- Autenticação Telegram validada no backend, cadastro em etapas, rascunho persistido e revisão final.
- Escolha inicial entre `Earn by answering` e `Find clients`.
- Cadastro `Individual` ou `Company`, currículo estruturado e área de especialidade.
- Forma de transferência e dados de recebimento obrigatórios no cadastro de `Earn by answering`, com `Web3 wallet` como padrão.
- Dashboard compacto com `Earned` em destaque e situação da conta; sem métrica de ganhos pendentes e sem aba Balance. Dados da carteira ficam nas configurações.
- Histórico de perguntas, respostas e estado financeiro, com filtros e paginação.
- Edição de perfil, cobrança, identidade, contato público e carteira; visualização das sobrescritas de chamadas.
- Integração com a janela de identidade existente por checkout em navegador externo ou aplicativo de carteira, com confirmação no backend e retorno ao Mini App.
- Sistema visual compartilhado e redesign do checkout existente.

### Excluído

- Responder ou editar respostas dentro do Mini App; as respostas continuam no chat via Reply.
- CRM, chat com potenciais clientes, marketplace público, promessa de leads ou métricas de contratação.
- Equipes, múltiplos representantes, múltiplos perfis por conta Telegram e transferência de empresa entre contas.
- KYC, verificação de vínculo empresarial, telefone/e-mail ou credenciais; selos de verificação.
- Upload de currículo, OCR, importação automática do LinkedIn e análise de documentos.
- Preço escolhido pelo especialista, nova fórmula de remuneração, saque, custódia, troca de token, mainnet ou conversão automática para moeda fiduciária.
- Implementação de Stars neste recorte sem decisão explícita sobre o contrato de pagamento e entitlement.

## 5. Escolha inicial e regras de pré-configuração

A primeira tela do cadastro apresenta `How would you like to participate?`, com duas opções de igual destaque. A escolha é feita antes do tipo de conta e dos dados pessoais; nada fica pré-selecionado.

| Opção | Copy em inglês | Configuração proposta | Estado efetivo |
|---|---|---|---|
| Ganhar para responder | `Earn by answering` / `Get paid for your expertise. Your identity is hidden by default.` | `participation_goal=earn_answers`, `charges=true`, divulgação `hidden` | Anônimo; cobrança efetiva depende da plataforma e de carteira válida |
| Ganhar clientes | `Find clients` / `Answer for free. Make your name and chosen contact visible after activating a paid identity window.` | `participation_goal=find_clients`, `charges=false`, intenção de divulgação `name_and_contact` | Anônimo até confirmação de pagamento; após nova janela, nome e contato público escolhido, ou somente nome se não houver contato |

### Regras obrigatórias

1. A intenção de divulgação é separada de `identity_disclosure`. Não gravar divulgação não anônima sem janela ativa, nem contornar a constraint existente.
2. Criar rascunho não altera preferências nem insere um especialista disponível para consultas. Os defaults são aplicados uma única vez ao concluir um cadastro novo, na mesma transação de ativação do perfil.
3. `Earn by answering` exige forma de transferência e dados válidos de recebimento antes de concluir o cadastro, tanto individual quanto empresarial. O padrão é `Web3 wallet`, com endereço de carteira Solana obrigatório e prova de posse conforme seção 6.5. Sem esses dados, permitir apenas salvar rascunho; não ativar a conta nem trocar silenciosamente para respostas gratuitas.
4. `Find clients` pode concluir e responder gratuitamente sem comprar a janela. Mostrar `Identity hidden — activation pending`; não alegar que já recebe exposição comercial.
5. Compra recusada, expirada, indisponível ou ainda não confirmada mantém identidade oculta e não reativa cobrança. O cadastro salvo permanece acessível.
6. Nova janela segue a regra vigente de revelar nome e contato cadastrado, ou apenas nome; renovação durante janela ativa estende o prazo e preserva as escolhas atuais.
7. Expiração oculta identidade e remove sobrescritas conforme o serviço atual; não altera `charges` nem a motivação de participação. Não existe renovação automática ou exposição automática sem nova ação de pagamento.
8. Os presets são independentes das configurações posteriores. É permitido cobrar e revelar identidade, ou responder gratuitamente e permanecer anônimo.
9. No painel, mudar a motivação apresenta `Apply recommended settings` e uma comparação antes/depois. Só a confirmação aplica o preset; cancelar não modifica a conta. Aplicar `Find clients` sem janela salva apenas a intenção de divulgação.
10. Nenhuma alteração de preset reescreve modo/preço de rodada já cotada, saldo, recibo, janela já comprada ou histórico.
11. Para contas existentes, abrir/complementar cadastro não reaplica defaults. Mostrar as escolhas reais do backend; não inferir motivação a partir de cobrança ou identidade.

## 6. Cadastro em etapas

Fluxo: **objetivo → tipo de conta → identificação e contato → experiência profissional → especialidade → recebimento (obrigatório para ganhar por respostas) → revisão e consentimentos → conta**. Para `Earn by answering`, a etapa de recebimento faz parte do cadastro e bloqueia sua conclusão se incompleta. Para `Find clients`, cadastrar recebimento é opcional; a ativação paga da identidade é um fluxo próprio, realizado fora do Telegram. Em ambos os casos, dados parciais podem ser salvos como rascunho.

Cada etapa mostra progresso textual, `Continue` e `Back`, preserva dados ao voltar e valida campos antes de avançar. Ações de salvar rascunho informam `Saving…`, `Draft saved` ou `Could not save your draft`. Não exibir sucesso antes de confirmação do servidor. Um cadastro interrompido retoma a última etapa salva no próximo acesso autenticado.

### 6.1 Individual

| Campo | Label de UI | Obrigatoriedade / regra |
|---|---|---|
| Nome completo | `Full name` | Obrigatório; 2–120 caracteres; aceitar acentos, espaços e diferentes convenções de nomes |
| País | `Country` | Obrigatório; seleção de país, armazenar código ISO |
| Cidade | `City` | Obrigatório; 1–120 caracteres; texto livre, sem geolocalização obrigatória |
| Telefone | `Phone number` | Obrigatório; código internacional e normalização E.164; não importar sem permissão |
| E-mail | `Email address` | Obrigatório; sintaxe válida; até 254 caracteres; não alegar verificação |
| LinkedIn | `LinkedIn profile (optional)` | Opcional; URL HTTPS válida do LinkedIn |
| Currículo | `Professional background` | Obrigatório; atuação atual, experiências e formação conforme seção 6.3 |
| Área de consulta | `Area of expertise` | Obrigatória; uma área principal conforme seção 6.4 |
| Forma e dados de transferência | `Payout method` / `Wallet address` | Obrigatórios quando o objetivo for `Earn by answering`; regras na seção 6.5 |

### 6.2 Empresa

| Campo | Label de UI | Obrigatoriedade / regra |
|---|---|---|
| Nome da empresa | `Company name` | Obrigatório; 2–120 caracteres |
| Setor | `Industry` | Obrigatório; catálogo inicial com `Other` e especificação; distinto de especialidade |
| Telefone da empresa | `Company phone number` | Obrigatório; código internacional e E.164 |
| LinkedIn da empresa | `Company LinkedIn page` | Obrigatório neste recorte; URL HTTPS de página de empresa no LinkedIn |
| Nome do representante | `Representative full name` | Obrigatório; 2–120 caracteres |
| Cargo | `Job title` | Obrigatório; 2–120 caracteres |
| Anos de empresa | `Years at the company` | Obrigatório; 0–80, até uma casa decimal; aceitar menos de um ano |
| E-mail do representante | `Work email address` | Obrigatório; sintaxe válida; não bloquear e-mail por ausência de domínio corporativo |
| Currículo do representante | `Representative background` | Obrigatório; atuação atual, experiências e formação |
| Área de consulta da empresa | `Area of expertise` | Obrigatória; conhecimento oferecido pelo representante em nome da empresa |
| Forma e dados de transferência | `Payout method` / `Wallet address` | Obrigatórios quando o objetivo for `Earn by answering`; regras na seção 6.5 |

No MVP, uma conta empresarial tem um único representante vinculado ao Telegram autenticado. O representante confirma `I am authorized to represent this company`; isso é declaração, não verificação. País/cidade não são obrigatórios para empresa, pois não foram solicitados para esse cadastro. Trocar tipo durante o rascunho preserva campos compartilhados e pede confirmação antes de descartar campos exclusivos. Trocar tipo após ativação fica fora do MVP.

### 6.3 Currículo estruturado

- **`Current role`:** função/atividade atual e resumo do trabalho, com organização quando aplicável. Aceitar atuação autônoma, consultoria ou situação entre empregos.
- **`Experience`:** itens com função, organização, período e descrição; pelo menos um item ou declaração explícita `No previous experience`.
- **`Education`:** itens com instituição, formação/curso, período e situação; pelo menos um item ou declaração explícita `No formal education listed`.
- Títulos/organizações: até 120 caracteres; descrições: até 2.000; até dez itens de experiência e dez de formação. Datas futuras só em conclusão prevista; início não pode superar fim. Sem conteúdo HTML ou arquivos.
- No cadastro empresarial, cargo e empresa da atuação atual são preenchidos a partir dos campos anteriores e editados em uma única fonte para evitar divergência.
- Aceitar currículo em UTF-8, inclusive acentos; os controles e mensagens da UI são em inglês. Não usar dados inventados para completar seções vazias.

### 6.4 Nome e uso da área

Adotar **Área de especialidade**, com label **`Area of expertise`**, em vez de "Área para ser consultado". Ajuda: `Choose the subject you can advise on from first-hand experience.`

Uma área principal obrigatória é escolhida em catálogo versionado alinhado às especialidades realmente atendidas. O catálogo v1 aprovado no M1 contém B2B SaaS, Retail Operations e Logistics, preservando o mapeamento literal das especialidades seedadas; Other permanece sugestão sem rota. Sales, Customer Success, Operations, Software Engineering e Supply Chain são candidatos de curadoria futura, não oferta já disponível. O catálogo e seus códigos estão em [docs/mini-app-m1](../mini-app-m1/README.md#catálogo-v1); mapeamento não prova disponibilidade atual de especialistas.

Persistir código estável e label. Mapear a área ao `specialty` já usado pelo roteamento; manter o limite atual de 120 caracteres e compatibilidade com os tópicos existentes. Não introduzir matching por currículo ou similaridade sem novo escopo. Uma sugestão `Other` pode ser salva, mas não torna a conta roteável até possuir mapeamento aprovado; explicar `Your area needs a routing category before you can receive questions`.

### 6.5 Forma de transferência e dados de recebimento

A etapa `How would you like to receive payments?` solicita a forma de transferência e os dados correspondentes. `Web3 wallet` é a opção padrão pré-selecionada; isso não pré-seleciona o objetivo de participação. O MVP oferece somente métodos realmente integrados: inicialmente, carteira Web3 na Solana. Não oferecer conta bancária, Pix ou outro método sem implementação de transferência e validação próprias.

| Campo | Label de UI | Regra |
|---|---|---|
| Forma de transferência | `Payout method` | Obrigatória para `Earn by answering`; padrão `Web3 wallet` |
| Rede | `Network` | Solana, com ambiente atual `Solana Devnet` explicitamente mostrado; não aceitar carteira de outra rede como destinatária compatível |
| Endereço | `Wallet address` | Obrigatório para Web3; aceitar colagem ou preenchimento pela carteira conectada; validar endereço Solana no servidor |
| Confirmação da carteira | `Verify wallet ownership` | Prova assinada de posse vinculada à sessão Telegram; não é cobrança nem transferência |

- O endereço é o destino dos ganhos; mostrar endereço completo na revisão e pedir confirmação antes de concluir. Não exigir saldo para apenas informar/verificar a carteira. Saldo de token/SOL para pagar uma janela é requisito separado do checkout.
- Uma carteira conectada não autoriza débito: vincular recebimento, verificar posse e assinar pagamento são ações distintas.
- Endereço vazio/inválido, assinatura recusada ou verificação indisponível mantém a etapa pendente, com erro explícito e opção de salvar rascunho. Sem forma/dados completos, `Create account` não conclui `Earn by answering`.
- Persistir `payout_method=web3_wallet` e rede, vinculando o endereço validado ao `experts.wallet_address` existente; evitar duas fontes divergentes de destino de pagamento.
- Contas empresariais confirmam que a carteira informada é autorizada para receber em nome da empresa. Essa confirmação não comprova titularidade jurídica da carteira.
- Para `Find clients`, esta etapa é opcional. Se o especialista quiser comprar a janela Solana, o checkout exige carteira pagadora cadastrada conforme contrato existente; isso não ativa cobrança de respostas.
- Se uma conta gratuita ativar cobrança posteriormente, exigir forma/endereço válidos e prova de posse antes de salvar. Métodos futuros terão seus próprios campos obrigatórios, sem converter automaticamente o fluxo Solana em transferência bancária.

## 7. Revisão, privacidade e ativação

A revisão apresenta objetivo, tipo, dados profissionais, especialidade, forma/dados de recebimento quando aplicáveis e configurações recomendadas. Mostrar separadamente `Private account details` e `What agents can see`. O segundo bloco é uma prévia da projeção pública real: alias, especialidade e, somente com janela/consentimento, nome e contato escolhido.

- Nome, telefone, e-mail, localização, LinkedIn e currículo são dados privados do cadastro; não são automaticamente exportados para API/MCP ou logs.
- Um campo separado `Public contact (optional)` permite selecionar/copiar e-mail ou LinkedIn para o contato público. A ação e a consequência são explícitas. Telefone e e-mail obrigatórios do cadastro não viram contato público por padrão.
- Reutilizar o parser restrito de contato existente; cadastrar contato não o revela. Valores de cadastro válidos mas incompatíveis com o parser público permanecem privados, com explicação ao selecionar.
- Para empresa, o nome público corresponde à empresa. Nome do representante, cargo, anos de empresa e currículo permanecem privados neste MVP; não ampliar o contrato público sem decisão posterior.
- Anonimato oculta campos da projeção estruturada. Não garante anonimato se a própria resposta citar pessoa/empresa, se o comprador já reconhece o alias ou pela carteira pública na cadeia. A orientação deve ser visível antes de ativar a janela.
- Consentimento de termos/privacidade obrigatório para submissão; consentimento de divulgação e de pagamento separado, no fluxo da janela. Registrar versão do termo, data, ator e origem, sem duplicar conteúdo pessoal nos eventos.
- `Create account` valida novamente no servidor e cria/vincula o especialista uma única vez por Telegram ID. Repetições, duplo toque e retries retornam a mesma conta.
- Não usar `verified` ou selos de confiança. Os dados profissionais são declarados pelo titular.

Separar **cadastro** (`draft` / `completed`) de **prontidão** (perfil roteável, chat habilitado, carteira necessária, cobrança efetiva). Não adicionar novo perfil incompleto ao conjunto de especialistas consultáveis. Contas existentes continuam com suas regras atuais durante a migração; completar dados não retira acesso nem altera preferência.

## 8. Navegação e telas

Navegação inferior com três destinos: `Home`, `History`, `Settings`. Não existe aba Balance. Durante o cadastro, a navegação cede lugar ao progresso. Perfil e carteira são acessíveis por Settings.

| Tela | Conteúdo e ação principal |
|---|---|
| Entrada/cadastro | Escolhas de participação e tipo; etapas; rascunho; revisão |
| Home | Nome da pessoa como título; abaixo, empresa/organização, setor ou especialidade profissional e área de resposta em linhas separadas. `Earned` como destaque principal, identidade efetiva, cobrança efetiva, prontidão e respostas recentes; sem ganhos pendentes |
| History | Lista compacta com fonte reduzida e fundo ornamentado nos itens; pergunta, trecho da resposta, data e situação; clicar em qualquer parte do item abre a resposta correspondente, sem botão separado |
| Answer details | Pergunta respondida, resposta integral, vínculo de follow-up, horários, modo da rodada, pagamento/recibo e sobrescritas |
| Settings | Seções e listas compactas, sem cards: perfil, preferências globais, identidade/janela, contato público, carteira/dados on-chain, termos/privacidade e ajuda |
| Identity activation | Termos da janela, dados visíveis, abertura de checkout externo, consentimento, status de pagamento e retorno ao painel |

Contas sem respostas mostram `No answers yet`. Earned zero só é mostrado quando confirmado. Falha de leitura on-chain em Wallet details mostra `Wallet balance unavailable`, não zero. Sessão expirada mostra `Your session expired. Reopen the Mini App from Telegram.`

## 9. Saldo, ganhos e histórico

### 9.1 Semântica financeira

O sistema atual envia pagamentos diretamente para a carteira do especialista. Portanto, não existe saldo interno disponível para saque. Por correção explícita do usuário no M1, não apresentar ganhos pendentes nem aba Balance: a Home destaca `Earned`, somando somente pagamentos finalizados. Estados de liquidação permanecem associados a cada resposta no histórico; não são um total de ganhos prometidos. Dados on-chain opcionais ficam em Settings → Wallet details.

| Indicador | Fonte e cálculo | Limite |
|---|---|---|
| `Earned` | Soma de `payouts.amount` do especialista ligados a escrows `settled` com confirmação finalizada; destaque na Home | Não somar fundo do comprador, taxa da plataforma, promessa, valor não liquidado ou resposta gratuita |
| `Wallet balance` | Dados secundários em Wallet details: saldo on-chain do mint/rede configurados na carteira atual e horário da leitura | Pode incluir depósitos externos e excluir ganhos já transferidos; não é Earned |
| `Identity payments` | Pedidos próprios creditados, com recibo e período; detalhe na janela/configurações | São despesas, não ganhos nem redução automática de um saldo interno |

Mostrar pagamentos falhos separadamente como `Payment needs attention`, sem promovê-los a ganhos pagos. Reembolsos ao comprador não são débito da carteira do especialista. Valores aguardando depósito não são ganho. Respostas gratuitas exibem `Free answer`, sem recibo fictício.

Quantias são inteiros na menor unidade do token, serializados como strings, com decimais definidos pelo ativo; não usar ponto flutuante para soma. Mostrar token e rede (`Solana Devnet` / token de teste na configuração atual). Não chamar token de teste de USDC real. Não misturar redes ou ativos no mesmo total.

Carteira alterada não reatribui histórico: ganhos totais usam o `expert_id` e incluem carteiras históricas; saldo on-chain usa a carteira atual. Recibos mostram a carteira beneficiária daquela rodada. Sem carteira, mostrar `No wallet connected` e ação de configuração; ganhos conhecidos continuam visíveis.

Saldo on-chain exibe última atualização e `Refresh`; dados antigos ficam marcados como desatualizados. Erro RPC não apaga o histórico já confirmado nem produz valor inventado. Não oferecer botão `Withdraw`.

### 9.2 Histórico de respostas

- Listagem própria do especialista, paginada por cursor, ordenação estável por data/ID; 20 itens por página inicialmente. Filtros de período, `Paid` / `Free` e estado de pagamento.
- Linhas compactas com pergunta em 13 px, trecho em 12 px e metadados em 11 px. Fundo botânico semelhante ao botão; área inteira do item clicável e acessível por teclado. Trecho pode ocupar até duas linhas; o detalhe mantém o texto integral. Não apresentar botões separados de abertura.
- Uma entrada por mensagem de resposta, agrupável por call. Exibir a pergunta exata ligada por `reply_to_message_id`, distinguindo pergunta inicial e follow-up.
- Respostas históricas sem vínculo reconstruível mostram `Original question link unavailable`; não atribuir uma pergunta por suposição.
- Detalhe apresenta texto integral original, datas, status de entrega, estado financeiro e assinatura/Explorer quando existente. O titular pode consultar sua resposta retida; isso não a libera ao agente.
- Estados de apresentação mapeiam os estados reais de call/escrow/release; não inventar `validated`, notas ou reputação. Documentar o mapeamento na implementação.
- Histórico deve incluir respostas já entregues. **Nunca chamar `getCall`/`get_answer` para alimentar o painel:** esse caminho atualiza `delivered_to_agent`. Leitura do especialista é independente e não destrutiva.
- Consultar outra conta por alteração de URL, cursor ou identificador é recusado; autorizar cada recurso por vínculo com o especialista autenticado.

## 10. Configurações e sincronização com Telegram

### Preferências globais

- `Charge for answers`: liga/desliga com carteira válida quando necessário; explicar `Changes apply to future quotes. Existing quotes keep their payment terms.` Mostrar preferência e modo efetivo separadamente quando pagamentos estão desabilitados.
- `Identity visibility`: `Hidden`, `Name only`, `Name and contact`. Sem janela ativa, exibir identidade oculta e controles de divulgação bloqueados com motivo e próximo passo aplicável.
- `Identity window`: ativa/inativa, fim absoluto com fuso e tempo restante; renovação explica extensão e preservação de escolhas. Expiração deriva do relógio do backend, não de um contador local autorizador.
- `Public contact`: editar/remover conforme parser atual. Antes de salvar com divulgação ativa, informar que o novo contato passará a ser visível em leituras futuras. Remover contato reduz efetivamente a divulgação para nome.
- `Wallet`: conectar/vincular carteira com prova assinada de posse e confirmação autenticada; nunca pedir seed phrase/chave privada. Desafio único, expiração, rede/domínio/conta vinculados; rejeitar reutilização.

Trocar carteira exige reconciliação e bloqueio enquanto houver compromissos financeiros ou pedido de identidade pendente dependente da carteira anterior, conforme as invariantes do serviço. Não mudar beneficiário de escrow ou pagador de pedido emitido. O cadastro não pode alterar silenciosamente uma carteira existente.

Editar nome da pessoa/empresa durante janela ativa apresenta impacto sobre leituras futuras antes de confirmar. Eventos registram que o perfil foi atualizado, sem copiar nome, contato ou currículo nos logs. Cancelar preserva dados anteriores.

### Sobrescritas por chamada

O Mini App mostra preferência global, sobrescrita e resultado efetivo separadamente no detalhe da call, inclusive `global`, `call`, `locked` ou `platform` quando pertinente. No MVP, editar sobrescritas continua por comandos como Reply no bot; o detalhe explica como fazê-lo. Não simular a primeira cotação com uma preferência definida posteriormente.

Comandos e painel usam os mesmos serviços/locks. Reabrir/retomar o Mini App atualiza os dados do servidor. Edição concorrente usa versão: conflito retorna `409` e pede revisão do estado atual; nunca sobrescrever mudança do bot silenciosamente.

## 11. Pagamento externo da janela e retorno ao Telegram

Por orientação do usuário, a cobrança pode abrir uma aplicação externa de pagamento/carteira ou uma nova janela de navegador fora do Telegram. O fluxo previsto reutiliza o checkout Solana/Phantom existente, verificado pelo backend; escolher `Find clients` não concede janela grátis.

**Dependência de lançamento:** o Telegram exige Stars para venda de bens/serviços digitais dentro de bots e Mini Apps, inclusive quando há portal externo. A compra de exposição por tempo parece se enquadrar nessa categoria; essa classificação é uma inferência a validar antes de distribuir a compra. Não assumir que abrir o checkout em outro navegador resolve a restrição. Fonte: [Telegram — pagamentos digitais e Stars](https://core.telegram.org/bots/payments-stars).

### Fluxo funcional definido

1. O especialista seleciona `Activate identity` e revisa o que será divulgado, valor, token, rede e período.
2. O backend cria ou reutiliza o pedido de pagamento, vinculado à conta e à carteira pagadora cadastrada.
3. `Continue to external payment` abre o checkout em navegador externo por ação explícita. Pode abrir a aplicação de carteira por integração homologada; não depender de extensão Phantom dentro do WebView Telegram.
4. No ambiente externo, o especialista conecta a carteira correta, consente e assina a transação montada pelo backend. Não digita valores/destinatário nem transfere manualmente.
5. O backend verifica a transação finalizada e só então abre/estende a janela; fechar a aplicação externa ou voltar ao Telegram não é evidência de pagamento.
6. `Return to Telegram` usa destino permitido. Ao retomar o Mini App, consultar status e identidade efetiva no backend. A notificação do bot existente também confirma o resultado.
7. Se o checkout for interrompido, reabrir o mesmo pedido e reconciliar status. Assinatura recusada, pendência, falha ou resultado incerto não produz divulgação nem novo pagamento automático.

**Decisão confirmada pelo usuário no M1 (2026-10-05): manter Solana em testes Devnet e adiar a compra pública.** O Mini App público apresenta compra indisponível, sem criar pedido Solana ou promover renovação; a implementação deve aplicar o mesmo bloqueio no backend e na entrada do bot desse canal. O ambiente de testes mantém o checkout externo solicitado. Janelas existentes continuam sendo lidas pelas regras atuais. O runtime atual não foi alterado pelo M1. O contrato de canal e os protótipos estão em [docs/mini-app-m1](../mini-app-m1/README.md).

O pagamento externo é a decisão de experiência de testes deste PRD, não uma conclusão de conformidade com a plataforma. Stars não é substituição automática do fluxo autorizado: qualquer compra pública ou mudança de provedor/prova de pagamento exige recorte específico com recibos, reembolsos e compatibilidade com o entitlement atual. Não bloquear o desenvolvimento do cadastro/painel por essa decisão de distribuição.

### Readequação do checkout Solana existente

- Preservar URLs `/identity-windows/checkout/:requestId`, status e `/pay/:requestId`, verificação por referência, transação pronta e confirmação finalizada. O ID do pedido é uma capacidade limitada de checkout, nunca autenticação para perfil/histórico.
- Pagamento ocorre fora do WebView Telegram. Testar abertura do navegador/aplicação externa e retorno em Android/iOS/Desktop; se a integração de carteira não tiver suporte, informar incompatibilidade e oferecer o checkout externo previsto, preservando o mesmo pedido.
- Preservar carteira pagadora, token, valor, duração, destinatário, consentimento, taxa SOL, rede e recibo. Dados técnicos ficam em `Payment details`, enquanto rede/valor/duração e efeitos de divulgação permanecem visíveis antes de pagar.
- Mostrar durações legíveis em segundos/minutos/horas/dias conforme o termo real, sem apresentar uma janela curta como fração pouco legível de hora. Datas incluem fuso identificável e prazo absoluto; não confiar apenas em contagem regressiva.
- Distinguir aguardando assinatura, envio, confirmação pendente, confirmado, recusado, expirado, serviço indisponível e resultado incerto. Estado de apresentação não altera os estados persistidos do pedido.
- Reabrir o mesmo pedido retoma a confirmação. Resultado incerto bloqueia novo pagamento até reconciliação; não incentivar nova assinatura/transferência para resolver atraso.
- Sucesso retorna à tela de identidade por destino permitido e revalida sessão/estado no servidor. Não enviar token de sessão ou `initData` na URL externa nem aceitar redirect arbitrário.
- Não reduzir os headers de proteção do checkout para permitir embedding. O shell Mini App tem política própria, compatível com os clientes Telegram homologados.

## 12. Direção artística e design system

### Conceito: um gabinete de conhecimento em linguagem editorial

As imagens fornecidas combinam gravura monocromática, xilogravura de oficina tipográfica, capitulares ornamentadas, florões, bordas de livros, papel quente e padrões vegetais verdes. Os oito anexos originais foram preservados em [`docs/design-references`](../design-references/README.md), com índice na ordem de envio. Traduzir essas características em ordem tipográfica e pequenos acentos gráficos, com prioridade ao conteúdo profissional.

| Referência | Aplicação proposta |
|---|---|
| Gravuras e xilogravuras | Ilustrações originais de abertura e estados vazios, em uma ou duas cores |
| Capitulares ornamentadas | Monograma/abertura de onboarding; letras comuns nos formulários |
| Florões e arabescos | Separadores pequenos e cabeçalhos de seção |
| Frontispício de *Os Lusíadas* | Composição simétrica da abertura, filetes e hierarquia editorial |
| Padrão botânico verde | Fundo discreto em áreas sem texto, como faixa de boas-vindas |
| Papel antigo e tintas coloridas | Base marfim, texto escuro, verde vegetal e vinho em acentos |

O usuário solicitou no ajuste do M1 uso mais direto das referências: o protótipo local usa o padrão botânico 05 no preenchimento dos botões. Para 01/06/07, criar arabescos, acantos e florões vetoriais inspirados nas formas/cores; para 02/08, usar capitular ornamentada e composição tipográfica de frontispício. Não remover marcas d'água nem copiar as gravuras marcadas. Uso comercial do bitmap 05 exige origem/licença documentada ou substituição original. Ornamentos são decorativos, `aria-hidden`, e não carregam informação de estado.

### Tokens aprovados para M1, com validação de contraste

| Token | Proposta |
|---|---|
| `paper` / `surface` | `#F6F0E2` / `#FFFDF7` |
| `ink` / `muted` | `#252A23` / `#595C50` |
| `primary` | `#315B46` — verde vegetal |
| `accent` / `ornament` | `#7A3438` / `#8A7344` — vinho e bronze |
| `line` | `#D5CBB7`; bordas interativas precisam de contraste próprio |
| Tema escuro | Fundo `#1D241F`, superfície `#263129`, texto `#F4EEDD`, acento verde claro; verificar todos os pares |
| Espaçamento | 4, 8, 12, 16, 24, 32 e 48 px |
| Raio | 3 px em controles; agrupamento por seções/filetes, sem cards em Settings |
| Títulos | M1 revisado: Cormorant Garamond local, com licença SIL OFL; capitular com ornamento original e títulos inspirados no frontispício |
| Corpo/controles | M1: sans do sistema (`system-ui`); corpo mínimo 16 px; Source Sans 3 permanece alternativa futura |
| Dados financeiros | Numerais tabulares; monoespaçada apenas para referências técnicas |

O protótipo usa Cormorant Garamond servida localmente, com SIL OFL preservada, e fonte de sistema nos controles. Assets vetoriais originais e padrão botânico 05 no protótipo têm origem documentada em [docs/mini-app-m1](../mini-app-m1/README.md#sistema-visual-v1). Paleta, contraste e fonte são verificados no navegador; a homologação Telegram permanece posterior. A entrega visual de M1 foi aprovada em 2026-10-06; aprovação não equivale a licença comercial do bitmap ou cumprimento das metas de produção.

### Aplicação por tela

- **Objetivo:** título serifado, florão discreto, duas opções verticais claras; ornamento não concorre com escolhas.
- **Cadastro:** superfície lisa, labels persistentes, grupos curtos e ajuda contextual; sem textura atrás dos campos.
- **Home:** nome da pessoa/representante substitui “Your desk”; abaixo, empresa, setor/especialidade profissional e área de resposta separadas. Para individual, empresa/especialidade vêm de organização e atuação atual; para Company, empresa/setor vêm do cadastro empresarial. A área de resposta continua sendo a área principal do catálogo. Esses dados são privados da Home e não ampliam a projeção pública. `Earned` domina a hierarquia com fundo ornamentado e valor de 44–52 px; sem total de ganhos pendentes.
- **History:** linhas ornamentadas compactas com fonte reduzida, pergunta/trecho da resposta e estado; item inteiro abre o detalhe correto por clique/teclado.
- **Settings:** seções pequenas e listas de opções com filetes e controles nas linhas; sem cards de agrupamento.
- **Botões e marca:** preenchimento botânico, filetes de gravura, florões em verde/ocre/vermelho e capitular ornamentada; reduzir espaços mantendo alvos de toque.
- **Aspecto desbotado irregular:** fundos botânicos/gravados recebem manchas suaves de papel, com regiões mais apagadas e outras mais nítidas. Bordas, florões e moldura da capitular usam máscaras de desgaste espacialmente variável, além da saturação reduzida. Texto, valores, estados e foco mantêm opacidade integral; verificar contraste da camada base e dos extremos de desgaste nos dois temas. A skill [askhuman-design](../../.claude/skills/askhuman-design/SKILL.md) registra a aplicação consistente.
- **Bordas estilizadas:** os antigos contornos simples dos botões, opções de cadastro, Earned e respostas são substituídos por acanto e volutas inspirados nas referências 07 e 01. Moldura desbotada de 6 px nos botões/opções, 12 px em Earned e 9 px nas respostas, reservando espaço livre para o texto e sem interceptar cliques. Ações textuais, navegação e linhas de Settings permanecem simples. Foco de teclado continua visível; filetes entre seções e bordas de campos editáveis permanecem.
- **Hierarquia e legendas:** títulos comuns em 24–28/20/18 px, abertura em 26–30 px. Ocultar slogans, subtítulos genéricos e legendas duplicadas; manter labels, progresso, dados amostrais/rede, estados, erros e consentimentos necessários. O fundo ornamentado também destaca Earned e escolhas selecionadas; não usar textura atrás de campos editáveis.
- **Checkout:** mesma paleta/tipografia/componentes, com preço, duração e consentimento como prioridade.

Sem tipografia gótica no corpo, textura ruidosa, baixo contraste, animações decorativas longas ou símbolos religiosos como identidade obrigatória. Molduras vegetais compactas substituem contornos simples; agrupamentos de configuração continuam em seções/listas. A inspiração é gráfica/editorial; o serviço deve ser profissional e legível.

## 13. Responsividade, acessibilidade e qualidade

- Mobile primeiro, sem overflow horizontal em 320/360/390/430 px; testar 768/1024/1440 px no checkout e shell. Desktop não estica formulário além de uma coluna confortável.
- Respeitar tema Telegram, alterações de viewport, teclado virtual, safe areas e barra inferior. Navegação e ação primária não podem sobrepor inputs ou usar duas barras de CTA concorrentes.
- Usar `BackButton` para retorno coerente entre etapas e detalhes, com confirmação apenas quando houver edição não salva. Registrar/remover listeners para não duplicar ações.
- Labels persistentes, campos semânticos, foco visível, mensagens ligadas por `aria-describedby`, status com live region e navegação por teclado/leitor de tela.
- Contraste alvo: 4,5:1 em texto normal, 3:1 em texto grande e componentes informativos; validar tokens, inclusive tema escuro. Áreas de toque alvo de pelo menos 44 × 44 px.
- Datas e valores formatados de maneira legível; nomes longos, currículos extensos e endereços de carteira quebram linha sem esconder conteúdo relevante.
- Todos os estados principais têm loading, vazio, erro, sucesso e indisponibilidade. Falhas nunca viram dados de demonstração ou defaults financeiros silenciosos.
- Assets decorativos otimizados, dimensões reservadas, fontes com carregamento previsível e respeito a `prefers-reduced-motion`.
- Meta de carregamento inicial: assets próprios comprimidos até 300 KB, excluindo SDK Telegram e conteúdo sob demanda; conteúdo útil em até 3 s em teste de 4G simulado. Confirmar medição antes de alegar cumprimento.
- UI/UX integralmente em inglês, UTF-8; documentação pode permanecer em português. Erros, textos do bot relacionados ao novo fluxo e estados financeiros seguem o mesmo glossário.

## 14. Arquitetura, autenticação e contratos propostos

```text
Telegram privado → Mini App (HTTPS) → autenticação Telegram → sessão privada
                                          ↓
                           APIs /mini-app/me/* → serviços existentes → PostgreSQL
                                          ↓
                           consultas financeiras → Solana RPC configurado

Telegram Reply → webhook existente → call/resposta → liquidação → MCP
```

Preferir a stack atual com módulo frontend dedicado, componentes e tokens compartilhados; o framework de UI é decisão de implementação justificada por complexidade/manutenção. Não impor React/Next.js ou novo serviço de deploy neste PRD.

### Autenticação e autorização

- Backend valida `Telegram.WebApp.initData` conforme algoritmo oficial, assinatura/hash, usuário e `auth_date`. Nunca autenticar por `initDataUnsafe`, username, `start_param` ou Telegram ID enviado livremente pelo cliente. [Telegram — validação do Mini App](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
- Proposta inicial: aceitar `auth_date` com até cinco minutos e tolerância de até 30 segundos no futuro; sessão própria de até 30 minutos. Implementação documenta armazenamento e mitigação de replay; renovação exige autenticação válida.
- Preferir cookie `HttpOnly`, `Secure`, escopo restrito e proteção CSRF/origin para mutações; homologar comportamento nos clientes Telegram. Se a sessão escolhida não funcionar em um cliente, tratar como bloqueio de compatibilidade, sem login por parâmetro inseguro.
- `initData`, token do bot, cookies e desafios não aparecem em URLs, analytics ou logs. Não reutilizar CORS aberto dos endpoints de carteira nas APIs privadas.
- Sessão autentica também quem ainda não tem `experts`; o rascunho é vinculado ao Telegram ID validado. APIs de conta ativada resolvem o `expert_id` no servidor.
- Todas as consultas usam ownership do especialista, inclusive call, resposta, payout, cursor, pedido de identidade e carteira. Identificadores alheios não revelam conteúdo nem metadados pessoais.
- HTTPS, limites de payload, rate limiting, SQL parametrizado, sanitização de URLs e renderização segura de texto. Não executar currículo/contato como HTML ou instrução.
- Políticas CSP distintas para Mini App e checkout; incluir somente SDK/fontes/origens necessários. Homologar Telegram Web sem abrir framing a qualquer origem.
- Bot deve estar habilitado para contato privado (`/start` ou permissão aplicável validada). Cadastro não prova que o bot consegue enviar perguntas; testar prontidão antes de disponibilizar conta nova.

### APIs propostas — não existentes hoje

| Método / rota | Responsabilidade |
|---|---|
| `POST /mini-app/auth/telegram` | Validar initData e criar sessão |
| `GET /mini-app/me` | Conta ou rascunho, prontidão e configurações efetivas |
| `PUT /mini-app/me/registration` | Salvar rascunho versionado, sem publicar especialista |
| `POST /mini-app/me/registration/complete` | Concluir/vincular cadastro de modo transacional e idempotente |
| `GET/PATCH /mini-app/me/profile` | Ler/editar perfil privado com controle de versão |
| `GET/PATCH /mini-app/me/preferences` | Preferências globais e intenção, usando serviços compartilhados |
| `GET /mini-app/me/earnings` | Total Earned finalizado; dados de carteira secundários com estado/freshness próprios; sem agregado de ganhos pendentes |
| `GET /mini-app/me/answers` | Histórico paginado sem consumo |
| `GET /mini-app/me/answers/:messageId` | Detalhe da resposta e pergunta vinculada |
| `POST /mini-app/me/wallet/challenge` | Emitir desafio de posse para a conta ou rascunho autenticado |
| `POST /mini-app/me/wallet/verify` | Validar assinatura; registrar carteira verificada no rascunho ou vinculá-la à conta sob invariantes existentes |
| `GET /mini-app/me/identity-window` | Janela, pedido pendente e termos disponíveis |
| `POST /mini-app/me/identity-window/payment-request` | Solicitar/reutilizar pedido; só habilitado no canal aprovado da seção 11 |

Erros estruturados distinguem validação, não autenticado, ownership, conflito, carteira necessária, janela inativa e serviço indisponível. Schema rejeita campos desconhecidos; cliente não pode fornecer token/preço/destino/prazo, status financeiro ou `expert_id` autorizador.

## 15. Dados, migração e limites de privacidade

Modelo lógico proposto; nomes finais e constraints serão confirmados na implementação:

- **`expert_registration_drafts`:** Telegram ID único, objetivo, tipo, payload privado limitado, etapa, versão e atualização. Excluir rascunho após 30 dias de inatividade é proposta a aprovar com a política de retenção.
- **`expert_profiles`:** relação 1:1 com `experts`, tipo, objetivo, país/cidade quando individual, telefone/e-mail privados, LinkedIn, dados da empresa/representante, atuação atual, forma/rede de recebimento e versão. O endereço de recebimento validado usa `experts.wallet_address`, sem duplicação divergente.
- **Experiência/formação:** itens estruturados ligados ao perfil, com ordem e limites; sem upload.
- **Área principal:** código/label e mapeamento explícito para `experts.specialty`; sem múltiplas áreas roteáveis nesta versão.
- **Intenção de divulgação:** separada do estado efetivo; nunca usada pela projeção pública como autorização.
- **`experts`:** mantém ID, Telegram ID, alias, nome compatível com projeção pública, especialidade, carteira, cobrança e campos atuais de janela. Para empresa, `name` corresponde ao nome da empresa; representante fica no perfil privado.
- **Eventos/consentimentos:** ampliar origem para Mini App e chave de operação idempotente, preservando eventos existentes append-only e idempotência por update Telegram. Registrar alterações sem copiar dados pessoais.

Ativação trava conta/rascunho, valida dados e insere/vincula perfil/defaults em uma transação. Para `Earn by answering`, exige forma de transferência, rede e endereço com prova de posse registrada para o mesmo Telegram ID/rascunho; vincula esse endereço ao especialista na mesma transação. Índices únicos impedem duplicação por Telegram ID. Conflitos entre cadastro, comandos e pagamento não podem produzir conta parcialmente pública.

Migração é aditiva: especialistas seedados continuam funcionando, sem defaults reaplicados e sem criar currículo, objetivo ou empresa por suposição. Ao entrar, mostrar perfil existente e solicitar complementação. Alias, Telegram ID, wallet, janelas, calls, mensagens e recibos permanecem vinculados ao mesmo ID. Revisar migração em banco de teste antes de qualquer aplicação a dados reais.

Definir retenção/acesso aos novos dados pessoais antes de lançamento público; currículo nunca passa ao contexto do agente neste recorte. Exclusão de conta e obrigações de retenção financeira exigem política específica; não oferecer um botão que alegue apagar registros imutáveis da cadeia.

## 16. Critérios de aceitação

### Cadastro e presets

- [ ] Primeira tela oferece as duas estratégias antes de pedir dados; nenhum objetivo é selecionado silenciosamente.
- [ ] `Earn by answering` exige forma de transferência (padrão Web3), endereço Solana válido e prova de posse para concluir cadastro individual/empresarial; dados incompletos permitem somente rascunho, com motivo explícito.
- [ ] `Find clients` conclui com cobrança desligada e identidade oculta até pagamento confirmado, sem divulgar contato privado automaticamente.
- [ ] Formulários individual e empresa incluem todos os campos da seção 6, obrigatoriedade correta e validação servidor/cliente.
- [ ] Currículo estruturado, mapeamento de área e declaração empresarial não são apresentados como verificação.
- [ ] Rascunho retoma no próximo acesso, preserva progresso e informa falha de salvamento.
- [ ] Repetir submissão não duplica conta; novo rascunho não é roteável; completar conta existente não altera suas preferências.

### Conta, dinheiro e histórico

- [ ] Painel distingue preferências, estado efetivo, prontidão, identidade pendente e janela ativa/expirada.
- [ ] Earned aparece em destaque na Home e soma somente pagamentos finalizados; sem aba Balance ou total de ganhos pendentes; erro RPC em Wallet details não mostra zero fictício nem altera Earned.
- [ ] Valores/tokens/redes são exatos; resposta gratuita não possui recibo; pedido de identidade não é ganho.
- [ ] Carteira nova não muda beneficiários anteriores e não apaga ganhos históricos.
- [ ] Histórico inclui respostas já entregues e pergunta específica; abrir histórico não altera `delivered_to_agent`, release ou pagamento.
- [ ] Sobrescrita da call é distinta da preferência global; mudança de cobrança não reescreve rodada cotada.
- [ ] Bot e Mini App permanecem sincronizados; conflito concorrente é explícito.

### Segurança e pagamento

- [ ] initData inválido/antigo, sessão expirada, replay e recurso de outra conta são recusados.
- [ ] Nome/contato/empresa/representante/currículo não vazam por MCP, espelho textual, HTTP público, logs ou erros.
- [ ] Vínculo de carteira exige prova de posse; rotação respeita compromissos/pedidos pendentes.
- [ ] Escolha de objetivo nunca abre janela; expiração continua ocultando em leitura mesmo com worker parado.
- [ ] Compra preserva idempotência, termos de servidor, confirmação finalizada e bloqueio de repetição quando há resultado incerto.
- [ ] A cobrança abre navegador/aplicação externa por ação explícita; retorno ao Telegram reconsulta o mesmo pedido e não concede janela apenas por redirecionamento.
- [ ] Compra pública de janela permanece indisponível no cliente, backend e entrada do bot desse canal; habilitação futura exige novo contrato aprovado conforme seção 11. Testes Solana externos continuam em Devnet.

### Frontend e regressão

- [ ] Todas as telas e checkout aplicam o mesmo sistema visual inspirado nas referências, com assets originais/licenciados.
- [ ] UI/UX em inglês UTF-8, sem erro de ortografia, placeholder no lugar de label ou dado de demonstração mascarando falha.
- [ ] Evidências em larguras previstas, temas claro/escuro, teclado virtual e clientes Telegram homologados, com fluxo completo gravado.
- [ ] Contraste, foco, leitores de tela, estados de erro e overflow revisados conforme skill local.
- [ ] Checkout continua acessível por URL existente; conexão/consentimento/assinatura/status/recibo são verificados após redesign.
- [ ] Regressão de MCP, Reply, preferências, expiração, cobrança paga/grátis e retenção/liquidação permanece aprovada.

## 17. Milestones e validação

Os itens são marcados somente após confirmação explícita do usuário. Em 2026-10-06 o usuário autorizou concluir, marcar e publicar M1. Concluir trabalho técnico gera entrada no `WORKLOG.md`, com documentos lidos, alterações, evidências, limitações e revisão de inconsistências.

### M1 — Contrato de produto e identidade visual

**Escopo em 2026-10-24:** o aceite original de design/protótipo é preservado como entrega histórica; o produto foi descontinuado por instrução do usuário. Não implica rollout ou implementação. Motivo/evidência/impacto: WORKLOG, “Correct interaction scope and discontinue Telegram Mini App”.

Artefatos concluídos e aprovados em [docs/mini-app-m1](../mini-app-m1/README.md): contrato de distribuição confirmado, catálogo v1, tokens/tipografia/assets e protótipo navegável das 14 telas, revisado conforme feedback: sem Balance/ganhos pendentes, Earned destacado, bordas estilizadas e desbotamento não uniforme. A skill askhuman-design preserva a consistência visual. Os quatro itens foram marcados conforme autorização do usuário de 2026-10-06, após verificação. Evidências e limites estão no documento; produzir protótipos não equivale a implementar M2–M5.

- [x] Confirmar este PRD, dados/obrigatoriedade e distinção entre intenção e identidade efetiva.
- [x] Resolver estratégia de compra/distribuição da janela no Telegram; documentar qualquer novo contrato.
- [x] Validar protótipos das duas estratégias, cadastro, Home com Earned, histórico, configurações e checkout.
- [x] Aprovar catálogo inicial de áreas, tokens, tipografia e origem dos assets.

### M2 — Autenticação, perfil e autocadastro

**Retirado em 2026-10-24:** planejado para implementação; atual não implementado e fora do roadmap por descontinuação. Checkboxes preservados como histórico, sem aceite. Evidência/impacto: mesma entrada do WORKLOG; não é pendência ativa.

- [ ] Implementar autenticação/session/ownership, migrações aditivas e rascunhos.
- [ ] Implementar formulários individual/empresa, currículo, revisão, consentimentos e ativação idempotente.
- [ ] Implementar recebimento obrigatório para `Earn by answering`, com forma Web3 padrão, endereço e validação de posse, incluindo retomada de rascunho.
- [ ] Validar conta nova paga/gratuita, conta existente, duplo envio e cadastro interrompido.

### M3 — Painel, Earned e histórico

**Retirado em 2026-10-24:** planejado para implementação; atual não implementado e fora do roadmap por descontinuação. Checkboxes preservados como histórico, sem aceite. Evidência/impacto: mesma entrada do WORKLOG; não é pendência ativa.

- [ ] Implementar navegação Home/History/Settings, resumo/prontidão e Earned; dados RPC apenas como detalhe de carteira nas configurações.
- [ ] Implementar histórico/detalhe não destrutivo e filtros/paginação.
- [ ] Validar pagamentos pendentes/falhos/pagos, respostas gratuitas, RPC indisponível e carteira histórica.

### M4 — Configurações e janela

**Retirado em 2026-10-24:** planejado para implementação; atual não implementado e fora do roadmap por descontinuação. Checkboxes preservados como histórico, sem aceite. Evidência/impacto: mesma entrada do WORKLOG; checkout e preferências existentes mantêm seus contratos próprios.

- [ ] Implementar perfil/preferências globais, prova de carteira, conflitos e auditoria.
- [ ] Integrar janela existente e, no canal aprovado, pedido, confirmação, retorno e expiração.
- [ ] Integrar checkout externo, abertura de carteira/navegador, retomada do mesmo pedido e retorno autenticado ao Mini App.
- [ ] Verificar sincronização bot/painel, sobrescritas visíveis e rodadas cotadas preservadas.

### M5 — Redesign do checkout e homologação

**Retirado em 2026-10-24:** planejado para implementação; atual não implementado e fora do roadmap por descontinuação. Checkboxes preservados como histórico, sem aceite. Evidência/impacto: mesma entrada do WORKLOG; não há autorização de redesign ou publicação.

- [ ] Readequar frontend existente com tokens/componentes compartilhados, sem regressão financeira.
- [ ] Homologar Android/iOS/Desktop/Web Telegram e carteira nos canais aprovados.
- [ ] Executar testes relevantes e revisão visual/acessível; registrar screenshots e evidência de fluxos reais.
- [ ] Atualizar documentação operacional e worklog; solicitar confirmação antes de marcar entregas.

Testes de implementação devem cobrir comportamentos relevantes: assinatura Telegram, ownership, corrida/retry de cadastro, não divulgação de dados, carteira, snapshots de cobrança, histórico não consumível, totais sem duplicação, expiração e regressão do checkout. A especificação inicial foi validada por revisão cruzada com código/PRDs e consistência textual. O M1 acrescenta QA do protótipo local em Playwright, contraste e capturas, sem iniciar o runtime do produto ou movimentar fundos; isso não substitui os testes de M2–M5.

## 18. Métricas e decisões pendentes

Medir início/conclusão/abandono por etapa, tempo de cadastro, distribuição de objetivos e tipos, falhas de validação, prontidão de carteira, uso de histórico e falhas de leitura financeira. Registrar eventos sem nome, telefone, e-mail, currículo, initData ou conteúdo de respostas. Metas de conversão dependem da primeira amostra; não inventar baseline.

Decisões que precisam de confirmação antes da parte correspondente da implementação:

1. Compra pública adiada por decisão confirmada no M1; Solana externo restrito a testes Devnet. Distribuição comercial futura exige novo contrato aprovado compatível com as regras Telegram.
2. Obrigatoriedade do LinkedIn empresarial conforme solicitado; não torná-lo opcional por suposição.
3. Curadoria futura de novas áreas e tratamento operacional de sugestões sem rota disponível; catálogo inicial aprovado em M1.
4. Detalhes de implementação do perfil empresarial; contrato de empresa como nome público e representante privado aprovado em M1.
5. Retenção dos novos dados e política de rascunhos; homologação da sessão e prova de carteira nos clientes alvo.

As imagens enviadas pelo usuário são a fonte da direção artística. Referências técnicas: [Telegram Mini Apps](https://core.telegram.org/bots/webapps), [validação de initData](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) e [pagamentos digitais com Stars](https://core.telegram.org/bots/payments-stars), consultadas em 2026-10-05.
