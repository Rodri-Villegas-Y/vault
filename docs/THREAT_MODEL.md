# Threat Model: Vault MVP

Este documento resume qué protege Vault, qué no protege y dónde están los
límites de confianza. Está dirigido a usuarios y revisores técnicos.

## Alcance del MVP

Vault es una aplicación de escritorio local-first para una sola máquina
Windows. Cifra los campos sensibles en SQLite y gestiona la clave de datos
(DEK) en memoria de proceso del backend Rust mientras la sesión está
-desbloqueada.

## Supuestos de confianza

El usuario confía en:

1. **La contraseña maestra**: secreto de conocimiento para el desbloqueo
   diario. Nunca se almacena.
2. **La frase de recuperación BIP39**: secreto de conocimiento para recuperar
   el acceso si se olvida la contraseña maestra. Se muestra una sola vez y no
   persiste.
3. **La memoria del proceso mientras la sesión está desbloqueada**: la DEK
   reside en el heap de Rust durante la sesión activa.

## Qué protege Vault

| Amenaza | Protección |
|---------|------------|
| Atacante offline con acceso a `active.db` o archivos `.vault` | Solo obtiene metadatos y campos cifrados. Sin la contraseña maestra o la frase de recuperación no puede derivar la DEK. |
| Lector de portapapeles pasivo después de copiar un secreto | El portapapeles se limpia automáticamente tras el tiempo configurado (10–30 s) y solo si el contenido actual coincide con lo que Vault copió. |
| Reutilización de sesión tras bloqueo | Al bloquearse, la DEK se descarta con `zeroize`; el portapapeles se limpia de forma guardada. |
| Fuga por webview | La DEK nunca cruza el IPC hacia el frontend; solo datos ya descifrados de un campo a la vez. |

## Qué NO protege Vault

| Amenaza | Razón |
|---------|-------|
| Malware con privilegios de administrador en la máquina en ejecución | Puede inspeccionar la memoria del proceso mientras la sesión está desbloqueada y extraer la DEK. |
| Keylogger o captura de pantalla | El sistema operativo entrega la entrada al atacante antes de que Vault la procese. |
| Acceso físico al equipo desbloqueado | Un atacante con el dispositivo y la sesión abierta puede usar Vault directamente. |
| Archivo de paginación de Windows (swap) | `Zeroizing` borra el buffer al liberarlo, pero Windows puede haber paginado la memoria. No se garantiza bloqueo físico de páginas (best effort). |
| Ataques de fuerza bruta offline con recursos masivos | Argon2id ralentiza la derivación, pero una contraseña maestra débil sigue siendo vulnerable. |

## Límites de confianza

```text
Usuario ──► Contraseña maestra / Frase BIP39
              │
              ▼
        Backend Rust (Tauri)
              │
    ┌─────────┴─────────┐
    ▼                   ▼
Argon2id → DEK    SQLite cifrado
    │
    ▼
Memoria de sesión (borrada al bloquear)
```

- **Dentro del límite**: backend Rust, la DEK en memoria, el portapapeles
  durante el tiempo de auto-limpieza.
- **Fuera del límite**: el sistema operativo, otros procesos con privilegios
  elevados, dispositivos físicos comprometidos, la red.

## Recomendaciones al usuario

- Usa una contraseña maestra fuerte y única (mínimo 12 caracteres, preferible
  más).
- Guarda la frase de recuperación en papel, fuera de línea y en un lugar
  separado del dispositivo.
- Bloquea Vault manualmente cuando te alejes del equipo.
- Considera deshabilitar el archivo de paginación o usar cifrado de disco
  completo (BitLocker) para mitigar riesgos de swap.

## Cambios futuros fuera del MVP

- Integración con Windows Hello o algún tipo de MFA.
- Bloqueo de páginas de memoria con `VirtualLock` en Windows.
- Auditoría de acceso y registros de intentos fallidos.
