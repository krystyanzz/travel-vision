# Travel Vision · auditoria complementar de UX e produto

## 1. Resumo executivo

Uma viajante com 120 mil Smiles e 80 mil Livelo viu uma projeção de **264 mil Smiles** na Carteira. O bônus que acrescentou 64 mil milhas veio de uma campanha de demonstração.  
No Simulador, apagar a quantidade de milhas manteve o veredito favorável à emissão e produziu uma economia aparente de **R$ 2.920**.  
Para quem sai de Vitória, a busca aponta para conexões, mas o link abre uma lista com partidas de outras cidades e a malha recolhida.  
Para quem busca Madri, o chat já leva período e duração até Férias. A oportunidade é explicar por que há preço de ida e nenhuma viagem completa naquela janela.  
O Explorar já oferece referências por cabine, taxas aproximadas e custo equivalente. Os botões de simulação e alerta perdem a referência que motivou o clique.  
A primeira entrega deve corrigir as contas e preservar a intenção entre telas. Uma reorganização do menu pode esperar.

## 2. Método e limites

Revisão no checkout compartilhado de `feat/ux-quick-wins`, em 27/11/2026. Usei o preview em sessão anônima no servidor existente, com larguras de 390 e 1.280 px. Consultei o guia de engenharia, a arquitetura v2, o design system, a auditoria visual anterior e as pendências. As linhas identificam o código observado durante as edições paralelas. No decorrer da sessão o resumo do chat já passou a mostrar “para Madri” sem a interrogação.

| Persona | Percurso e resultado observado |
|---|---|
| A · Milheira | Perguntei sobre Smiles, Livelo, Europa, executiva e primeiro semestre. O chat identificou cabine, semestre e Smiles e pediu a origem. Cadastrei os dois saldos, conferi a projeção, visitei o Simulador e esvaziei o campo de milhas. Em Explorar, Executiva trouxe zero destinos e 11 referências. Abri Programas e Milheiro. Examinei a busca compartilhada e a lógica de comparação. Não houve cotação de executiva ao vivo. |
| B · Caçador | Usei “mês mais barato pra Madri”, escolhi Guarulhos e segui o link para Férias. GRU, MAD, novembro–abril e 14–21 dias chegaram preenchidos. Havia zero dias com preço para a viagem completa. Examinei o calendário de fevereiro na busca e abri o painel Telegram, sem parear conta, criar regra real ou enviar mensagem. |
| C · Interior | Abri a busca VIX→LIS em 24/02/2027. A tela ofereceu ida em 11/02 por R$ 2.001, informou ausência de voo direto na malha parcial e indicou Explorar. Reproduzi o destino do link: cinco destinos, inclusive GIG→LIS, com a malha fechada. Não havia preço completo em milhas para comparar. |
| D · Primeira visita | A 390 × 844, título a 100 px, campo a 274 px, “Perguntar” a 334 px e atalhos até 446 px. Havia proposta e ação dentro da dobra. No ensaio automatizado de Madri, com cache e origem escolhida, chegou resposta em aproximadamente 1,2 s a partir do acionamento, sem preço. Rapidez da interface e tempo até uma tarifa são métricas distintas. Não houve ensaio humano de compreensão em dez segundos nem aferição em aparelho físico. |

Critérios usados: `ui-ux-pro-max` (quick-reference, pro-rules e consulta Python de UX sobre validação/foco), `web-design-guidelines` (checklist local de semântica, formulário, URL, navegação, animação e conteúdo), `design-system` (tokens semânticos, estados e variantes) e `ui-styling` (teclado, foco e tema). Em React usei `vercel-react-best-practices` para carga condicional e efeitos e `vercel-composition-patterns` para identificar quem deve possuir o estado aplicado. Em QA usei `systematic-debugging` para seguir ação → estado → saída, `requesting-code-review` para ordenar achados por impacto e `verification-before-completion` para distinguir reprodução de inspeção. No domínio, apliquei `flight-cpm-engine` (unidades, taxas, comparabilidade e precedência), `flight-providers-compliance` (cache, falha, vazio e origem sintética), `telegram-bot-builder` e `tg-rich-messages` (confirmação, ações e contexto da regra).

