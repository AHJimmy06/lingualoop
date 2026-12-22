# LinguaLoop · sistema de diseño

Sincronización del tema claro de `web/src/index.css` (alias tipográficos en 20–21; tema en 64–82; radios en 56–62 y 89; transiciones en 152). Esta referencia no modifica el tema de producción.

| Token | Valor | Uso |
| --- | --- | --- |
| background | oklch(0.992 0.004 205) | Lienzo |
| foreground / card-foreground | oklch(0.19 0.025 235) | Texto |
| card | oklch(1 0 0) | Superficie |
| primary | oklch(0.48 0.105 184) | Acción y énfasis |
| primary-foreground | oklch(0.99 0.004 190) | Texto sobre primario |
| secondary / accent | oklch(0.95 0.025 190) | Selección y fondos ilustrados |
| secondary-foreground | oklch(0.26 0.04 215) | Texto sobre secundario |
| accent-foreground | oklch(0.24 0.04 215) | Texto sobre acento |
| muted | oklch(0.965 0.012 205) | Superficie neutra |
| muted-foreground | oklch(0.49 0.025 225) | Texto complementario |
| destructive | oklch(0.577 0.245 27.325) | Señal de error, siempre con texto |
| border / input | oklch(0.91 0.014 205) | Divisores y contorno |
| ring | oklch(0.62 0.09 184) | Foco |
| chart-1 / chart-2 | oklch(0.865 0.127 207.078) / oklch(0.715 0.143 215.221) | Detalle de ilustraciones |
| chart-3 / chart-4 / chart-5 | oklch(0.609 0.126 221.723) / oklch(0.52 0.105 223.128) / oklch(0.45 0.085 224.283) | Detalle de ilustraciones |

- Producción: encabezados y texto comparten Inter Variable. Prototipos sin dependencias: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` como respaldo local.
- Radio base: `0.625rem`. Escala de producción: `0.6× / 0.8× / 1× / 1.4× / 1.8× / 2.2× / 2.6×` (sm–4xl).
- Movimiento: `150ms ease` para transiciones de interacción. Respetar `prefers-reduced-motion`.
- Los dibujos pueden usar mezclas de estos tokens; el color nunca es la única señal de estado.
