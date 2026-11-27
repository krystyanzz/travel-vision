# Auditoria de frontend · antes e depois

Em uma tela de 390 × 844 px, a busca passou a ocupar 358 px e o título aparece a 100 px do topo. Abrir Programas mantém o documento na largura da tela. O menu reúne as seis rotas em uma lista e devolve o foco ao botão ao fechar. O calendário permite escolher ida e volta em um único mês por vez.

A implementação segue os oito itens consolidados na revisão da auditoria. O ponto de corte do cabeçalho é 1024 px. O da mídia é 960 px. Assim, um tablet de 960 a 1023 px pode exibir a aeronave e usar o menu compacto. A escolha de aeroportos continua na própria página. No monitor, a oferta destaca rota, data, preço, referência em dinheiro e detalhes do voo. O painel mantém simulação de custo, taxas, histórico e criação de alertas.

## Medições

Playwright com Edge/Chromium, no servidor local. Cada combinação de tema e tamanho iniciou um contexto novo. A largura do documento foi lida com o filtro aberto. As dimensões abaixo estão em pixels CSS.

| Medida | Antes | Depois |
|---|---:|---:|
| Elementos de vídeo na home mobile | 1 | 0 |
| Requisições ao MP4 no mobile | 1 | 0 |
| MP4 transferido no mobile (Resource Timing, auditoria inicial) | 2.417.896 B | 0 B |
| Corpo do MP4 no mobile, medido nesta execução | 2.417.596 B | 0 B |
| Preload do pôster no mobile | 1 | 0 |
| Topo do título no mobile | 331,64 | 100 |
| Largura do documento com Programas aberto | 465 | 390 |
| Busca mobile, largura × altura | 190 × 36 | 358 × 52 |
| Altura de Perguntar no mobile | 42 | 48 |
| Altura do cabeçalho mobile / desktop | 117 / 73 | 64 / 76 |
| Largura do símbolo mobile / desktop | 26 / 26 | 32 / 36 |
| Altura da navegação mobile / desktop | 34 / 37 | 56 / 44 |
| Altura do controle de tema | 38 | 44 |
| Botão de detalhes no card mobile | mínimo de 34 | 44 |

No desktop de 1440 × 900 px, a busca manteve 376 px de largura e o topo do título passou de 172 para 175 px. A marca usa Geist a 20 px com peso 650 e links de 15 px. No celular, o botão Menu, a troca de aeroportos e as duas setas de abertura mediram 44 × 44 px.

## Capturas comparativas

Os pares usam a mesma rota, tema e dimensão de viewport. As ofertas e a idade do cache podem mudar entre as consultas.

### Home · 1440 × 900

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Home · 1440 × 900 antes, tema escuro](./assets/frontend-audit/before-home-desktop-dark.png) | ![Home · 1440 × 900 depois, tema escuro](./assets/frontend-audit/after-home-desktop-dark.png) |
| Claro | ![Home · 1440 × 900 antes, tema claro](./assets/frontend-audit/before-home-desktop-light.png) | ![Home · 1440 × 900 depois, tema claro](./assets/frontend-audit/after-home-desktop-light.png) |

### Home · 390 × 844

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Home · 390 × 844 antes, tema escuro](./assets/frontend-audit/before-home-mobile-dark.png) | ![Home · 390 × 844 depois, tema escuro](./assets/frontend-audit/after-home-mobile-dark.png) |
| Claro | ![Home · 390 × 844 antes, tema claro](./assets/frontend-audit/before-home-mobile-light.png) | ![Home · 390 × 844 depois, tema claro](./assets/frontend-audit/after-home-mobile-light.png) |

### Programas · 390 × 844

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Programas · 390 × 844 antes, tema escuro](./assets/frontend-audit/before-explorar-filters-mobile-dark.png) | ![Programas · 390 × 844 depois, tema escuro](./assets/frontend-audit/after-explorar-filters-mobile-dark.png) |
| Claro | ![Programas · 390 × 844 antes, tema claro](./assets/frontend-audit/before-explorar-filters-mobile-light.png) | ![Programas · 390 × 844 depois, tema claro](./assets/frontend-audit/after-explorar-filters-mobile-light.png) |

### Calendário · 390 × 844

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Calendário · 390 × 844 antes, tema escuro](./assets/frontend-audit/before-busca-calendar-mobile-dark.png) | ![Calendário · 390 × 844 depois, tema escuro](./assets/frontend-audit/after-busca-calendar-mobile-dark.png) |
| Claro | ![Calendário · 390 × 844 antes, tema claro](./assets/frontend-audit/before-busca-calendar-mobile-light.png) | ![Calendário · 390 × 844 depois, tema claro](./assets/frontend-audit/after-busca-calendar-mobile-light.png) |

### Oferta em dinheiro · 390 × 844

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Oferta em dinheiro · 390 × 844 antes, tema escuro](./assets/frontend-audit/before-explorar-card-mobile-dark.png) | ![Oferta em dinheiro · 390 × 844 depois, tema escuro](./assets/frontend-audit/after-explorar-card-mobile-dark.png) |
| Claro | ![Oferta em dinheiro · 390 × 844 antes, tema claro](./assets/frontend-audit/before-explorar-card-mobile-light.png) | ![Oferta em dinheiro · 390 × 844 depois, tema claro](./assets/frontend-audit/after-explorar-card-mobile-light.png) |

