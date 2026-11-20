# PRD — Landing page de pré-cadastro de especialistas

**Produto:** AskHuman · **Data:** 2026-10-13 · **Status atual (2026-11-18):** o cadastro pelo portal já foi publicado. A revisão de M2 que explicita a abertura do cadastro foi publicada e verificada em português e inglês no domínio público. Aceite complementar pendente.

**Diretriz de calendário:** não apresentar data, anúncio ou pergunta sobre lançamento na landing, nos metadados ou na confirmação de cadastro, conforme solicitação de 2026-10-15.

**Diretriz editorial vigente:** indicar que o cadastro gratuito está aberto. O especialista cria um perfil no portal e decide se quer receber convites pelo WhatsApp após concluir as etapas de participação. As consultas atuais são voluntárias e sem remuneração. As especificações de formulário, admissão e métricas abaixo descrevem a fase anterior de pré-cadastro.

## 1. Objetivo

Orientar profissionais, pesquisadores e docentes a criar seu perfil de especialista no portal e explicar como habilitar convites para consultas.

**Conversão principal:** perfil salvo no portal. O clique na landing abre o acesso à conta e preserva o idioma escolhido. Os critérios de participação estão no [PRD-21](Lancamento/PRD-Contas-Conexao-MCP-Portais.md).

**Posicionamento:** o especialista usa sua experiência profissional, de ensino ou de pesquisa para responder às perguntas que escolher.

Foram abertos `AGENTS.md`, `.claude/CLAUDE.md`, `PROJETO.md`, `WORKLOG.md`, `PRD-MVP-Mini-app-Telegram.md`, `PRD-MVP-Privacidade-e-Cobranca-do-Especialista.md`, `.claude/skills/askhuman-design/SKILL.md`, `docs/mini-app-m1/README.md` e `docs/mini-app-m1/tokens.css`. A abertura inicial de `PRD.md` foi tentada, mas o arquivo está ausente. A pasta `.claude/skills` foi inspecionada. Este documento não renomeia nem substitui os PRDs existentes.

## 2. Público e intenção

- Profissionais e especialistas com anos de experiência prática que desejam ampliar o alcance de seu conhecimento.
- Pesquisadores, docentes e pessoas com trajetória acadêmica que desejam compartilhar conhecimento aprofundado por anos de estudo, ensino ou pesquisa em uma área.
- Consultores e profissionais independentes interessados em novas oportunidades de renda e negócios, sem deslocamento.
- Profissionais que valorizam flexibilidade e querem contribuir com respostas pontuais em vez de produzir cursos ou manter uma rotina de conteúdo.

Não restringir o pré-cadastro por área de expertise. Oferecer sugestões amplas: Accounting, Law, Medicine, Software Engineering, Biology, Chemistry, Mathematics, Civil Engineering, Mechanical Engineering, Mechatronics Engineering, Economics, Software Development, Marketing, Digital Marketing e Human Resources. `Other` aceita qualquer outra área informada pelo candidato. Essas opções organizam o pré-cadastro; não prometem demanda, aprovação, credencial ou roteamento automático de consultas.

Não exigir uma quantidade mínima de anos sem uma política de elegibilidade aprovada. A experiência informada é autodeclarada; todos os pré-cadastros passam por avaliação e validação antes da aprovação. Enviar o formulário não representa aprovação automática.

## 3. Proposta de valor e limites do copy

| Pilar | Mensagem central | Condição de uso |
|---|---|---|
| Canal qualificado | A experiência encontra perguntas específicas relacionadas à especialidade | Qualificação significa contexto e pertinência da pergunta; não promete clientes verificados, volume de leads ou contratação |
| Renda de casa | Receber por compartilhar experiência remotamente | Remuneração prevista para uma fase futura, conforme demanda e especialidade, após aprovação; sem promessa de renda mínima |
| Praticidade | Perguntas focadas, sem deslocamento e sem necessidade de criar um curso | Participação voluntária; consultas aceitas podem ter prazos definidos |
| Controle | Dados pessoais e contribuições não são apresentados como propriedade do AskHuman | Política deve explicar tratamento, permissões e condições de uso antes de publicar a afirmação |
| Não treinamento | AskHuman não usa dados pessoais nem respostas para treinar modelos de IA | Compromisso exige política e configuração dos serviços que processam conteúdo compatíveis; não estender garantia a agentes externos |
| Crédito e rastreabilidade | Cada resposta é vinculada ao autor e à pergunta correspondente | Crédito pode usar alias; rastreabilidade cobre registros do AskHuman, sem prometer rastrear cópias externas |

A landing apresenta a plataforma e convida especialistas a se pré-cadastrarem para avaliação e validação. O pré-cadastro não cria conta ativa, carteira, janela de identidade, perfil público ou disponibilidade para consultas. Não modifica pagamentos, anonimato, preferências ou contratos dos demais PRDs.

## 4. Estrutura e copy da página

Por solicitação do usuário em 2026-10-16, a landing e o aviso de privacidade oferecem inglês e português brasileiro em UTF-8, incluindo validação, estados, opções, acessibilidade e metadados públicos. Essa solicitação substitui a diretriz anterior de interface exclusivamente em inglês para estas páginas. O texto em inglês abaixo é a referência editorial; as traduções estão em `src/expert-landing/i18n.ts`. As afirmações de segurança seguem os critérios de publicação da seção 7.

O cabeçalho apresenta um seletor compacto `EN` / `PT` à direita. Na landing, ele fica depois dos botões em telas maiores e ao lado do ícone de menu em telas de até 768 px. No aviso de privacidade, ele fica depois do link de retorno. Os nomes completos dos idiomas permanecem nos rótulos acessíveis. No primeiro acesso, detectar a preferência do navegador (`Accept-Language` no servidor e `navigator.languages` no cliente), respeitando ordem e pesos; variantes `pt-*` usam português brasileiro e `en-*` usam inglês. Para idiomas não atendidos, usar inglês. A escolha explícita por `?lang=en` ou `?lang=pt-BR` tem prioridade sobre a preferência salva e a detecção. Salvar a escolha em cookie próprio `askhuman_language`, compartilhado no site (`Path=/`), por até um ano, com SameSite=Lax e Secure em HTTPS. Ao salvar uma escolha explícita, remover antes a versão legada limitada a `/experts`, conforme ajuste M2 de 2026-10-31 e PRD-09. Informar esse uso no aviso de privacidade. O seletor troca o conteúdo sem recarregar nem apagar campos, área, experiência, consentimento ou estado do envio. Preservar códigos internos, URLs de API, idempotência e política de aprovação. Sem JavaScript, a navegação e o seletor por GET continuam disponíveis; o envio mantém o requisito existente de JavaScript.

