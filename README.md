# Vault

Vault es un gestor de contraseñas **local-first** para Windows. Tus datos viven
solo en tu dispositivo: no hay servidor, no hay sincronización en la nube y no
hay cuenta de terceros. Tú eres el único dueño de tus secretos.

## Qué es Vault

- Almacena **logins**, **tarjetas** y **notas seguras** en una base de datos
  SQLite local.
- Cifra cada campo sensible con **ChaCha20-Poly1305** bajo una clave de datos
  (DEK) generada aleatoriamente.
- La DEK se envuelve dos veces: con la **contraseña maestra** (uso diario) y
  con la **frase de recuperación BIP39** (respaldo).
- La interfaz es de escritorio: ventana única, idioma español. Temas
  **Cyberpunk** (default) y **Tokyo Night**, y fuente monoespaciada a elección
  (JetBrains Mono, Fira Code, Cascadia Code, Maple Mono, Source Code Pro, IBM
  Plex Mono; empaquetadas, sin red) en *Configuración → Apariencia*. La
  preferencia se guarda localmente en la app (no es un dato sensible).
- En las notas, cada línea ejecutable tiene su botón de copiar. Para copiar
  varios comandos de una vez, encerralos entre una línea `<!` y otra `!>`: se
  muestran como un bloque seleccionable con un solo botón que copia todas sus líneas.

  ```text
  <!
  docker compose build web
  docker rm -f {container_name}
  !>
  ```

### Comentarios y contraseñas en notas

```text
<# user: #> rvillegas
<# pass: #> <$ hola123 $>
```

El primer botón copia `rvillegas` sin la etiqueta. El segundo copia `hola123`,
aunque se muestre como `pass: **********`. El ojo permite mostrar u ocultar
las contraseñas de esa línea. Los espacios junto a los delimitadores se ignoran;
las líneas sin marcadores conservan sus espacios originales al copiar.
Los mismos marcadores funcionan dentro de los bloques `<!` / `!>`.
Los comentarios completos `#` y `//` siguen sin botón de copia por línea.
Los delimitadores inline deben cerrarse en la misma línea; los incompletos se
muestran literalmente. La edición conserva todo el texto original.
Ocultar es una protección visual, no un cifrado adicional: al editar o copiar,
el valor real está disponible.

## Stack

| Capa | Tecnología |
|------|------------|
| Shell de escritorio | Tauri v2 (Rust) |
| Lógica criptográfica | Rust: Argon2id, ChaCha20-Poly1305, BIP39 |
| Interfaz | React + Vite + TypeScript |
| Estilos | Tailwind CSS (temas por variables CSS) + fuentes @fontsource |
| Persistencia | SQLite (campos sensibles cifrados) |

Parámetros de Argon2id: `m = 64 MiB`, `t = 3`, `p = 4`, sal de 32 bytes.

## Requisitos previos

