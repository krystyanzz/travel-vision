# Hero Video — Google Flow (Veo) Image-to-Video

Pipeline do visual da home (`src/components/HeroAircraft.tsx`):

1. **Keyframe (Nano Banana):** `public/hero-aircraft-poster.png` — 1376×768 (16:9), widebody genérico perolado, sem marcas, inclinando suavemente sobre nuvens ensolaradas.
2. **Loop (Google Flow / Veo):** `public/hero-aircraft.mp4` — gerado a partir do keyframe acima.
3. **Site:** o componente mostra o poster imediatamente (LCP otimizado via `next/image`) e, depois da hidratação, carrega o MP4 e faz um fade-in quando ele começa a tocar. Sem MP4 (404/erro), com `prefers-reduced-motion: reduce` ou com economia de dados, fica o poster com um Ken Burns lento (estático em movimento reduzido).

> Status: o Google Flow já está logado (conta PRO), mas exige que **você** aceite o diálogo de boas-vindas ("Conheça e molde ferramentas de IA…" → **Avançar**) antes do primeiro projeto. Siga os passos abaixo manualmente.

---

## Passo a passo

1. Abra <https://labs.google/fx/tools/flow> (redireciona para `flow.google.com`) com sua conta Google.
2. Aceite o diálogo de boas-vindas (as caixas de marketing/pesquisa são opcionais).
3. **Novo projeto** → nomeie `travel-vision-hero`.
4. Selecione o modo **Frames to Video / Imagem para vídeo** (o nome pode variar: "Ingredients", "Frames to Video").
5. Em **First frame / Primeiro quadro**, envie `public/hero-aircraft-poster.png`.
   - Para um loop perfeito, se o modelo aceitar **Last frame / Último quadro**, envie **o mesmo arquivo** também como último quadro.
6. Configurações:

| Ajuste | Valor |
|---|---|
| Modelo | Veo mais recente disponível (preferir "Quality" a "Fast") |
| Proporção | **16:9** (landscape) |
| Duração | **8 s** (mínimo aceitável: 5 s) |
| Resolução de saída | **1080p** (720p se 1080p não estiver disponível) |
| Áudio | **Desligado** / sem som (o vídeo é sempre `muted`) |
| Gerações por prompt | 2–4 (escolha o mais estável) |

7. Cole o prompt abaixo, gere e escolha a melhor variação.
8. **Download → MP4** e salve exatamente como:

```text
public/hero-aircraft.mp4
```

Pronto — nenhuma mudança de código é necessária; o componente detecta o arquivo sozinho.

---

## Prompt (copiar e colar)

```text
Cinematic aerial tracking shot, locked to the aircraft. A pristine, unbranded pearl-white twin-engine widebody airliner cruises at high altitude above a vast sunlit sea of soft cumulus clouds, banking very gently to the left. The camera glides alongside in a slow, perfectly smooth parallel track with a subtle 2–3% push-in, matching the aircraft's speed so the plane stays in the same place in the frame. The clouds below drift slowly backwards, creating calm parallax depth. Deep stratospheric blue sky fading to a pale horizon haze, warm late-afternoon sunlight raking across the fuselage with soft specular highlights along the wing. Photorealistic, premium aviation commercial, anamorphic 35mm look, shallow atmospheric haze, natural colour grading, high dynamic range, ultra-sharp detail. Seamless loop: the final frame matches the first frame exactly.
```

### Negative prompt (se o campo existir)

```text
logos, airline livery, text, letters, registration numbers, watermark, extra aircraft, birds, contrails crossing the frame, lens flare bursts, camera shake, handheld wobble, sudden zoom, cuts, morphing wings, warped fuselage, flickering clouds, fast motion, cartoon, CGI look, oversaturated, neon
```

### Regras de direção

- **A aeronave não sai do lugar no quadro** — quem se move são as nuvens. Isso garante um loop sem "salto".
- **Sem marcas**: nada de pintura de companhia aérea, matrícula ou logo (evita problemas de marca registrada).
- Se a aeronave deformar, reduza a intensidade: troque "banking very gently" por "flying perfectly level".

---

## Pós-produção (opcional, recomendado)

Otimize o peso do arquivo antes de versionar (meta: **≤ 2,5 MB**, H.264, sem áudio, `faststart` para começar a tocar antes do download completo):

```bash
ffmpeg -i flow-download.mp4 -an -c:v libx264 -preset slow -crf 24 \
  -vf "scale=1376:-2:flags=lanczos,fps=30" -pix_fmt yuv420p \
  -movflags +faststart public/hero-aircraft.mp4
```

Se o loop tiver um salto perceptível no fim, prefira gerar de novo no Flow usando o **mesmo PNG como primeiro e último quadro** em vez de corrigir na edição.

---

## Checklist de entrega

- [ ] `public/hero-aircraft.mp4` existe, 16:9, 5–8 s, sem áudio, ≤ 2,5 MB.
- [ ] Sem logos, textos ou marca d'água visíveis.
- [ ] Loop sem salto perceptível.
- [ ] `npm run dev` → home: o vídeo aparece com fade sobre o poster, nos temas claro e escuro.
- [ ] Com "reduzir movimento" ativo no sistema, só o poster estático aparece.
