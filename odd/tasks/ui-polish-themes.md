# UI polish + themes (feature/ui-polish-themes)
List-row icons, real card last 4 digits, note grid/blocks, copy tooltip, and
selectable themes/fonts in Settings. Branch: `feature/ui-polish-themes` from `develop`.

## Specs
- S1: "en /login [Image#1] los btns tiene iconos de pegar, deberia ser uno referente a pass y otro a url" → login row copy buttons use a password icon and a URL icon.
- S2: "en /login el [login] nombre del login, el [login] que es un tipo badge que sea un icono mejor, esto aplica para las 3 vistas (login, tarjetas y notas)" → the category text badge becomes an icon in login, card and note rows.
- S3: "en /tarjetas [Image#2] dberia mostrar los ultimos 4 digitos ahora muestra **** y los caracteres 3 al 6, y los iconos de pegar igual referencia a numero y [tarjeta] lo mismo que [login]." → card row shows the real last 4 digits; copy button uses a number icon; badge is an icon (S2).
- S4: "[Image#3] /notas el modo grilla es feo si el card va ser grande entonces que el texto ocupe todo el card." Decision: "Título grande que llene el card". Applies to the grid mode of login, card and note (L5).
- S5: "[Image#4] que los copiados en los bts muestre un tooltip `copiado` por unos segundos"
- S6: "agregar una funcionalidad para que en notas se puede copiar varias lineas talvez algo asi [Image#5] entonces queda como un texarea y se puede copiar todo eso ya que en linux se puede copiar varias lineas y el ejecuta secuncial todo." Decision: "Marcadores <! ... !> en el contenido" — lines between a `<!` line and a `!>` line render as one textarea-looking block with a single copy button that copies all its lines. The block must not be focusable or selectable (no caret, no focus ring) so it does not look editable (L7). Example from Image#5:
  ```
  <!
  docker compose build --build-arg NODE_OPTIONS="--max-old-space-size=8192" web
  docker rm -f {container_name}
  !>
  ```
- S7: "tene en setting un themes actualmente es el default cyberpunk poder tenerm otro ejemplo tokyo night y poder cambiar la fuente ( [Image#6] me gusta este texto de electerm)". Decisions: "Solo Cyberpunk + Tokyo Night"; fonts "Empaquetar fuentes (@fontsource)".

## Tasks
- [x] T1 S1,S2,S5 — inline — ItemCard field icons + category icon + CopyButton "Copiado" tooltip — commit: d24fc48
- [x] T2 S3 — inline — backend `card_last4` in ItemSummary, card row shows real last 4 — commit: 1f7dd76
- [x] T3 S4 — inline — grid card (login, card, note): large title filling the card — commit: 1f7dd76, 2195dd0
- [x] T4 S6 — inline — NoteViewer `<!` … `!>` multi-line copy block — commit: 7dac50a, 3870c7d
- [x] T5 S7 — inline — Settings theme (Cyberpunk/Tokyo Night) + bundled font selector, persisted locally — commit: 6e337b5

## Log
- L1 (user, verbatim): "quiero que me crees una rama nueva y ODD para realizar las siguientes mejoras:
1- en /login [Image#1] los btns tiene iconos de pegar, deberia ser uno referente a pass y otro a url
2- en /login el [login] nombre del login, el [login] que es un tipo badge que sea un icono mejor, esto aplica para las 3 vistas (login, tarjetas y notas)
3- en /tarjetas [Image#2] dberia mostrar los ultimos 4 digitos ahora muestra **** y los caracteres 3 al 6, y los iconos de pegar igual referencia a numero y [tarjeta] lo mismo que [login].
4- [Image#3] /notas el modo grilla es feo si el card va ser grande entonces que el texto ocupe todo el card.
5- [Image#4] que los copiados en los bts muestre un tooltip `copiado` por unos segundos
6- agregar una funcionalidad para que en notas se puede copiar varias lineas talvez algo asi [Image#5] entonces queda como un texarea y se puede copiar todo eso ya que en linux se puede copiar varias lineas y el ejecuta secuncial todo.
7- tene en setting un themes actualmente es el default cyberpunk poder tenerm otro ejemplo tokyo night y poder cambiar la fuente ( [Image#6] me gusta este texto de electerm)"
- L2 (decisions): grid notas = "Título grande que llene el card"; multilínea = "Marcadores <! ... !> en el contenido"; fuentes = "Empaquetar fuentes (@fontsource)"; temas = "Solo Cyberpunk + Tokyo Night".
- L3 (evidence): card_first6 is decrypted at list time (src-tauri/src/db.rs decrypt_card_first6), no plaintext column → last4 needs no migration. ItemCard currently does slice(-4) over the 6-digit BIN (bug behind S3). Note copy uses navigator.clipboard.writeText in Editor. No UI-preference persistence exists → use localStorage.
- L4 (evidence): vitest 356/356, cargo test 208 unit + 39 integration green, `npm run build` (tsc + vite) OK. Fonts offered: JetBrains Mono, Fira Code, Cascadia Code, Maple Mono, Source Code Pro, IBM Plex Mono.
- L5 (user, verbatim): "quedo bn funciona bn, el modo grilla solo se aplico para notas pero falto en login y tarjetas"
- L6 (evidence): grid title extended to login/card (2195dd0); vitest 360/360, tsc clean.
- L7 (user, verbatim): "me gusta pero el copie del textarea [Image#7] que no se puede seleccionar queda marcado no puedo editarlo pero el seleccionar da la impresion q se puede editar"
- L8 (evidence): block rendered as <pre> with select-none/cursor-default, no focus (3870c7d); vitest 361/361, tsc clean.