### 4.1 Header

- Marca: `AskHuman`.
- Ação principal: `Sign up as an expert`, com acesso ao portal do especialista.
- Ação secundária: `Connect your agent`, com acesso ao portal do usuário.

As duas ações ficam na lista suspensa em telas de até 768 px. O seletor `EN` / `PT` permanece ao lado do menu.

### 4.2 Hero

Na revisão local, “Cadastro aberto para especialistas” acompanha o título “Trabalhe com a IA. Não seja substituído por ela.”.

A inteligência artificial responde a quase tudo. Mas nem sempre oferece a profundidade, o contexto e o julgamento de quem realmente domina um assunto.

A AskHuman conecta agentes de IA a especialistas como você. Coloque seu conhecimento à disposição de quem precisa dele e faça parte dessa nova forma de trabalhar com a inteligência artificial.

“Cadastre-se como especialista” abre o acesso ao portal. A versão em inglês segue o mesmo conteúdo. No celular, a ação aparece depois do texto de apoio.

### 4.3 Identificação com o público

**Título:** `You’ve built knowledge. Now expand its reach.`

**Texto:** `If you’ve spent years studying a subject, conducting research, or solving real problems in your field and want to turn that knowledge into new income and business opportunities, AskHuman is for you.`

**Complemento:** `Whether you’re a researcher, educator, academic, independent consultant, or experienced professional, your specialized knowledge can help answer questions that general information alone cannot.`

Essa construção inclui trajetórias profissionais e acadêmicas: identifica conhecimento aprofundado pela prática, estudo ou pesquisa, explicita o que será expandido e conecta a intenção aos benefícios.

### 4.4 Benefícios

**Título:** `Make your expertise work for you.`

| Título | Texto |
|---|---|
| `A qualified channel for your expertise` | `Reach businesses with specific questions in your field. Turn relevant demand into paid consultations and new business opportunities.` |
| `Earn wherever you are` | `Get paid for sharing knowledge gained through professional practice, academic study, or research, without leaving home.` |
| `As easy as chatting.` | `Receive questions directly, choose which ones to answer, and share your expertise in your own words.` |

Qualquer relação comercial por nome ou contato continua sujeita à autorização e às regras de identidade do produto. O bloco não promete exposição pública ou aquisição de clientes automática.

### 4.5 Como funciona

**Título:** `From expertise to opportunity, in three steps.`

1. **`Pre-register`** — `Tell us about your expertise and your professional or academic background. Pre-registration is free.`
2. **`Complete our review`** — `Every application is evaluated and validated. We review your professional or academic background and its relevance to your chosen specialty, and contact you if more information is needed.`
3. **`Join the network`** — `Once approved and onboarded, access relevant consultation opportunities. Review the terms, choose when to participate, and answer remotely.`

O fluxo público é pré-cadastro → avaliação e validação → aprovação e onboarding → participação na rede. O onboarding completo pertence ao PRD do Mini App; Telegram não é requisito para pré-cadastro.

### 4.6 Segurança, autoria e confiança

**Título:** `Your knowledge is protected. Your authorship is recognized.`

- **`Your data and contributions remain yours`** — `Your personal data and original contributions remain yours. AskHuman handles them under the Privacy Notice and participation terms, without taking ownership of your expertise.`
- **`No AI training by AskHuman`** — `AskHuman does not use your personal data or answers to train AI models. Answers are shared to address specific questions under the applicable participation terms.`
- **`Every answer is attributed and traceable`** — `Within AskHuman, each answer is linked to its author and the question it addresses. Attribution can use your specialist alias, in line with the platform’s identity settings.`

Detalhes sobre entrega a agentes externos e limites de rastreabilidade ficam na FAQ e nos termos de participação. O bloco principal mantém as três mensagens de confiança claras e curtas.

O crédito identifica a origem da resposta; não significa divulgação automática do nome real, licença de uso irrestrita ou pagamento pela landing. Não afirmar criptografia ponta a ponta, ausência de acesso pela plataforma, proteção contra toda cópia ou auditoria on-chain de todas as respostas.

### 4.7 Pré-cadastro

Na revisão local de 19/11/2026, esta seção da landing convida a criar um perfil e apresenta o botão de cadastro. Os passos de acesso por Google ou e-mail são descritos em “Como funciona”. O formulário abaixo documenta a fase anterior.

**Título:** `Bring your expertise to AskHuman.`

**Texto:** `Pre-register and tell us where your expertise can make a difference. Every application is evaluated and validated before approval.`

**Botão de envio:** `Pre-register as an expert`

**Texto junto ao botão:** `Free pre-registration. No commitment to accept consultations.`

**Consentimento obrigatório, desmarcado:** `I agree to the Privacy Notice and to be contacted about my AskHuman pre-registration.`

O link `Privacy Notice` abre `/experts/privacy` em nova aba, preservando o formulário. A mesma página está no rodapé. Não adicionar newsletter, compartilhamento com parceiros ou opt-in promocional a esse consentimento. A página é fornecida pelo ingresso da landing com os mesmos cabeçalhos de segurança, sem script de formulário, métricas ou acesso ao banco. `EXPERT_LANDING_PRIVACY_URL` deve corresponder à origem configurada mais `/experts/privacy`.

A AskHuman é a responsável identificada no aviso, conforme informação do usuário. O texto cobre dados obrigatórios e opcionais, fontes públicas na análise de candidaturas, consentimento e outras bases aplicáveis, acesso por operadores e prestadores, propriedade do conhecimento, não treinamento e não venda, retenção, medição agregada e direitos de privacidade. Verificação de identidade, KYC e consultas são distinguidos do formulário de pré-cadastro e exigem informações próprias antes da participação. O prazo mostrado usa `EXPERT_LANDING_RETENTION_DAYS`, o mesmo valor aplicado à expiração dos registros; produção exige definição desse prazo e rotina de remoção. O contato é o e-mail de suporte configurado. O texto não substitui a revisão operacional, dos provedores e dos requisitos de publicação da seção 7.

### 4.8 FAQ

Historical FAQ and participation assumptions recorded on October 15, 2026. The portal flow described in M2 supersedes the Telegram-first onboarding and pre-approval requirements. The current landing uses WhatsApp and the eligibility checklist. The local revision of November 19 removes the FAQ item about steps before delivery to the requesting agent.

