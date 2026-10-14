# PRD — Landing page de pré-cadastro de especialistas

**Produto:** AskHuman · **Data:** 2026-10-13 · **Status:** landing e captura implementadas e verificadas localmente; confirmação dos milestones e requisitos de publicação pendentes.

**Lançamento:** 20 de novembro de 2026. O usuário informou dia e mês; 2026 foi adotado como a próxima ocorrência de 20 de novembro. Copy público: `Launching November 20, 2026`.

**Diretriz editorial:** apresentar a plataforma e seus recursos no presente, como produto pronto para o lançamento. A abertura ao público tem data definida; o copy não deve sugerir desenvolvimento incerto nem expor etapas internas de implementação. Todos os pré-cadastros serão avaliados e validados antes da aprovação.

## 1. Objetivo

Converter profissionais experientes, pesquisadores, docentes e pessoas com trajetória acadêmica em pré-cadastros qualificados para a rede de especialistas do AskHuman. A página deve tornar evidente, em poucos segundos, quem pode participar, como seu conhecimento pode gerar renda e oportunidades comerciais e como sua contribuição será tratada.

**Conversão principal:** pré-cadastro persistido com sucesso no servidor. Clique no CTA ou envio do formulário sem confirmação de persistência não contam como conversão.

**Posicionamento:** conhecimento adquirido pela prática profissional, estudo acadêmico, ensino ou pesquisa transformado em respostas úteis para demandas específicas, com praticidade, atribuição e remuneração. O produto conecta agentes de IA à experiência humana; explicar isso em linguagem simples, com benefícios concretos, sem prometer emprego ou renda garantida.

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
| Renda de casa | Receber por compartilhar experiência remotamente | Benefício concreto da plataforma, com participação a partir do lançamento e da aprovação; sem promessa de renda mínima |
| Praticidade | Perguntas focadas, sem deslocamento e sem necessidade de criar um curso | Participação voluntária; consultas aceitas podem ter prazos definidos |
| Controle | Dados pessoais e contribuições não são apresentados como propriedade do AskHuman | Política deve explicar tratamento, permissões e condições de uso antes de publicar a afirmação |
| Não treinamento | AskHuman não usa dados pessoais nem respostas para treinar modelos de IA | Compromisso exige política e configuração dos serviços que processam conteúdo compatíveis; não estender garantia a agentes externos |
| Crédito e rastreabilidade | Cada resposta é vinculada ao autor e à pergunta correspondente | Crédito pode usar alias; rastreabilidade cobre registros do AskHuman, sem prometer rastrear cópias externas |

A landing apresenta a plataforma pronta para o lançamento e convida especialistas a se pré-cadastrarem para avaliação e validação. O pré-cadastro não cria conta ativa, carteira, janela de identidade, perfil público ou disponibilidade para consultas. Não modifica pagamentos, anonimato, preferências ou contratos dos demais PRDs.

## 4. Estrutura e copy da página

Toda a interface, incluindo validação, estados e metadados públicos, será em inglês UTF-8. O texto abaixo é a proposta editorial para revisão e implementação. As afirmações de segurança seguem os critérios de publicação da seção 7.

### 4.1 Header

- Marca: `AskHuman`.
- Âncoras secundárias: `How it works` e `Your expertise, protected`.
- CTA: `Pre-register as an expert`.

Não incluir navegação para compradores, links comerciais de carteira ou menus que desviem da conversão principal.

### 4.2 Hero

**Eyebrow:** `For professionals, researchers, and academics`

**Headline:** `Turn years of study and experience into new earning opportunities.`

**Subheadline:** `AskHuman connects your expertise with focused questions from businesses and their AI agents. Share what you know, earn from home, and access a qualified channel for opportunities in your field.`

**CTA principal:** `Pre-register as an expert`

**Microcopy:** `Free pre-registration. No payment or wallet required. Every application is reviewed and validated.`

**Data visível junto ao CTA:** `Launching November 20, 2026`.


