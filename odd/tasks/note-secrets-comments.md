# Note secrets and inline comments
Branch: feat/note-secrets-comments. Delivery: ask-on-risk; forecast ~300 authored lines.
Keep stored note content unchanged; interpret markers only in read view.

## Specs
S1: "que si el texto esta asi <$ dmhsur.2023 $>" "separado los <$ $> del texto para que sea mas facil la edicion" "si en la linea tiene <$ $> que exista el btn del ojo para visualizar por si quiero". Mask secret text by default; copy the inner value without delimiter padding.
S2: "<# user: #> rvillegas" "<# pass: #> <$ hola123 $>" "que al copiar solo tome el rvillegas" "esto me copia solo el hola123". Render inline comment labels but exclude them and syntax from copying.
S3: "aprovechando el <! !> que genera un textarea para copiar todo, que si me permita seleccionar el texto del text area si quiero copiar algun texto de todo el bloque". Preserve whole-block copying and allow native text selection.

## Tasks
T1 [S1-S3] inline: implement viewer, regression tests and syntax documentation; done; commit pending. Risk: item 2 (secret visibility) and item 3 (shared note rendering).
T2 [S1-S3] verify: independent verification and native review assessment; pending; commit pending.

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