| Pergunta | Resposta |
|---|---|
| `Who can join AskHuman?` | `If you have expertise built through professional practice, study, teaching, or research, we would welcome your application. All fields are welcome. Tell us about your background and area of expertise so we can review your application.` |
| `Is there a fee to join or stay in the network?` | `No. Registration and continued membership in the AskHuman expert network are completely free. You do not need to provide payment details or connect a wallet to pre-register.` |
| `How will my application be reviewed?` | `Every application goes through a thorough review, including checks against publicly available sources, identity verification, and Know Your Customer (KYC) checks. We use this process to validate your background and help build a trusted expert network. We will contact you if we need more information; submitting an application does not mean automatic approval.` |
| `Will I be paid for answering questions?` | `Paid answers are planned for a later phase. When introduced, earning opportunities will depend on demand and your area of expertise. During this initial phase, AskHuman offers a highly targeted channel to showcase your expertise and connect with potential clients looking for knowledge in your field.` |
| `How will I receive and answer questions?` | `You will receive questions and send your answers through Telegram, the messaging channel available in this initial phase. WhatsApp support is planned for a later phase. You do not need to connect either app to pre-register.` |
| `Does AskHuman use or sell my knowledge?` | `Your knowledge belongs to you. AskHuman does not use your knowledge or answers to train AI models and does not sell them to third parties. Your answers are shared with the requesting AI agents to address the specific questions you choose to answer.` |
| `What happens to my answer before it reaches an AI agent?` | `Each answer passes through a validation layer before it is delivered to the requesting AI agent. This step checks for errors and helps prevent incorrect information from being passed on, supporting the reliability of the answers and protecting the reputation of both you and AskHuman.` |
| `Will my registration details be public?` | `Your registration details are kept private. Any sharing of your professional name or contact details follows the platform’s authorization rules, so you can understand how you will be presented to potential clients.` |
| `Do I need to follow a fixed schedule?` | `You can choose questions that fit your expertise and availability. There is no fixed schedule. Before participating, review the response deadline so you can decide whether you have time to contribute.` |

### 4.9 Fechamento e rodapé

**Título final:** `Your knowledge deserves a wider reach.`


**CTA:** `Pre-register as an expert`

Rodapé mínimo: marca, `Privacy Notice` e contato real de suporte aprovado antes de publicar. Não inventar testemunhos, contadores, logotipos de clientes, selos de verificação ou urgência artificial.

## 5. Formulário e fluxo de conversão

Um único formulário, alcançado pelos CTAs via âncora `#expert-waitlist`. Ao navegar para a âncora, posicionar foco no título do formulário sem apagar valores já preenchidos. Evitar formulário inicial em várias etapas.

| Campo | Label e opções em inglês | Regra |
|---|---|---|
| Nome | `Full name` | Obrigatório; 2–120 caracteres após trim; aceitar nomes Unicode |
| E-mail | `Email address` | Obrigatório; validação de formato no servidor; até 254 caracteres |
| Telefone | `Phone number (optional, for future updates)` / `Telefone (opcional, para atualizações futuras)` | Opcional; até 40 caracteres; 7–15 dígitos com formatação internacional; explicação dentro dos parênteses do rótulo, sem legenda inferior. |
| Área | `Area of expertise`: busca sobre `Accounting`, `Law`, `Medicine`, `Software Engineering`, `Biology`, `Chemistry`, `Mathematics`, `Civil Engineering`, `Mechanical Engineering`, `Mechatronics Engineering`, `Economics`, `Software Development`, `Marketing`, `Digital Marketing`, `Human Resources`, `Other` | Obrigatório; combobox pesquisável e acessível por teclado; sem seleção inicial; mostrar `Other` quando a busca não corresponde a uma área; ao selecionar `Other`, mostrar o campo de outra área; armazenar código estável |
| Outra área | `Your area of expertise` | Obrigatório apenas para `Other`; 2–120 caracteres; não cria categoria roteável |
| Experiência | `Years of experience in your field`: `Less than 5 years`, `5–10 years`, `11–20 years`, `More than 20 years` | Obrigatório; sem seleção inicial; incluir prática profissional, estudo acadêmico, ensino ou pesquisa na área, contando anos sobrepostos uma vez; autodeclarado; não recusar automaticamente; preservar códigos anteriores em registros existentes |
| LinkedIn | `LinkedIn profile (optional)` | Opcional; URL HTTPS de perfil no domínio LinkedIn; até 500 caracteres; sem importação nem scraping |
| Consentimento | Texto da seção 4.7 | Obrigatório, desmarcado; registrar versão da política e horário do servidor |

Nome ocupa uma linha inteira; e-mail e telefone ficam lado a lado no desktop e empilhados no celular. Telefone é contato privado opcional para futuras validações e atualizações. Não coletar endereço, documentos, currículo, carteira, prova de posse ou resposta de consultoria. O e-mail é contato privado de pré-cadastro, não contato público do especialista.

Ajuda junto à faixa de experiência, compacta em uma linha: `Study, research and practice. Count each year once.` O campo inclui prática profissional, estudo, ensino e pesquisa. A versão `experts-2026-11-20-search-areas` utiliza os novos códigos `under_5` e `5_10`; códigos antigos mantêm sua interpretação original e continuam válidos para retries. Trajetória acadêmica não implica credencial verificada, aprovação automática ou demanda garantida em novas áreas.

**Estados:**

- Enviando: botão `Submitting…`, submissões repetidas bloqueadas e anúncio acessível.
- Campo inválido: mensagem junto ao campo e foco no primeiro erro, com valores preservados. Exemplos: `Enter your full name.`, `Enter a valid email address.`, `Select your area of expertise.`, `Select your experience range.`, `Enter a valid LinkedIn profile URL.`, `Please agree to the Privacy Notice to continue.`
- Sucesso confirmado: `Your pre-registration is saved.` / `Your application will be evaluated and validated. We’ll contact you about the outcome or any additional information needed.`
- Falha: `We couldn’t save your pre-registration. Please try again.` Não exibir sucesso nem apagar o formulário.
- Timeout ou estado incerto: `We couldn’t confirm whether your pre-registration was saved. Retry to confirm.` Reutilizar a chave idempotente para evitar duplicação.
- Limitação de frequência: `Too many attempts. Please wait and try again.` Respeitar tempo informado pelo servidor.

Não mostrar “e-mail enviado” sem entrega verificada. O MVP não exige e-mail automático; o sucesso na página confirma apenas o registro.