A falha de atualização em Férias foi induzida bloqueando a chamada de atualização no navegador durante esse percurso. Ela demonstra como o cliente trata uma falha, sem diagnosticar indisponibilidade do fornecedor. Não medi bundles de produção, contraste de todas as superfícies compostas, leitor de tela real, compra externa ou entrega pelo bot. Não executei build, typecheck ou suíte de testes neste checkout em edição. Não consultei configurações privadas.

## 3. Auditoria e onda 1 do Claude

| Proposta | Parecer | Ajuste e aceite |
|---|---|---|
| Remover “?” | Concordo | No chat, omitir o campo ausente e perguntar a origem uma vez. O atalho de Madri já mostrou essa evolução durante a revisão. |
| Referência uma vez por resposta | Concordo com ajuste | Agrupar apenas quando programa, cabine, sentido e corredor coincidirem. Uma mensagem com duas cabines deve identificar a que trecho cada faixa se aplica. |
| Menos abas de ordenação | Concordo com ajuste | Com zero ou uma opção, ocultar. Com duas opções de duração e preço diferentes, conservar a escolha. |
| Reescrever bastidores | Concordo com ajuste | Em Férias corrigir o estado de coleta antes da frase. Em alertas remover instrução de configuração de servidor. Simular erro e conferir o próximo passo. |
| Ocultar Promoções no menu | Concordo com ajuste | Preservar a URL e os links oficiais úteis. Rever também o cartão da Home. Na ausência de campanha ele pode indicar “Consultar páginas oficiais”. |
| Corrigir frase do bônus no Simulador | Discordo como solução isolada | O bônus fictício altera três resultados numéricos e chega à Carteira. Corrigir a fonte de cálculo primeiro (UX-01). |
| Consentir ao salvar a Carteira | Concordo | Permitir simulação transitória, explicar armazenamento local na ação de lembrar e testar recusar, recarregar e apagar. |
| Cidades em português | Concordo | Localizar o nome da cidade visível e preservar nome distinguível de aeroporto e IATA. Validar Lisboa/LIS e São Paulo/GRU versus CGH. |
| Campos de Férias sem corte | Concordo | Validar dois aeroportos com nomes longos a 390 e 1.280 px e com zoom de 200%. |
| Preço exato no calendário | Concordo com ajuste | Priorizar valor integral no dia selecionado e no nome acessível. A sete colunas, conferir que “R$ 12.340” não invade o dia vizinho. |
| Hubs da Home clicáveis | Concordo com ajuste | Cada link deve abrir a malha daquele hub com conexões visíveis. Corrigir antes o contrato do link usado pela busca (UX-04). |
| “Carregar mais” só com próxima página | Concordo | Basear no cursor retornado. Com filtros alterados, descartar o cursor antigo. |
| Formatação pt-BR no Simulador | Concordo com ajuste | Distinguir vazio, entrada inválida e zero antes de formatar. Testar colar “19,44” e apagar o campo (UX-02). |
| Cabine igual na referência e na tarifa | Concordo | Se só houver referência de executiva, retirá-la do cartão econômico. Preservá-la na seção identificada como planejamento. |

**Prioridade que eu mudaria.** Corrigir a origem dos números e o veredito inválido antes de esconder Promoções ou traduzir cidades. Para origem desconhecida, oferecer “Usar GRU nesta simulação” como escolha explícita. Presumir GRU silenciosamente penaliza justamente o público do interior.

## 4. Novas oportunidades

P = até 2 h, M = meio dia a um dia, G = mais de um dia. Severidade considera o efeito na decisão do viajante.

