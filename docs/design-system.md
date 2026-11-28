# Design system (Sora)

Fonte da verdade: `src/app/globals.css` (tokens e componentes base) e `src/app/pages.css` (padrões de tela).
Este documento espelha os valores **efetivos** desses arquivos (conferidos em 27/11/2026). Se algo divergir, vale o CSS.

## Camadas de tokens

Primitivos (`--sky-*`) → semânticos (`--bg`, `--text`, `--accent`…) → componentes (`--btn-primary-*`, `--glass-*`, `--hero-*`).
Componentes usam sempre `var(--token)` semântico; hex cru só aparece na definição dos tokens.

Primitivos azul-céu (iguais nos dois temas):

| `--sky-300` | `--sky-400` | `--sky-500` | `--sky-600` | `--sky-700` | `--sky-800` | `--sky-900` |
|---|---|---|---|---|---|---|
| `#7dd3fc` | `#38bdf8` | `#0ea5e9` | `#0284c7` | `#0369a1` | `#075985` | `#0c4a6e` |

## Cores semânticas

| Token | Escuro (padrão) | Claro | Uso |
|---|---|---|---|
| `--bg` | `#000000` | `#f8fafc` ¹ | Fundo da página |
| `--surface` | `#0a0a0b` | `#ffffff` | Campos e superfícies |
| `--bg-elev` | `#0d0e10` | `#ffffff` | Elementos elevados (célula do calendário, seletor de datas, modais) |
| `--surface-strong` | `#121316` | `#ffffff` | Superfície sólida |
| `--surface-subtle` | `#0f1012` | `#f0f3f7` | Fundo discreto |
| `--surface-hover` | `#17181c` | `#e9eef4` | Hover |
| Cartão (`--card-bg`) | gradiente branco 4,5% → 2% sobre `--bg` (≈ `#0b0b0b` → `#050505`) | `#ffffff` | `.card` e `.panel` |
| `--border` | `rgba(255, 255, 255, 0.1)` | `rgba(15, 23, 42, 0.1)` | Bordas |
| `--border-strong` | `rgba(255, 255, 255, 0.18)` | `rgba(15, 23, 42, 0.18)` | Bordas em hover e destaque |
| `--text` | `#fafafa` | `#0b0d12` | Texto |
| `--text-muted` | `#a3a3a3` | `#4b5563` | Texto secundário |
| `--text-subtle` | `#7c7c82` | `#64748b` | Texto terciário, placeholder |
| `--accent` | `#38bdf8` (sky-400) | `#0369a1` (sky-700) | Links, destaques, borda da seleção |
| `--accent-hover` | `#7dd3fc` (sky-300) | `#075985` (sky-800) | Hover do acento |
| `--accent-strong` | `#0ea5e9` (sky-500) | `#0c4a6e` (sky-900) | Acento forte |
| `--on-accent` | `#03141f` | `#ffffff` | Texto sobre `--accent` sólido |
| `--active-bg` / `--active-text` | `#0ea5e9` / `#00121c` | `#0369a1` / `#ffffff` | Item selecionado (chips, filtros) |
| `--focus-ring` (= `--active-route`) | `#38bdf8` | `#0369a1` | Anel de foco e rota ativa no menu |
| `--success` · `-bg` · `-border` | `#34d399` · `rgba(16, 185, 129, 0.12)` · `rgba(16, 185, 129, 0.32)` | `#047857` · `#ecfdf5` · `#a7f3d0` | VALE MILHAS, Deal Score ≥ 75, preço baixo |
| `--warning` · `-bg` · `-border` | `#fbbf24` · `rgba(245, 158, 11, 0.12)` · `rgba(245, 158, 11, 0.32)` | `#b45309` · `#fffbeb` · `#fde68a` | Avisos, validades |
| `--danger` · `-bg` · `-border` | `#f87171` · `rgba(239, 68, 68, 0.12)` · `rgba(239, 68, 68, 0.32)` | `#dc2626` · `#fef2f2` · `#fecaca` | Preço alto, erros |

¹ O bloco claro principal declara `--bg: #f5f7fa`, mas a regra `:root[data-theme="light"] { --bg: #f8fafc; }` no fim de
`globals.css` prevalece. `#f8fafc` também é a cor da barra do navegador no tema claro.

