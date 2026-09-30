# Rede de Conhecimento Humano para Agentes de IA

> **Em uma frase:** uma infraestrutura pela qual agentes de IA consultam especialistas verificados, recebem respostas com origem identificável e remuneram tanto respostas válidas quanto seu uso, com liquidação e registros verificáveis na Solana.

## 1. Contexto e problema

Agentes de IA pesquisam na internet e em documentos, mas parte do conhecimento necessário para decisões empresariais e técnicas existe apenas na experiência de profissionais. Mesmo quando uma resposta está documentada, ela pode estar desatualizada ou não mostrar quem a produziu.

Hoje, consultar essas pessoas exige processos manuais. O especialista, por sua vez, tem poucas formas de vender uma resposta pontual, atualizar uma contribuição anterior e acompanhar como seu conhecimento foi usado. Enviar uma resposta a um modelo externo também cria um risco real de cópia ou retenção que nenhuma blockchain elimina.

## 2. Solução

A plataforma oferece uma **interface de conhecimento humano para agentes de IA**. Um agente externo — de uma empresa, de um desenvolvedor ou de um produto de IA — envia uma dúvida especializada. O **Knowledge Agent** da plataforma procura primeiro respostas já licenciadas e ainda válidas. Se elas não bastarem, abre uma **Expert Call** para profissionais qualificados. Depois, devolve informações estruturadas, com fontes, datas e condições de uso.

Antes de chegar ao agente externo, cada resposta do especialista passa por um **Answer Validation Gate** interno. Esse gate decide apenas se a mensagem responde à pergunta correspondente. Ele não certifica que a resposta é verdadeira, tecnicamente correta ou a melhor resposta possível. Somente respostas classificadas como válidas podem ser entregues ao agente externo e se tornar elegíveis para remuneração.

Cada resposta válida pode virar um **Knowledge Object**: um registro privado, atribuído ao especialista, com versão, data de validação e licença. Consultas futuras podem reutilizá-lo mediante autorização e pagamento, sem exigir que a pessoa responda à mesma pergunta novamente.

### Controle do especialista sobre o conteúdo

O especialista deve poder definir, para cada Knowledge Object, quem pode consultá-lo, para qual finalidade, por quanto tempo, por qual preço e se ele pode ser reutilizado. Essas permissões devem ser aprovadas por uma ação autenticada do especialista e verificadas antes de cada acesso. Ele também pode atualizar o objeto ou revogar **acessos futuros**; revogação não apaga cópias já entregues.

O conteúdo original fica cifrado fora da Solana. Para que a plataforma não tenha acesso permanente ao texto, uma arquitetura mais forte cifra cada objeto antes do envio e mantém sua chave sob controle do especialista. Consultas autorizadas recebem acesso limitado por meio de um serviço de chaves ou ambiente de execução confidencial. Essa última etapa requer implementação e auditoria próprias; criptografia em armazenamento comum, quando a plataforma mantém as chaves, protege contra vazamento do banco de dados, mas não impede a própria plataforma de ler o conteúdo.

A Solana registra a assinatura ligada à versão, o compromisso criptográfico do conteúdo e comprovantes de licença, acesso e pagamento. Esses registros permitem auditar usos realizados pelo sistema, mas não comprovam sozinhos a titularidade jurídica nem impedem que alguém copie uma informação depois de recebê-la.

O caso inicial é **pesquisa de mercado e operações B2B**, onde detalhes práticos e recentes costumam faltar em fontes públicas. A infraestrutura pode atender outros domínios depois de validar esse fluxo.

## 3. Como funciona uma consulta

1. O usuário ou agente autoriza um orçamento máximo e informa a pergunta.
2. O Knowledge Agent busca objetos existentes e verifica sua validade. Se necessário, define especialidade, pergunta, quantidade mínima e ideal de respostas e prazos.
3. A plataforma abre vagas limitadas para especialistas elegíveis. Quem reserva uma vaga vê a recompensa aplicável antes de responder.
4. Cada resposta fica inicialmente privada, com status `pending_validation`, e não é enviada diretamente ao agente externo.
5. O Answer Validation Gate compara a resposta com a pergunta correspondente. Se ela efetivamente responde à pergunta, recebe status `valid`; se não responde, recebe status `invalid`. Essa decisão não avalia acurácia factual.
6. Somente respostas `valid` são entregues ao agente externo e se tornam elegíveis ao **pagamento base**. Uma resposta válida dentro de uma vaga não fica sem remuneração apenas porque outras chegaram ao mesmo tempo.
7. O agente extrai afirmações utilizadas no resultado e as vincula às fontes. Especialistas cujas contribuições foram usadas recebem **bônus de utilização**, conforme regras publicadas e passíveis de revisão.
8. O agente externo recebe apenas respostas válidas, com atribuição, versão, data e referências aos registros de autorização e pagamento.
9. Quando a sessão é encerrada, o especialista recebe um resumo consolidado com o resultado da validação de cada resposta, os motivos aplicáveis, os ganhos base, os bônus, o total da sessão e o estado de cada pagamento.