Hero deve mostrar proposta, público, data de lançamento, CTA e natureza de pré-cadastro antes de qualquer explicação técnica. Não usar vídeo obrigatório nem imagem que empurre o CTA para fora da primeira tela em celular.

### 4.3 Identificação com o público

**Título:** `You’ve built the knowledge. Now expand its reach.`

**Texto:** `If you’ve spent years studying a subject, conducting research, or solving real problems in your field and want to turn that knowledge into new income and business opportunities, AskHuman is for you.`

**Complemento:** `Whether you’re a researcher, educator, academic, independent consultant, or experienced professional, your specialized knowledge can help answer questions that general information alone cannot.`

Essa construção inclui trajetórias profissionais e acadêmicas: identifica conhecimento aprofundado pela prática, estudo ou pesquisa, explicita o que será expandido e conecta a intenção aos benefícios.

### 4.4 Benefícios

**Título:** `Make your expertise work for you.`

| Título | Texto |
|---|---|
| `A qualified channel for your expertise` | `Reach businesses with specific questions in your field. Turn relevant demand into paid consultations and new business opportunities.` |
| `Earn without leaving home` | `Get paid for sharing knowledge gained through professional practice, academic study, or research, without leaving home.` |
| `Less setup. More practical contribution.` | `Answer focused questions without creating a course or traveling to meetings. Choose opportunities that fit your expertise and availability.` |

Qualquer relação comercial por nome ou contato continua sujeita à autorização e às regras de identidade do produto. O bloco não promete exposição pública ou aquisição de clientes automática.

### 4.5 Como funciona

**Título:** `From expertise to opportunity, in three steps.`

1. **`Pre-register`** — `Tell us about your expertise and your professional or academic background. Pre-registration is free.`
2. **`Complete our review`** — `Every application is evaluated and validated. We review your professional or academic background and its relevance to your chosen specialty, and contact you if more information is needed.`
3. **`Start at launch`** — `Once approved and onboarded, access relevant consultation opportunities from November 20, 2026. Review the terms, choose when to participate, and answer remotely.`

O fluxo público é pré-cadastro → avaliação e validação → aprovação e onboarding → participação no lançamento. O onboarding completo pertence ao PRD do Mini App; Telegram não é requisito para pré-cadastro. A comunicação pública não expõe etapas de desenvolvimento.

### 4.6 Segurança, autoria e confiança

**Título:** `Your expertise, protected and credited.`

- **`Your data and contributions remain yours`** — `Your personal data and original contributions remain yours. AskHuman handles them under the Privacy Notice and participation terms, without taking ownership of your expertise.`
- **`No AI training by AskHuman`** — `AskHuman does not use your personal data or answers to train AI models. Answers are shared to address specific questions under the applicable participation terms.`
- **`Every answer is attributed and traceable`** — `Within AskHuman, each answer is linked to its author and the question it addresses. Attribution can use your specialist alias, in line with the platform’s identity settings.`

Detalhes sobre entrega a agentes externos e limites de rastreabilidade ficam na FAQ e nos termos de participação. O bloco principal mantém as três mensagens de confiança claras e curtas.

O crédito identifica a origem da resposta; não significa divulgação automática do nome real, licença de uso irrestrita ou pagamento pela landing. Não afirmar criptografia ponta a ponta, ausência de acesso pela plataforma, proteção contra toda cópia ou auditoria on-chain de todas as respostas.

### 4.7 Pré-cadastro

**Título:** `Bring your expertise to AskHuman.`

**Texto:** `Pre-register for the November 20, 2026 launch and tell us where your expertise can make a difference. Every application is evaluated and validated before approval.`

**Botão de envio:** `Pre-register as an expert`

**Texto junto ao botão:** `Free pre-registration. No commitment to accept consultations.`

**Consentimento obrigatório, desmarcado:** `I agree to the Privacy Notice and to be contacted about my AskHuman pre-registration.`

O link `Privacy Notice` deve abrir a política real; não usar `#`, modal vazio ou texto provisório em produção. Não adicionar newsletter, compartilhamento com parceiros ou opt-in promocional a esse consentimento.

### 4.8 FAQ