| ID | Título | Severidade | Esforço | Personas | Skill principal |
|---|---|---|---|---|---|
| UX-01 | Bônus fictício compõe saldo e custo reais | Crítico | M | A | flight-providers-compliance |
| UX-02 | Milhas em branco geram economia | Crítico | P | A, C | flight-cpm-engine |
| UX-03 | Pontos vencidos continuam transferíveis | Importante | M | A | ui-ux-pro-max |
| UX-04 | Link de conexões perde a tarefa do interior | Importante | P | C | web-design-guidelines |
| UX-05 | Simular e alertar abandonam a faixa escolhida | Importante | M | A, B | vercel-composition-patterns |
| UX-06 | Regra criada carrega restrições invisíveis | Importante | M | A, B, C | telegram-bot-builder |
| UX-07 | Resultado anterior pode vencer a busca atual | Importante | M | A, B, C | systematic-debugging |
| UX-08 | Falha em Férias continua parecendo coleta | Importante | M | B, D | flight-providers-compliance |
| UX-09 | Link do painel Telegram deixa de ser reproduzível | Importante | P | B, D | web-design-guidelines |
| UX-10 | Calendário anuncia grade incompleta e antecipa o dia | Importante | M | B, C | ui-styling |
| UX-11 | Malha recolhida já consulta e carrega geografia | Importante | M | C, D | vercel-react-best-practices |
| UX-12 | Contraste documentado pertence a outra paleta | Polimento | P | A–D | design-system |
| UX-13 | Compartilhamento do Simulador perde o contexto editorial | Polimento | P | B, D | web-design-guidelines |

### UX-01 · Bônus fictício compõe saldo e custo reais

**Crítico · A · M.** Regra: transparência de dados sintéticos em `flight-providers-compliance`. Em `/carteira`, 80.000 Livelo renderam uma projeção de 144.000 Smiles, além dos 120.000 diretos. Em `/simulador`, 30.000 pontos renderam 54.000 milhas. A amostra tem fonte vazia e condição “Dado fictício de demonstração” em `src/core/promotions.ts:43`. Os consumidores são `src/app/carteira/WalletClient.tsx:18` e `src/app/simulador/SimulatorClient.tsx:34`. Remover a amostra dos cálculos apresentados ao público. Usar a mesma lista verificada do Radar, vazia enquanto não houver campanhas. Manter bônus manual identificado como hipótese. **Risco:** zero bônus ainda depende de paridade; identificar se ela for estimada. **Verificar:** no mesmo dia e com paridade hipotética 1:1, 120 mil + 80 mil projetam 200 mil. Inserir 80% manualmente só altera aquela simulação.

### UX-02 · Milhas em branco geram economia

**Crítico · A, C · P.** Regra: validar denominador do CPM e ausência de dados (`flight-cpm-engine`), erro junto ao campo (`ui-ux-pro-max`). Apaguei “Milhas do resgate” em `/simulador`; ficaram “Vale mais emitir com milhas”, custo R$ 280 e economia R$ 2.920. `src/app/simulador/SimulatorClient.tsx:10` converte entrada inválida em zero e a linha 63 calcula mesmo assim. `src/core/miles/simulator.ts:59` protege a divisão, mas ainda calcula a economia. Validar preço e milhas positivos, milhas inteiras, taxas e custo válidos antes da comparação. Distinguir taxa zero informada de taxa desconhecida. **Risco:** custo de aquisição zero pode ser legítimo e não deve sumir por ser falsy. **Verificar:** vazio, texto, negativo, zero milhas, vírgula decimal e cenário válido; os quatro primeiros não devem produzir economia nem selo.

### UX-03 · Pontos vencidos continuam transferíveis

**Importante · A · M.** Regra: prevenção de erro e clareza de estado (`ui-ux-pro-max`). Inspeção de `/carteira`: `src/core/miles/wallet.ts:17` aceita qualquer vencimento anterior ao limite superior no aviso. Na linha 39, a soma direta e o laço de transferência ignoram validade. Distinguir vencido, vence hoje e vence em breve por data civil. Preservar a linha histórica, excluindo vencidos de ambas as somas e de “o que consigo emitir”. **Risco:** data não informada não equivale a vencimento. **Verificar:** injetar hoje e cadastrar três lotes, de ontem, hoje e sem data; só o primeiro sai da projeção, inclusive quando for programa de banco.

### UX-04 · Link de conexões perde a tarefa do interior

**Importante · C · P.** Regra: URL deve representar o estado (`web-design-guidelines`). `src/app/busca/SearchClient.tsx:772` leva de VIX→LIS para `/explorar?de=VIX`. O monitor lê `origins` em `src/components/ExploreMonitorClient.tsx:269`; quem entende `de` é a malha, que começa com conexões desligadas em `src/app/explorar/RouteMapClient.tsx:144` e fica recolhida em `src/app/explorar/page.tsx:35`. Abrir diretamente essa seção, com origem, destino de interesse e conexões, sem alterar filtros independentes do monitor. **Risco:** dois segmentos conhecidos podem ter datas incompatíveis ou bilhetes separados. Só exibir um total quando trecho doméstico, internacional, sentido e datas forem comparáveis. **Verificar:** partir de VIX e de UDI; o link deve mostrar a origem escolhida, conexões abertas e possibilidade de voltar à busca original.

