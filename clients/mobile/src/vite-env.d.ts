/// <reference types="vite/client" />

interface Window {
    showSaveFilePicker?: (options?: any) => Promise<FileSystemFileHandle>;
}

declare module 'sql.js' {
    const initSqlJs: (config?: any) => Promise<any>;
    export default initSqlJs;
}

/** App version, injected from package.json by Vite */
declare const __APP_VERSION__: string
