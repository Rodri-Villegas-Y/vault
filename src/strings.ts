// Spanish-only UI strings for Vault. No i18n layer (per design.md: "Spanish-only
// copy in a `strings.ts` constant; no i18n"). Neutral professional Spanish —
// no regional slang. Every user-visible label, button, error, and warning in
// the session screens reads from this object so a future es-AR / es-MX pass
// has a single source of truth.
//
// Accented vowels are written as literal UTF-8 (á é í ó ú ñ) — the Tauri
// webview renders UTF-8 by default.

export const strings = {
  app: {
    title: "VAULT",
    tagline: "Cifrado local · Tus datos, tu control",
    loading: "Cargando…",
  },

  setup: {
    title: "Configurar bóveda",
    stepPassword: "Contraseña maestra",
    stepMnemonic: "Frase de recuperación",
    stepConfirm: "Verificar frase",
    passwordLabel: "Contraseña maestra",
    passwordPlaceholder: "Mínimo 12 caracteres",
    confirmLabel: "Confirmar contraseña",
    confirmPlaceholder: "Repite la contraseña maestra",
    next: "Continuar",
    back: "Volver",
    cancel: "Cancelar",
    strength: {
      weak: "Débil",
      fair: "Aceptable",
      strong: "Fuerte",
      veryStrong: "Muy fuerte",
      label: "Fortaleza",
    },
    errorTooShort: "La contraseña debe tener al menos 12 caracteres.",
    errorMismatch: "Las contraseñas no coinciden.",
    mnemonicTitle: "Guarda esta frase de recuperación",
    mnemonicWarning:
      "Si pierdes esta frase y olvidas tu contraseña, pierdes todos tus datos. No hay recuperación posible.",
    mnemonicHelp: "Anótala en un lugar seguro. No se mostrará de nuevo.",
    mnemonicCount: (n: number) => `${n} palabras`,
    ackCheckbox: "Entiendo que si pierdo la frase no podré recuperar mis datos.",
    ackButton: "He guardado la frase",
    confirmIntro:
      "Escribe las palabras en el orden correcto para verificar que las guardaste.",
    confirmError: "La verificación no coincide. Revísala e inténtalo de nuevo.",
    confirmRetry: "Mostrar frase de nuevo",
    finish: "Crear bóveda",
    success: "Bóveda creada.",
    errorSetup: "No se pudo crear la bóveda.",
  },

  unlock: {
    title: "Desbloquear bóveda",
    passwordLabel: "Contraseña maestra",
    passwordPlaceholder: "Tu contraseña maestra",
    submit: "Desbloquear",
    wrongPw: "Contraseña incorrecta.",
    rateLimited: (ms: number) =>
      `Demasiados intentos. Espera ${(ms / 1000).toFixed(1)} s antes de reintentar.`,
    recoverLink: "¿Olvidaste la contraseña? Recuperar con frase",
    recoverTitle: "Recuperar con frase de recuperación",
    recoverInput: "Frase de recuperación (24 palabras separadas por espacio)",
    recoverSubmit: "Recuperar",
    recoverError: "No se pudo recuperar con esa frase.",
    cancel: "Cancelar",
    genericError: "No se pudo desbloquear la bóveda.",
  },

  lock: {
    title: "Bóveda bloqueada",
    message: "La sesión se cerró por inactividad.",
    unlock: "Desbloquear",
  },

  list: {
    title: "Elementos",
    categoryLogin: "Login",
    categoryCard: "Tarjeta",
    categoryNote: "Nota",
    searchPlaceholder: "Buscar por título…",
    new: "Nuevo",
    lock: "Bloquear",
    export: "Exportar",
    import: "Importar",
    settings: "Configuración",
    empty: "No hay items. Creá uno nuevo.",
    loading: "Cargando…",
    error: "No se pudieron cargar los elementos.",
    viewList: "Lista",
    viewGrid: "Cuadrícula",
  },

  editor: {
    titleNew: "Nuevo elemento",
    titleEdit: "Editar elemento",
    categoryLabel: "Categoría",
    save: "Guardar",
    edit: "Editar",
    cancel: "Cancelar",
    delete: "Eliminar",
    saving: "Guardando…",
    errorSave: "No se pudo guardar el elemento.",
    errorLoad: "No se pudo cargar el elemento.",
    errorDelete: "No se pudo eliminar el elemento.",
    errorTitleRequired: "El título es obligatorio.",
    fields: {
      title: "Título",
      url: "URL",
      username: "Usuario",
      password: "Contraseña",
      notes: "Notas",
      cardholder: "Titular",
      number: "Número",
      expiry: "Vencimiento",
      cvv: "CVV",
      content: "Contenido",
    },
    generate: "Generar",
  },

  generator: {
    title: "Generador de contraseñas",
    length: "Longitud",
    lowercase: "Minúsculas",
    uppercase: "Mayúsculas",
    numbers: "Números",
    symbols: "Símbolos",
    generate: "Generar",
    use: "Usar",
    copy: "Copiar",
    error: "No se pudo generar la contraseña.",
  },

  confirm: {
    deleteTitle: "Eliminar elemento",
    deleteMessage: "¿Eliminar este item? Esta acción no se puede deshacer.",
    confirm: "Eliminar",
    cancel: "Cancelar",
  },

  copy: {
    copy: "Copiar",
    copied: "Copiado",
    error: "Error",
    aria: "Copiar al portapapeles",
  },

  export: {
    title: "Exportar bóveda",
    passwordLabel: "Contraseña maestra",
    passwordPlaceholder: "Tu contraseña maestra",
    selectPath: "Elegir destino",
    selectedPath: "Destino",
    export: "Exportar",
    cancel: "Cancelar",
    success: "Bóveda exportada.",
    error: "No se pudo exportar la bóveda.",
  },

  import: {
    title: "Importar bóveda",
    selectFile: "Elegir archivo .vault",
    selectedFile: "Archivo",
    passwordLabel: "Contraseña maestra",
    passwordPlaceholder: "Contraseña que cifró el archivo",
    warning: "Si ya tenés una bóveda, la actual pasará a backup.",
    import: "Importar",
    cancel: "Cancelar",
    error: "No se pudo importar la bóveda.",
  },

  settings: {
    title: "Configuración y backups",
    idleTimeoutLabel: "Bloqueo por inactividad",
    idleTimeoutValue: (sec: number) => `${sec} s`,
    clipboardClearLabel: "Limpiar portapapeles",
    clipboardClearValue: (sec: number) => `${sec} s`,
    disableLockLabel: "Deshabilitar bloqueo por inactividad",
    disableLockHint: "Esta opción se habilitará en la siguiente entrega.",
    noBackups: "No hay backups disponibles.",
    backupLabel: "Backup",
    switch: "Volver al backup",
    switchTitle: "Volver al backup",
    switchMessage: "¿Cambiar la bóveda activa por el backup? La actual pasará a backup.",
    back: "Volver",
    error: "No se pudo cambiar al backup.",
  },

  idle: {
    warning: "Inactividad detectada, se bloqueará pronto",
  },

  errors: {
    unknown: "Ocurrió un error inesperado.",
    tauriUnavailable:
      "El motor nativo no está disponible. Ejecuta la app desde Tauri.",
  },
} as const;

/** Convenience type for string keys — lets components accept `keyof typeof strings.x`. */
export type Strings = typeof strings;