### UX-05 · Simular e alertar abandonam a faixa escolhida

**Importante · A, B · M.** Regra: estado pertence ao fluxo que o consome (`vercel-composition-patterns`), explicitar hipóteses (`flight-cpm-engine`). Em Executiva vi GRU→MAD, Iberia, 42.500–68.000 milhas e cerca de R$ 1.500 em taxas. `src/components/SweetSpotsPanel.tsx:78` abre o Simulador genérico; na linha 82 “Criar alerta” chama callback sem argumentos. `src/components/ExploreMonitorClient.tsx:965` apenas abre a conexão com o bot. Passar o ID público da referência, recuperar programa, cabine e intervalo no destino e deixar escolher o cenário. No alerta, mostrar rascunho com teto editável e confirmação; como correção imediata, renomear a ação genérica para “Conectar Telegram”. **Risco:** referência é por trecho; não pré-preencher como se fosse oferta encontrada. Usar custo da Carteira apenas localmente, do programa escolhido e com escolha explícita entre lotes. **Verificar:** referência Iberia abre cenário Iberia, mantém intervalo e taxas estimadas; nenhuma regra fica ativa só de abrir o cartão.

### UX-06 · Regra criada carrega restrições invisíveis

**Importante · A, B, C · M.** Regra: confirmar o que o bot efetivamente fará (`telegram-bot-builder`, `tg-rich-messages`). Inspeção do drawer em `/explorar`: `src/components/ExploreDealDrawer.tsx:159` expande a data em 14 dias e o draft impõe score mínimo, veredito, voo direto conforme a oferta e intervalo de envio de 24 h. O botão da linha 438 cria a regra sem resumo prévio. Um preço dentro do teto pode nunca produzir aviso. Mostrar período inclusivo, teto, cabine, escalas e restrições ativas antes de salvar. Exibir “Regra salva” e o estado do vínculo separadamente e encaminhar a `/alertas`, já tratado em `services/telegram-bot/src/bot.ts:251`. **Risco:** repetir a criação para recuperar pareamento pode duplicar a regra; repetir apenas o vínculo. **Verificar:** com notifier falso, salvar uma vez, forçar falha ao vincular, refazer só o vínculo e comparar resumo e payload campo a campo.

### UX-07 · Resultado anterior pode vencer a busca atual

**Importante · A, B, C · M.** Regra: isolar causa e reproduzir com latência controlada (`systematic-debugging`). Inspeção em `/busca`: `src/app/busca/SearchClient.tsx:139` publica qualquer resposta, e a linha 148 ainda pode substituir a tela após uma atualização de fundo. `refreshNow` na linha 201 usa o formulário editável para atualizar um resultado já aplicado. Há padrão equivalente em `src/app/ferias/FeriasClient.tsx:121`. Associar id da consulta e parâmetros aplicados a toda resposta, inclusive erro, loading e coleta. Separar formulário em edição da consulta exibida. Evitar refatoração ampla dos dois clientes. **Risco:** abortar o fetch no cliente não cancela trabalho no fornecedor. **Verificar:** Vitest com promessas controladas; aplicar LIS e MAD, liberar MAD antes de LIS, inclusive no refresh. URL, título, calendário e preço continuam MAD. Editar destino sem enviar e atualizar o cartão deve atualizar a busca exibida.

### UX-08 · Falha em Férias continua parecendo coleta

**Importante · B, D · M.** Regra: separar ausência de resultados e erro, preservando cache (`flight-providers-compliance`); retorno perceptível e recuperável (`ui-ux-pro-max`). Em `/ferias`, após falha induzida, coexistiram “Não foi possível consultar as fontes agora” e “As fontes estão sendo consultadas”. `src/app/ferias/FeriasClient.tsx:352` usa capacidade de coleta como se fosse atividade atual. As linhas 299 e 312 ainda inferem atividade pela pontuação da frase, com critérios diferentes. Modelar estado explícito de coleta, preservar os meses preenchidos e oferecer repetir apenas a janela selecionada. Indicar ausência de preço da **viagem completa de 14–21 dias** e oferecer ida quando houver valor observável. **Risco:** repetir automaticamente consome cota. **Verificar:** com fetch falso, cobrir coleta em curso, vazia válida, erro e sucesso parcial; o rótulo de atividade termina e o preço anterior permanece.

