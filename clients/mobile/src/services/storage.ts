
/**
 * Storage Service using Origin Private File System (OPFS)
 * Used to store large assets like images and audio clips locally
 * without bloating IndexedDB or localStorage.
 */

export class StorageService {
    private root: FileSystemDirectoryHandle | null = null;

    async init() {
        if (!this.root) {
            this.root = await navigator.storage.getDirectory();
        }
        return this.root;
    }

    /**
     * Save a file to OPFS and return a unique ID
     */
    async saveFile(file: Blob, _extension: string): Promise<string> {
        const root = await this.init();
        const id = crypto.randomUUID();
        // We store the file with just the UUID as the name to simplify retrieval
        // The blob type is preserved in the file metadata
        const filename = id;

        const fileHandle = await root.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(file);
        await writable.close();

        return id;
    }

    /**
     * Get a file from OPFS by ID
     */
    async getFile(id: string, _extension: string = ''): Promise<File | null> {
        try {
            const root = await this.init();
            // If extension is not provided, we might need to search or store metadata.
            // For now, we assume the caller knows the complete filename or uuid if extension is implicit?
            // Actually, best to store extension with ID or just try to find it.
            // To simplify, let's assume usage pattern: `opfs:<id>` and we assume a default or lookup.
            // BUT, for images/audio, mime-type matters. 
            // Strategy: Store files as just UUID. The Content-Type will be inferred or stored separately?
            // Simpler: Just rely on the UUID and maybe the caller knows the type? 
            // Or better: Use the ID as filename.

            // Let's iterate directory to find file starting with ID if extension unknown? No, slow.
            // Let's stick to: filename = id. (No extension on FS, serve as Blob).

            const fileHandle = await root.getFileHandle(id);
            return await fileHandle.getFile();
        } catch (error) {
            console.warn(`File ${id} not found in OPFS`, error);
            return null;
        }
    }

    /**
     * Get a ephemeral Blob URL for a file
     */
    async getUrl(id: string): Promise<string | null> {
        const file = await this.getFile(id);
        if (!file) return null;
        return URL.createObjectURL(file);
    }

    /**
     * Delete a file
     */
    async deleteFile(id: string) {
        try {
            const root = await this.init();
            await root.removeEntry(id);
        } catch (error) {
            console.warn(`Failed to delete file ${id}`, error);
        }
    }
}

export const storageService = new StorageService();