## 6. Requisitos de implementação

### Arquitetura proposta

- Reutilizar Fastify, TypeScript, PostgreSQL e o pipeline esbuild existentes; não introduzir framework ou dependência de CRM para esse recorte.
- Página pública proposta em `GET /experts`; endpoint em `POST /public/expert-pre-registrations`, isolado de APIs privadas, MCP, checkout e webhook.
- Configurar ingresso público próprio para a landing e seu endpoint. O proxy de testes que permite somente webhook não deve ser aberto genericamente para expor o backend.
- Nova tabela privada `expert_pre_registrations`, com UUID, campos do formulário, código da especialidade, faixa de experiência, versão/horário de consentimento, versão do copy, timestamps e chave idempotente. Nenhuma inserção em `experts`.
- Não exibir data, anúncio de lançamento ou `Coming soon` no hero, FAQ, fechamento, metadados ou confirmação.
- Registrar origem opcional por parâmetros de campanha permitidos e limitados, sem armazenar query strings arbitrárias, contatos ou identificadores pessoais de publicidade.
- Sem endpoint público de listagem, busca por e-mail ou leitura de pré-cadastro. Tratamento operacional fica restrito ao operador autorizado; exportação pública e painel administrativo não fazem parte do MVP.

### Avaliação e validação de todos os cadastros

- Todo novo pré-cadastro entra em `pending_review`, sem aprovação automática por envio, faixa de experiência ou preenchimento do LinkedIn.
- Registrar estados `pending_review`, `in_review`, `needs_information`, `approved` e `rejected`. Solicitação de informações não equivale a rejeição; aprovação não equivale a conta ativa antes do onboarding.
- Avaliar conhecimento, trajetória profissional ou acadêmica e pertinência à especialidade; validar consistência das informações e evidências profissionais ou acadêmicas necessárias. O formulário inicia o processo, que pode exigir informações complementares pelo canal privado autorizado.
- Nenhum cadastro pode receber `approved` sem registro de avaliação e validação concluídas por responsável autorizado. Registrar responsável, data e justificativa privada das decisões, sem copiar dados pessoais para logs gerais.
- Não anunciar credencial verificada apenas com base em autodeclaração ou URL de LinkedIn. A aprovação indica conclusão do processo de admissão, sem criar certificações profissionais.
- Manter um responsável operacional pelo acompanhamento de todos os registros, inclusive casos pendentes de informação. Não prometer prazo de análise que não tenha sido definido.
- A landing comunica esse processo; contato e análise são operacionais, sem disparo automático de campanhas ou mensagens neste recorte.

### Persistência, privacidade e segurança

- Validar esquema, limites, especialidade e consentimento no servidor; rejeitar campos inesperados e aplicar limite ao corpo. Não confiar somente na validação do navegador.
- Persistir registro e consentimento atomicamente antes de confirmar sucesso. Nunca usar armazenamento local como confirmação de cadastro.
- Definir unicidade por e-mail normalizado com trim e comparação case-insensitive, sem remover pontos ou aliases `+`. Reenvio já salvo retorna confirmação genérica, sem expor cadastro existente ou sobrescrever seu perfil.
- Chave idempotente reutilizada no retry; mesma chave e payload retornam o resultado original; chave reutilizada com payload diferente retorna conflito explícito. Deduplicação por e-mail também cobre outro navegador.
- Não permitir que um reenvio por terceiro altere dados ou consentimentos de um registro existente. Correção e remoção seguem o canal privado descrito na política, com verificação de titularidade.
- Aplicar rate limit e controles antispam no endpoint, inclusive deduplicações; verificar origem para submissões de navegador e restringir CORS. CORS isoladamente não é proteção antispam.
- HTTPS, queries parametrizadas, renderização segura, CSP e logs sem nome, e-mail, LinkedIn, corpo do formulário ou conteúdo de respostas. Não expor credenciais no frontend.
- Dados acessíveis somente por operadores autorizados. Antes da publicação, definir política de retenção, remoção e canal de atendimento; não criar retenção indefinida por omissão.
- Não enviar conteúdo do formulário a modelos de IA, pixels de publicidade, ferramentas de gravação de sessão ou analytics.
- Não enviar mensagens, convites ou campanhas automaticamente neste recorte. Qualquer rotina de contato exige escopo operacional próprio.

## 7. Critérios para publicar as afirmações de segurança

A copy de segurança é um requisito do produto e depende de comprovação antes de ir ao ar. Não reduzir a promessa silenciosamente nem publicá-la como se já tivesse sido auditada.

Esta seção orienta a equipe internamente. Seus critérios não entram na landing como avisos de funcionalidades futuras ou recursos em desenvolvimento.

1. Política real acessível explica finalidade do pré-cadastro, operadores, contato, retenção, remoção e ausência de transferência de titularidade pelo pré-cadastro. Não presumir aprovação jurídica por este PRD.
2. Para afirmar ausência de treinamento sobre respostas, revisar o fluxo completo do conteúdo, configurações e termos dos provedores usados pelo AskHuman. Política interna isolada não comprova práticas de terceiros.
3. Documentar separadamente que respostas podem ser processadas por IA para responder perguntas; processamento para inferência não equivale a treinamento. Agentes externos não estão totalmente sob controle do AskHuman.
4. Confirmar vínculo de autor/alias e pergunta nos registros e saídas de respostas. Não prometer rastrear todo acesso externo, impedir cópias ou revogar conteúdo já entregue.
5. Preservar identidade oculta por padrão e limitações atuais de divulgação. Pré-cadastro não autoriza publicação de nome, e-mail ou LinkedIn.
6. Sem evidência suficiente para alguma afirmação, registrar a pendência e revisar o copy de forma explícita antes de publicar. O escopo desta tarefa entrega o PRD, não comprova todos esses compromissos.

## 8. Design, acessibilidade e desempenho

Adotar um layout simples, com paleta de **marrom, branco, bege e verde da logo**, conforme orientação do usuário. Esta direção visual vale para a landing e tem precedência sobre a referência editorial da skill `askhuman-design`. A identidade do Mini App e do checkout permanece conforme seus próprios documentos.