### UX-09 · Link do painel Telegram deixa de ser reproduzível

**Importante · B, D · P.** Regra: deep links e histórico (`web-design-guidelines`). Abri `/explorar?telegram=1` e vi o painel. Depois de hidratar, a query estava vazia. `src/components/ExploreMonitorClient.tsx:320` lê o parâmetro uma vez e a linha 389 reescreve a URL apenas com filtros. Preservar estado público da apresentação ao serializar filtros; fechar o painel remove só sua chave. **Risco:** link de pareamento é pessoal; nunca inseri-lo no histórico compartilhável. **Verificar:** abrir o painel com filtro Executiva, copiar URL, recarregar, fechar e testar Voltar. O filtro permanece e a URL reproduz o painel aberto quando aplicável.

### UX-10 · Calendário anuncia grade incompleta e antecipa o dia

**Importante · B, C · M.** Regra: semântica nativa e navegação por teclado (`ui-styling`, `web-design-guidelines`). Em `/busca`, `src/components/PriceCalendar.tsx:50` declara grid com cabeçalhos e botões diretos, sem linhas/células nem navegação de grade. A linha 28 usa data UTC para desabilitar “passado”; às 21h30 em Fortaleza já desabilita o dia civil local, caso haja tarifa. Preferir grupo de botões nativos com nome de data pt-BR, preço, nível e seleção, ou implementar o padrão de grade completo. Receber a data civil de referência do produto. **Risco:** o dia do viajante e o dia no aeroporto podem divergir; documentar o critério. **Verificar:** relógio fixo às 21h30 em Fortaleza, teclado e leitor nos dois temas. O dia local pode ser selecionado e um dia sem valor é anunciado como sem preço observado.

### UX-11 · Malha recolhida já consulta e carrega geografia

**Importante · C, D · M.** Regra: `bundle-conditional` e `bundle-dynamic-imports` de `vercel-react-best-practices`. `src/app/explorar/page.tsx:43` monta a malha dentro de details fechado. `src/app/explorar/RouteMapClient.tsx:169` inicia a leitura ao montar; a linha 7 importa o globo. `src/components/RouteGlobe.tsx:3` usa SVG, d3-geo e world-atlas. O mapa de preços também tem import estático, em `src/components/ExploreMonitorClient.tsx:9`. Montar a malha na primeira expansão e carregar o mapa de preços quando efetivamente visível, preservando a lista no celular. **Risco:** demora na primeira expansão; reservar espaço e indicar carregamento. **Verificar:** em perfil frio, seção fechada não consulta a malha; primeira abertura funciona pelo teclado e pelo link de conexões. Medir chunks de produção antes/depois em checkout isolado. Não há evidência de Three.js no caminho deste globo. O vídeo já observa largura, movimento reduzido, economia de dados e visibilidade em `src/components/HeroAircraft.tsx:10`.

### UX-12 · Contraste documentado pertence a outra paleta

**Polimento · A–D · P.** Regra: tokens semânticos e pareamento claro/escuro (`design-system`, `ui-ux-pro-max`). `docs/design-system.md:9` descreve fundo azul-marinho e uma tabela de razões; `src/app/globals.css:43` define preto e a linha 961 redefine o fundo claro. `src/app/layout.tsx:24` inicializa o tema escuro salvo preferência explícita. Atualizar a documentação a partir das cores efetivas, medindo texto normal sobre cartão, aviso, campo, CTA e foco nos dois temas. **Risco:** razões de cores sólidas não cobrem gradientes e transparência. **Verificar:** extrair estilos computados e medir sobre a superfície real; exigir 4,5:1 para texto normal e 3:1 para controles significativos. Divergência documental confirmada; reprovação geral de contraste não demonstrada.

### UX-13 · Compartilhamento do Simulador perde o contexto editorial

