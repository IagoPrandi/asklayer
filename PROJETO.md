# Rede de Conhecimento Humano para Agentes de IA

> **Em uma frase:** uma infraestrutura pela qual agentes de IA consultam especialistas verificados, financiam cada chamada com um fundo fixo compartilhado e recebem respostas atribuídas somente depois da validação, da divisão do fundo e da liquidação verificável na Solana.

## 1. Contexto e problema

Agentes de IA pesquisam na internet e em documentos, mas parte do conhecimento necessário para decisões empresariais e técnicas existe apenas na experiência de profissionais. Mesmo quando uma resposta está documentada, ela pode estar desatualizada ou não mostrar quem a produziu.

Hoje, consultar essas pessoas exige processos manuais. O especialista, por sua vez, tem poucas formas de vender uma resposta pontual, atualizar uma contribuição anterior e acompanhar como seu conhecimento foi usado. Enviar uma resposta a um modelo externo também cria um risco real de cópia ou retenção que nenhuma blockchain elimina.

## 2. Solução

A plataforma oferece uma **interface de conhecimento humano para agentes de IA**. Um agente externo — de uma empresa, de um desenvolvedor ou de um produto de IA — envia uma dúvida especializada. A plataforma procura primeiro respostas já licenciadas e ainda válidas. Se elas não bastarem, abre uma **Expert Call** para profissionais qualificados. Depois da liquidação, o **Knowledge Agent** recebe as respostas liberadas e devolve informações estruturadas, com fontes, datas e condições de uso.

Antes de chegar ao agente externo, cada resposta do especialista passa por um **Answer Validation Gate** interno. Esse gate decide apenas se a mensagem responde à pergunta correspondente e atende às regras mínimas de integridade. Ele não certifica que a resposta é verdadeira, tecnicamente correta ou a melhor resposta possível. Somente respostas classificadas como válidas participam da divisão do fundo da chamada; elas permanecem privadas até a liquidação e só então podem ser entregues ao agente externo.

Uma avaliação de qualidade separada pode medir aderência, completude, especificidade, fundamentação, evidências e reconhecimento de incerteza. Ela não substitui a validade e não pode tratar concordância com o modelo, com o comprador ou com a maioria como prova de qualidade. Durante a fase inicial, essa avaliação e a reputação operam apenas em modo de observação: o fundo é dividido igualmente entre as respostas válidas até que existam dados, auditoria e contestação suficientes para introduzir pesos financeiros.

Cada resposta válida pode virar um **Knowledge Object**: um registro privado, atribuído ao especialista, com versão, data de validação e licença. Uma consulta futura só pode acessá-lo depois de uma nova autorização e do pagamento previsto na licença, sem depender de uma decisão posterior sobre se o agente utilizou ou não o conteúdo.

### Controle do especialista sobre o conteúdo

O especialista deve poder definir, para cada Knowledge Object, quem pode consultá-lo, para qual finalidade, por quanto tempo, por qual preço e se ele pode ser reutilizado. Essas permissões devem ser aprovadas por uma ação autenticada do especialista e verificadas antes de cada acesso. Ele também pode atualizar o objeto ou revogar **acessos futuros**; revogação não apaga cópias já entregues.

O conteúdo original fica cifrado fora da Solana. Para que a plataforma não tenha acesso permanente ao texto, uma arquitetura mais forte cifra cada objeto antes do envio e mantém sua chave sob controle do especialista. Consultas autorizadas recebem acesso limitado por meio de um serviço de chaves ou ambiente de execução confidencial. Essa última etapa requer implementação e auditoria próprias; criptografia em armazenamento comum, quando a plataforma mantém as chaves, protege contra vazamento do banco de dados, mas não impede a própria plataforma de ler o conteúdo.

A Solana registra a assinatura ligada à versão, o compromisso criptográfico do conteúdo e comprovantes de licença, acesso e pagamento. Esses registros permitem auditar usos realizados pelo sistema, mas não comprovam sozinhos a titularidade jurídica nem impedem que alguém copie uma informação depois de recebê-la.

### Identidade e cobrança sob controle do especialista

O especialista decide duas coisas que não pertencem à plataforma: **quem ele é para o agente** e **se cobra pela resposta**. As duas escolhas são feitas por uma ação autenticada dele e podem ser definidas de forma **global** (padrão do especialista) ou **sobrescritas para a chamada atual** (Expert Call).

