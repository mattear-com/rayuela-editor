# Seguridad

## Cómo reportar una vulnerabilidad

No abras un issue público. Usá el reporte privado de GitHub: pestaña **Security** del repositorio → **Report a vulnerability**.

Incluí, si podés:

- versión de Rayuela y sistema operativo;
- pasos para reproducir, o un archivo de ejemplo que dispare el problema;
- qué impacto le ves (lectura o escritura de archivos, ejecución de código, pérdida de datos).

Este es un proyecto mantenido por voluntarios: respondemos tan pronto como podemos, sin plazos garantizados. Te pedimos no publicar los detalles hasta que haya una versión corregida.

## Qué nos interesa especialmente

Rayuela abre archivos que pueden venir de terceros (`.scriv`, `.docx`, `.fdx`, `.ray`, EPUB, HTML pegado) y, en la app de escritorio, tiene acceso de lectura y escritura a la carpeta personal. Por eso son prioritarios:

- contenido de un archivo o del portapapeles que logre ejecutar scripts dentro de la app;
- lectura o escritura de archivos fuera de la carpeta que el usuario eligió;
- pérdida o corrupción de un proyecto al importar, exportar o sincronizar con Scrivener.

## Versiones con soporte

Sólo la última versión publicada recibe correcciones de seguridad.
