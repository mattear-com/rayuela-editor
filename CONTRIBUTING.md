# Cómo contribuir

Gracias por tu interés en Rayuela Editor.

## Antes de empezar

- Para un error, abrí un *issue* con los pasos para reproducirlo, la plataforma y, si podés, un proyecto de ejemplo que no contenga texto privado.
- Para una función nueva, abrí primero un *issue* para conversar el alcance.

## Entorno

Necesitás Node.js 20 o superior y Rust estable.

```bash
make setup
make dev
```

## Antes de enviar un pull request

```bash
make test
make build
```

- Los cambios en importación o exportación de formatos (Scrivener, Word, FDX, EPUB) van con un test de ida y vuelta.
- Los textos visibles van en los cuatro idiomas: `clients/mobile/src/i18n/locales`.
- Un pull request por tema, con una descripción de qué cambia y cómo lo probaste.

## Principios del proyecto

- **Local primero.** Nada de cuentas, servidores obligatorios ni telemetría.
- **No perder datos del escritor.** Ante la duda, conservar lo que no se entiende de un formato ajeno.
- **Formatos abiertos.** El usuario tiene que poder irse con su trabajo cuando quiera.

## Licencia

Al contribuir aceptás que tu aporte se publique bajo la licencia [MIT](LICENSE).