- **Identidade oculta por padrão, e liberada por uma janela paga.** Nome e contato do especialista não são exportados pelo MCP nem pela API. Sem autorização, o agente vê somente um **alias estável e anônimo**, legível e sem relação com o nome real (por exemplo, `Silver Heron`), mais a especialidade. O alias permite escolher outro especialista para uma perspectiva independente e acompanhar follow-ups sem identificar ninguém. A divulgação tem três níveis: `hidden`, `name` e `name_and_contact`. O contato é um campo opcional informado pelo próprio especialista; o identificador interno do canal de comunicação nunca é exposto.
- **Janela de identidade.** Para controlar a divulgação, o especialista paga um valor fixo por um período fixo. Valor, token e destino são definidos automaticamente pela plataforma, e o especialista apenas assina, na própria carteira, uma transação atômica montada por ela e depois verificada na cadeia; se a transação não for bem-sucedida, nenhum valor se move e nenhuma janela é aberta. Ao pagar, fica **não anônimo na hora** e pode alterar livremente o que o agente vê, inclusive voltando a ocultar, globalmente ou por chamada. Pagar com a janela ativa soma outro período. Ao fim do período, ele volta a ser anônimo e as escolhas são apagadas: cada nova janela começa com uma decisão explícita, e nada é revelado sem ele agir de novo.
- **Cobrança opcional.** O especialista escolhe responder com pagamento ou sem pagamento. Quando cobra, vale o fundo fixo e o fluxo completo descritos adiante (cofre, retenção até a liquidação, divisão e reembolso). Quando não cobra, a rodada não possui cofre, taxa, recibo nem retenção por liquidação: a resposta fica disponível quando chega. Essa escolha abre mão, por vontade do especialista, da garantia de pagamento antes da entrega. Quando existir Answer Validation Gate, a retenção por validade continua aplicável a respostas gratuitas, pois ela não depende de pagamento.
- **Momento em que cada escolha vale.** A identidade é verificada a cada leitura, inclusive o fim da janela: revogar a divulgação ou deixar o período acabar vale para as leituras seguintes, mas não recolhe o que o agente já recebeu. A cobrança de resposta é configurada sem custo e é fixada na cotação de cada rodada e não muda depois dela; uma sobrescrita da chamada afeta as rodadas seguintes, pois a primeira rodada é cotada antes de o especialista conhecer a chamada.
- **Limites declarados.** Ocultar o nome não torna a carteira anônima: nas rodadas pagas e no pagamento da janela ela é pública na Solana. Um alias estável também permite que um comprador que conheceu a identidade durante uma janela reconheça o mesmo especialista depois, mesmo anônimo. A plataforma deve dizer isso ao especialista antes do pagamento.

Cada pagamento, mudança de preferência e expiração é registrado em uma trilha de consentimento, sem copiar o contato. O primeiro recorte implementável (janela de identidade de valor e prazo fixos, e cobrar ou não de resposta ao preço fixo da plataforma) está em `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`. Preço de resposta definido pelo especialista e valor ou duração da janela escolhidos por ele continuam sendo evoluções condicionadas a dados de chamadas comparáveis.

O caso inicial é **pesquisa de mercado e operações B2B**, onde detalhes práticos e recentes costumam faltar em fontes públicas. A infraestrutura pode atender outros domínios depois de validar esse fluxo.

## 3. Como funciona uma consulta

1. O usuário ou agente informa a pergunta e, quando o especialista escolhido cobra, autoriza um orçamento composto pelo fundo fixo dos especialistas e pela taxa máxima da plataforma, depositado em um cofre on-chain da chamada. Quando o especialista não cobra, não há orçamento nem cofre.
2. A plataforma busca Knowledge Objects licenciados e ainda válidos. O acesso a um objeto existente exige autorização e pagamento antes da liberação do conteúdo. Se os objetos não bastarem, a plataforma abre uma Expert Call.
3. A chamada publica o fundo total, os critérios de elegibilidade, a janela de participação, o prazo de resposta e a versão da política de distribuição. O valor não é inventado pela LLM.
4. O Expert Router convida profissionais com identidade, carreira, experiência e especialidade verificadas. Não existe encerramento por quantidade de respostas: todo especialista elegível que ingressar dentro da janela de participação pode responder até o prazo anunciado.
5. Encerrada a entrada, os participantes veem a quantidade de especialistas inscritos e uma estimativa conservadora da parcela individual. Nenhum participante novo pode entrar e diluir o fundo depois que o trabalho começou.
6. Cada resposta permanece privada, com status `pending_validation`, e não é enviada ao Knowledge Agent responsável pela síntese nem ao agente externo.
7. O Answer Validation Gate verifica se a mensagem responde à pergunta e atende às regras mínimas de integridade. Respostas `valid` participam da divisão; respostas `invalid` não são pagas nem entregues; resultados inconclusivos permanecem em `needs_review`.
8. No início do produto, o fundo é dividido igualmente entre todas as respostas válidas. Em uma evolução posterior, uma parcela continua igualitária e a outra pode ser ponderada por qualidade, reputação e tempo, segundo uma política publicada e previamente calibrada.
9. O Reward Allocation Engine produz uma prévia e um manifesto único com os dados finalizados. O programa de pagamentos aplica a política financeira registrada, recalcula as parcelas e verifica orçamento, beneficiários, soma, prazo e ausência de duplicidade antes de transferir os USDC.
10. Somente depois da finalidade da liquidação as respostas pagas são liberadas em lote ao Knowledge Agent e ao agente externo, sempre com autoria, versão, data e vínculo com a pergunta respondida. A autoria é apresentada conforme a divulgação autorizada pelo especialista: por padrão, apenas o alias. Respostas de especialistas que optaram por não cobrar não têm liquidação e são liberadas quando chegam.
11. Ao encerrar a sessão, cada especialista recebe o resultado da validação, as notas que possam afetar sua reputação, sua parcela do fundo, o estado da liquidação e a referência da transação.

