# Cómo publicar una versión

1. En `CHANGELOG.md`, pasar lo de `[Unreleased]` a una sección nueva
   `## [X.Y.Z] - AAAA-MM-DD` y actualizar los enlaces del final.
2. Subir la versión en `package.json`, en `widget-electron/package.json` y en
   `packaging/package.json` (los dos últimos, con su `package-lock.json`).
   Si cambió la versión de Go, de electron-builder o de los plugins de NSIS,
   rehacer `THIRD_PARTY_NOTICES`. `npm test` falla si la versión de Go
   (`hook/go.mod`) o de electron-builder (`packaging/package.json`) no es la que
   nombra el aviso; los plugins de NSIS hay que revisarlos a mano.
3. `npm test`, commit (`Versión X.Y.Z`) y merge a `main`.
4. Etiquetar y subir la etiqueta:
   ```
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main vX.Y.Z
   ```
5. El workflow `Release` corre los tests, comprueba que la etiqueta coincide
   con `package.json` y crea el release de GitHub con las notas de esa sección
   del changelog. GitHub adjunta solo el código fuente (zip y tar.gz).
6. Con el release ya creado, el workflow arma los ejecutables en macOS y en
   Windows y los sube: `dmg` y `zip` para arm64 y x64, y `setup.exe` y
   `portable.exe` para x64 (ver [empaquetado.md](empaquetado.md)). Revisar que
   estén todos antes de anunciar la versión.

Para correr el CI en una rama que todavía no tiene PR, el workflow admite
disparo manual:

```
gh workflow run ci.yml --ref <rama>
gh run watch
```

Antes de etiquetar, revisar que no entre nada privado: `config.json` y `logs/`
están ignorados; los archivos locales del editor o de herramientas van en
`.git/info/exclude`, no en `.gitignore`.

## Probar los ejecutables sin publicar

El workflow manual `Package` (`.github/workflows/package.yml`) arma en una rama
lo mismo que `Release`: `dmg` y `zip` de macOS, y `setup.exe` y `portable.exe`
de Windows. No crea releases ni etiquetas y no publica nada: deja los archivos
como artefactos de la corrida (`claude-light-mac` y `claude-light-win`) durante
3 días.

```
gh workflow run package.yml --ref <rama>
gh run watch
gh run download <id de la corrida>
```

GitHub solo deja lanzarlo a mano cuando el archivo ya está en la rama por
defecto. Mientras el repo sea privado gasta minutos de Actions, y los de macOS
cuentan más.
