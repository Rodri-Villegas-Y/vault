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

  titleBar: {
    minimize: "Minimizar",
    maximize: "Maximizar",
    close: "Cerrar",
  },

  find: {
    label: "Buscar en la página",
    placeholder: "Buscar…",
    previous: "Anterior",
    next: "Siguiente",
    close: "Cerrar búsqueda",
  },

  setup: {
    title: "Configurar bóveda",
    stepPassword: "Contraseña maestra",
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
    finish: "Crear bóveda",
    success: "Bóveda creada.",
    errorSetup: "No se pudo crear la bóveda.",
  },

  unlock: {
    title: "Desbloquear bóveda",
    passwordLabel: "Contraseña maestra",
    passwordPlaceholder: "Tu contraseña maestra",
    quickPinLabel: "PIN rápido",
    quickPinPlaceholder: "4 a 6 dígitos",
    submit: "Desbloquear",
    quickSubmit: "Desbloquear con PIN",
    wrongPw: "Contraseña incorrecta.",
    wrongPin: "PIN incorrecto.",
    rateLimited: (ms: number) =>
      `Demasiados intentos. Espera ${(ms / 1000).toFixed(1)} s antes de reintentar.`,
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
    iconAriaLabels: {
      viewList: "Vista de lista",
      viewGrid: "Vista de cuadrícula",
      newItem: "Nuevo elemento",
    },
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
    errorPrimaryUsernameRequired: "El usuario principal es obligatorio.",
    errorPrimaryPasswordRequired: "La contraseña principal es obligatoria.",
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
    accounts: {
      title: "Cuentas adicionales",
      primaryTitle: "Cuenta principal",
      secondaryTitle: (index: number) => `Cuenta adicional ${index}`,
      hint: "Las notas, URL y reglas de autocompletado se comparten para todas las cuentas.",
      add: "Agregar cuenta",
      remove: "Quitar cuenta",
      noSecondary: "Sin cuentas adicionales.",
      usernameRequired: "El usuario de la cuenta adicional es obligatorio.",
      passwordRequired: "La contraseña de la cuenta adicional es obligatoria.",
      reveal: "Mostrar contraseña de cuenta adicional",
      hide: "Ocultar contraseña de cuenta adicional",
      copyPassword: "Copiar contraseña de cuenta adicional",
      copyUsername: "Copiar usuario de cuenta adicional",
    },
    generate: "Generar",
    back: "Volver",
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
    password: "contraseña",
    url: "url",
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
    appearanceTitle: "Apariencia",
    themeLabel: "Tema",
    fontLabel: "Fuente",
    quickPinTitle: "PIN rápido",
    quickPinMasterLabel: "Contraseña maestra",
    quickPinMasterPlaceholder: "Contraseña maestra",
    quickPinNewLabel: "Nuevo PIN",
    quickPinPlaceholder: "4 a 6 dígitos",
    quickPinConfirmLabel: "Confirmar PIN",
    quickPinConfirmPlaceholder: "Repetir PIN",
    quickPinSet: "Establecer PIN",
    quickPinClear: "Limpiar PIN",
    quickPinMismatch: "Los PINs no coinciden.",
    quickPinError: "No se pudo configurar el PIN rápido.",
    quickPinSetOk: "PIN rápido establecido.",
    quickPinClearOk: "PIN rápido eliminado.",
    quickPinConfigured: "PIN rápido configurado.",
    noteShortcutsTitle: "Atajos para notas fijadas",
    noteShortcutsHint:
      "Marcá una nota como favorita para fijarla y asignarle un atajo global.",
    noPinnedNotes: "No hay notas fijadas.",
    noShortcut: "Sin atajo configurado",
    clearShortcut: "Quitar atajo",
    shortcutError: "No se pudo guardar el atajo.",
    switch: "Volver al backup",
    switchTitle: "Volver al backup",
    switchMessage: "¿Cambiar la bóveda activa por el backup? La actual pasará a backup.",
    back: "Volver",
    error: "No se pudo cambiar al backup.",
    extensionTitle: "Extensión de navegador",
    extensionDescription:
      "Registra el host nativo para que la extensión de Chrome pueda comunicarse con Vault. Hacé esto después de instalar la extensión y pegá primero el ID real de Chrome.",
    extensionIdLabel: "ID de extensión de Chrome",
    extensionIdPlaceholder: "Ej: cajbgaibhnmfmifefnjnomogogkodmok",
    extensionIdHint:
      "Pegá el ID real de la extensión cargada en Chrome antes de registrarla.",
    extensionIdRequired: "Ingresá el ID de extensión de Chrome antes de registrar.",
    extensionIdInvalid:
      "El ID de extensión no es válido. Debe tener 32 letras entre a y p.",
    registerButton: "Registrar extensión en el navegador",
    registerSuccess: "Extensión registrada correctamente.",
    registerError: "No se pudo registrar la extensión.",
    registerLoading: "Registrando…",
    authorizedSitesTitle: "Sitios autorizados",
    authorizedSitesHint:
      "Estos sitios pueden solicitar credenciales desde la extensión hasta que los revoques.",
    noAuthorizedSites: "No hay sitios autorizados.",
    revokeAuthorizedSite: "Revocar sitio",
    revokeAuthorizedSiteError: "No se pudo revocar el sitio",
  },

  idle: {
    warning: "Inactividad detectada, se bloqueará pronto",
  },

  errors: {
    unknown: "Ocurrió un error inesperado.",
    tauriUnavailable:
      "El motor nativo no está disponible. Ejecuta la app desde Tauri.",
  },

  matchRules: {
    title: "Reglas de autocompletado",
    description:
      "Configurá cómo la extensión encuentra los campos en cada sitio. Si no ponés reglas, se usa autodetección.",
    fieldUsername: "Usuario",
    fieldPassword: "Contraseña",
    empty: "Sin reglas — se usará autodetección.",
    addSelector: "Agregar selector",
    removeSelector: "Quitar",
    moveUp: "Subir",
    moveDown: "Bajar",
    kindLabel: "Tipo",
    valueLabel: "Valor",
    add: "Agregar",
    cancelAdd: "Cancelar",
    kindName: "name (nombre del input)",
    kindId: "id",
    kindClass: "class (clase CSS)",
    kindAutocomplete: "autocomplete",
    kindPlaceholder: "placeholder (contiene)",
    kindType: "type",
    validation: {
      kindRequired: "Seleccioná un tipo de selector.",
      valueRequired: "El valor del selector no puede estar vacío.",
      invalidKind: "Tipo de selector no válido.",
      unknownField: "Campo no reconocido.",
    },
  },

  extAuth: {
    title: "Autorizar acceso",
    message: (title: string, hostname: string) =>
      `La extensión quiere acceder a '${title}' en ${hostname}`,
    pinLabel: "PIN rápido",
    pinPlaceholder: "4 a 6 dígitos",
    masterPasswordLabel: "Contraseña maestra",
    masterPasswordPlaceholder: "Tu contraseña maestra",
    authorize: "Autorizar",
    cancel: "Cancelar",
    errorWrongPin: "PIN incorrecto.",
    errorWrongMaster: "Contraseña maestra incorrecta.",
    errorGeneric: "No se pudo autorizar el acceso.",
  },
} as const;

/** Convenience type for string keys — lets components accept `keyof typeof strings.x`. */
export type Strings = typeof strings;
