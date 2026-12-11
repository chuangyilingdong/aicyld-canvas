import { localForageStorageForScope } from "@/lib/localforage-storage";
import { getActiveUserScope } from "@/lib/user-scope";
import {
    createAssetFolder,
    deleteAssetFolder,
    listAssetFolders,
    moveAssetsToFolder,
    updateAssetFolder,
    type AssetFolder,
} from "@/services/api/workspace-data";
import { usesBrowserLocalResourceStore } from "@/services/workspace-resource-storage";
import { flushAssetStorePersistence, runAssetStoreProjection, useAssetStore } from "@/stores/use-asset-store";

export const WORKSPACE_ASSET_FOLDERS_KEY = "infinite-canvas:asset-folders";

/** Folder name/hierarchy is a SQLite AssetFolder. Browser-local has no Go library, so IDB remains the product path. */
export function usesWorkspaceAssetFolderApi() {
    return !usesBrowserLocalResourceStore();
}

function parseLocalFolders(raw: string | null): AssetFolder[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((folder): folder is AssetFolder => Boolean(folder && typeof folder === "object" && typeof (folder as AssetFolder).id === "string" && typeof (folder as AssetFolder).name === "string"));
    } catch {
        return [];
    }
}

async function readLocalFolders(userScope: string) {
    return parseLocalFolders(await localForageStorageForScope(userScope).getItem(WORKSPACE_ASSET_FOLDERS_KEY));
}

async function writeLocalFolders(userScope: string, folders: AssetFolder[]) {
    await localForageStorageForScope(userScope).setItem(WORKSPACE_ASSET_FOLDERS_KEY, JSON.stringify(folders));
    return folders;
}

function newLocalFolderId() {
    return `asset-folder-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export async function listWorkspaceAssetFolders() {
    const folders = !usesWorkspaceAssetFolderApi()
        ? await readLocalFolders(getActiveUserScope())
        : (await listAssetFolders()).folders;
    return folders;
}

export async function createWorkspaceAssetFolder(name: string, parentId = "") {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("请输入分类名称");
    const normalizedParentId = parentId.trim();
    if (!usesWorkspaceAssetFolderApi()) {
        const folders = await readLocalFolders(getActiveUserScope());
        if (normalizedParentId) {
            const parent = folders.find((folder) => folder.id === normalizedParentId);
            if (!parent) throw new Error("父级素材分类不存在");
            if (parent.parentId) throw new Error("素材分类最多支持两级目录");
        }
        if (folders.some((folder) => (folder.parentId || "") === normalizedParentId && folder.name.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
            throw new Error("同级目录下已存在同名文件夹");
        }
        const now = new Date().toISOString();
        const folder: AssetFolder = { id: newLocalFolderId(), ...(normalizedParentId ? { parentId: normalizedParentId } : {}), name: trimmed, position: folders.length, createdAt: now, updatedAt: now };
        await writeLocalFolders(getActiveUserScope(), [...folders, folder]);
        return folder;
    }
    return (await createAssetFolder(trimmed, normalizedParentId || undefined)).folder;
}

export async function renameWorkspaceAssetFolder(id: string, name: string, parentId?: string) {
    const folderId = id.trim();
    const trimmed = name.trim();
    if (!folderId) throw new Error("素材分类 ID 不能为空");
    if (!trimmed) throw new Error("请输入分类名称");
    if (!usesWorkspaceAssetFolderApi()) {
        const folders = await readLocalFolders(getActiveUserScope());
        const current = folders.find((folder) => folder.id === folderId);
        if (!current) throw new Error("素材分类不存在");
        const targetParentId = parentId === undefined ? current.parentId || "" : parentId.trim();
        if (targetParentId === folderId) throw new Error("素材分类不能移动到自身下");
        if (targetParentId) {
            if (folders.some((folder) => folder.parentId === folderId)) throw new Error("包含子分类的目录不能移入其他分类下");
            const parent = folders.find((folder) => folder.id === targetParentId);
            if (!parent) throw new Error("父级素材分类不存在");
            if (parent.parentId) throw new Error("素材分类最多支持两级目录");
        }
        if (folders.some((folder) => folder.id !== folderId && (folder.parentId || "") === targetParentId && folder.name.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
            throw new Error("同级目录下已存在同名文件夹");
        }
        const now = new Date().toISOString();
        const next = folders.map((folder) => (folder.id === folderId ? { ...folder, name: trimmed, parentId: targetParentId || undefined, updatedAt: now } : folder));
        await writeLocalFolders(getActiveUserScope(), next);
        return next.find((folder) => folder.id === folderId);
    }
    return (await updateAssetFolder(folderId, trimmed, parentId)).folder;
}

export async function deleteWorkspaceAssetFolder(id: string) {
    const folderId = id.trim();
    if (!folderId) throw new Error("素材分类 ID 不能为空");
    const removed = new Set([folderId]);
    if (!usesWorkspaceAssetFolderApi()) {
        const folders = await readLocalFolders(getActiveUserScope());
        for (const folder of folders) {
            if (folder.parentId === folderId) removed.add(folder.id);
        }
        await writeLocalFolders(getActiveUserScope(), folders.filter((folder) => !removed.has(folder.id)));
    } else {
        const folders = await listWorkspaceAssetFolders();
        for (const folder of folders) {
            if (folder.parentId === folderId) removed.add(folder.id);
        }
        await deleteAssetFolder(folderId);
    }
    runAssetStoreProjection(() => {
        const store = useAssetStore.getState();
        for (const asset of store.assets) {
            if (asset.folderId && removed.has(asset.folderId)) store.updateAsset(asset.id, { folderId: undefined });
        }
    });
}

export async function assignWorkspaceAssetsFolder(assetIds: string[], folderId = "") {
    const ids = assetIds.map((id) => id.trim()).filter(Boolean);
    if (!ids.length) return;
    const nextFolderId = folderId.trim();
    if (usesWorkspaceAssetFolderApi()) {
        await moveAssetsToFolder(ids, nextFolderId);
        runAssetStoreProjection(() => {
            const store = useAssetStore.getState();
            for (const id of ids) store.updateAsset(id, { folderId: nextFolderId || undefined });
        });
        return;
    }
    const store = useAssetStore.getState();
    for (const id of ids) store.updateAsset(id, { folderId: nextFolderId || undefined });
    await flushAssetStorePersistence();
}
