# M1 — Contrato e identidade visual do especialista

**Archived on 2026-10-24:** the user discontinued the Telegram Mini App. This directory preserves the accepted M1 prototype and evidence; it is not an active product roadmap. See the [archived PRD](../PRDs/PRD-MVP-Mini-app-Telegram.md). No successor interface is defined.

Data inicial: 2026-10-05. M1 concluído e aprovado em 2026-10-06: o usuário autorizou marcar os quatro checkboxes e publicar os artefatos após a verificação final. PRD, catálogo e identidade visual compõem essa entrega; M2–M5 foram retirados do escopo ativo, sem implementação. As decisões abaixo são o contrato histórico de M1 e não autorizam retomar o Mini App ou alterar o checkout existente.

Abra [index.html](index.html) diretamente no navegador. O protótipo não precisa do backend, de `.env`, de Docker ou de conexão de carteira. `Preview screen` permite visitar as 14 telas; `Preview state` mostra cenários explicitamente rotulados; `Dark theme` alterna o tema. Use apenas dados fictícios. A memória de formulário dura somente enquanto a página está aberta; `Save draft` informa essa limitação e não afirma persistência no servidor. A ação final de cadastro não cria conta nem registra consentimento.

## Decisão de distribuição confirmada

**Manter Solana em testes Devnet e adiar a compra pública.** O usuário escolheu essa opção expressamente em 2026-10-05. O checkout externo permanece a experiência de testes definida no PRD; não se introduz Stars, outro token, outro preço, nova prova de entitlement ou integração financeira no M1.