| Pergunta | Resposta |
|---|---|
| `Who is this for?` | `Professionals, researchers, educators, and academics with knowledge gained through practice, study, or research who want to expand their earning and business opportunities. All fields of expertise are welcome. Choose an area from the form or select Other to tell us about yours. Every application is reviewed and validated.` |
| `Does pre-registration cost anything?` | `No. Pre-registration is free and does not require payment details or a wallet. Consultation terms are presented before you accept an opportunity.` |
| `When does AskHuman launch?` | `AskHuman launches on November 20, 2026. Pre-register now so your application can be evaluated and validated before participation.` |
| `Are all applications reviewed?` | `Yes. Every application is evaluated and validated. We review your professional or academic background, expertise, and relevance to your chosen specialty. We may request additional information. Pre-registration does not mean automatic approval.` |
| `Does approval guarantee paid consultations?` | `Approval allows you to participate after onboarding. Opportunities depend on relevant demand in your specialty; earnings depend on the paid consultations you complete.` |
| `How will I answer questions?` | `You receive consultation messages and send your answers through Telegram. You do not need to connect Telegram to pre-register.` |
| `Will my answers be used to train AI?` | `AskHuman does not use your answers to train AI models. Answers may be delivered to external AI agents to address specific questions; their handling of received content is subject to the applicable terms and cannot be fully controlled by AskHuman.` |
| `Will my name and contact details be public?` | `Your pre-registration details stay private. Specialist attribution uses an alias by default. Disclosure of your name or contact follows the platform’s authorization rules.` |
| `Do I need to commit to a fixed schedule?` | `You choose opportunities that fit your availability. Each consultation has its own terms and response deadline, which you review before participating.` |

### 4.9 Fechamento e rodapé

**Título final:** `Your knowledge deserves a wider reach.`

**Data:** `Launching November 20, 2026`.

**CTA:** `Pre-register as an expert`

Rodapé mínimo: marca, `Privacy Notice` e contato real de suporte aprovado antes de publicar. Não inventar testemunhos, contadores, logotipos de clientes, selos de verificação ou urgência artificial.

## 5. Formulário e fluxo de conversão

Um único formulário, alcançado pelos CTAs via âncora `#expert-waitlist`. Ao navegar para a âncora, posicionar foco no título do formulário sem apagar valores já preenchidos. Evitar formulário inicial em várias etapas.

| Campo | Label e opções em inglês | Regra |
|---|---|---|
| Nome | `Full name` | Obrigatório; 2–120 caracteres após trim; aceitar nomes Unicode |
| E-mail | `Email address` | Obrigatório; validação de formato no servidor; até 254 caracteres |
| Telefone | `Phone number (optional)` | Opcional; até 40 caracteres; 7–15 dígitos com formatação internacional; ajuda: `Optional. Helps with future verification and updates.` |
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
- Sucesso confirmado: `Your pre-registration is saved.` / `Your application will be evaluated and validated. We’ll contact you about the outcome or any additional information needed. AskHuman launches on November 20, 2026.`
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
- Data de lançamento com fonte única configurada como `2026-11-20`, exibida em inglês como `November 20, 2026` no hero, FAQ, fechamento e confirmação. Tratar como data civil, sem conversão de fuso que altere o dia. Não inferir um horário de abertura nem substituir a data por `Coming soon`.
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
- Dados acessíveis somente por operadores autorizados. Antes do lançamento, definir política de retenção, remoção e canal de atendimento; não criar retenção indefinida por omissão.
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

Adotar um layout simples, com paleta de **marrom, branco, bege e ciano**, conforme orientação do usuário. Esta direção visual vale para a landing e tem precedência sobre a referência editorial da skill `askhuman-design`. A identidade do Mini App e do checkout permanece conforme seus próprios documentos.