**Polimento · B, D · P.** Regra: títulos e conteúdo descritivo (`web-design-guidelines`); aplicação ao compartilhamento social é recomendação de produto. `src/app/simulador/page.tsx:4` define título. No DOM de `/simulador` não encontrei og:title, og:description nem og:image. Usar metadados públicos específicos da rota com exemplo editorial neutro e imagem existente adequada, se disponível; manter benefícios distintos para Férias e Explorar. **Risco:** divulgar preços vencidos, saldos ou vínculo pessoal no cartão. **Verificar:** HTML da rota pública contém título/descrição próprios; números pessoais e parâmetros de pareamento ficam ausentes. A barra do navegador já tem theme-color ajustado pelo script de tema.

## 5. Violações das Web Interface Guidelines

**Estado e navegação**

- src/app/busca/SearchClient.tsx:772 - link de conexões abre malha fechada e monitor sem origem aplicada.
- src/components/ExploreMonitorClient.tsx:389 - serialização do estado remove o painel Telegram da URL.
- src/components/SweetSpotsPanel.tsx:78 - link contextual de simulação descarta a referência.

**Formulários e feedback**

- src/app/simulador/SimulatorClient.tsx:10 - entrada inválida assume zero sem indicação junto ao campo.
- src/app/carteira/WalletClient.tsx:48 - saldo zero interrompe o envio sem mensagem de validação.
- src/app/carteira/WalletClient.tsx:51 - custo opcional preenchido aceita valor negativo ou não finito.
- src/app/carteira/WalletClient.tsx:166 - apagar toda a carteira executa ação destrutiva sem confirmação ou recuperação.
- src/app/ferias/FeriasClient.tsx:352 - estado vazio anuncia coleta depois de falha.
- src/components/ExploreDealDrawer.tsx:152 - fallback de erro orienta cliente a configurar segredo do servidor.
- src/components/ExploreDealDrawer.tsx:465 - erro assíncrono no drawer sem região de anúncio explícita.

**Semântica e movimento**

- src/components/PriceCalendar.tsx:50 - grid sem estrutura de linhas e células.
- src/components/Assistant.tsx:52 - rolagem suave programática a cada atualização ignora a preferência de movimento reduzido.

O mapa tem botões de zoom e destinos também em lista. O chat tem região viva, o link de parceiro tem href real e retorno de foco, e o painel Telegram usa dialog nativo. A inspeção dessas escolhas não substitui teste com tecnologia assistiva.

## 6. Ordem de entrega

1. **Contas e promessas.** Corrigir UX-01 e UX-02 em conjunto na fronteira entre promoções, formulário e cálculo. Em paralelo, corrigir o destino de conexões e a persistência do painel (UX-04 e UX-09), coordenando a edição do monitor.
2. **Estados e contexto.** Implementar UX-03 e UX-08 em arquivos independentes. Em seguida, isolar a consulta aplicada (UX-07). Reaproveitar o ID da referência em simulação e alerta (UX-05) depois que as entradas inválidas deixarem de gerar veredito.
3. **Retenção e acesso.** Entregar prévia da regra, vínculo e gestão no bot (UX-06), calendário acessível (UX-10) e malha sob demanda (UX-11). Testar o deep link da malha após alterar a montagem.
4. **Documentação e distribuição.** UX-12 e UX-13 podem avançar em paralelo. Validar produção fora do servidor compartilhado. Adiar mudança ampla do menu até observar onde as pessoas abandonam essas jornadas.

## 7. Riscos e o que NÃO fazer

- **Ponto de equilíbrio.** Para mesma cabine, passageiros e sentido, teto em milhas = (preço em BRL − taxas do resgate em BRL) × 1.000 ÷ custo por milheiro. R$ 1.890 a R$ 20/mil dá empate a 94.500 milhas com taxa zero, ou 84.500 com R$ 200 em taxas. Com taxa desconhecida, explicitar a hipótese. Custo zero, taxa maior que tarifa e moedas diferentes exigem tratamento próprio. Usar PTAX registrada para conversão. O teto é uma simulação; o veredito de oferta deve respeitar o motor oficial e seus requisitos.
- **Cobertura esparsa.** Uma ida em fevereiro não prova que há volta 14–21 dias depois. Uma faixa histórica não garante assento nem fundamenta “transfira agora”. Comparar preço de assistente, busca e calendário apenas com a mesma chave de viagem, fonte, horário e composição. A divergência de valores relatada pelo Claude, isolada, não comprova que os itinerários são idênticos.
- **Dados e privacidade.** Mocks exigem rótulo e bloqueio de produção. Manter consulta cache-first, limites e distinção entre erro e ausência. Preservar exclusão local e pelo bot. Não transportar carteira, conversa, custo de aquisição pessoal ou token de vínculo em links públicos; não automatizar login, scraping autenticado ou contorno de proteções.