Botão primário (`.btn-primary`), uma pílula de vidro: no escuro, gradiente `rgba(14, 165, 233, 0.42)` → `rgba(3, 105, 161, 0.5)` →
`rgba(8, 47, 73, 0.72)`; no claro, `#0379b8` → `#0369a1`. Texto `#ffffff` nos dois.

## Contraste

Calculado a partir dos hex acima, pela fórmula de luminância relativa da WCAG 2.x. As transparências foram compostas sobre o
fundo real, como o navegador faz, e os valores foram truncados na 2ª casa (nunca arredondados para cima). AA exige ≥ 4,5:1 para
texto normal e ≥ 3:1 para texto grande e contornos de componentes.

Pares principais:

| Par | Escuro | Claro |
|---|---|---|
| `--text` sobre `--bg` | 20,11:1 | 18,57:1 |
| `--text-muted` sobre `--bg` | 8,32:1 | 7,22:1 |
| `--accent` sobre `--bg` | 9,80:1 | 5,67:1 |
| `--text` sobre cartão | 18,80:1 | 19,43:1 |
| `--text-muted` sobre cartão | 7,78:1 | 7,55:1 |
| `--accent` sobre cartão | 9,16:1 | 5,93:1 |
| `--text-subtle` sobre `--bg` | 5,06:1 | 4,54:1 |
| `--text-subtle` sobre cartão | 4,73:1 | 4,75:1 |

No escuro, "cartão" é o ponto mais claro do gradiente (`#0b0b0b`), o pior caso para texto claro.

Estados e componentes:

| Par | Escuro | Claro |
|---|---|---|
| `--success` sobre `--bg` | 10,92:1 | 5,24:1 |
| `--warning` sobre `--bg` | 12,57:1 | 4,79:1 |
| `--danger` sobre `--bg` | 7,59:1 | 4,61:1 |
| `--success` sobre `--success-bg` (dia de preço baixo, badge) | 8,80:1 | 5,20:1 |
| `--warning` sobre `--warning-bg` (badge, aviso) | 9,90:1 | 4,84:1 |
| `--danger` sobre `--danger-bg` (badge "Preço alto") | 6,42:1 | **4,41:1 (reprova)** |
| `--danger` sobre `--bg-elev` (dia de preço alto) | 6,98:1 | 4,82:1 |
| `--text-muted` sobre `--bg-elev` (número do dia) | 7,65:1 | 7,55:1 |
| `--active-text` sobre `--active-bg` | 6,86:1 | 5,93:1 |
| `--on-accent` sobre `--accent` | 8,72:1 | 5,93:1 |
| Texto do botão primário sobre o tom mais claro do gradiente | 9,32:1 | 4,73:1 |
| `--focus-ring` sobre `--bg` (contorno, mínimo 3:1) | 9,80:1 | 5,67:1 |

Dia desabilitado do calendário (opacidade 0,35) é componente inativo e fica fora da exigência de contraste.

Pontos de atenção:

- **Pendência:** no tema claro, `--danger` sobre `--danger-bg` dá 4,41:1 e reprova o AA no `.badge-danger` (texto de 0,72rem),
  inclusive na legenda do calendário. Trocar o `--danger` claro por `#b91c1c` resolve: 5,91:1 sobre `--danger-bg`, 6,18:1 sobre
  `--bg` e 6,47:1 sobre o branco.
- `--text-subtle` só passa sobre `--bg`, `--surface` (4,77:1 e 4,75:1) e cartão. Sobre `--surface-strong` no escuro (4,47:1),
  `--surface-subtle` no claro (4,27:1) e `--surface-hover` nos dois temas (4,27:1 e 4,07:1) fica abaixo de 4,5:1. Nessas
  superfícies, use `--text-muted`.
- Ficam perto do limite no claro: `--text-subtle` sobre `--bg` (4,54:1), `--danger` sobre `--bg` (4,61:1) e o texto do botão
  primário (4,73:1). Ao mexer nesses tokens ou nos fundos onde eles aparecem, recalcule o contraste.

## Tema

O escuro é o padrão e **não** segue a preferência do sistema. O botão do cabeçalho (`ThemeToggle`) alterna para o claro e a
escolha fica salva neste navegador (`localStorage`, chave `tv-theme`). Um script no `<head>` aplica o tema antes da primeira
pintura, sem piscar, e acerta a cor da barra do navegador (`#000000` ou `#f8fafc`).

