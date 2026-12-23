# Compatibilidad con Scrivener

Rayuela trabaja con proyectos de Scrivener 3 (`.scriv`, en carpeta o comprimidos en `.zip`).

## Principio

Un proyecto importado conserva una copia del paquete original. Al exportar, Rayuela **modifica ese paquete** en lugar de generarlo de cero: sólo reescribe los archivos de los documentos que cambiaron. Lo que Rayuela no interpreta (ajustes de compilación, estilos, preferencias de interfaz) vuelve intacto.

## Qué se conserva en ida y vuelta

- Estructura del binder, títulos y orden.
- Texto con formato: negrita, cursiva, subrayado, enlaces, listas, tablas, citas, alineación e imágenes.
- Sinopsis, notas del documento, etiqueta, estado, palabras clave y metadatos personalizados.
- "Incluir en compilación" y marcadores del proyecto.
- Comentarios y notas al pie, tanto las del inspector como las en línea.
- Instantáneas de Scrivener (se leen como versiones).

## Sincronizar con la carpeta (escritorio)

Al abrir un `.scriv` desde el disco, el proyecto queda vinculado a esa carpeta. "Sincronizar con Scrivener" deja ambos lados iguales:

1. Si la carpeta no cambió desde la última vez, se escriben los cambios hechos en Rayuela.
2. Si cambió, Rayuela la vuelve a leer y combina documento por documento: lo que cambió sólo en Scrivener entra a Rayuela; lo que cambió sólo en Rayuela se escribe en la carpeta.
3. Si el mismo campo del mismo documento cambió en los dos lados, no se toca nada hasta que elijas qué versión conservar.

Además, Rayuela sincroniza sola al entrar y salir de su ventana. Ante un conflicto sólo avisa.

Garantías:

- **Nunca escribe mientras Scrivener tiene el proyecto abierto** (detecta `Files/user.lock`).
- Antes de cada escritura deja una copia del estado anterior en `<proyecto>.scriv.rayuela-backup.zip`.
- El archivo `.scrivx` se escribe al final, de modo que Scrivener no vea un proyecto a medias.

## Límites conocidos

- Un documento editado en Rayuela se guarda con la tipografía de Rayuela, no con la que tenía en Scrivener.
- Las versiones creadas en Rayuela no se escriben como instantáneas de Scrivener.
- Scrivener 1 y 2 no están soportados.

## Tests

`clients/mobile/src/services/scrivenerRoundTrip.test.ts` y `clients/mobile/src/desktop/scrivenerFolder.test.ts` ejercitan la ida y vuelta contra proyectos reales. Como los proyectos de ejemplo no se distribuyen con el repositorio, esos tests se omiten si no encuentran los archivos; ver el encabezado de cada test para saber dónde colocarlos.
