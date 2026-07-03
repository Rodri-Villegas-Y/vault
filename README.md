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
- La interfaz es de escritorio: ventana única, tema cyberpunk, idioma español.

## Stack

| Capa | Tecnología |
|------|------------|
| Shell de escritorio | Tauri v2 (Rust) |
| Lógica criptográfica | Rust: Argon2id, ChaCha20-Poly1305, BIP39 |
| Interfaz | React + Vite + TypeScript |
| Estilos | Tailwind CSS (tema cyberpunk) |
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
npm run tauri dev
```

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
