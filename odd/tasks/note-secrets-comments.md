# Note secrets and inline comments
Branch: feat/note-secrets-comments. Delivery: ask-on-risk; forecast ~300 authored lines.
Keep stored note content unchanged; interpret markers only in read view.

## Specs
S1: "que si el texto esta asi <$ dmhsur.2023 $>" "separado los <$ $> del texto para que sea mas facil la edicion" "si en la linea tiene <$ $> que exista el btn del ojo para visualizar por si quiero". Mask secret text by default; copy the inner value without delimiter padding.
S2: "<# user: #> rvillegas" "<# pass: #> <$ hola123 $>" "que al copiar solo tome el rvillegas" "esto me copia solo el hola123". Render inline comment labels but exclude them and syntax from copying.
S3: "aprovechando el <! !> que genera un textarea para copiar todo, que si me permita seleccionar el texto del text area si quiero copiar algun texto de todo el bloque". Preserve whole-block copying and allow native text selection.

## Tasks
T1 [S1-S3] inline: implement viewer, regression tests and syntax documentation; done; commit 9ced4a4. Risk: item 2 (secret visibility) and item 3 (shared note rendering).
T2 [S1-S3] verify: independent verification and native review assessment; done; implementation commit 9ced4a4.

## Log
L1: quiero agregar una mejora en la seccion de notas. quiero ocultar las password tengo la siguiente idea, que si el texto esta asi <$ dmhsur.2023 $>
separado los <$ $> del texto para que sea mas facil la edicion. y esto deberia mostrar algo asi: [Image#1] tambien me gustaria poder combinar para poder agregar comentarios y texto para copiar para reducir lineas ejemplo:
# user 
rvillegas 
aca tengo 2 linas y el que puedo copiar es rvillegas porque user es comentario perfecto. pero me gustaria tener una sola linea
user: rvillegas y que al copiar solo tome el rvillegas, pensaba talvez para agregar comentarios en un linea copiable puede ser algo asi:
<# user: #> rvillegas y podria tener
<# pass: #> <$ hola123 $> y esto me copia solo el hola123 y se veria asi -> [Image#2] y adicionalmente si en la linea tiene <$ $> que exista el btn del ojo para visualizar por si quiero, ya serian 3 tipos codigos para funcionalides <! !> <$ $> <# #> y aprovechando el <! !> que genera un textarea para copiar todo, que si me permita seleccionar el texto del text area si quiero copiar algun texto de todo el bloque hace un ODD y rama nueva
L2: Initial dirty files appear CRLF-only for viewer, tests and README (git diff --ignore-space-at-eol --numstat empty). Preserve all pre-existing changes. Linux shell has no node; use Windows Node through cmd.exe if available. Initial broad find/diff command timed out at 30s; do not repeat it.

L3: RED: 4 requested-behavior failures. GREEN: 11 focused tests; full npm test and npm run build exited 0 (job-1, ~63s total). Intermediate unsupported Vitest matcher fixed without weakening assertions. Independent verifier running.

L4: Commit 9ced4a4 contains the implementation (151 authored lines including tracking). Native ASSESS over baseline 388e39c4bad05f551a821bc4d77be87e3c98dbb4: high, reviewDue=true, high_risk; security escalation item 2. Native review awaits independent verification. Full suite: 368/368, 25 files, 25.96s. Build passed. No Rust/desktop E2E executed for this frontend-only change.

L5: Independent verifier PASS S1-S3: 11 focused tests, 6 isolated probes and scratch typecheck passed. Hidden DOM, hidden copy, block selection and content-change reveal reset verified. Nonblocking: empty marker-only payload has no copy button; native selection copies visible labels/masks. No desktop visual/manual check performed.
L6: Native review review-f88dba9c4336fe77 approved, acknowledged and authority burned for implementation commit 9ced4a4 against baseline 388e39c4bad05f551a821bc4d77be87e3c98dbb4. R3-001 reset-state claim refuted (content-keyed remount already verified); no corrections. Risk: item 2 (secret visibility) and item 3 (shared viewer). No push or PR. Closing tracking-only commit follows.
