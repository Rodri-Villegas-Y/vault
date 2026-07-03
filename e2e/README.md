# E2E / Manual QA

La suite completa de E2E con `tauri-driver` + WebDriver requiere instalación
adicional que no está incluida en el MVP para no bloquear la compilación.

## Prueba automática ligera

`e2e/smoke.spec.ts` verifica que el bundle de release exista y, si el entorno
lo permite, intenta lanzar el ejecutable unos segundos para comprobar que no
crashdea inmediatamente.

Ejecutar solo los E2E:

```bash
npm run test:e2e
```

## WebDriver E2E completo (opcional)

Para una suite real con Playwright/WebDriverIO:

1. Instala `tauri-driver`:

   ```bash
   cargo install tauri-driver
   ```

2. Instala un cliente WebDriver, por ejemplo `@playwright/test`:

   ```bash
   npm install -D @playwright/test
   ```

3. Lanza `tauri-driver` en un terminal:

   ```bash
   tauri-driver --port 4444
   ```

4. Ejecuta la suite WebDriver apuntando al puerto 4444.

## Checklist de QA manual

Realizar antes de considerar listo un release:

1. **Setup**
   - Borrar `active.db`, `backup.db` y `registry.json`.
   - Abrir Vault; debe mostrar la pantalla de configuración.
   - Ingresar contraseña maestra corta (< 12) → rechazo.
   - Ingresar contraseña válida y confirmación distinta → rechazo.
   - Ingresar contraseña válida + confirmación igual → avanza.
   - Anotar la frase BIP39, confirmarla y finalizar el setup.

2. **Unlock / Lock**
   - Cerrar y reabrir la app.
   - Ingresar contraseña incorrecta → retardo y rechazo.
   - Ingresar contraseña correcta → desbloqueo.
   - Pulsar bloqueo manual → vuelve a Unlock.

3. **CRUD de items**
   - Crear un Login (título, URL, usuario, contraseña, notas).
   - Crear una Card (título, titular, número, expiración, CVV, notas).
   - Crear una Note (título, contenido).
   - Verificar que aparecen en la lista filtrada por categoría.
   - Buscar por título en cada categoría.
   - Editar un item y guardar.
   - Eliminar un item con confirmación.

4. **Portapapeles**
   - Copiar usuario, contraseña, número de tarjeta, CVV y contenido de nota.
   - Verificar que el indicador muestra "Copiado" y luego se limpia.
   - Verificar que al bloquear la sesión el portapapeles se limpia.

5. **Export / Import**
   - Exportar a un archivo `.vault` con la contraseña maestra.
   - Verificar que el archivo se crea.
   - Importar el archivo en el mismo equipo.
   - Verificar que el vault anterior se convierte en backup.

6. **Backup switch**
   - Ir a Configuración → Respaldo.
   - Verificar que lista el backup.
   - Cambiar al backup → app bloqueada.
   - Desbloquear y verificar que los datos anteriores están activos.

7. **Empaquetado**
   - Ejecutar `npm run tauri build`.
   - Verificar que existen `.msi` y `.exe` (NSIS) en `src-tauri/target/release/bundle/`.
   - Instalar con NSIS en una cuenta sin admin y verificar que arranca.