- Windows 10/11 (MVP centrado en Windows).
- Node.js 22+ y npm 10+.
- Rust toolchain stable (instalar desde <https://rustup.rs>).
- WebView2 Runtime (ya viene en Windows 11; en Windows 10 puede requerir
  instalación del redistribuible).

## Cómo desarrollar

```bash
npm install
npm run build:nm-host:release   # solo la primera vez en un clone nuevo
npm run tauri dev
```

El sidecar `src-tauri/binaries/vault-nm-host-x86_64-pc-windows-msvc.exe` no
se versiona (está en `src-tauri/.gitignore`), pero Tauri exige que exista para
compilar. `npm run build:nm-host:release` lo genera; `npm run tauri build` lo
regenera automáticamente.

Esto levanta Vite en modo desarrollo, compila el backend Rust y abre la ventana
de la aplicación. Los cambios en frontend se recargan en caliente; los cambios
en Rust requieren reiniciar el proceso.

## Cómo compilar

```bash
npm run tauri build
```

El comando genera:

- Binario portable en `src-tauri/target/release/`
- Instalador **MSI** en `src-tauri/target/release/bundle/msi/`
- Instalador **NSIS** en `src-tauri/target/release/bundle/nsis/`

MSI requiere permisos de administrador para instalación por máquina. NSIS permite
instalación por usuario sin elevación. Ambos se generan en la misma ejecución.

## Extensión del navegador

Vault usa una extensión de navegador para autocompletar logins. La instalación
se divide en dos partes:

1. **La app de Vault** se instala con el `.msi` o `.nsis`.
   - Ese instalador incluye el *Native Messaging Host* (`vault-nm-host.exe`).
   - También deja preparado el registro de Windows para que Chrome/Firefox
     puedan encontrar el host.

2. **La extensión del navegador** se instala aparte.
   - En desarrollo: cargarla como extensión descomprimida desde
     `chrome://extensions` apuntando a `C:\projectjs\vault\extension`.
   - En producción: publicar la extensión en la tienda del navegador
     (Chrome Web Store / Firefox Add-ons).

### Instalación rápida en desarrollo

**Paso 1**: compila el host nativo que usa la extensión.

En desarrollo, Chrome ejecuta el binario registrado en el manifiesto de Native
Messaging. Si cambia el protocolo extensión ↔ host nativo ↔ Vault, hay que
recompilar `vault-nm-host.exe`; si no, la extensión puede estar actualizada pero
el host seguir enviando mensajes viejos.

```powershell
cargo build --manifest-path src-tauri/Cargo.toml -p vault-nm-host
```

Si Windows no permite sobrescribir el `.exe`, probablemente el host está
corriendo. Ciérralo y recompila:

```powershell
Stop-Process -Name vault-nm-host -Force
cargo build --manifest-path src-tauri/Cargo.toml -p vault-nm-host
```

Para verificarlo:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml -p vault-nm-host
```

**Paso 2**: instala Vault con el `.msi` o ejecuta la app en modo desarrollo.

```powershell
npm run tauri dev
```

**Paso 3**: carga la extensión descomprimida.

```text
chrome://extensions
```

- Activa **Modo desarrollador**.
- Pulsa **Cargar descomprimida**.
- Selecciona `C:\projectjs\vault\extension`.
- Después de recompilar o modificar la extensión, pulsa **Recargar** en la tarjeta
  de la extensión.

**Paso 4**: registra el host nativo.

Desde la raíz del repo:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\register-nm-host.ps1 -ExtensionId "cajbgaibhnmfmifefnjnomogogkodmok" -Browser chrome -NmHostPath "C:\projectjs\vault\src-tauri\target\debug\vault-nm-host.exe"
```

Para confirmar qué binario está usando Chrome, revisa el manifiesto:

```text
C:\Users\Rodrigo\AppData\Roaming\com.vault.app\com.vault.app.json
```

El campo `path` debe apuntar al `vault-nm-host.exe` que acabas de compilar.

**Paso 5**: abre Vault y desbloquéalo.

### Build de release

Para generar instaladores:

```powershell
npm run tauri build
```

El build de release prepara automáticamente el sidecar del Native Messaging Host:

- Compila `vault-nm-host.exe` en modo release.
- Copia el binario actual a
  `src-tauri/binaries/vault-nm-host-x86_64-pc-windows-msvc.exe`, que es la ruta
  que Tauri empaqueta desde `bundle.externalBin`.
- Mantiene intacto el build del frontend antes de empaquetar.

La instalación ya instalada solo recibe el host nativo actualizado después de
instalar el nuevo MSI o NSIS generado. Si solo recompilas el repo pero no
instalas el nuevo paquete, Chrome/Firefox puede seguir ejecutando el host viejo.

Para pruebas manuales fuera del instalador, puedes registrar explícitamente el
host nativo de release:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\register-nm-host.ps1 -ExtensionId "cajbgaibhnmfmifefnjnomogogkodmok" -Browser chrome -NmHostPath "C:\projectjs\vault\src-tauri\target\release\vault-nm-host.exe"
```

### Fallback desde Settings

Si el registro automático falla, Vault incluye la opción:

**Settings → Registrar extensión en el navegador**

Esa acción escribe el manifiesto del host nativo y las llaves de registro del
usuario actual.

## Modelo de amenazas (resumen)

Consulta el modelo completo en [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md).

Vault protege tus datos cuando:

- Un atacante obtiene los archivos `active.db` o `.vault` estando la sesión
  cerrada: solo ve metadatos y cifrados.
- Un programa lee el portapapeles después del tiempo de auto-limpieza.
- Un atacante intenta reutilizar una sesión ya bloqueada.

**No** protege contra:

- Malware con acceso de administrador en la máquina mientras Vault está
  desbloqueado.
- Keyloggers o capturas de pantalla.
- Acceso físico al equipo mientras la sesión está abierta.
- Archivo de paginación de Windows (mitigación de "best effort").

## Recuperación y responsabilidad del usuario

Durante la configuración inicial Vault genera una **frase de recuperación
BIP39 de 24 palabras**.

- **Guárdala en papel, fuera de línea y en un lugar seguro.**
- **No la almacenes en el mismo dispositivo ni en la nube.**
- Si olvidas la contraseña maestra, la frase de recuperación es la única forma
  de volver a acceder a tus datos.
- **Si pierdes la frase de recuperación Y olvidas la contraseña maestra, los
  datos son irrecuperables.** Vault no tiene "restablecer contraseña" ni
  soporte técnico con acceso a tus secretos.

## Transferir Vault entre PCs

Vault no sincroniza. Para mover tus datos a otro equipo:

1. Desbloquea Vault en el PC origen.
2. Ve a **Exportar** y guarda el archivo `.vault`.
3. Transfiere el archivo por un canal seguro que prefieras (USB cifrado,
   compartido local, etc.).
4. En el PC destino, instala Vault e importa el archivo `.vault` con la
   contraseña maestra original.
5. En el destino puedes cambiar la contraseña maestra si lo deseas; la frase de
   recuperación permanece vinculada a la misma DEK.

**Nota:** importar en un equipo que ya tiene un vault activo convierte el vault
existente en respaldo y deja activo el importado. Solo se conserva un respaldo.

## Licencia

Proyecto personal — todo el código se entrega "tal cual" sin garantías. Puedes
usarlo y modificarlo bajo los términos de la licencia MIT si se incluye una
copia en el repositorio.