Uma chamada possui **mínimo**, **meta** e **limite** de especialistas, além de prazo desejado, prazo final e teto de gastos. Se o mínimo não for alcançado até o prazo final, ela se encerra sem prometer respostas que não recebeu.

### Validade da resposta e fechamento da sessão

Para esta proposta, **válida** significa somente que a mensagem responde de forma identificável à pergunta enviada. A classificação não deve ser apresentada como verificação de verdade, acurácia, segurança, completude ou concordância com o agente. Uma resposta pode ser válida e estar errada; também não pode ser rejeitada apenas por contrariar a hipótese do comprador ou do modelo.

O resultado da validação deve ser explícito e revisável:

- `pending_validation`: recebida, mas ainda indisponível ao agente externo e inelegível para pagamento;
- `valid`: responde à pergunta; pode ser entregue e remunerada;
- `invalid`: não responde à pergunta; não é entregue nem remunerada;
- `needs_review`: decisão automática inconclusiva; permanece retida até revisão, sem ser convertida silenciosamente em `valid`.

Cada decisão registra a pergunta avaliada, a versão da resposta, o critério aplicado, o motivo, o avaliador e a data. O conteúdo pode ser avaliado por automação, revisão humana ou combinação de ambas, mas o mesmo contrato de saída deve ser preservado. A política precisa incluir contestação e impedir que o mesmo resultado gere pagamento duplicado.

Uma **sessão completa** é uma Expert Call encerrada por conclusão explícita, prazo final ou cancelamento, sem pergunta pendente e sem resposta aguardando validação ou revisão. O feedback financeiro final é emitido somente depois que as decisões de elegibilidade daquela sessão estiverem fechadas. Ele deve distinguir valores `eligible`, `processing`, `paid` e `not_eligible`; ganho ainda não liquidado não pode ser exibido como pago.

### Preço e pagamento

O **Pricing Engine** aplica uma curva determinística de recompensa. O valor oferecido pode subir por faixas de tempo enquanto faltam respostas, até o teto anunciado. Assim, a dificuldade de obter uma resposta aparece na taxa de aceitação dos especialistas, sem depender de um preço inventado pela LLM. O orçamento autorizado é um **limite**, não um valor a ser distribuído integralmente.