## 8. Checklist de aceite para implementação

- [ ] Rodar typecheck e Vitest com relógio controlado, fixtures e rede externa desativada. Rodar build de produção posteriormente em checkout isolado.
- [ ] Home a 390 × 844 e 1.280 × 800: negar localização, perguntar por milhas e repetir Madri. Registrar separadamente tempo até resposta, até tarifa comparável e até próximo passo quando não houver preço.
- [ ] Carteira e Radar: 120 mil Smiles, 80 mil Livelo, um lote vencido, campanha ausente, recusa de persistência e exclusão. Conferir que Radar, saldo projetado e Simulador usam a mesma base.
- [ ] Simulador: apagar milhas, informar zero, colar valor decimal inválido, testar taxas desconhecidas e voltar a um cenário válido. Comparar também os valores-limite do motor.
- [ ] Busca e Férias: testar VIX→LIS, ida versus ida e volta, meses vazios, falha com cache prévio, duas buscas concorrentes, calendário no fim do dia e link de posicionamento.
- [ ] Explorar: Executiva → Programas → Milheiro, mapa/lista, referência → Simulador, painel Telegram via URL, recarregar, fechar e voltar. Teclado, ampliação, movimento reduzido, leitor de tela e contraste nos dois temas.
- [ ] Telegram em ambiente de teste: apresentar rascunho completo, simular falha de vínculo após salvar, refazer vínculo sem duplicar, localizar regra em /alertas e verificar exclusão por /esquecer.
- [ ] Conferir metadados no HTML e requisições/chunks da malha antes e depois da expansão. Registrar medidas no mesmo viewport e modo de build.

## 9. Veredito final

A pergunta decisiva é “com os pontos que tenho, esta viagem faz sentido?”. Hoje uma viajante pode receber saldo superestimado, ver economia ao apagar um campo obrigatório e perder o cenário ao seguir para a próxima tela. Corrigir essas três transições entrega valor mesmo com poucas tarifas e sem fonte de resgate conectada. O menu e a estética podem evoluir depois, orientados pelos percursos que de fato levam a uma decisão.

**Executar agora — recorte para 1–2 dias, sem entregar de uma vez os itens M completos.**

| Ordem | Arquivos exatos | Critério de aceite do lote |
|---|---|---|
| 1 | `src/app/carteira/WalletClient.tsx`, `src/app/simulador/SimulatorClient.tsx`, `src/core/promotions.ts` | Nenhuma amostra alimenta cálculos públicos; sem campanha, 80 mil Livelo a 1:1 projetam 80 mil antes de somar saldo direto. |
| 2 | `src/app/simulador/SimulatorClient.tsx` | Apagar milhas retira veredito e economia; corrigir repõe o cálculo, preservando os demais campos. |
| 3 | `src/app/busca/SearchClient.tsx`, `src/app/explorar/page.tsx`, `src/app/explorar/RouteMapClient.tsx`, `src/components/ExploreMonitorClient.tsx` | “Veja as conexões” abre a malha com VIX selecionado e conexões habilitadas; a serialização do monitor preserva esse destino. |
| 4 | `src/components/ExploreMonitorClient.tsx` | Copiar a URL com painel Telegram aberto e recarregar mantém painel e cabine; fechar remove só o parâmetro do painel. |
| 5 | `src/app/ferias/FeriasClient.tsx` | Após falha, mostrar uma única explicação e permitir nova tentativa; nenhum mês com preço desaparece. |
| 6 | `src/components/SweetSpotsPanel.tsx`, `src/components/TelegramConnect.tsx` | Enquanto o fluxo só abrir conexão, o botão descreve essa ação e a etapa seguinte; nenhum texto afirma que uma regra foi criada. |