### Detalhes da oferta · 1440 × 900

| Tema | Antes | Depois |
|---|---|---|
| Escuro | ![Detalhes da oferta · 1440 × 900 antes, tema escuro](./assets/frontend-audit/before-explorar-drawer-desktop-dark.png) | ![Detalhes da oferta · 1440 × 900 depois, tema escuro](./assets/frontend-audit/after-explorar-drawer-desktop-dark.png) |
| Claro | ![Detalhes da oferta · 1440 × 900 antes, tema claro](./assets/frontend-audit/before-explorar-drawer-desktop-light.png) | ![Detalhes da oferta · 1440 × 900 depois, tema claro](./assets/frontend-audit/after-explorar-drawer-desktop-light.png) |

### Menu e oferta em milhas

O menu anterior aparece nas capturas da home. O cache local retornou apenas tarifas em dinheiro. Para inspecionar a disposição de milhas, taxas e referência, a automação injetou uma resposta sintética no navegador e identificou o exemplo no card.

| Estado | Escuro | Claro |
|---|---|---|
| Menu com seis rotas | ![Menu com seis rotas no tema escuro](./assets/frontend-audit/after-menu-mobile-open-dark.png) | ![Menu com seis rotas no tema claro](./assets/frontend-audit/after-menu-mobile-open-light.png) |
| Oferta sintética em milhas | ![Oferta sintética em milhas no tema escuro](./assets/frontend-audit/after-explorar-award-mobile-dark.png) | ![Oferta sintética em milhas no tema claro](./assets/frontend-audit/after-explorar-award-mobile-light.png) |

## Movimento no desktop

Nos primeiros 70% de rolagem do hero, a imagem reduz a escala de 1,08 para 1 e se desloca até 80 px. Título e busca começam a subir aos 35%. O foco na busca mantém o conteúdo legível. Os cards entram com deslocamento de 24 px e intervalos de 60 ms. A preferência por movimento reduzido deixa o pôster estático e dispensa vídeo e coreografia.

[Gravação da rolagem · 7 segundos](./assets/frontend-audit/after-home-desktop-scroll.webm)

| Meio da rolagem | Ferramentas | Movimento reduzido |
|---|---|---|
| ![Transição do hero](./assets/frontend-audit/after-home-desktop-scroll-mid.png) | ![Cards de ferramentas](./assets/frontend-audit/after-home-desktop-scroll-sections.png) | ![Hero estático](./assets/frontend-audit/after-home-desktop-reduced-motion.png) |

## Verificação

- `npm run typecheck` terminou com código 0.
- `npm test` terminou com código 0. Passaram 156 testes em 23 arquivos. Os cinco testes de integração PostgreSQL em dois arquivos foram ignorados pela configuração local.
- `NEXT_DIST_DIR=.cache/next-verify npm run build` terminou com código 0 e gerou 25 páginas estáticas. O build rodou em uma cópia temporária do código para que o Next pudesse atualizar o tsconfig dessa cópia. O diretório temporário foi removido. O servidor de desenvolvimento permaneceu em execução.
- As rotas `/`, `/explorar`, `/busca`, `/carteira`, `/simulador`, `/promocoes`, `/radar` e `/ferias` responderam com HTTP 200 no destino final. A verificação final registrou zero erros de console e de página. O endereço `/promocoes` encaminha para o Radar existente.
- O navegador confirmou cancelamento por Escape, retorno do foco no menu, fechamento ao cruzar 1024 px, descarte e aplicação do filtro Programas, calendário com um mês, pausa persistida após recarga e ausência de vídeo com movimento reduzido. Os dois popovers desktop ficaram dentro do viewport de 1024 × 900 px.
- `git diff --check` passou e `git diff -- tsconfig.json` ficou vazio. O inventário combina `git diff --name-only` e `git ls-files --others --exclude-standard` para incluir os arquivos novos.

### Arquivos de implementação

- `src/app/explorar/explore-monitor.css`
- `src/app/explorar/page.tsx`
- `src/app/globals.css`
- `src/app/layout.tsx`
- `src/app/page.tsx`
- `src/app/pages.css`
- `src/app/promocoes/page.tsx`
- `src/components/DatePicker.tsx`
- `src/components/ExploreDealDrawer.tsx`
- `src/components/ExploreMonitorClient.tsx`
- `src/components/HeroAircraft.tsx`
- `src/components/HomeMotion.tsx`
- `src/components/SiteHeader.tsx`
- `src/components/ThemeToggle.tsx`
- `src/components/ui/FilterPopover.tsx`
- `src/components/ui/Sheet.tsx`
- `src/components/useHomeAirport.ts`

A documentação e as evidências estão em `docs/FRONTEND_AUDIT_BEFORE_AFTER.md` e `docs/assets/frontend-audit/`.