Uma chamada possui um **fundo fixo**, uma **janela de participação** e um **prazo de resposta**. Ela não fecha porque uma resposta chegou ou porque uma quantidade arbitrária de especialistas foi atingida. Se não houver resposta válida, o fundo não é transferido. Se houver ao menos uma, o fundo dos especialistas é integralmente dividido segundo a política anunciada.

Cada follow-up que exija novo trabalho humano abre uma nova rodada, com fundo, participantes elegíveis, prazo e política explicitamente autorizados. O pagamento da pergunta inicial não cria uma obrigação indefinida de acompanhamento. Uma futura modalidade de sessão pode agrupar rodadas, desde que duração, quantidade máxima de follow-ups e fundo total sejam definidos antes do início.

### Validade da resposta e fechamento da sessão

Para esta proposta, **válida** significa somente que a mensagem responde de forma identificável à pergunta enviada. A classificação não deve ser apresentada como verificação de verdade, acurácia, segurança, completude ou concordância com o agente. Uma resposta pode ser válida e estar errada; também não pode ser rejeitada apenas por contrariar a hipótese do comprador ou do modelo.

O resultado da validação deve ser explícito e revisável:

- `pending_validation`: recebida, mas ainda indisponível ao agente externo e fora do cálculo financeiro;
- `valid`: responde à pergunta e participa da divisão, mas permanece privada até a liquidação;
- `invalid`: não responde à pergunta; não é entregue nem remunerada;
- `needs_review`: decisão automática inconclusiva; permanece retida até revisão, sem pagamento ou entrega e sem ser convertida silenciosamente em `valid`.

Cada decisão registra a pergunta avaliada, a versão da resposta, o critério aplicado, o motivo, o avaliador e a data. O conteúdo pode ser avaliado por automação, revisão humana ou combinação de ambas, mas o mesmo contrato de saída deve ser preservado. A política precisa incluir contestação e impedir que a mesma resposta participe duas vezes do cálculo ou gere pagamento duplicado.

Uma **sessão completa** é uma Expert Call com janelas encerradas, sem pergunta pendente, resposta aguardando validação ou revisão, cálculo inconclusivo ou liquidação pendente. O feedback financeiro final deve distinguir valores `calculated`, `processing`, `paid`, `failed` e `not_eligible`; ganho ainda não liquidado não pode ser exibido como pago.

### Qualidade, reputação e tempo

A validade é um requisito binário de entrada na divisão. A qualidade é uma medida separada e graduada. Quando a ponderação estiver habilitada, a avaliação de qualidade deve ocorrer sem revelar ao avaliador a identidade, a reputação ou o valor potencial do autor e deve considerar, no mínimo, aderência, completude, especificidade, justificativa, evidências, clareza e reconhecimento de incertezas.

A reputação é específica por especialidade e evolui a partir do histórico de respostas, correções, contestações confirmadas e abandono de chamadas aceitas. Novos especialistas começam com um valor neutro. O cálculo precisa considerar o tamanho da amostra, reduzir gradualmente o peso de avaliações antigas, limitar multiplicadores e permitir contestação. Divergência do modelo, do comprador ou da maioria não constitui sinal negativo por si só.

Não existe bônus discreto para a primeira resposta. O tempo pode futuramente compor uma fração pequena e contínua do peso, medida desde a entrega da notificação até a resposta válida, com piso anunciado. Assim, poucos segundos não produzem uma diferença abrupta e velocidade não pode compensar baixa qualidade.

O especialista responde apenas pelo texto original, imutável e versionado que enviou. Sínteses, paráfrases e interpretações geradas posteriormente pelo Knowledge Agent devem ser identificadas separadamente e não podem alterar a reputação do autor como se fossem suas palavras.

### Preço e pagamento

Na fase inicial, o fundo da chamada é um valor fixo escolhido manualmente para um formato de consulta delimitado. Ele é uma hipótese comercial, não uma estimativa algorítmica de preço de mercado. Experimentos podem variar o fundo entre chamadas comparáveis, mas o valor de cada chamada permanece fixo e transparente desde a abertura.

Se `B` é o fundo e `n` é a quantidade de respostas válidas, a regra inicial é:

```text
pagamento_i = B / n
```

Diferenças indivisíveis na menor unidade do ativo seguem um método determinístico de maiores restos, publicado na política, para que a soma seja exatamente `B`.

Depois de acumular dados e validar o avaliador, uma fração `α` do fundo pode continuar igualitária e o restante ser ponderado:

```text
pagamento_i = α × B / n + (1 - α) × B × peso_i / soma_dos_pesos
```

Um exemplo a testar, e não uma configuração aprovada, é `α = 0,5` e `peso_i = 0,6 × qualidade + 0,3 × reputação + 0,1 × tempo`. Os coeficientes, limites e normalizações devem ser versionados. Antes de afetarem dinheiro, qualidade, reputação e tempo operam em modo de observação e são comparados com revisões e contestações reais. Precificação dinâmica do fundo por tema, urgência ou escassez só pode ser introduzida depois que chamadas comparáveis produzirem dados suficientes.

Na política ponderada, `α` deve preservar uma parcela igualitária positiva, cada peso deve possuir piso e teto e a soma precisa ser estritamente positiva. Dados ausentes, versão divergente ou resultado fora desses limites bloqueiam o cálculo para revisão; não existe substituição silenciosa por outra fórmula. Antes da liquidação, cada especialista recebe sua avaliação e parcela preliminares e dispõe de uma janela curta de contestação. Pagamentos e atualizações permanentes de reputação só usam decisões finalizadas.