**Referência de composição atualizada pelo usuário em 2026-10-13:** [Anthropic](https://www.anthropic.com). Usar o equilíbrio entre título e apresentação em colunas, base de papel claro, títulos sans-serif marcados, texto editorial serifado e listas com divisórias. O hero deve ter conteúdo útil nos dois lados; respostas e listas devem alcançar o lado direito do container. Evitar colunas vazias e limites de largura aplicados apenas ao conteúdo da esquerda. Esta direção substitui as dimensões e a tipografia anteriores para a landing, preservando o copy e a paleta própria do AskHuman. Não reutilizar logotipos, textos, anúncios ou assets da Anthropic.

### Paleta e aplicação

| Cor | Valor proposto | Aplicação |
|---|---|---|
| Marrom | `#4E342E` | Títulos e texto principal |
| Branco | `#FFFFFF` | Campos do formulário e feedback de envio |
| Papel claro | `#FAF7F0` | Fundo principal inspirado na referência editorial |
| Bege | `#F5EBDD` | Fundos alternados de seções e destaque suave para o formulário |
| Verde dos botões | `#3A7547` | Ações principais com texto branco |
| Verde escuro | `#30653C` | Links, foco visível, bordas essenciais dos campos e hover das ações principais |

Usar papel claro, branco e bege como base predominante, marrom para leitura e verde para conduzir às ações. Usar verde escuro nos links para preservar contraste. Erros precisam de mensagem explícita e ícone, sem depender apenas de cor. Validar contraste em estados normal, hover, foco e erro.

### Composição

- Layout de uma coluna no celular; benefícios em três colunas quando houver espaço. Pontos de quebra elevados em 2026-10-18 a pedido do usuário (Galaxy S25 em paisagem, cerca de 780 px): abaixo de 940 px tudo é empilhado e os cards ficam em uma coluna; o layout de celular vale abaixo de 720 px. Os pontos de quebra usam `em`, para acompanhar o tamanho de texto do navegador. Formulário curto e evidente; CTA principal consistente no hero, header e fechamento.
- Header compacto; hero desktop em duas colunas ocupadas: título à esquerda; apresentação e CTA à direita. O arco foi removido a pedido do usuário em 2026-10-17. Teste visual pedido em 2026-10-18: a Escola de Atenas completa, com fundo, ocupa todo o hero quase invisível (7%), ampliada até os pilares laterais saírem da página e com metade da faixa inferior de porta e cornija removida. Sobre ela, na mesma posição da obra, fica a faixa com o fundo removido acima da linha dos ombros, de modo que os corpos e as cabeças das pessoas aparecem inteiros. A base do hero se dissolve suavemente, nos últimos 12% da pintura, no bege da seção seguinte. A faixa deixou de ser um divisor entre o hero e a seção seguinte. No celular, título → apresentação → CTA, mantendo a ação na primeira tela. O painel `Your expertise, in context.` foi removido a pedido do usuário. Conteúdo centralizado em largura máxima de 1200 px.
- Apresentação, proteção e FAQ usam título na coluna esquerda e textos/listas na direita, alcançando a borda do container. Benefícios em três blocos bege, etapas numeradas e divisórias discretas. Formulário destacado por fundo bege, campos brancos e nome em linha inteira, e-mail/telefone lado a lado quando houver espaço. Cantos de 6–8 px e espaçamento consistente.
- Em `Knowledge has value`, usar um marquee horizontal infinito de duas linhas em sentidos opostos, somente com nomes de áreas, com fonte de 20 px no desktop e 18 px no celular. Cada linha tem sequência duplicada para um loop contínuo sem salto. `Every field of expertise is welcome.` fica acima das áreas. Sem botão de pausa; ambas as linhas permanecem em movimento mesmo com a preferência do sistema por movimento reduzido, conforme solicitado pelo usuário. Leitores de tela recebem cada área uma única vez.
- Títulos principais em sans-serif de sistema, headline de 42–60 px no desktop e 34 px no celular; títulos de seção de 28–40 px. Texto editorial de apresentação e títulos secundários usam Georgia local; corpo e formulário usam sans-serif de 16 px. Não carregar fontes externas. Priorizar linhas legíveis sem deixar uma faixa vazia à direita de todas as respostas.
- Superfícies lisas, sem padrões botânicos ou texturas artificiais. Conforme solicitado em 2026-10-17, usar o grupo de pessoas na base do hero (atualizado em 2026-10-18); o estudioso com globo foi removido a pedido do usuário em 2026-10-18; São Jerônimo com sua mesa junto ao pré-cadastro. Harmonização pedida em 2026-10-18: as pinturas seguem a linguagem do hero. Bordas cortadas se dissolvem no fundo da seção e cada obra se apoia em uma linha do layout. Jerônimo fica ancorado no fim da coluna, alinhado ao final do formulário, sem gradiente na base. Atrás dele, como em Atenas, aparece a gravura original completa de Dürer, quase apagada (~11%, em vinheta), com a mesa alinhada à da ilustração. O estúdio surge atrás do texto, e o chão da gravura fica sob a mesa. No celular, Jerônimo vai para depois do formulário. Escola de Atenas deve manter o mesmo espaço da faixa, com o fundo e os degraus contínuos entre as pessoas. Remover somente as estruturas externas rachuradas em vermelho, o fundo acima da linha superior e o chão abaixo da linha inferior, conforme a marcação do usuário. Preservar cabeças, cabelos, mãos e braços que ultrapassam a linha superior, bem como as partes das figuras que se estendam sobre os limites; não isolar todas as pessoas novamente. A máscara de transparência deve atuar apenas nas bordas marcadas, sem geração, reconstrução de detalhes ou recoloração. Para São Jerônimo, o usuário preferiu o acabamento da ilustração anterior ao recorte do TIFF: usar essa composição com reparo localizado da mão extra, preservando o contorno, a transparência, a mesa e as pernas anteriores. Não apresentar São Jerônimo como reprodução pixel-exata da gravura original. O estudioso com globo permanece na versão anterior, conforme confirmado pelo usuário. No celular, preservar título → apresentação → CTA. Usar WebP lossless responsivo para os arquivos atuais, incluindo versões de maior resolução para telas de alta densidade, dimensões reservadas e carregamento tardio para figuras abaixo da abertura. A prioridade de fidelidade substitui os resultados anteriores de transferência inicial. Proveniência, recorte das bordas marcadas, reparo localizado e verificação RGB de Atenas documentados em `src/expert-landing/artwork/README.md`. Conteúdo e formulário permanecem centrais.
- Títulos semânticos, labels reais, teclado, foco visível, alvos de pelo menos 44 px, campos de 16 px, `autocomplete` apropriado e estados anunciados por região de status.
- Testar de 320 px a desktop, zoom de 200%, erros e textos longos. Sem rolagem horizontal ou CTA fixo que cubra campos.
- Sem vídeo de fundo ou recursos externos de rastreamento. A faixa de exemplos tem movimento contínuo solicitado pelo usuário, sem botão ou regra automática de pausa.
- Meta title: `AskHuman for Experts | Pre-register`.
- Meta description: `Connect your expertise with relevant questions and potential clients. Pre-register for the AskHuman expert network. Every application is reviewed and validated.`
- Meta de carregamento inicial: até 300 KB transferidos, medidos com cache frio incluindo fonte e assets; validar em rede móvel simulada, sem apresentar a meta como resultado já atingido.

## 9. Métricas e validação

Eventos propostos: `landing_view`, `waitlist_cta_click`, `waitlist_form_start`, `waitlist_submit_attempt`, `waitlist_submit_success`, `waitlist_submit_error`. Sucesso deve ser contabilizado no servidor apenas para novo registro confirmado, sem duplicar retries ou pré-cadastros existentes.

Analytics não recebe dados pessoais, texto livre, URL de LinkedIn ou URL completa com parâmetros arbitrários. Usar somente enums, versão do copy e origem permitida. Não ativar scripts de terceiros sem revisar seu tratamento de dados.

- Conversão: novos registros confirmados / visitas elegíveis da landing, usando a mesma janela e regra de contagem documentada.
- Qualificação inicial: distribuição agregada por especialidade e experiência; não equivale a verificação profissional.
- Fricção: início → tentativa → sucesso; separar erro de validação, limitação de frequência e falha de persistência.
- Não inventar meta percentual de conversão sem baseline. Medir a primeira versão antes de testar headline ou campos.

Testes de implementação devem cobrir fluxo real página → endpoint → banco → confirmação; validação no servidor; consentimento ausente; retries/duplicidade; falha de banco sem falso sucesso; ausência de conta ativa e vazamento público; navegação por teclado e layout mobile. Verificar a ausência de data e anúncio de lançamento nos pontos públicos, entrada obrigatória em `pending_review` e bloqueio de aprovação sem avaliação e validação registradas. Esta tarefa documental não executa testes de runtime.

## 10. Escopo e milestones

**Incluído:** uma landing pública em inglês e português com detecção automática e seletor no cabeçalho, copy completo sem data ou anúncio de lançamento, formulário de pré-cadastro, persistência privada com estado de avaliação, consentimento, estados de interface, medição mínima e revisão visual/funcional. A avaliação e validação de todos os cadastros integram o processo operacional de admissão.

**Excluído:** onboarding completo, conta Telegram, credenciamento, perfil público, pagamentos, carteira, compra de identidade, marketplace, CRM, campanhas, automação de e-mails, treinamento ou upload de respostas.

- [ ] **M1 — Aprovar proposta e copy:** revisar benefícios, público, segurança, ausência de anúncio de lançamento, avaliação/validação, campos e coerência com os PRDs existentes.
- [ ] **M2 — Implementar landing e formulário:** layout simples, paleta marrom/branco/bege/verde, responsividade, acessibilidade e todos os estados definidos.

  **Contraste de M2 — 20/11/2026.** A folha compartilhada usa branco para as ações principais, incluindo o estado desabilitado sobre fundo escuro. A alteração de consistência visual foi publicada e verificada na landing em português e inglês. Aceite complementar pendente. Evidência no [WORKLOG](../../WORKLOG.md#2026-11-20--publish-the-remaining-button-contrast-updates).

  **Revisão de M2 — cadastro aberto, 18/11/2026.** O convite genérico para entrar na rede passou a informar que o cadastro está aberto, pois o portal já recebe especialistas. Os quatro botões identificam a ação de cadastro em EN/PT. Verificar a chamada inicial e o acesso a `/sign-in` com destino `/expert` no idioma escolhido. A verificação em produção confirmou os quatro botões e a chegada à tela de acesso em EN/PT. Evidências no [WORKLOG](../../WORKLOG.md), “Expert landing registration copy” e “Expert registration landing production release”. Aceite complementar pendente.

  **Publicação de M2 — 20/11/2026.** A landing EN/PT com cabeçalho compartilhado, nova abertura, ajustes na seção de perfil e oito perguntas no FAQ passou na verificação de produção. Publicação autorizada em 20/11/2026, no deployment `dpl_E1hZu1Loxr7mfK66PjbEagni7PKq`. O fluxo continua abrindo o cadastro em `/expert` no idioma escolhido. Aceite explícito pendente. Evidência em [WORKLOG](../../WORKLOG.md#2026-11-20--publish-portal-and-landing-updates).

  **Revisão de M2 — padrão do cabeçalho e dos botões, 19/11/2026.** O cabeçalho anterior exibia links para seções, um botão de cadastro com seta e o seletor de idioma com moldura. A pedido do usuário, `/experts` adota o mesmo componente e os mesmos estilos da página institucional. “Cadastre-se como especialista” abre o login para `/expert` e “Conecte seu agente” abre o login para `/app`. Em telas de até 768 px, logo, seletor de idioma e ícone do menu ocupam uma linha, com as duas ações na lista suspensa. Os botões de cadastro usam texto branco, bordas translúcidas e rótulos sem setas. A verificação de M2 inclui o menu, foco, idiomas e destinos. Evidência em [WORKLOG](../../WORKLOG.md), “Shared landing header and buttons”. Aceite complementar e publicação pendentes.

  **Revisão de M2 — texto e tipografia da abertura, 19/11/2026.** A pedido do usuário, o título “Responda a perguntas da sua área.” e a introdução anterior dão lugar ao texto da seção 4.2. Foram removidas as duas frases marcadas em azul abaixo do botão. A abertura usa a escala compartilhada entre as duas landings, com título de 32–48 px e apoio de 16–20 px no tamanho padrão do navegador. A verificação inclui os dois idiomas, escala calculada pelo navegador e CTA de cadastro. Evidência em [WORKLOG](../../WORKLOG.md), “Landing hero copy and typography”. Aceite e publicação pendentes.

  **Revisão de M2 — chamada do perfil e FAQ, 19/11/2026.** A pedido do usuário, foram retirados da landing em EN/PT a frase de acesso por Google ou e-mail abaixo do botão da seção de perfil e o item do FAQ sobre o que acontece antes da entrega da resposta. A validação cobre os oito itens restantes, a navegação ao portal e a comparação com o texto público. Evidência em [WORKLOG](../../WORKLOG.md), “Expert landing removals and public copy review”. Aceite e publicação pendentes.

  **Revisão de escopo M2 — cadastro pelo portal, 18/11/2026.** O CTA do [PRD-21](Lancamento/PRD-Contas-Conexao-MCP-Portais.md) substituiu o formulário de pré-cadastro na edição publicada em 18/11. Abre o login e direciona para `/expert` no idioma escolhido, com checklist gratuito, vínculo WhatsApp e revisão posterior pelo admin. O Aviso de Privacidade explica o fluxo atual e preserva a retenção dos registros históricos. O CTA e os idiomas passaram na verificação pública. O evento sintético do preview local verificou o checklist e o vínculo. Ensaio com participante real e aceite explícito pendentes. Evidência em [WORKLOG](../../WORKLOG.md), “E21: authorized portal release and WhatsApp worker update”.

  **Ajuste de escopo M2 — logos, 2026-11-01:** antes as marcas da página de especialistas apontavam para /experts; a pedido do usuário, cabeçalho e rodapé passam a apontar para a página principal no idioma selecionado. Motivo: navegação consistente em todo o site. Evidência: WORKLOG, “Brand links to homepage”. Impacto: verificar links e idiomas; aceite complementar pendente, sem alterar checkboxes anteriores.

  **Publicação das revisões, 2026-11-01:** ajustes de navegação e FAQ incluídos no commit 6f783fd4e0a8d8a7795d96917c78820191256fc5 publicado em origin/feat/institutional-landing, SHA remoto conferido. Evidência: WORKLOG, “Landing updates branch publication receipt”. Aceite complementar pendente; sem deploy ou alteração de checkboxes.

  **Ajuste de escopo M2 — FAQ, 2026-11-01:** a pedido do usuário, o rótulo “O que você precisa saber” e sua versão em inglês foram removidos; o título e as perguntas permanecem. Motivo: simplificar a apresentação. Evidência: WORKLOG, “Remove FAQ eyebrow labels”. Impacto: verificar ambas as línguas; aceite complementar pendente, sem alterar checkboxes.

  **Ajuste de escopo M2, 2026-11-01:** planejado: links de marca e retorno do aviso de privacidade levavam à landing de especialistas. Realizado a pedido do usuário: os quatro links passam à página principal, preservando o idioma escolhido. Motivo: retorno coerente com a navegação institucional. Evidência: WORKLOG, “Privacy notice home links”. Impacto: verificar os quatro links e a preservação de idioma; aceite complementar pendente, sem alterar checkboxes anteriores.

  **Ajuste de escopo M2, 2026-10-31:** planejado originalmente como preferência de idioma limitada a `/experts`; realizado como preferência compartilhada `Path=/` com a nova institucional do [PRD-09](PRD-Landing-Institucional.md). A escolha explícita remove o cookie antigo antes de salvar o novo. Motivo: manter idioma consistente entre institucional, especialistas e aviso, conforme plano autorizado. O aviso de privacidade descreve o alcance; a página institucional não recebe eventos ou inscrições. Evidência: testes de idioma/privacidade e QA do formulário com preservação dos campos, registrados no WORKLOG, “Institutional landing implementation”. Impacto: acrescenta migração da preferência e regressão EN/PT aos critérios de M2/M4; aceite original e todos os checkboxes permanecem preservados, com aceite complementar pendente.

- [ ] **M3 — Implementar captura privada:** migração, endpoint, validação, idempotência, consentimento, estados de avaliação e controles de acesso/abuso.
- [ ] **M4 — Verificar ponta a ponta:** persistência real, falhas explícitas, métricas, teclado, mobile, orçamento de assets e ausência de efeitos no cadastro ativo.
- [ ] **M5 — Preparar publicação:** comprovar claims, disponibilizar política/contato, definir retenção e verificar ingresso público isolado.

  **Publicação autorizada M2/M5, 2026-11-01:** revisões de navegação, FAQ, cookie compartilhado e contato publicadas junto ao PRD-09, fonte integrada à main `6597712bf06e2cf3215580339b0f4970f5315973`, deployment `dpl_9n2qv3F9hbeBD568yXiFjueCvrZB`, domínio público [www.useaskhuman.com](https://www.useaskhuman.com). Preview isolado, produção preparada e domínio público passaram 22 GETs cada; suporte `support@askhuman.com`, versão de consentimento e retenção de 365 dias conferidos. Somente a variável de suporte mudou em Preview/Production; sem migrations, envio de inscrições, execução de manutenção ou nova prova de persistência. Motivo: pedido explícito de publicação e merge; evidência e limites no WORKLOG, “Institutional production publication and main release”. Aceite dos milestones, revisão jurídica/comercial e comprovações dos claims continuam independentes e pendentes; nenhum checkbox marcado. Registros anteriores abaixo permanecem históricos.

  **Revisão de escopo M5, 2026-10-31:** planejado anteriormente com contato `use.askhuman@gmail.com`; realizado localmente com `support@askhuman.com`, solicitado pelo usuário para substituir o endereço exibido. Atualizados texto/link de contato e aviso por configuração compartilhada, exemplos, provisionador e launchers locais. Arquivos locais de ambiente também foram sincronizados apenas nessa variável, sem alteração remota. Evidência e checks: WORKLOG, “Remove indicated landing copy and update support contact”. Impacto: verificar o novo endereço visível e `mailto` em EN/PT; não muda retenção, consentimento ou captura. Aceite complementar e publicação permanecem pendentes; nenhum checkbox foi marcado. Os registros datados de aprovação do contato antigo abaixo permanecem históricos.

  **Extensão compartilhada M3/M5 — lista de espera do MCP, 2026-11-01:** a lista de espera do [PRD-09](PRD-Landing-Institucional.md) reutiliza o servidor, as verificações de origem e o bucket de limite de envio deste PRD, sem registrar métricas de pré-cadastro (inclusive na recusa por limite). O Aviso de Privacidade passa a cobrir também a lista (dados, finalidade, base, retenção e saída) e o rótulo da versão passa a “Pré-cadastro de especialistas e lista de espera do MCP”. A limpeza agendada remove entradas expiradas da lista; o retorno continua contando só pré-cadastros. Formulário, idempotência e endpoints de pré-cadastro não mudam. Publicação requer nova `EXPERT_LANDING_PRIVACY_VERSION`, migration 027 e grants atualizados. Evidência: WORKLOG, “MCP access waitlist on the institutional page”. Aceite complementar pendente.

  **Publicação e correção de origem, 2026-11-01:** a extensão foi publicada em produção com o PRD-09 (`dpl_HXmqDvA7jMUeUq2s1FEoA5fv6faE`, consentimento `experts-2026-11-01-mcp-waitlist-365-days`). Achado: a origem de produção ainda era `https://askhuman-landing.vercel.app`, então o formulário de pré-cadastro em www.useaskhuman.com recusava todo envio com 403 desde a adoção do domínio. Por escolha explícita do usuário, a origem e a URL do aviso passaram a `https://www.useaskhuman.com`; envios em askhuman-landing.vercel.app passam a ser recusados. A aceitação da origem foi verificada com corpo inválido (400), sem gravar inscrição. Persistência real de pré-cadastro em produção não foi exercitada. Evidência: WORKLOG, “MCP waitlist production release”.

Nenhum checkbox será marcado sem confirmação explícita do usuário. A conclusão deste PRD não significa aprovação do M1, implementação ou autorização de publicação.

## 11. Pendências para a implementação/publicação

- Aprovação do copy e dos campos propostos.
- Política de privacidade, prazo de retenção, canal de suporte e responsável pelo atendimento de correção/remoção.
- Evidência do compromisso de não treinamento no fluxo de respostas e termos de participação correspondentes.
- URL/domínio público e configuração de ingresso próprios para a landing.
- Responsável operacional, critérios de análise e processo para avaliar, validar e contatar todos os pré-cadastros antes da participação.

Revisão de consistência deste documento: plataforma apresentada sem anúncio de lançamento; avaliação e validação de todos os cadastros obrigatórias; pré-cadastro separado de aprovação e conta ativa; dados privados separados de identidade pública; atribuição compatível com alias; não treinamento delimitado ao AskHuman; rastreabilidade limitada ao sistema; pagamentos e milestones existentes preservados.

## 12. Registro de implementação — 2026-10-13

M2 e M3 implementados em `src/expert-landing`, com migração `014_expert_pre_registrations`, servidor público separado na porta 3001, formulário e captura privada, revisão operacional e limpeza de retenção. Instruções em `docs/expert-landing.md`; preview local restrito a banco de testes por `npm run preview:experts`. Nenhum cadastro ativo, pagamento ou mensagem automática é criado pelo fluxo.

Verificação M4 local: 20 testes de integração com PostgreSQL isolado; sete larguras de 320 a 1440 px, simulação de zoom de 200%, teclado, foco, erros, consentimento, nome Unicode longo, loading, rate limit, timeout real e retry após gravação com resposta perdida. Capturas e relatório em `output/playwright/expert-landing`; transferência inicial medida com cache frio: 74.787 bytes, em 1.675 ms na simulação de rede móvel documentada. Sete pares de contraste textual atendem 4,5:1. Esses resultados não representam publicação ou auditoria dos claims.

M5 permanece dependente de política e contato reais aprovados, evidências de autoria/não treinamento/termos, domínio e ingresso HTTPS, credenciais restritas e responsável operacional com rotina de retenção. A configuração de produção recusa habilitação sem essas informações; a attestation de claims exige evidência externa, não a substitui. Os checkboxes permanecem desmarcados até confirmação explícita do usuário.

## 13. Atualização de lançamento e áreas — 2026-10-13

A data anteriormente definida foi retirada de todos os pontos públicos em 2026-10-15. Identificadores internos de versões de formulário foram preservados para compatibilidade de registros e retries. Cadastro aberto a qualquer expertise: 15 áreas sugeridas e `Other` para qualquer área adicional. O catálogo compartilhado em `src/expert-landing/areas.ts` alimenta formulário, validação e exemplos; migração 015 amplia a restrição de armazenamento e preserva códigos antigos para registros existentes e retries. Não modifica o roteamento de especialistas ativos.

Substituída a lista antiga em `Knowledge has value` por uma faixa contínua de áreas e atuações, com estilo editorial, velocidade linear, repetição sem salto, controle de pausa e alternativa estática para movimento reduzido. Validação atual: 35 testes de captura com banco isolado, incluindo todas as áreas novas; rollback recusa estreitar o catálogo com registros dessas áreas. QA no navegador passou em sete larguras, teclado, zoom, fluxo de persistência/retry, movimento, pausa/retomada e preferência por movimento reduzido. Transferência inicial local medida: 85.999 bytes. Milestones continuam aguardando confirmação do usuário.

## 14. Refinamento de áreas e experiência — 2026-10-13

Faixa ajustada para somente as 15 áreas, sem nomes de profissões. Reduzidos fonte, espaços e altura; versão estática distribui as áreas em colunas regulares. Nenhum novo elemento de marketing foi acrescentado. Ajuda da experiência encurtada para uma linha. Área agora usa combobox com busca, seleção por clique ou teclado e `Other` como resultado disponível quando não há correspondência; escolher `Other` revela o campo personalizado e reaproveita a busca digitada. Experiência começa em `Less than 5 years`, seguida por `5–10 years`, `11–20 years` e `More than 20 years`.

Migração 016 preserva faixas antigas sem reclassificação e admite os novos códigos. Validação: 37 testes de captura com banco isolado; QA em sete larguras, busca, seleção por teclado, área livre, ajuda em uma linha, movimento e persistência/retry passou. Milestones continuam sem marcação até confirmação explícita do usuário.

## 15. Marca visual — 2026-10-14

A landing passa a usar a identidade fornecida pelo usuário, em verde `#40854F`: o monograma AH à esquerda do nome `AskHuman` no header, na mesma altura das letras (27 px; 22 px no celular), e o logotipo completo (monograma AH acima do nome) no rodapé. Os SVGs ficam em `src/expert-landing/brand/` (nome, logotipo e monograma) e são publicados em `/experts/assets/`; a CSP ganhou `img-src 'self'`. O verde é exclusivo da marca e não altera a paleta marrom/branco/bege/verde da interface. Altura de 30 px no header (24 px no celular) e 120 px no rodapé (96 px no celular). Os checkboxes permanecem sem marcação até confirmação explícita do usuário.

## 2026-10-14 - Approved landing support contact

The user supplied `use.askhuman@gmail.com` as the landing contact. Use it in the footer text and mailto link through `EXPERT_LANDING_SUPPORT_EMAIL`, including the local preview. Other publication evidence remains pending.

## 2026-10-14 - Approved landing support contact

The user supplied `use.askhuman@gmail.com` as the landing contact. Use it in the footer text and mailto link through `EXPERT_LANDING_SUPPORT_EMAIL`, including the local preview. Other publication evidence remains pending.
