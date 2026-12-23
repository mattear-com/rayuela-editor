declare module '@iarna/rtf-to-html' {
    interface RTFToHTMLOptions {
        paraBreaks?: string;
        paraTag?: string;
        template?: (doc: unknown, defaults: unknown, content: string) => string;
    }

    type Callback = (err: Error | null, html: string) => void;

    interface RTFToHTML {
        (opts: RTFToHTMLOptions, cb: Callback): NodeJS.WritableStream;
        (cb: Callback): NodeJS.WritableStream;
        fromStream(stream: NodeJS.ReadableStream, opts: RTFToHTMLOptions, cb: Callback): void;
        fromStream(stream: NodeJS.ReadableStream, cb: Callback): void;
        fromString(str: string, opts: RTFToHTMLOptions, cb: Callback): void;
        fromString(str: string, cb: Callback): void;
    }

    const rtfToHTML: RTFToHTML;
    export default rtfToHTML;
}

// FileSystem Access API extensions
interface FileSystemDirectoryHandle {
    values(): AsyncIterableIterator<FileSystemHandle>;
    keys(): AsyncIterableIterator<string>;
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
    [Symbol.asyncIterator](): AsyncIterableIterator<[string, FileSystemHandle]>;
}

interface ShowDirectoryPickerOptions {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: FileSystemHandle | 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
}

interface Window {
    showDirectoryPicker(options?: ShowDirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
}