**Arquitetura de pagamento proposta:** ao abrir uma consulta, o comprador assina a autorização e **deposita o orçamento (fundo + taxa máxima) em um cofre on-chain da chamada**, uma conta controlada pelo programa de pagamentos na Solana. A plataforma não custodia os USDC: nem ela, nem o executor, nem o agente movem o cofre fora das regras do programa, e o saldo não utilizado retorna ao comprador no encerramento. O depósito é intencional: garante aos especialistas que o fundo existe enquanto trabalham e que o comprador não pode esvaziar a carteira ou revogar a autorização depois que a chamada começou.

A alternativa de apenas [delegar tokens](https://solana.com/docs/payments/advanced-payments/spend-permissions) ao programa limita o montante e é revogável, mas **não reserva os fundos**: o comprador pode movê-los ou revogar a delegação antes da liquidação, e cada conta de tokens aceita um único delegate, pois uma nova aprovação substitui a anterior. Por isso a delegação, isoladamente, não é suficiente para pagar especialistas por trabalho já realizado. O custo do cofre é a imobilização do valor durante a chamada, aceitável porque o fundo é fixo e as janelas são curtas. Para o MVP, cada comprador mantém uma consulta ativa por vez; um orçamento reutilizável entre consultas é uma evolução descrita adiante.

O fluxo de liquidação é:

1. **Autorização e depósito:** o comprador vê o fundo, a taxa máxima, as janelas e a versão da política, assina a consulta e deposita o total de USDC no cofre da chamada. A chamada só é aberta aos especialistas depois que o depósito é confirmado.
2. **Fechamento:** depois dos prazos, todas as decisões de validade e revisão são finalizadas. Se não houver resposta válida, nenhum valor do fundo é transferido.
3. **Cálculo:** o Reward Allocation Engine gera a prévia a partir da política versionada e produz um manifesto com consulta, respostas, versões, especialistas, pesos finalizados, valores esperados e total.
4. **Verificação:** o programa de pagamentos aplica a versão registrada da fórmula aos dados finalizados e rejeita qualquer manifesto cujos valores não coincidam com o recálculo, cuja soma não corresponda ao fundo devido ou que contenha beneficiário não autorizado, resposta duplicada, política divergente ou chamada ainda aberta.
5. **Liquidação:** um executor isolado do contexto da LLM assina e envia a transação. Para o pequeno grupo da primeira evolução de pagamentos, a liquidação deve ser atômica; se isso não couber em uma transação futura, a chamada permanece bloqueada até que um protocolo de lote registre todas as parcelas como finalizadas.
6. **Entrega:** somente após a finalidade da liquidação o cofre libera as respostas ao Knowledge Agent e ao agente externo. Falha, expiração ou inconsistência financeira mantém o conteúdo fechado, sem fallback permissivo.
7. **Encerramento:** a taxa autorizada vai para a carteira da plataforma, o programa devolve ao comprador o saldo restante do cofre (todo o orçamento, se não houve resposta válida) e o comprador recebe o comprovante. A carteira operacional pode pagar a taxa de rede em SOL, já considerada na taxa da plataforma.

Exemplo: uma chamada autoriza um fundo de **60 USDC** e uma taxa de **5 USDC**. Com três respostas válidas na divisão igualitária, cada especialista recebe **20 USDC** e o custo total é **65 USDC**. Com zero respostas válidas, o fundo não é transferido. Não existe bônus de primeira resposta nem bônus de utilização.

A taxa da plataforma só é cobrada quando existe ao menos uma resposta válida e a liquidação é concluída; custos inevitáveis de rede devem estar incluídos na regra de taxa divulgada. O programa consegue aplicar a fórmula e impor limites, destinatários, soma, prazo e ausência de repetição, mas depende de decisões assinadas da plataforma para saber quais respostas são válidas e quais notas de qualidade e reputação foram finalizadas. Ele não prova que esses julgamentos estão corretos. Por isso, o manifesto, a política, os motivos e o processo de contestação precisam ser revisáveis. O executor envia as transações, mas não possui livremente os USDC do comprador, não pode transferi-los fora das regras do programa e não determina o fundo ou os pesos.

Uma reutilização futura de Knowledge Object é uma nova operação de acesso: possui autorização e preço próprios, é paga antes da liberação e não depende de observar se o modelo usou o conteúdo depois de recebê-lo.

## 4. Emprego da Solana

| Função | Uso proposto | Limite importante |
| --- | --- | --- |
| **Liquidação** | Distribuição do fundo fixo da chamada e pagamentos de acessos futuros a Knowledge Objects em USDC, com transações verificáveis. O programa recalcula as parcelas pela política registrada. | Validade e notas continuam sendo decisões off-chain assinadas; o programa garante a aplicação da fórmula, não a correção semântica dessas entradas. |
| **Autoria e versões** | Compromisso criptográfico do conteúdo, identificador da versão e assinatura da carteira do especialista, registrados ou ancorados na rede. | Isso comprova vínculo com uma carteira e integridade do registro, não a veracidade da resposta nem a identidade civil por si só. |
| **Credenciais** | Referências a atestados emitidos por verificadores de identidade ou qualificação, vinculados à carteira do profissional. | A qualidade da credencial depende de quem a emitiu e de como verificou o profissional. |
| **Licença e acesso** | Comprovante da versão da licença aceita, da consulta que acessou o objeto e do pagamento realizado antes da liberação. | O registro audita o acesso mediado pela plataforma; não revela uso posterior nem impede cópia após a entrega do conteúdo. |
| **Proveniência** | Vínculo verificável entre afirmação, Knowledge Object, especialista e transação de pagamento. | A atribuição precisa ser revisável quando houver contestação. |

### Pagamento por agentes: x402, cofre e orçamento

O [x402](https://github.com/x402-foundation/x402) é um protocolo HTTP em que o servidor responde `402 Payment Required` com o preço, o agente autoriza o pagamento e repete a requisição. Ele é uma **interface de pagamento entre o agente e a API**, não uma camada financeira alternativa: a liquidação continua sendo USDC na Solana e as regras de distribuição continuam no programa de pagamentos. A divisão de responsabilidades é:

| Componente | Responsabilidade |
| --- | --- |
| **Solana + USDC** | Dinheiro e liquidação. |
| **Cofre da chamada / orçamento** | Fundos reservados e limite de gasto, sob regras do programa. |
| **x402** | Negociação e autorização do pagamento entre o agente e a Knowledge API. |
| **Programa de pagamentos** | Regras da Expert Call e distribuição entre especialistas e plataforma. |
| **MCP** | Ferramentas e conhecimento que o agente consegue acessar. |

- **Knowledge Object (esquema `exact`):** é o encaixe natural. O acesso responde `402` com o preço da licença; o agente paga, a plataforma confirma a liquidação e só então o Knowledge Vault libera o objeto. O esquema `exact` da Solana liquida para um único `payTo` e exige exatamente uma transferência que corresponda ao requisito. A divisão entre especialista e taxa da plataforma exige lógica própria. Apontar `payTo` para um cofre não equivale a executar `open_call` nem garante compatibilidade com o escrow existente; qualquer combinação exige desenho e verificação específicos antes de ser prometida.
- **Expert Call (fora do x402 no início):** o valor final depende de quantas respostas serão válidas, e a divisão entre vários especialistas é lógica do programa próprio. O esquema `upto` da Solana autoriza um teto, escrowa o valor em um canal de pagamento e liquida o montante usado, mas distribui 100% para um único `payTo`. Ele não substitui o programa de pagamentos. Pode ser avaliado depois como forma de o agente autorizar o teto de uma chamada, com o `payTo` apontando para o cofre do programa. O programa de canais ainda é recente e não há auditoria confirmada, o que reforça manter o fluxo principal no programa próprio durante o hackathon.
- **Orçamento reutilizável do agente (evolução):** para que um agente autônomo faça várias consultas sem uma assinatura humana por consulta, o comprador define uma vez um limite, uma validade e um teto por chamada, e financia uma conta de orçamento controlada pelo programa. Cada Expert Call reserva atomicamente seu fundo desse orçamento, e o saldo não utilizado continua sendo do comprador. O agente decide quando gastar dentro do limite, e o humano decide o limite. A delegação de tokens por si só não oferece validade, teto por chamada nem múltiplos delegates na mesma conta, por isso essa evolução exige um orçamento no programa ou uma carteira com política de gasto, e não deve ser antecipada no MVP.
- **Saldo custodial na plataforma:** descartado. Manter créditos em uma carteira da plataforma criaria responsabilidade sobre fundos, reconciliação, risco de segurança e possíveis obrigações regulatórias, além de enfraquecer a verificabilidade que motiva o uso da Solana.

**Respostas completas, documentos, dados pessoais e embeddings ficam fora da blockchain**, em armazenamento privado com controle de acesso. Metadados publicados na Solana devem ser mínimos, pois transações da rede são públicas. Quando até um hash ou identificador puder revelar informação sensível, a aplicação deve registrar apenas um compromisso criptográfico adequado e manter a correspondência em ambiente privado.

### Benefício do x402 em relação à implementação atual

**Avaliação registrada em 2026-10-12:** o principal benefício potencial é reduzir o trabalho de integração de agentes e produtos externos que já suportem x402. O protocolo padroniza a apresentação dos termos e o envio da autorização de pagamento. Hoje, o comprador precisa integrar o fluxo específico do AskHuman pelo MCP local e assinar o depósito no programa próprio. O ganho depende de haver consumidores compatíveis; adotar o protocolo, por si só, não cria demanda.

| Aspecto | Implementação atual | Benefício ou limite do x402 |
| --- | --- | --- |
| Integração de compradores | Fluxo específico de cotação, depósito e acompanhamento pelo AskHuman | Negociação de pagamento padronizada para clientes compatíveis; o ciclo da consulta continua específico |
| Consulta humana assíncrona | Escrow reserva fundos, aplica prazos e permite reembolso | Uma transferência padrão não substitui essas regras |
| Repasse ao especialista | Programa liquida fundo e taxa antes da liberação da resposta | Distribuição e condição de liberação continuam exigindo lógica própria |
| Conteúdo pronto | Knowledge Objects são evolução prevista | Preço fixo e entrega após pagamento combinam com `exact` |
| Janela de identidade | Especialista usa Solana Pay ou checkout com Phantom | Ganho limitado para a experiência atual; manter o fluxo existente |
| Custo, velocidade e segurança | Dependem do programa, da rede e da operação | Nenhuma melhoria automática; medir a integração antes de afirmar ganhos |

**Limite técnico:** o depósito atual usa `open_call`, que registra beneficiário, valores e prazo, além de transferir tokens. O `exact` padrão possui um formato de transferência definido; trocar apenas o destinatário não reproduz essa instrução. O esquema `upto` oferece autorização de um teto e liquidação por uso, mas não implementa automaticamente os prazos de resposta humana, a política de reembolso ou a distribuição do AskHuman. Compatibilidade precisa ser confirmada no cliente, servidor e facilitador. Limites de gasto e consentimento do comprador continuam obrigatórios.

**Recomendação de arquitetura:** preservar o escrow atual para consultas e o checkout atual para identidade. Avaliar x402 primeiro no acesso a Knowledge Objects já disponíveis, quando esse produto for implementado. Priorizar a integração quando parceiros ou agentes externos demandarem o padrão. Antes de ampliar para consultas, verificar em ambiente de teste criação do escrow, finalização antes da entrega, reembolsos, divisão dos valores e idempotência das tentativas. Esta recomendação não introduz x402 no runtime nem altera o escopo dos MVPs.

Referências técnicas: [documentação oficial de x402 na Solana](https://solana.com/docs/payments/agentic-payments/x402), [esquema `exact` em SVM](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_svm.md) e [esquema `upto` em SVM](https://github.com/x402-foundation/x402/blob/main/specs/schemes/upto/scheme_upto_svm.md), consultados em 2026-10-12. Escopo implementado: [PRD de pagamentos](docs/PRDs/PRD-MVP-Pagamentos-Solana.md) e [PRD de privacidade e cobrança](docs/PRDs/PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md).

## 5. Tecnologia e arquitetura

```text
Usuário / agente externo
         │ pergunta + fundo e taxa autorizados
         ▼
API de conhecimento
         ├── Knowledge Object existente
         │        → política de acesso → 402 (x402) → Payment/Policy → Solana
         │        → finalidade → Knowledge Vault libera o objeto ─────┐
         │                                                            │
         └── Expert Router → Expert Call → respostas privadas         │
                                      → Answer Validation Gate         │
                                      → Quality + Reputation           │
                                      → Reward Allocation              │
                                      → Payment/Policy → Solana        │
                                      → finalidade                     │
                                      → Knowledge Vault libera lote ───┤
                                                                      ▼
                                                  Knowledge Agent → síntese atribuída
                                                                      │
                                                                      ▼
                                                           Usuário / agente externo
```

- **Knowledge Agent:** interpreta a demanda e formula perguntas antes da chamada; só recebe o conteúdo das respostas depois da liquidação, quando pode sintetizá-las e vincular afirmações às fontes.
- **Expert Router:** seleciona profissionais por qualificação, tema e disponibilidade. Quando os candidatos têm modos de cobrança diferentes, a escolha entre gastar e não gastar é sempre explícita, nunca decidida pela plataforma.
- **Expert Preferences:** mantém, por especialista, o alias, a divulgação (`hidden`, `name`, `name_and_contact`), o contato opcional e a escolha de cobrar ou não, com sobrescrita por chamada e trilha de consentimento. A redação de identidade é aplicada em um único ponto da camada de serviço, antes de qualquer saída.
- **Admission Manager:** controla as janelas de participação e resposta sem encerrar a chamada por quantidade de especialistas.
- **Answer Validation Gate:** retém toda resposta recebida e verifica somente se ela responde à pergunta correspondente e atende às regras mínimas de integridade. Não certifica correção factual nem libera conteúdo antes da liquidação.
- **Quality Scoring:** avalia respostas válidas sem conhecer a identidade do autor; começa em modo de observação e só pode afetar pagamentos depois de calibrado e aprovado.
- **Reputation Engine:** mantém reputação por especialidade, com valor neutro para novos especialistas, ajuste por tamanho da amostra, decaimento, limites e contestação.
- **Knowledge Vault + busca semântica:** guarda respostas, versões, licenças e histórico de revalidação sob acesso controlado.
- **Fund Configuration:** no início publica fundos fixos definidos manualmente; faixas ou ajustes dinâmicos são uma evolução condicionada a dados suficientes.
- **Reward Allocation Engine:** gera a prévia e o manifesto a partir da política versionada; o programa de pagamentos é a autoridade final que recalcula as parcelas. Implementações off-chain compartilham vetores de teste com o programa e não constituem uma segunda fonte de verdade.
- **Attribution Engine:** vincula cada conteúdo entregue à resposta original, à versão e ao especialista; a síntese do modelo permanece separada da autoria humana.
- **Knowledge API com adaptador x402:** expõe o acesso a Knowledge Objects por HTTP e MCP, responde `402 Payment Required` com o preço da licença e libera o conteúdo apenas depois da liquidação. É uma interface; não decide valores nem distribui fundos.
- **Payment/Policy Engine:** aceita apenas chamadas fechadas e decisões finalizadas, valida o manifesto e autoriza a liquidação antes da liberação do conteúdo.
- **Session Feedback:** consolida validação, avaliação, reputação aplicável, parcela calculada e estados `processing`, `paid`, `failed` ou `not_eligible`.
- **Carteiras:** permitem pagar e receber USDC; uma experiência com login por e-mail pode abstrair a carteira para especialistas.

## 6. Valor e modelo de negócio

**Compradores:** empresas e produtos de IA que precisam de conhecimento especializado com origem e atualização identificáveis. **Fornecedores:** especialistas que dividem o fundo das chamadas em que apresentam respostas válidas e podem receber novamente por acessos futuros licenciados aos seus Knowledge Objects. Cada especialista também pode optar por responder sem cobrar, por exemplo para construir reputação. Ele permanece anônimo por padrão e pode pagar por uma janela de tempo em que decide se o comprador conhece seu nome e contato; a taxa dessa janela é uma receita adicional da plataforma a validar.

A hipótese de receita é uma **taxa transparente por consulta ou transação**, cobrada além da remuneração dos especialistas e sempre incluída no orçamento apresentado ao comprador. O teste comercial inicial deve medir demanda real, disposição a pagar, tempo para obter respostas e recorrência de uso; ainda não há métricas comprovadas nesta proposta.

A entrada no mercado pode começar com pilotos em equipes de pesquisa de mercado que já contratam entrevistas com especialistas, enquanto a oferta é formada por profissionais recrutados e verificados manualmente. A integração por API permite que produtos de IA tragam novas consultas sem exigir que o comprador troque de agente.

## 7. MVP para o hackathon

**Status de escopo:** o `PRD-MVP-Hackathon-Telegram.md` vigente implementa somente o ciclo de comunicação MCP–Telegram e mantém pagamentos, Solana, múltiplos especialistas e esta lógica econômica fora de seu escopo. Os itens abaixo descrevem uma evolução de produto e não alteram milestones ou critérios de aceitação do MVP atual. A primeira fatia dessa evolução — cofre por chamada, liquidação antes da entrega e reembolso na devnet, com um especialista por rodada — está especificada em `PRD-MVP-Pagamentos-Solana.md`; o fundo compartilhado entre vários especialistas permanece como extensão opcional daquele PRD. O controle do especialista sobre divulgação de identidade e cobrança opcional (global e por chamada) está especificado em `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`.

Em uma evolução posterior, demonstrar um ciclo completo com poucos especialistas previamente verificados e um tema de pesquisa de mercado:

1. Um agente identifica uma lacuna, abre uma Expert Call e mostra fundo fixo, taxa, critérios e janelas.
2. Especialistas verificados ingressam durante a janela de participação e respondem até o prazo, sem limite de respostas imposto durante o trabalho.
3. A aplicação retém as mensagens, valida a aderência à pergunta e divide o fundo igualmente entre as respostas válidas.
4. A liquidação em ambiente de teste ocorre antes da liberação em lote das respostas ao Knowledge Agent.
5. O agente entrega uma síntese que distingue suas próprias palavras das respostas humanas e preserva fonte, versão e autoria.
6. Ao encerrar cada sessão, o especialista recebe feedback e um demonstrativo da parcela calculada e do estado do pagamento.
7. Uma pergunta relacionada pode acessar um Knowledge Object ainda válido somente depois de aceitar a licença e pagar antes da liberação.

Essa evolução deve mostrar o depósito do orçamento em cofre, a divisão determinística, a liquidação antes da entrega, transações reais em ambiente de teste e uma trilha da consulta até cada pagamento. Ponderação financeira por qualidade, reputação ou tempo, precificação dinâmica, credenciais emitidas por terceiros, licenciamento mais completo e auditoria independente permanecem etapas posteriores. A prioridade é primeiro validar o fundo compartilhado com divisão igualitária.

## 8. Limites e decisões em aberto

- **Retenção por modelos externos:** licenças, contratos, entrega mínima de conteúdo e logs reduzem o risco e criam evidência, mas não garantem que um destinatário não copie ou treine um modelo com a resposta.
- **Controle exclusivo:** no MVP, o controle de acesso pode depender da plataforma. A promessa de que ela própria não consegue ler os originais exige chaves fora de seu controle e processamento confidencial; deve ser apresentada como evolução até ser implementada e auditada.
- **Qualidade e disputas:** autoria verificável não comprova acurácia. Validade e qualidade são decisões diferentes; ambas precisam de critérios publicados, rastreabilidade e contestação antes que qualidade possa afetar dinheiro ou reputação.
- **Erros de validação:** como validade mede aderência à pergunta, e não verdade, o sistema precisa testar falsos positivos e falsos negativos, publicar critérios compreensíveis e oferecer revisão para decisões contestadas. O agente externo nunca deve receber uma resposta ainda pendente ou inconclusiva.
- **Responsável pela decisão:** permanece em aberto se a primeira classificação será feita por regras, LLM, humano ou combinação. Independentemente da escolha, a decisão deve ser versionada, auditável e separada do modelo que sintetiza a resposta ao usuário.
- **Diluição do fundo:** custo fixo, participação sem limite numérico e pagamento mínimo garantido não podem coexistir. O desenho prioriza custo fixo e direito de resposta para quem entrou no prazo; por isso, a parcela individual cai quando aumenta o número de respostas válidas. Contagem de participantes e estimativas precisam ser transparentes.
- **Cold start:** sem histórico, reputação e qualidade não podem determinar pagamentos com confiança. Esses sinais começam em modo de observação, e novos especialistas recebem um valor reputacional neutro.
- **Viés do avaliador:** modelos podem favorecer estilo, extensão ou concordância. Avaliação cega, rubrica publicada, revisão humana de casos inconclusivos e monitoramento de divergências são pré-requisitos para ponderação financeira.
- **Latência de contestação:** quando notas alterarem pagamentos, a janela de contestação anterior à liquidação aumentará o tempo até a entrega. O produto deve medir esse custo e publicar prazos de decisão.
- **Manipulação e conluio:** verificação de identidade eleva o custo de contas descartáveis, mas não elimina credenciais falsas, contas comprometidas ou coordenação entre participantes.
- **Tempo de resposta:** a velocidade pode receber peso pequeno e contínuo somente após calibração. Não existe bônus para a primeira resposta, e poucos segundos não podem dominar a remuneração.
- **Acoplamento entre liquidação e entrega:** a divisão só é conhecida após o fechamento. Falha em validação, cálculo ou pagamento precisa manter o conteúdo privado e oferecer resolução explícita, sem entrega antecipada.
- **Falha parcial de pagamento:** a evolução precisa definir uma liquidação atômica ou um protocolo de lote que impeça entrega enquanto alguma parcela devida não estiver finalizada.
- **Precificação futura:** faixas por tema, urgência ou escassez e curvas dinâmicas dependem de dados de chamadas comparáveis. No lançamento, o fundo é fixo e manual.
- **Momento do feedback:** o resumo final depende de uma definição operacional de encerramento. Sessões abandonadas, expiradas, canceladas ou com contestação aberta precisam de mensagens e prazos próprios para não deixar o especialista sem retorno.
- **Privacidade:** publicações on-chain são visíveis. O projeto precisa definir quais compromissos e comprovantes podem ser públicos sem expor clientes, especialistas ou temas sensíveis.
- **Identidade oculta não é anonimato na cadeia:** a carteira do especialista é pública e persistente nas rodadas pagas e no pagamento da janela de identidade. Quem conhecer a carteira por outro meio associa as rodadas ao especialista, mesmo com `hidden`. A promessa de privacidade se limita ao que a plataforma exporta.
- **Correlação por alias estável:** o alias permite reconhecer o mesmo especialista entre chamadas. Se ele ficar não anônimo durante uma janela, o comprador que leu o nome passa a identificá-lo nas demais, mesmo depois do fim dela. Um alias por comprador reduz o risco, mas complica o diretório compartilhado e fica como evolução.
- **Cobrar pela visibilidade:** a taxa da janela cria um incentivo para a plataforma preferir especialistas públicos. Valor e prazo devem ser fixos e públicos, e o anonimato continua sendo o padrão sem custo.
- **Pagamento da janela fora do fluxo:** como a transação vem pronta, não há erro de valor ou de token. Uma transferência manual por fora do fluxo não é creditada, e a plataforma não possui caminho automático de devolução; por isso ela nunca pede transferência manual. O especialista paga a taxa de rede em SOL e precisa de uma carteira compatível com pedidos de transação.
- **Contato como entrada não confiável:** o contato é texto declarado pelo especialista e chega ao contexto de um agente de IA. Precisa ter formato restrito e ser tratado como dado, nunca como instrução.
- **Resposta gratuita:** sem pagamento, a única garantia é o roteamento da resposta à pergunta. A ausência de cobrança é escolha do especialista e deve ficar visível ao comprador e ao próprio especialista, sem enfraquecer a retenção das rodadas pagas.
- **Revogação da divulgação:** revogar vale para leituras futuras e não recolhe o que já foi entregue.
- **Imobilização do orçamento:** o cofre garante o pagamento aos especialistas, mas o comprador não dispõe do valor durante a chamada. O produto deve medir se isso reduz a disposição de abrir consultas e, se necessário, avaliar o orçamento reutilizável do agente para depositar uma vez e reservar por chamada.
- **Maturidade do x402 e dos canais de pagamento:** o `exact` e o `upto` na Solana são recentes. A compatibilidade com um `payTo` que seja o cofre do programa, o comportamento dos facilitadores e a auditoria do programa de canais devem ser verificados em ambiente de teste antes de depender deles. O fluxo principal não deve depender do x402.
- **Segurança dos pagamentos:** o programa e a validação assinada pela plataforma precisam de testes e auditoria antes de uso com valores reais. A primeira evolução que implementar pagamentos deve limitar uma consulta ativa por comprador e usar ambiente de teste.

## Referências

- [Conversa de origem e evolução da proposta](https://chatgpt.com/share/6ab02226-da28-83e9-9364-61978c125547)
- [Hackathon da Colosseum: formato, critérios e submissão](https://colosseum.com/hackathon)
- [x402: protocolo de pagamentos para a internet](https://github.com/x402-foundation/x402) e [Solana payment channels](https://github.com/solana-foundation/payment-channels)
- [Solana: permissões de gasto](https://solana.com/docs/payments/advanced-payments/spend-permissions) e [conceitos de programas e transações](https://solana.com/docs/core)
