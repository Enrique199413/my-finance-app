import {
    collection,
    doc,
    setDoc,
    query,
    orderBy,
    onSnapshot,
    serverTimestamp,
    deleteDoc,
    updateDoc,
    getDocs,
    writeBatch,
    type DocumentData,
    type DocumentReference,
} from 'firebase/firestore';
import { db } from './firebase';
import type { ShoppingList, ShoppingListItem } from '../types';
import {
    getMemoryVaultKey,
    encryptText,
    encryptAmount,
    decryptText,
    decryptAmount,
} from './crypto.service';

/**
 * Cifrado de la bóveda aplicado al supermercado.
 *
 * Campos cifrados (AES-256-GCM con la llave maestra familiar, mismo formato
 * que transacciones): nombre de lista, presupuesto, tienda, y en items
 * nombre, importe, cantidad, precio unitario y unidad.
 * En claro quedan solo metadatos de consulta: status, isChecked y fechas.
 *
 * Los datos legacy en claro se leen tal cual y se migran a cifrado de forma
 * idempotente en cuanto hay llave en memoria (ver migrate*Doc).
 */

const ENCRYPTED_RE = /^[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/;

function isEncryptedValue(value: unknown): value is string {
    if (typeof value !== 'string' || !ENCRYPTED_RE.test(value)) return false;
    // El IV de 12 bytes en base64 son siempre 16 caracteres.
    return value.split(':')[0].length === 16;
}

async function encText(value: string): Promise<string> {
    const key = getMemoryVaultKey();
    return key ? encryptText(value, key) : value;
}

async function encAmount(value: number): Promise<string | number> {
    const key = getMemoryVaultKey();
    return key ? encryptAmount(value, key) : value;
}

async function decText(value: unknown): Promise<string> {
    const key = getMemoryVaultKey();
    if (isEncryptedValue(value) && key) return decryptText(value, key);
    return typeof value === 'string' ? value : '';
}

async function decAmount(value: unknown): Promise<number> {
    const key = getMemoryVaultKey();
    if (isEncryptedValue(value) && key) return decryptAmount(value, key);
    if (typeof value === 'number') return value;
    const num = parseFloat(value as string);
    return isNaN(num) ? 0 : num;
}

async function decryptList(id: string, data: DocumentData): Promise<ShoppingList> {
    return {
        id,
        familyId: data.familyId,
        name: await decText(data.name),
        status: data.status,
        budget: data.budget == null ? undefined : await decAmount(data.budget),
        storeName: data.storeName == null ? undefined : await decText(data.storeName),
        transactionId: data.transactionId ?? undefined,
        createdAt: data.createdAt?.toDate() || new Date(),
        completedAt: data.completedAt?.toDate(),
    };
}

async function decryptItem(id: string, listId: string, data: DocumentData): Promise<ShoppingListItem> {
    return {
        id,
        listId,
        name: await decText(data.name),
        amount: await decAmount(data.amount),
        quantity: data.quantity == null ? undefined : await decAmount(data.quantity),
        unitPrice: data.unitPrice == null ? undefined : await decAmount(data.unitPrice),
        unit: data.unit == null ? undefined : await decText(data.unit),
        isChecked: !!data.isChecked,
        createdAt: data.createdAt?.toDate() || new Date(),
    };
}

/**
 * Migración idempotente: si el documento tiene campos sensibles en claro y
 * hay llave en memoria, los reescribe cifrados. Si ya están cifrados, no
 * hace nada, así que es seguro llamarla en cada snapshot.
 */
async function migrateListDoc(ref: DocumentReference, data: DocumentData): Promise<void> {
    if (!getMemoryVaultKey()) return;
    const updates: DocumentData = {};
    if (typeof data.name === 'string' && !isEncryptedValue(data.name)) {
        updates.name = await encText(data.name);
    }
    if (typeof data.budget === 'number') {
        updates.budget = await encAmount(data.budget);
    }
    if (typeof data.storeName === 'string' && !isEncryptedValue(data.storeName)) {
        updates.storeName = await encText(data.storeName);
    }
    if (Object.keys(updates).length > 0) {
        await updateDoc(ref, updates);
    }
}

async function migrateItemDoc(ref: DocumentReference, data: DocumentData): Promise<void> {
    if (!getMemoryVaultKey()) return;
    const updates: DocumentData = {};
    if (typeof data.name === 'string' && !isEncryptedValue(data.name)) {
        updates.name = await encText(data.name);
    }
    if (typeof data.amount === 'number') {
        updates.amount = await encAmount(data.amount);
    }
    if (typeof data.quantity === 'number') {
        updates.quantity = await encAmount(data.quantity);
    }
    if (typeof data.unitPrice === 'number') {
        updates.unitPrice = await encAmount(data.unitPrice);
    }
    if (typeof data.unit === 'string' && !isEncryptedValue(data.unit)) {
        updates.unit = await encText(data.unit);
    }
    if (Object.keys(updates).length > 0) {
        await updateDoc(ref, updates);
    }
}

export function subscribeToShoppingLists(familyId: string, callback: (lists: ShoppingList[]) => void) {
    const listsRef = collection(db, 'families', familyId, 'shoppingLists');
    const q = query(listsRef, orderBy('createdAt', 'desc'));

    return onSnapshot(q, async (snapshot) => {
        const lists = await Promise.all(
            snapshot.docs.map((d) => decryptList(d.id, d.data()))
        );
        callback(lists);
        // Migración en segundo plano de listas legacy en claro.
        snapshot.docs.forEach((d) => {
            migrateListDoc(d.ref, d.data()).catch((err) =>
                console.warn('No se pudo migrar la lista a cifrado', err)
            );
        });
    });
}

export function subscribeToShoppingListItems(familyId: string, listId: string, callback: (items: ShoppingListItem[]) => void) {
    const itemsRef = collection(db, 'families', familyId, 'shoppingLists', listId, 'items');
    const q = query(itemsRef, orderBy('createdAt', 'asc'));

    return onSnapshot(q, async (snapshot) => {
        const items = await Promise.all(
            snapshot.docs.map((d) => decryptItem(d.id, listId, d.data()))
        );
        callback(items);
        snapshot.docs.forEach((d) => {
            migrateItemDoc(d.ref, d.data()).catch((err) =>
                console.warn('No se pudo migrar el item a cifrado', err)
            );
        });
    });
}

export async function createShoppingList(familyId: string, name: string, budget?: number): Promise<string> {
    const listRef = doc(collection(db, 'families', familyId, 'shoppingLists'));
    await setDoc(listRef, {
        familyId,
        name: await encText(name),
        budget: budget == null ? null : await encAmount(budget),
        status: 'pending',
        createdAt: serverTimestamp(),
    });
    return listRef.id;
}

export async function addShoppingListItem(
    familyId: string,
    listId: string,
    name: string,
    unitPrice: number,
    quantity: number = 1,
    unit?: string,
): Promise<string> {
    const itemRef = doc(collection(db, 'families', familyId, 'shoppingLists', listId, 'items'));
    await setDoc(itemRef, {
        name: await encText(name),
        amount: await encAmount(quantity * unitPrice),
        quantity: await encAmount(quantity),
        unitPrice: await encAmount(unitPrice),
        ...(unit ? { unit: await encText(unit) } : {}),
        isChecked: false,
        createdAt: serverTimestamp(),
    });
    return itemRef.id;
}

export async function updateShoppingListItem(familyId: string, listId: string, itemId: string, data: Partial<ShoppingListItem>) {
    const itemRef = doc(db, 'families', familyId, 'shoppingLists', listId, 'items', itemId);
    const updateData: DocumentData = { ...data };
    delete updateData.id;
    delete updateData.listId;
    delete updateData.createdAt;

    if (typeof updateData.name === 'string') updateData.name = await encText(updateData.name);
    if (typeof updateData.amount === 'number') updateData.amount = await encAmount(updateData.amount);
    if (typeof updateData.quantity === 'number') updateData.quantity = await encAmount(updateData.quantity);
    if (typeof updateData.unitPrice === 'number') updateData.unitPrice = await encAmount(updateData.unitPrice);
    if (typeof updateData.unit === 'string') updateData.unit = await encText(updateData.unit);

    await updateDoc(itemRef, updateData);
}

export async function deleteShoppingListItem(familyId: string, listId: string, itemId: string) {
    const itemRef = doc(db, 'families', familyId, 'shoppingLists', listId, 'items', itemId);
    await deleteDoc(itemRef);
}

export async function deleteShoppingList(familyId: string, listId: string) {
    // Note: Due to Firestore shallow deletes, we should batch delete items as well in a real prod app.
    // Setting up a batch here to cleanly delete items first.
    const batch = writeBatch(db);

    const itemsRef = collection(db, 'families', familyId, 'shoppingLists', listId, 'items');
    const itemsSnap = await getDocs(itemsRef);
    itemsSnap.docs.forEach(d => {
        batch.delete(d.ref);
    });

    const listRef = doc(db, 'families', familyId, 'shoppingLists', listId);
    batch.delete(listRef);

    await batch.commit();
}

/**
 * Completes a shopping list.
 * If there are unchecked items, it moves them a newly created sequential list.
 * Los items se mueven copiando sus campos tal como están almacenados
 * (cifrados con la misma llave); si alguno sigue en claro, se cifra al mover.
 */
export async function completeShoppingList(familyId: string, listId: string, currentListName: string, storeName: string) {
    const itemsRef = collection(db, 'families', familyId, 'shoppingLists', listId, 'items');
    const itemsSnap = await getDocs(itemsRef);
    const rawItems = itemsSnap.docs.map(d => ({ id: d.id, data: d.data() }));

    const uncheckedItems = rawItems.filter(item => !item.data.isChecked);

    const batch = writeBatch(db);

    // If there are unchecked items, we create a new list and move them
    if (uncheckedItems.length > 0) {
        const newListRef = doc(collection(db, 'families', familyId, 'shoppingLists'));
        batch.set(newListRef, {
            familyId,
            name: await encText(`${currentListName} (Pendientes)`),
            status: 'pending',
            createdAt: serverTimestamp(),
        });

        for (const item of uncheckedItems) {
            const newItemRef = doc(collection(db, 'families', familyId, 'shoppingLists', newListRef.id, 'items'));
            const d = item.data;
            batch.set(newItemRef, {
                name: isEncryptedValue(d.name) ? d.name : await encText(d.name ?? ''),
                amount: isEncryptedValue(d.amount) ? d.amount : await encAmount(d.amount ?? 0),
                quantity: isEncryptedValue(d.quantity) ? d.quantity : await encAmount(d.quantity ?? 1),
                unitPrice: isEncryptedValue(d.unitPrice) ? d.unitPrice : await encAmount(d.unitPrice ?? d.amount ?? 0),
                ...(d.unit != null
                    ? { unit: isEncryptedValue(d.unit) ? d.unit : await encText(d.unit) }
                    : {}),
                isChecked: false,
                createdAt: serverTimestamp(),
            });

            // Delete the old item from the completed list so it literally moves
            const oldItemRef = doc(db, 'families', familyId, 'shoppingLists', listId, 'items', item.id);
            batch.delete(oldItemRef);
        }
    }

    // Mark current list as completed
    const listRef = doc(db, 'families', familyId, 'shoppingLists', listId);
    batch.update(listRef, {
        status: 'completed',
        storeName: await encText(storeName),
        completedAt: serverTimestamp(),
    });

    await batch.commit();
}

/**
 * Links a shopping list to a transaction or unlinks it if transactionId is null.
 */
export async function linkListToTransaction(familyId: string, listId: string, transactionId: string | null) {
    const listRef = doc(db, 'families', familyId, 'shoppingLists', listId);
    await updateDoc(listRef, {
        transactionId
    });
}

export async function getCompletedListsHistory(familyId: string): Promise<ShoppingList[]> {
    const listsRef = collection(db, 'families', familyId, 'shoppingLists');
    const q = query(listsRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);

    const lists = await Promise.all(
        snapshot.docs.map((d) => decryptList(d.id, d.data()))
    );
    snapshot.docs.forEach((d) => {
        migrateListDoc(d.ref, d.data()).catch((err) =>
            console.warn('No se pudo migrar la lista a cifrado', err)
        );
    });

    return lists.filter(l => l.status === 'completed');
}

export async function getItemsForListsOnce(familyId: string, listIds: string[]): Promise<ShoppingListItem[]> {
    if (listIds.length === 0) return [];

    const promises = listIds.map(async (listId) => {
        const itemsRef = collection(db, 'families', familyId, 'shoppingLists', listId, 'items');
        const snapshot = await getDocs(itemsRef);
        const items = await Promise.all(
            snapshot.docs.map((d) => decryptItem(d.id, listId, d.data()))
        );
        snapshot.docs.forEach((d) => {
            migrateItemDoc(d.ref, d.data()).catch((err) =>
                console.warn('No se pudo migrar el item a cifrado', err)
            );
        });
        return items;
    });

    const results = await Promise.all(promises);
    return results.flat();
}