**Referência de composição atualizada pelo usuário em 2026-10-13:** [Anthropic](https://www.anthropic.com). Usar o equilíbrio entre título e apresentação em colunas, base de papel claro, títulos sans-serif marcados, texto editorial serifado e listas com divisórias. O hero deve ter conteúdo útil nos dois lados; respostas e listas devem alcançar o lado direito do container. Evitar colunas vazias e limites de largura aplicados apenas ao conteúdo da esquerda. Esta direção substitui as dimensões e a tipografia anteriores para a landing, preservando o copy e a paleta própria do AskHuman. Não reutilizar logotipos, textos, anúncios ou assets da Anthropic.

### Paleta e aplicação

| Cor | Valor proposto | Aplicação |
|---|---|---|
| Marrom | `#4E342E` | Títulos, texto principal, marca e texto sobre ciano |
| Branco | `#FFFFFF` | Campos do formulário e feedback de envio |
| Papel claro | `#FAF7F0` | Fundo principal inspirado na referência editorial |
| Bege | `#F5EBDD` | Fundos alternados de seções e destaque suave para o formulário |
| Ciano | `#67E8F9` | CTA principal e pequenos destaques, com texto marrom |
| Ciano escuro | `#0E7490` | Links, foco visível e bordas essenciais dos campos |

Usar papel claro, branco e bege como base predominante, marrom para leitura e ciano para conduzir às ações. Não usar ciano claro como texto sobre branco. Erros precisam de mensagem explícita e ícone, sem depender apenas de cor. Validar contraste em estados normal, hover, foco e erro.

### Composição

- Layout de uma coluna no celular; benefícios em três colunas quando houver espaço. Formulário curto e evidente; CTA principal consistente no hero, header e fechamento.
- Header compacto; hero desktop em duas colunas ocupadas: título à esquerda; apresentação, data e CTA à direita. No celular, título → apresentação → CTA, mantendo a ação na primeira tela. O painel `Your expertise, in context.` foi removido a pedido do usuário. Conteúdo centralizado em largura máxima de 1200 px.
- Apresentação, proteção e FAQ usam título na coluna esquerda e textos/listas na direita, alcançando a borda do container. Benefícios em três blocos bege, etapas numeradas e divisórias discretas. Formulário destacado por fundo bege, campos brancos e nome em linha inteira, e-mail/telefone lado a lado quando houver espaço. Cantos de 6–8 px e espaçamento consistente.
- Em `Knowledge has value`, usar um marquee horizontal infinito de duas linhas em sentidos opostos, somente com nomes de áreas, com fonte de 20 px no desktop e 18 px no celular. Cada linha tem sequência duplicada para um loop contínuo sem salto. `Every field of expertise is welcome.` fica acima das áreas. Sem botão de pausa; ambas as linhas permanecem em movimento mesmo com a preferência do sistema por movimento reduzido, conforme solicitado pelo usuário. Leitores de tela recebem cada área uma única vez.
- Títulos principais em sans-serif de sistema, headline de 42–60 px no desktop e 34 px no celular; títulos de seção de 28–40 px. Texto editorial de apresentação e títulos secundários usam Georgia local; corpo e formulário usam sans-serif de 16 px. Não carregar fontes externas. Priorizar linhas legíveis sem deixar uma faixa vazia à direita de todas as respostas.
- Superfícies lisas, sem molduras ornamentais, texturas desgastadas, padrões botânicos ou imagens decorativas obrigatórias. Ícones simples somente quando ajudarem a leitura; manter o conteúdo e o formulário como elementos centrais.
- Títulos semânticos, labels reais, teclado, foco visível, alvos de pelo menos 44 px, campos de 16 px, `autocomplete` apropriado e estados anunciados por região de status.
- Testar de 320 px a desktop, zoom de 200%, erros e textos longos. Sem rolagem horizontal ou CTA fixo que cubra campos.
- Sem vídeo de fundo ou recursos externos de rastreamento. A faixa de exemplos tem movimento contínuo solicitado pelo usuário, sem botão ou regra automática de pausa.
- Meta title: `AskHuman for Experts | Pre-register`.
- Meta description: `Get paid for your expertise from home. Pre-register for AskHuman's November 20, 2026 launch. Every application is reviewed and validated.`
- Meta de carregamento inicial: até 300 KB transferidos, medidos com cache frio incluindo fonte e assets; validar em rede móvel simulada, sem apresentar a meta como resultado já atingido.

## 9. Métricas e validação

Eventos propostos: `landing_view`, `waitlist_cta_click`, `waitlist_form_start`, `waitlist_submit_attempt`, `waitlist_submit_success`, `waitlist_submit_error`. Sucesso deve ser contabilizado no servidor apenas para novo registro confirmado, sem duplicar retries ou pré-cadastros existentes.

Analytics não recebe dados pessoais, texto livre, URL de LinkedIn ou URL completa com parâmetros arbitrários. Usar somente enums, versão do copy e origem permitida. Não ativar scripts de terceiros sem revisar seu tratamento de dados.

- Conversão: novos registros confirmados / visitas elegíveis da landing, usando a mesma janela e regra de contagem documentada.
- Qualificação inicial: distribuição agregada por especialidade e experiência; não equivale a verificação profissional.
- Fricção: início → tentativa → sucesso; separar erro de validação, limitação de frequência e falha de persistência.
- Não inventar meta percentual de conversão sem baseline. Medir a primeira versão antes de testar headline ou campos.

Testes de implementação devem cobrir fluxo real página → endpoint → banco → confirmação; validação no servidor; consentimento ausente; retries/duplicidade; falha de banco sem falso sucesso; ausência de conta ativa e vazamento público; navegação por teclado e layout mobile. Verificar a data de lançamento consistente em todos os pontos, entrada obrigatória em `pending_review` e bloqueio de aprovação sem avaliação e validação registradas. Esta tarefa documental não executa testes de runtime.

## 10. Escopo e milestones

**Incluído:** uma landing pública em inglês, copy completo com lançamento em 20 de novembro de 2026, formulário de pré-cadastro, persistência privada com estado de avaliação, consentimento, estados de interface, medição mínima e revisão visual/funcional. A avaliação e validação de todos os cadastros integram o processo operacional de admissão.

**Excluído:** onboarding completo, conta Telegram, credenciamento, perfil público, pagamentos, carteira, compra de identidade, marketplace, CRM, campanhas, automação de e-mails, treinamento ou upload de respostas.

- [ ] **M1 — Aprovar proposta e copy:** revisar benefícios, público, segurança, data de lançamento, avaliação/validação, campos e coerência com os PRDs existentes.
- [ ] **M2 — Implementar landing e formulário:** layout simples, paleta marrom/branco/bege/ciano, responsividade, acessibilidade e todos os estados definidos.
- [ ] **M3 — Implementar captura privada:** migração, endpoint, validação, idempotência, consentimento, estados de avaliação e controles de acesso/abuso.
- [ ] **M4 — Verificar ponta a ponta:** persistência real, falhas explícitas, métricas, teclado, mobile, orçamento de assets e ausência de efeitos no cadastro ativo.
- [ ] **M5 — Preparar publicação:** comprovar claims, disponibilizar política/contato, definir retenção e verificar ingresso público isolado.

Nenhum checkbox será marcado sem confirmação explícita do usuário. A conclusão deste PRD não significa aprovação do M1, implementação ou autorização de publicação.

## 11. Pendências para a implementação/publicação

- Aprovação do copy e dos campos propostos.
- Política de privacidade, prazo de retenção, canal de suporte e responsável pelo atendimento de correção/remoção.
- Evidência do compromisso de não treinamento no fluxo de respostas e termos de participação correspondentes.
- URL/domínio público e configuração de ingresso próprios para a landing.
- Responsável operacional, critérios de análise e processo para avaliar, validar e contatar todos os pré-cadastros antes da participação.

Revisão de consistência deste documento: plataforma apresentada no presente; lançamento em 20 de novembro de 2026 explícito; avaliação e validação de todos os cadastros obrigatórias; pré-cadastro separado de aprovação e conta ativa; dados privados separados de identidade pública; atribuição compatível com alias; não treinamento delimitado ao AskHuman; rastreabilidade limitada ao sistema; pagamentos e milestones existentes preservados.

## 12. Registro de implementação — 2026-10-13

M2 e M3 implementados em `src/expert-landing`, com migração `014_expert_pre_registrations`, servidor público separado na porta 3001, formulário e captura privada, revisão operacional e limpeza de retenção. Instruções em `docs/expert-landing.md`; preview local restrito a banco de testes por `npm run preview:experts`. Nenhum cadastro ativo, pagamento ou mensagem automática é criado pelo fluxo.

Verificação M4 local: 20 testes de integração com PostgreSQL isolado; sete larguras de 320 a 1440 px, simulação de zoom de 200%, teclado, foco, erros, consentimento, nome Unicode longo, loading, rate limit, timeout real e retry após gravação com resposta perdida. Capturas e relatório em `output/playwright/expert-landing`; transferência inicial medida com cache frio: 74.787 bytes, em 1.675 ms na simulação de rede móvel documentada. Sete pares de contraste textual atendem 4,5:1. Esses resultados não representam publicação ou auditoria dos claims.

M5 permanece dependente de política e contato reais aprovados, evidências de autoria/não treinamento/termos, domínio e ingresso HTTPS, credenciais restritas e responsável operacional com rotina de retenção. A configuração de produção recusa habilitação sem essas informações; a attestation de claims exige evidência externa, não a substitui. Os checkboxes permanecem desmarcados até confirmação explícita do usuário.

## 13. Atualização de lançamento e áreas — 2026-10-13

Data civil atualizada para `2026-11-20`, com exibição `November 20, 2026` em todos os pontos públicos. Cadastro aberto a qualquer expertise: 15 áreas sugeridas e `Other` para qualquer área adicional. O catálogo compartilhado em `src/expert-landing/areas.ts` alimenta formulário, validação e exemplos; migração 015 amplia a restrição de armazenamento e preserva códigos antigos para registros existentes e retries. Não modifica o roteamento de especialistas ativos.

Substituída a lista antiga em `Knowledge has value` por uma faixa contínua de áreas e atuações, com estilo editorial, velocidade linear, repetição sem salto, controle de pausa e alternativa estática para movimento reduzido. Validação atual: 35 testes de captura com banco isolado, incluindo todas as áreas novas; rollback recusa estreitar o catálogo com registros dessas áreas. QA no navegador passou em sete larguras, teclado, zoom, fluxo de persistência/retry, movimento, pausa/retomada e preferência por movimento reduzido. Transferência inicial local medida: 85.999 bytes. Milestones continuam aguardando confirmação do usuário.

## 14. Refinamento de áreas e experiência — 2026-10-13

Faixa ajustada para somente as 15 áreas, sem nomes de profissões. Reduzidos fonte, espaços e altura; versão estática distribui as áreas em colunas regulares. Nenhum novo elemento de marketing foi acrescentado. Ajuda da experiência encurtada para uma linha. Área agora usa combobox com busca, seleção por clique ou teclado e `Other` como resultado disponível quando não há correspondência; escolher `Other` revela o campo personalizado e reaproveita a busca digitada. Experiência começa em `Less than 5 years`, seguida por `5–10 years`, `11–20 years` e `More than 20 years`.

Migração 016 preserva faixas antigas sem reclassificação e admite os novos códigos. Validação: 37 testes de captura com banco isolado; QA em sete larguras, busca, seleção por teclado, área livre, ajuda em uma linha, movimento e persistência/retry passou. Milestones continuam sem marcação até confirmação explícita do usuário.

## 15. Marca visual — 2026-10-14

A landing passa a usar a identidade fornecida pelo usuário, em verde `#40854F`: somente o nome `AskHuman` no header e o logotipo completo (monograma AH acima do nome) no rodapé. Os SVGs ficam em `src/expert-landing/brand/` (nome, logotipo e monograma mestre) e são publicados em `/experts/assets/`; a CSP ganhou `img-src 'self'`. O verde é exclusivo da marca e não altera a paleta marrom/branco/bege/ciano da interface. Altura de 30 px no header (24 px no celular) e 120 px no rodapé (96 px no celular). Os checkboxes permanecem sem marcação até confirmação explícita do usuário.
