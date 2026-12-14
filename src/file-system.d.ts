// The parts of the File System Access API that TypeScript's DOM types leave out, as only some
// browsers have them. See folder.ts.

interface FileSystemHandle {
  queryPermission(access: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission(access: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

interface Window {
  showDirectoryPicker(options: { id?: string; mode?: "read" | "readwrite" }): Promise<FileSystemDirectoryHandle>;
}
