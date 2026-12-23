# Arquitectura

Rayuela Editor es una aplicación local. No tiene backend: toda la lógica corre en el equipo del usuario.

## Piezas

```
clients/mobile     aplicación (React + TypeScript + Vite)
clients/desktop    envoltorio de escritorio (Tauri)
crates/rayuela-wasm   motor de PDF (Rust → WebAssembly)
crates/rayuela-core   modelos de documento y proyecto (Rust)
```

`clients/mobile` es la única interfaz. Se sirve como aplicación web y es también el frontend que Tauri empaqueta para escritorio; el código detecta en qué entorno corre (`src/utils/platform.ts`) y sólo usa las API nativas cuando existen.

## Dentro de la aplicación

| Carpeta (`clients/mobile/src`) | Responsabilidad |
|---|---|
| `stores` | Estado con Zustand: proyectos y documentos, comentarios, fichas, versiones, metas. Se persiste en IndexedDB. |
| `components` | Interfaz: árbol de documentos, editor, paneles, vistas y diálogos. |
| `extensions` | Extensiones de TipTap/ProseMirror (guion, corrector, notas, etc.). |
| `services` | Importadores y exportadores, compilación, corrector, asistente local. Sin dependencias de la interfaz. |
| `desktop` | Lo que sólo existe en escritorio: lectura y escritura de carpetas en disco. |
| `workers` | Tareas pesadas fuera del hilo principal (búsqueda global, corrector). |
| `i18n` | Textos en español, inglés, portugués e italiano. |

## Datos

- **En uso:** el estado vive en memoria y se guarda en IndexedDB a medida que se escribe.
- **Archivo `.ray`:** un proyecto completo en un solo archivo (una base SQLite), para guardar, copiar o respaldar.
- **Formatos externos:** cada formato tiene su servicio y sus tests de ida y vuelta en `services`.

## Formatos

| Formato | Importa | Exporta | Código |
|---|---|---|---|
| Scrivener 3 (`.scriv`) | sí | sí | `scrivenerImporter`, `scrivenerExporter`, `scrivenerMerge`, `rtfParser`, `htmlToRtf` |
| Word (`.docx`) | sí | sí | `docxImporter`, `docxBuilder`, `wordCompiler` |
| Final Draft (`.fdx`) | sí | sí | `fdxService`, `screenplayProject` |
| EPUB 3 | — | sí | `epubCompiler`, `epubPreflight` |
| PDF | — | sí | `typstPdf`, `wasmPdf` |

## Escritorio

Tauri aporta ventana nativa, diálogos de archivo y acceso al sistema de archivos dentro de las carpetas del usuario (ver `clients/desktop/src-tauri/capabilities`). No hay servicios en segundo plano ni conexiones salientes propias de la aplicación.

## Asistente local

Opcional. `services/ollama.ts` habla con un servidor Ollama que el usuario ejecuta en su propio equipo. Sin Ollama, el resto de la aplicación funciona igual.
