/// <reference types="vite/client" />

interface Window {
    showSaveFilePicker?: (options?: any) => Promise<FileSystemFileHandle>;
}

declare module 'sql.js' {
    const initSqlJs: (config?: any) => Promise<any>;
    export default initSqlJs;
}