**Arquitetura de pagamento proposta:** o USDC permanece na carteira do comprador. Ao abrir uma consulta, ele assina a autorização do orçamento e delega ao programa de pagamentos na Solana permissão para transferir **até esse limite**. O programa, e não uma chave livremente controlada pelo agente, executa os repasses. A [delegação de tokens](https://solana.com/docs/payments/advanced-payments/spend-permissions) limita o montante e pode ser revogada pelo comprador; as regras por consulta são impostas pelo programa. Para o MVP, cada comprador mantém uma consulta ativa por vez, de modo que o limite delegado corresponda exatamente ao orçamento daquela consulta.

O fluxo de liquidação é:

1. **Autorização:** o comprador vê o orçamento total, incluindo pagamentos base, bônus máximos e taxa da plataforma, e assina a consulta e o limite de USDC. O sistema só reserva novas vagas se ainda houver orçamento para pagar todas as respostas válidas já comprometidas e os bônus prometidos.
2. **Preço:** o Pricing Engine publica a curva de recompensa. O valor base oferecido a um especialista é fixado quando ele reserva a vaga; a LLM não pode alterá-lo.
3. **Pagamento base:** após o Answer Validation Gate classificar a resposta como `valid`, o Payment/Policy Engine produz uma autorização verificável com identificador da consulta, resposta, versão, especialista, valor e motivo. Respostas `pending_validation`, `needs_review` ou `invalid` não podem gerar essa autorização. O **Knowledge Agent interno monta, assina como executor e envia** a transação de pagamento ao programa da Solana. Sua chave operacional fica em um módulo de assinatura, fora do contexto da LLM.
4. **Bônus:** após a atribuição da resposta final, o mesmo fluxo paga o bônus aprovado. Uma reutilização futura exige uma nova autorização de gasto, conforme a licença daquele Knowledge Object.
5. **Verificação e encerramento:** o programa confere limite total, beneficiário autorizado, prazo e ausência de pagamento duplicado antes de transferir USDC **diretamente da carteira do comprador à carteira do especialista**. A taxa autorizada vai para a carteira da plataforma. A carteira operacional do agente pode pagar a taxa de rede em SOL, já considerada na taxa cobrada do comprador. Ao fechar a consulta, o comprador revoga a delegação remanescente. O valor não gasto nunca saiu da sua carteira.

Exemplo: para uma consulta com limite de **100 USDC**, dois pagamentos base de **12 USDC**, um bônus de **10 USDC** e uma taxa de **5 USDC** consomem **39 USDC**. Os **61 USDC** restantes continuam com o comprador.

O programa consegue impor limites e destinatários, mas depende da validação assinada pela plataforma para saber se uma resposta é válida e se foi usada. Por isso, essas decisões precisam de registros revisáveis e um processo de contestação. **O agente interno executa os pagamentos** ao enviar as transações; ele não possui os USDC do comprador, não pode transferi-los fora das regras do programa e não determina o preço.

## 4. Emprego da Solana

| Função | Uso proposto | Limite importante |
| --- | --- | --- |
| **Liquidação** | Pagamento base, bônus e futuras remunerações por reutilização em USDC, com transações verificáveis. | O cálculo do valor ocorre nas regras da plataforma. |
| **Autoria e versões** | Compromisso criptográfico do conteúdo, identificador da versão e assinatura da carteira do especialista, registrados ou ancorados na rede. | Isso comprova vínculo com uma carteira e integridade do registro, não a veracidade da resposta nem a identidade civil por si só. |
| **Credenciais** | Referências a atestados emitidos por verificadores de identidade ou qualificação, vinculados à carteira do profissional. | A qualidade da credencial depende de quem a emitiu e de como verificou o profissional. |
| **Licença e uso** | Comprovante da versão da licença aceita, da consulta que usou o objeto e do pagamento correspondente. | O registro audita o uso mediado pela plataforma; não impede cópia após a entrega do conteúdo. |
| **Proveniência** | Vínculo verificável entre afirmação, Knowledge Object, especialista e transação de pagamento. | A atribuição precisa ser revisável quando houver contestação. |

**Respostas completas, documentos, dados pessoais e embeddings ficam fora da blockchain**, em armazenamento privado com controle de acesso. Metadados publicados na Solana devem ser mínimos, pois transações da rede são públicas. Quando até um hash ou identificador puder revelar informação sensível, a aplicação deve registrar apenas um compromisso criptográfico adequado e manter a correspondência em ambiente privado.

## 5. Tecnologia e arquitetura

```text
Usuário / agente externo
         │ pergunta + orçamento autorizado
         ▼
API de conhecimento ── Knowledge Agent
         │                    ├── busca semântica → Knowledge Vault privado
         │                    └── Expert Router → Expert Call → especialistas
         │                                            │ respostas privadas
         │                                            ▼
         │                              Answer Validation Gate
         │                                    │ respostas válidas
         │                                    ▼
         └────────────── síntese + atribuição ◄──── Knowledge Vault
                              │
                    Pricing + Payment/Policy
                              │
                  Solana: USDC + comprovantes
```

- **LLM / Knowledge Agent:** interpreta a demanda, formula perguntas, resume respostas, sugere vínculos entre afirmações e fontes e envia as transações de pagamento autorizadas.
- **Expert Router:** seleciona profissionais por qualificação, tema e disponibilidade.
- **Answer Validation Gate:** retém toda resposta recebida, verifica somente se ela responde à pergunta correspondente e libera ao agente externo apenas respostas `valid`. Não certifica correção factual.
- **Knowledge Vault + busca semântica:** guarda respostas, versões, licenças e histórico de revalidação sob acesso controlado.
- **Pricing Engine:** aplica faixas de preço, prazos, vagas e teto de gasto de modo determinístico.
- **Attribution Engine:** registra quais contribuições sustentaram o resultado; alimenta o bônus e permite contestação.
- **Payment/Policy Engine:** aceita apenas decisões de validade finalizadas, valida eventos e valores e emite a autorização de liquidação que acompanha a transação enviada pelo Knowledge Agent.
- **Session Feedback:** ao fechamento da Expert Call, consolida decisões de validade, motivos e ganhos por resposta, sem confundir valor elegível, em processamento e efetivamente pago.
- **Carteiras:** permitem pagar e receber USDC; uma experiência com login por e-mail pode abstrair a carteira para especialistas.

## 6. Valor e modelo de negócio

**Compradores:** empresas e produtos de IA que precisam de conhecimento especializado com origem e atualização identificáveis. **Fornecedores:** especialistas que recebem por respostas válidas e pelo uso ou reuso licenciado de suas contribuições.

A hipótese de receita é uma **taxa transparente por consulta ou transação**, cobrada além da remuneração dos especialistas e sempre incluída no orçamento apresentado ao comprador. O teste comercial inicial deve medir demanda real, disposição a pagar, tempo para obter respostas e recorrência de uso; ainda não há métricas comprovadas nesta proposta.

A entrada no mercado pode começar com pilotos em equipes de pesquisa de mercado que já contratam entrevistas com especialistas, enquanto a oferta é formada por profissionais recrutados e verificados manualmente. A integração por API permite que produtos de IA tragam novas consultas sem exigir que o comprador troque de agente.

## 7. MVP para o hackathon

Demonstrar um ciclo completo com poucos especialistas previamente verificados e um tema de pesquisa de mercado:

1. Um agente identifica uma lacuna, abre uma Expert Call e mostra preço, vagas, prazos e orçamento.
2. Dois ou três especialistas respondem; a aplicação retém as mensagens, valida somente se cada uma responde à pergunta e libera ao agente apenas as respostas válidas.
3. O agente entrega um resultado com fontes e versões; o uso de uma contribuição aciona o bônus e gera um comprovante verificável.
4. Ao encerrar cada sessão, o especialista recebe feedback sobre suas respostas e um demonstrativo dos ganhos da sessão.
5. Uma pergunta relacionada reutiliza um Knowledge Object ainda válido, com a licença e o pagamento correspondentes.

O MVP deve mostrar a delegação limitada, transações reais em ambiente de teste, o saldo não utilizado permanecendo com o comprador e uma trilha de consulta até cada pagamento. Credenciais emitidas por terceiros, regras de licenciamento mais completas e auditoria independente são evoluções posteriores. A prioridade é provar que o fluxo resolve uma necessidade real e que a Solana tem uma função concreta no produto.

## 8. Limites e decisões em aberto

- **Retenção por modelos externos:** licenças, contratos, entrega mínima de conteúdo e logs reduzem o risco e criam evidência, mas não garantem que um destinatário não copie ou treine um modelo com a resposta.
- **Controle exclusivo:** no MVP, o controle de acesso pode depender da plataforma. A promessa de que ela própria não consegue ler os originais exige chaves fora de seu controle e processamento confidencial; deve ser apresentada como evolução até ser implementada e auditada.
- **Qualidade e disputas:** autoria verificável não comprova acurácia. Credenciamento, revisão de respostas e um processo de contestação do bônus são necessários.
- **Erros de validação:** como validade mede aderência à pergunta, e não verdade, o sistema precisa testar falsos positivos e falsos negativos, publicar critérios compreensíveis e oferecer revisão para decisões contestadas. O agente externo nunca deve receber uma resposta ainda pendente ou inconclusiva.
- **Responsável pela decisão:** permanece em aberto se a primeira classificação será feita por regras, LLM, humano ou combinação. Independentemente da escolha, a decisão deve ser versionada, auditável e separada do modelo que sintetiza a resposta ao usuário.
- **Momento do feedback:** o resumo final depende de uma definição operacional de encerramento. Sessões abandonadas, expiradas, canceladas ou com contestação aberta precisam de mensagens e prazos próprios para não deixar o especialista sem retorno.
- **Privacidade:** publicações on-chain são visíveis. O projeto precisa definir quais compromissos e comprovantes podem ser públicos sem expor clientes, especialistas ou temas sensíveis.
- **Segurança dos pagamentos:** o programa e a validação assinada pela plataforma precisam de testes e auditoria antes de uso com valores reais. O MVP limita uma consulta ativa por comprador e usa ambiente de teste.

## Referências

- [Conversa de origem e evolução da proposta](https://chatgpt.com/share/6ab02226-da28-83e9-9364-61978c125547)
- [Hackathon da Colosseum: formato, critérios e submissão](https://colosseum.com/hackathon)
- [Solana: permissões de gasto](https://solana.com/docs/payments/advanced-payments/spend-permissions) e [conceitos de programas e transações](https://solana.com/docs/core)
