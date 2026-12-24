# Cómo publicar una versión

1. En `CHANGELOG.md`, pasar lo de `[Unreleased]` a una sección nueva
   `## [X.Y.Z] - AAAA-MM-DD` y actualizar los enlaces del final.
2. Subir la versión en `package.json`, en `widget-electron/package.json` y en
   `packaging/package.json` (los dos últimos, con su `package-lock.json`).
   Si cambió la versión de Go, de electron-builder o de los plugins de NSIS,
   rehacer `THIRD_PARTY_NOTICES` (nada lo controla).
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