## Tipografia

- Títulos (h1–h3) e interface: **Geist** (`--font-display`), peso 600, `letter-spacing: -0.025em`. Tamanhos: h1
  `clamp(1.75rem, 3.2vw, 2.5rem)`, h2 `1.375rem`, h3 `1rem`.
- Texto corrido: **Inter** (`--font-body`), 14 px, altura de linha 1,5.
- Números e telemetria: **Geist Mono** (`--font-mono`). O rótulo técnico (`.eyebrow`) usa mono, 0,72rem, caixa alta,
  `letter-spacing: 0.08em` e cor `--accent`.
- Preço e milhas: `font-variant-numeric: tabular-nums`, para os algarismos alinharem.
- Campos de formulário com 16 px (`--input-font`), para o iPhone não dar zoom ao focar.

## Espaçamento e forma

- Escala `--space-1` a `--space-9`: 4, 8, 12, 16, 20, 28, 40, 56 e 84 px.
- Raios: `--radius-s` 8 px (célula do calendário), `--radius-m` 12 px (campos, avisos), `--radius-l` 16 px (cartões e
  painéis), `--radius-pill` 999 px (botões, badges, chips).
- Altura de controle (`--control-h`): 44 px em campos, selects, links do menu e botões do cabeçalho. `.btn` tem 38 px e
  `.btn-sm` 30 px: em tela de toque, garanta 44 px, como as setas de mês do calendário fazem com `.cal-nav`.
- Largura máxima do conteúdo `--max`: 1240 px. Altura do cabeçalho `--header-h`: 76 px, ou 64 px abaixo de 1024 px.

## Foco e acessibilidade

- `:focus-visible`: contorno sólido de 2 px, afastado 2 px, na cor `--focus-ring`. Não remova sem pôr outro no lugar: os
  campos trocam o contorno por borda `--accent` com anel `--accent-ring`.
- Cor nunca é a única pista. No calendário de preços, o nível ("preço baixo") está no nome acessível de cada dia.
- `.visually-hidden` esconde texto só da tela. O link "Pular para o conteúdo" aparece ao receber foco.

## Componentes

`btn` (primary, secondary/ghost, sm) · `card`/`panel` · `field` + `input`/`select` · `badge` (success, warning, danger) ·
`notice` (warning, info) · `stat` · `table`/`table-wrap` · `eyebrow` · `PriceCalendar` · `DatePicker` · `RouteLoader` ·
`HeroAircraft` · `ThemeToggle` · `ui/` (`FilterPopover`, `SelectPopover`, `Sheet`).

### PriceCalendar

- Grupo de botões nativos (`role="group"`, nome "Dias de fevereiro de 2027"), sem `role="grid"`. O cabeçalho com os dias da
  semana é só visual (`aria-hidden`), porque o dia da semana já está no nome de cada botão.
- Nome acessível de cada dia, gerado por `calendarDayLabel` (`src/components/calendarLabels.ts`, com teste):
  "quarta-feira, 24 de fevereiro, R$ 1.992, preço baixo, selecionado". Dia sem preço: "…, sem preço observado". Dia que já
  passou: "…, dia já passou". O dia de hoje ganha "hoje" logo depois da data.
- Seleção com a classe `.is-selected` (borda `--accent` e anel translúcido). Foco com contorno sólido `--focus-ring`, por cima
  das células vizinhas.
- Teclado: Tab passa pelos dias disponíveis. ← e → andam um dia, ↑ e ↓ uma semana, Home e End vão ao primeiro e ao último dia
  disponível. Dias passados ou sem preço são pulados.

## Movimento

- `prefers-reduced-motion: reduce`: animações e transições CSS praticamente zeradas por uma regra global em `globals.css`.
- Vídeo do herói (`HeroAircraft`): só em telas de 960 px ou mais, sem redução de movimento e sem economia de dados. Pausa fora
  da tela e tem botão de pausar, que vale para a sessão. Nos demais casos fica a imagem estática `hero-aircraft-poster.png`.
- A animação de busca (`RouteLoader`) é SVG + CSS.
- Anime `transform` e `opacity`. Nada de `transition: all`.
