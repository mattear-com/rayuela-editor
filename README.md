# Rayuela Editor

Editor de escritura libre y local para novelas, guiones y textos largos. Tus proyectos viven en tu equipo: no hay cuentas, ni servidores, ni telemetría.

[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-blue.svg)](LICENSE)

<p align="center"><img src="logo.png" alt="Rayuela Editor" width="160"></p>

## Qué es

Rayuela organiza un manuscrito como lo hace un escritor: un árbol de capítulos y escenas, fichas con sinopsis, notas de investigación, y una salida limpia a los formatos en los que se publica. Está pensado para convivir con las herramientas que ya usás, en especial Scrivener.

- **Local primero.** Todo se guarda en tu equipo. Funciona sin conexión.
- **Formatos abiertos.** Un proyecto es un archivo `.ray` que podés copiar, versionar o respaldar como cualquier otro.
- **Sin ataduras.** Entrás y salís con Scrivener, Word, Final Draft, EPUB y PDF.

## Funciones

**Escritura**
- Editor de texto enriquecido: títulos, listas, tablas, imágenes, citas, notas al pie y comentarios.
- Modo concentración, vista continua de varios documentos y metas diarias de palabras.
- Corrector ortográfico sin conexión en español, inglés, portugués e italiano.
- Buscar y reemplazar en todo el proyecto, con expresiones regulares.
- Versiones de cada documento, con comparación y restauración.

**Organización**
- Árbol de documentos con arrastrar y soltar, etiquetas, estados y palabras clave.
- Tablero de corcho y vista de tarjetas con sinopsis.
- Fichas de personajes, lugares y objetos enlazadas al texto.
- Colecciones y metadatos personalizados.

**Guion**
- Modo guion con los elementos estándar (escena, acción, personaje, diálogo, acotación, transición).
- Importa y exporta Final Draft (`.fdx`).

**Publicación**
- EPUB 3 con previsualización tipo lector y comprobación previa.
- PDF, Word (`.docx`), Markdown y texto plano.

**Asistente opcional**
- Si tenés [Ollama](https://ollama.com) instalado, Rayuela puede usar un modelo que corre en tu equipo para resumir, sugerir o extraer personajes. El asistente está apagado por defecto y sólo habla con el servidor que vos configures.

## Scrivener

Rayuela abre y guarda proyectos de Scrivener 3 (`.scriv`) sin perder lo que no entiende. En la app de escritorio podés vincular un proyecto a su carpeta `.scriv` y alternar: un día en Scrivener, otro en Rayuela. Los cambios de cada lado se combinan documento por documento, y si ambos tocaron lo mismo, Rayuela pregunta qué versión conservar.

Más detalle en [docs/SCRIVENER.md](docs/SCRIVENER.md).

## Instalación

Los instaladores para macOS, Windows y Linux se publican en la página de *Releases* del repositorio.

Para compilar desde el código necesitás [Node.js](https://nodejs.org) 20 o superior y [Rust](https://rustup.rs):

```bash
make setup     # instala dependencias
make dev       # versión web en http://localhost:5174
make desktop   # app de escritorio en modo desarrollo
make app       # instalador para tu plataforma
```

## Estructura

| Carpeta | Contenido |
|---|---|
| `clients/mobile` | La aplicación (React, TypeScript, TipTap). Es la misma para web y escritorio. |
| `clients/desktop` | Envoltorio de escritorio con [Tauri](https://tauri.app). |
| `crates/rayuela-wasm` | Motor de PDF en Rust, compilado a WebAssembly. |
| `crates/rayuela-core` | Modelos de documento y proyecto en Rust. |
| `docs` | Documentación técnica. |

Ver [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Contribuir

Las contribuciones son bienvenidas: errores, traducciones, formatos de importación y exportación. Leé [CONTRIBUTING.md](CONTRIBUTING.md) antes de abrir un pull request. Quienes hicieron el proyecto figuran en [AUTHORS](AUTHORS).

```bash
make test      # tests del frontend y de los crates
```

## Hecho con ayuda de Claude Code

Buena parte del código, los tests y la documentación de Rayuela se escribieron con ayuda de [Claude Code](https://claude.com/claude-code), con revisión y decisiones de diseño a cargo de las personas que figuran en [AUTHORS](AUTHORS).

## Licencia

[MIT](LICENSE). Los diccionarios y las tipografías incluidos conservan sus propias licencias.

El nombre es un homenaje a *Rayuela*, de Julio Cortázar: un libro que se puede leer en más de un orden.