O Telegram exige Stars para serviços digitais vendidos em bots/Mini Apps e esclarece que portais externos não dispensam essa regra. Tratar a janela de divulgação como serviço digital é a classificação conservadora adotada para esta entrega; não é uma aprovação emitida pelo Telegram. Fonte oficial consultada em 2026-10-05: [Telegram — Digital Goods and Services, FAQ](https://core.telegram.org/bots/payments-stars#faq).

Contrato para M2–M5:

- O Mini App público pode cadastrar, mostrar conta, preferências, janelas já existentes e histórico; não promove nem cria uma compra Solana de janela, nem oferece renovação comercial.
- A API de criação de pedido no canal público deve recusar a operação no servidor com indisponibilidade explícita. Esconder o botão não basta. A mensagem proposta é `Identity purchases are not available in this Mini App yet.`
- A entrada do bot para esse produto público segue a mesma decisão, incluindo `/unlock`. O ambiente de teste Devnet separado mantém o fluxo existente. Não converter um ambiente em público apenas por acrescentar um link de Mini App.
- Configuração do canal/ambiente é controlada pelo servidor. O cliente não fornece um parâmetro que habilite compra. A implementação desse bloqueio pertence ao M4; **o runtime atual não foi alterado neste milestone**.
- Janelas existentes continuam sendo lidas com expiração no backend; nenhuma janela é concedida pela escolha de objetivo, pelo retorno externo ou por um cenário do protótipo.
- Checkout de testes usa sempre o pedido do servidor, com termos imutáveis, confirmação finalizada, reconciliação de resultados incertos e retorno permitido. Não transmitir `initData` ou sessão na URL externa.
- Uma compra pública futura exige novo escopo aprovado: provedor, recibo, entitlement, idempotência, renovação, reembolso e suporte. Stars não é autorizado implicitamente pela decisão atual.

Essa decisão resolve o canal deste recorte sem prometer lançamento comercial da compra. A resposta paga ao especialista e o pagamento da janela são contratos diferentes; não se muda o escrow de respostas neste M1.

## Contrato de cadastro aprovado para M1

O [PRD](../PRDs/PRD-MVP-Mini-app-Telegram.md) continua sendo a fonte de todos os campos e limites. Esta entrega não reduz sua obrigatoriedade.

| Tema | Contrato para implementação |
|---|---|
| Escolha inicial | `Earn by answering` / `Find clients`, sem seleção inicial; antes do tipo e dos dados |
| Individual | Nome, país ISO, cidade, telefone E.164, email, background e área obrigatórios; LinkedIn opcional |
| Company | Empresa, setor, telefone, LinkedIn empresarial, representante, cargo, anos, email, background e área obrigatórios; autorização declarada; país/cidade não obrigatórios |
| Background | Atuação atual e resumo; até 10 experiências/formações, com declaração explícita em lugar de seção vazia; cargo/empresa empresarial com uma fonte de edição |
| Earn by answering | Web3 wallet padrão; endereço Solana e prova de posse para a mesma conta/rascunho; sem isso, somente rascunho |
| Find clients | Respostas gratuitas; recebimento opcional; intenção `name_and_contact`; identidade efetiva `hidden` sem janela |
| Público | Alias e specialty; empresa como nome público somente sob janela/divulgação; representante, currículo, localização e contatos privados não exportados |
| Contato público | Opt-in separado, parser existente e impacto explícito ao editar durante divulgação ativa |
| Conta existente | Mesmo ID/alias/carteira/janela/histórico; complemento não reaplica presets; objetivo ausente não é inferido |
| Rascunho | Não cria especialista roteável, não altera preferências; salvar/retomar pertence ao backend M2 |
| Mudança posterior de objetivo | Comparação antes/depois e confirmação para aplicar recomendações; quotes passadas preservadas |
| Autenticação | `initData` validado no servidor; sessão privada; ownership em cada recurso, nunca Telegram ID arbitrário |

São requisitos de implementação, não garantias de segurança demonstradas pelo HTML de revisão. Retenção de rascunhos após 30 dias permanece proposta: não implementar exclusão automática até aprovar a política.

## Catálogo v1

Base: `src/db/seed.ts` cadastra estas três especialidades; `src/services/call-service.ts` seleciona por igualdade case-insensitive de `specialty`, sem matching semântico. A compatibilidade abaixo não afirma que há especialistas disponíveis no banco atual.

| Código estável | Label | `experts.specialty` | Prontidão |
|---|---|---|---|
| `b2b_saas` | B2B SaaS | `B2B SaaS` | Categoria mapeada |
| `retail_operations` | Retail Operations | `Retail Operations` | Categoria mapeada |
| `logistics` | Logistics | `Logistics` | Categoria mapeada |
| `other` | Other | Nenhum | Sugestão privada; não roteável até aprovação do mapeamento |

`Other` requer texto até 120 caracteres. Não converter Operations em Retail Operations ou Supply Chain em Logistics por suposição. Sales, Customer Success e Software Engineering são candidatos para versão futura, não áreas já atendidas. O catálogo empresarial de setor é separado: `software`, `retail`, `logistics`, `other`, com descrição obrigatória para Other. Ambos os catálogos foram aprovados para M1; implementação e disponibilidade real não são demonstradas pelo protótipo.

The painting cutouts requested on 2026-10-17 belong only to the separate expert landing. Its [composition and verification](../expert-landing.md#painting-composition--2026-10-17) do not change this Mini App's approved visual baseline or milestones.

## Sistema visual v1

Fonte de verdade do protótipo: [tokens.css](tokens.css). O CSS será extraído/reutilizado no módulo frontend e checkout nas etapas de implementação, sem obrigar um novo framework ou deployment.

| Token | Claro | Escuro |
|---|---|---|
| paper | `#F6F0E2` | `#1D241F` |
| surface | `#FFFDF7` | `#263129` |
| ink | `#252A23` | `#F4EEDD` |
| muted | `#595C50` | `#C4CABB` |
| primary / texto do botão | `#315B46` / `#FFFDF7` | `#AFD4B9` / `#1D241F` |
| accent / foco | `#7A3438` | `#F0B2B6` |
| ornament | `#8A7344` | `#CAB582` |
| line decorativa | `#D5CBB7` | `#4B594B` |
| control-line interativa | `#777969` | `#98A58E` |
| soft | `#E8ECDF` | `#344239` |

Texto de 16 px e entrelinha 1.4 nos formulários/detalhes, títulos Cormorant Garamond reduzidos para 24–28/20/18 px e Earned de 44–52 px. Histórico em 13/12/11 px para pergunta, trecho e estado. Labels persistentes e números tabulares. Espaçamento compacto de 4/8/12/16/20 px, raio 3 px, controles com pelo menos 44 px e conteúdo até 680 px incluindo gutters. Agrupamento por filetes e seções, sem cards; Settings usa listas padrão. Slogans, cabeçalhos secundários e legendas redundantes foram ocultados/removidos; labels, progresso, privacidade, estados, consentimentos e indicação de amostra permanecem. Navegação flui no documento, sem barra fixa sobre inputs. Safe area inferior respeitada; keyboard/viewport do Telegram ainda precisam de integração no shell real.

**Tipografia:** Cormorant Garamond 500/600 nos títulos e números, servida por arquivo WOFF2 local de 37.640 bytes; fonte de sistema nos campos/controles. O desenho, small caps e tracking evocam o frontispício 08. A capitular A recebe uma moldura vegetal original inspirada na referência 02. Origem da fonte: Google Fonts, Cormorant Project Authors. A [SIL OFL](assets/OFL.txt) original acompanha o arquivo; fonte obtida de fonts.gstatic.com, sem requisições externas no uso do protótipo. Fonte sem carregamento confirmado é falha de QA, não sucesso com substituta silenciosa.

**Assets e referências:** por solicitação explícita do usuário nesta revisão, os botões principais usam o PNG original [05-green-botanical-pattern](../design-references/05-green-botanical-pattern.png), com uma camada de tinta para assegurar contraste. O bitmap original não foi recortado, editado ou duplicado; o uso fica no protótipo local, sem inferir licença comercial. As referências 01/06/07 inspiram [gravura de acanto](assets/engraved-vine.svg), [florão colorido](assets/floral-rule.svg) e [moldura da capitular](assets/initial-frame.svg), vetores originais desenhados nesta revisão. Usam verde, ocre e vermelho, folhas, volutas e simetria; não copiam figuras, texto nem marcas d'água das imagens. Referências marcadas permanecem intactas. Ornamentos decorativos não carregam informação de estado.

**Contrato visual corrigido:** navegação Home/History/Settings, sem aba Balance. Earned é o destaque da Home e soma somente pagamentos finalizados. Não há indicador ou agregado Pending earnings. Estados financeiros pertencem a cada resposta no histórico. Saldo on-chain secundário, quando consultado, fica recolhido em Settings → Wallet details e não representa Earned.

O padrão botânico destaca também Earned, escolhas selecionadas e itens do histórico. Histórico e respostas recentes usam a mesma lista: a linha inteira é um botão semântico, com pergunta, trecho de até duas linhas e estado/data; clique ou Enter abre o texto integral da resposta selecionada. Os dois exemplos têm detalhes distintos, preservam seus estados de entrega e o filtro é mantido ao retornar. Não há botão separado de abertura. Configurações seguem em listas simples.

Na Home, o nome da pessoa substitui “Your desk”. Abaixo aparecem empresa/organização, setor/especialidade profissional e área de resposta em linhas separadas. Em Individual, organização e atuação atual alimentam as primeiras linhas; em Company, são empresa e setor, com o representante no título. A área de resposta usa o catálogo, separadamente. Sem rascunho, o protótipo apresenta um perfil fictício explícito; após qualquer edição, usa exclusivamente os valores do rascunho e informa campos ausentes, sem completar com a amostra. A mudança é privada à Home e não expõe esses dados ao agente.

O acabamento é desbotado de forma não uniforme: `--wear-wash` cria manchas suaves de papel sobre os fundos botânicos/gravados; `--wear-mask` alterna regiões apagadas e traços preservados nas bordas, florões e moldura da capitular. As camadas decorativas têm saturação/opacidade reduzidas, mas a capitular, textos, valores e foco permanecem íntegros. Hover preserva o mesmo desgaste. A camada base de contraste permanece sob as manchas; a verificação inclui o extremo de papel totalmente gasto nos dois temas. A skill [askhuman-design](../../.claude/skills/askhuman-design/SKILL.md), também instalada no diretório pessoal do Codex, mantém essas regras sem duplicar os tokens.

Os antigos contornos simples dos botões, opções, Earned e respostas são substituídos por [moldura vegetal original](assets/renaissance-frame.svg), inspirada em [07](../design-references/07-renaissance-border-studies.png) e [01](../design-references/01-ornate-engraving.png), com acanto, volutas e hachuras. Nove fatias preservam os cantos e repetem as faixas sem esticar as folhas. A moldura tem 6 px nos botões/opções, 12 px em Earned e 9 px nas respostas, com 65% de opacidade e saturação reduzida; fica dentro do bloco, fora do texto, e não intercepta cliques. Preenchimentos botânicos desbotados, foco visível e bordas de campos editáveis permanecem. Ações textuais, navegação e Settings continuam em listas/filetes simples. As referências originais permanecem intactas; não se copiam seus pixels ou figuras marcadas.

## Telas e estados para revisão

| Tela | Interação / decisão representada |
|---|---|
| Participation / Account type | Duas estratégias; nenhuma seleção silenciosa; individual/empresa |
| Private details | Campos e obrigatoriedade específicos; preservação ao voltar; país por seleção |
| Background | Estrutura, declarações de ausência e adição até 10 itens |
| Expertise | Catálogo mapeado e sugestão pendente |
| Payout setup | Carteira Web3 padrão, Devnet, endereço e prova distintos de pagamento |
| Registration review | Blocos privado/público separados, carteira completa e consentimentos |
| Home | Nome pessoal, empresa, setor/especialidade e área de resposta; Earned destacado, identidade, próxima ação e respostas recentes |
| History / Answer details | Linhas ornamentadas com fonte pequena e abertura pelo item inteiro; detalhe da resposta correta, pago/grátis, pergunta específica, follow-up, retenção e overrides sem consumir resposta |
| Settings / Profile | Listas/seções compactas sem cards; preferências, janela, carteira, contato e recomendação confirmada |
| Identity window | Compra pública indisponível; janelas existentes legíveis |
| External checkout | Identidade, termos, consentimento, carteira, confirmação/recusa/expiração/incerteza e retorno |

Use `Preview state` para loading, vazio, indisponibilidade, sessão expirada, conflito, janela ativa e estados de pagamento. `Wallet proof accepted (sample)` permite revisar a etapa seguinte; não é prova assinada real. Não se mostra sucesso de cadastro/assinatura/salvamento de servidor neste protótipo.

Mapeamento financeiro de apresentação para M3:

- Free answer: rodada gratuita, sem escrow/recibo (`release_status=not_required` no contrato existente).
- Settlement pending: resposta aceita com retenção aguardando liquidação; não entregue ao agente até release.
- Paid: escrow settled e payout finalizado; valor do especialista, sem taxa/fundo bruto.
- Payment needs attention: falha de liquidação; não incluir no total pago.
- Delivered to agent: indicador histórico de entrega, não consequência de abrir esta tela.
- Original question link unavailable: quando o vínculo não for reconstruível; não inferir pergunta pelo texto.

Filtros de data/status, paginação, recibos Explorer, perfil realmente editável, contato, bot, sessão e wallet serão implementados em M2–M5. Países no protótipo são uma lista de amostra; M2 exige catálogo ISO completo e normalização E.164 no servidor. Validação de HTML não substitui Zod, transação, locks nem assinatura no backend.

## Verificação e evidência

O script [verify.mjs](verify.mjs) executa QA do protótipo no contêiner oficial Playwright já previsto na skill local. Não instala dependências no projeto ou modifica seu lockfile:

```powershell
docker run --rm --ipc=host -v "${PWD}:/work" -w /tmp mcr.microsoft.com/playwright:v1.60.0-noble bash -lc 'mkdir -p /tmp/m1-qa && cd /tmp/m1-qa && npm install --no-audit --no-fund playwright@1.60.0 && cp /work/docs/mini-app-m1/verify.mjs ./verify.mjs && node verify.mjs'
```

Evidência gerada em [output/playwright/m1](../../output/playwright/m1/verification.json): 14 telas × 7 larguras × 2 temas = 196 combinações; 320/360/390/430/768/1024/1440 px. Verifica overflow, H1 único, labels, console, fonte local, navegação com três destinos, Earned sem ganhos pendentes, configurações em listas sem cards, histórico como lista clicável, detalhes corretos de respostas paga/gratuita, abertura por Enter, filtro preservado ao voltar e fundo ornamentado em Earned. Confere nome privado e dados de pessoa/empresa no cabeçalho, distinção entre especialidade e área de resposta, dados ausentes explícitos, escape de HTML e nome longo com acento a 320 px. Mantém verificações de pré-seleção, formulário empresarial, preservação de dados, bloqueio sem prova, indisponibilidade RPC em Wallet details, sessão expirada e impedimento de nova assinatura em estados pendentes/incertos. Vinte pares de contraste de texto/controles e seis limites conservadores do texto sobre o padrão botânico são calculados; fotos do fluxo são amostras de design, não homologação financeira.

Capturas principais: [Home com Earned](../../output/playwright/m1/light-home-390.png), [configurações em lista](../../output/playwright/m1/light-settings-390.png), [participação clara](../../output/playwright/m1/light-goal-390.png), [checkout escuro](../../output/playwright/m1/dark-checkout-390.png) e [desktop escuro](../../output/playwright/m1/dark-goal-1440.png). Controles de revisão ficam recolhidos nas capturas para mostrar a densidade real da interface. Imagens e relatório são regeneráveis.

O PNG original 05 tem 636.041 bytes e a fonte WOFF2 tem 37.640 bytes. Por isso o protótipo local com a referência original ultrapassa o alvo de 300 KB do PRD. Não alegar cumprimento da meta de bundle ou 3 s em 4G. A versão distribuída deve usar um padrão otimizado com licença documentada ou arte original aprovada. Os SVGs e o código local são adicionais a esses bytes.

Limitações expressas: sem initData/sessão, rascunho durável, API, migração, RPC, wallet, Telegram BackButton ou compra real. Não houve homologação de clientes Telegram, teclado virtual ou leitor de tela, nem medição de 4G/3 s. Esses critérios pertencem à implementação posterior; não devem ser marcados concluídos por causa do protótipo.

## M1 concluído

Após as revisões visuais, o usuário autorizou em 2026-10-06 concluir M1, marcar seus quatro itens, criar a skill de design e publicar a entrega. A verificação final passou em 196 combinações de tela/tema e 26 pares/limites de contraste, incluindo o desgaste não uniforme. A skill foi validada e instalada para uso futuro, com versão compartilhada no repositório. A publicação consiste em commit/push na branch feat/expert-privacy, seguindo o fluxo existente; não é um deployment do Mini App ou do checkout. M2 não foi iniciado; as limitações de runtime, homologação, desempenho e licença acima permanecem.
