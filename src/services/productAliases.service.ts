import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { getMemoryVaultKey, encryptText, decryptText } from './crypto.service';

/**
 * Homologación de productos con verificación del usuario.
 *
 * Nada se fusiona automáticamente: la normalización solo sirve para
 * comparar nombres, y los alias existen únicamente porque el usuario
 * tocó "Es el mismo" en la pantalla de análisis.
 *
 * Los alias y los rechazos se guardan CIFRADOS con la llave maestra de
 * la bóveda (mismo mecanismo AES-256-GCM que el resto del súper) en el
 * campo `productAliasesEncrypted` del documento de la familia. En
 * Firestore nunca hay nombres de productos en claro.
 */

export interface ProductAliasEntry {
    /** Nombre principal elegido por el usuario, tal como se muestra. */
    canonical: string;
    /** Nombre alternativo tal como se escribió, para mostrarlo al deshacer. */
    aliasName: string;
}

export interface ProductAliasData {
    /** aliasNormalizado -> entrada */
    aliases: Record<string, ProductAliasEntry>;
    /** Pares "claveA|claveB" que el usuario marcó como "No es el mismo". */
    rejected: string[];
}

export const EMPTY_ALIAS_DATA: ProductAliasData = { aliases: {}, rejected: [] };

const FILLER_WORDS = new Set(['de', 'del', 'la', 'el', 'en', 'con', 'los', 'las', 'un', 'una']);

/** Minúsculas sin acentos, para buscar sin importar cómo se escribió. */
export function normalizeSearchText(name: string): string {
    return name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .replace(/\s+/g, ' ');
}

/**
 * Singular básico en español, solo para comparar:
 * tomates -> tomate -> tomat, tomate -> tomat (coinciden);
 * limones -> limone -> limon, limón -> limon (coinciden);
 * nueces -> nuez. Nunca reescribe el nombre guardado.
 */
function singularize(token: string): string {
    let t = token;
    if (t.length > 4 && t.endsWith('ces')) {
        t = `${t.slice(0, -3)}z`;
    } else if (t.length > 3 && t.endsWith('s')) {
        t = t.slice(0, -1);
    }
    if (t.length > 3 && t.endsWith('e')) {
        t = t.slice(0, -1);
    }
    return t;
}

/** Tokens normalizados en el orden original (el primero es el principal). */
export function productTokens(name: string): string[] {
    const raw = normalizeSearchText(name)
        .replace(/[^a-z0-9ñ ]/g, ' ')
        .split(' ')
        .filter(Boolean);
    const meaningful = raw.filter((t) => !FILLER_WORDS.has(t));
    const tokens = (meaningful.length > 0 ? meaningful : raw).map(singularize);
    return tokens.filter(Boolean);
}

/**
 * Clave de comparación: tokens normalizados y ordenados.
 * "Apio rama" y "rama de apio" dan la misma clave;
 * "apio verde" y "apio ramillete" dan claves distintas.
 */
export function normalizeProductName(name: string): string {
    return [...productTokens(name)].sort().join(' ');
}

/**
 * Clave canónica de un producto: sigue los alias confirmados por el
 * usuario hasta llegar al nombre principal. Con protección de ciclos.
 */
export function canonicalKeyFor(name: string, data: ProductAliasData): string {
    let key = normalizeProductName(name);
    const seen = new Set<string>([key]);
    while (data.aliases[key]) {
        const next = normalizeProductName(data.aliases[key].canonical);
        if (seen.has(next)) break;
        seen.add(next);
        key = next;
    }
    return key;
}

/** Nombre principal a mostrar si el producto tiene alias confirmado. */
export function canonicalNameFor(name: string, data: ProductAliasData): string | null {
    let key = normalizeProductName(name);
    let display: string | null = null;
    const seen = new Set<string>([key]);
    while (data.aliases[key]) {
        display = data.aliases[key].canonical;
        const next = normalizeProductName(display);
        if (seen.has(next)) break;
        seen.add(next);
        key = next;
    }
    return display;
}

export function rejectedPairKey(keyA: string, keyB: string): string {
    return [keyA, keyB].sort().join('|');
}

/**
 * Similitud entre dos productos para sugerir una posible fusión.
 * Devuelve null si no son candidatos. Candidato si comparten el token
 * principal (apio verde / apio ramillete) o si el índice de Jaccard
 * de sus tokens es >= 0.5. Solo sugiere: decide el usuario.
 */
export function duplicateSimilarity(nameA: string, nameB: string): number | null {
    const tokensA = productTokens(nameA);
    const tokensB = productTokens(nameB);
    if (tokensA.length === 0 || tokensB.length === 0) return null;

    const setA = new Set(tokensA);
    const setB = new Set(tokensB);
    const shared = [...setA].filter((t) => setB.has(t));
    if (shared.length === 0) return null;

    const union = new Set([...setA, ...setB]).size;
    const jaccard = shared.length / union;
    const shareMainToken = tokensA[0] === tokensB[0] && tokensA[0].length >= 3;

    if (shareMainToken || jaccard >= 0.5) return jaccard;
    return null;
}

/**
 * Carga los alias cifrados de la familia. Si el campo existe pero no se
 * puede descifrar o interpretar, lanza error para no sobrescribirlo
 * con un mapa vacío y perder las homologaciones ya confirmadas.
 */
export async function loadProductAliases(familyId: string): Promise<ProductAliasData> {
    const snap = await getDoc(doc(db, 'families', familyId));
    const encrypted = snap.data()?.productAliasesEncrypted;
    if (typeof encrypted !== 'string' || !encrypted) {
        return { aliases: {}, rejected: [] };
    }
    const key = getMemoryVaultKey();
    if (!key) throw new Error('Bóveda bloqueada');
    const plain = await decryptText(encrypted, key);
    const parsed = JSON.parse(plain) as Partial<ProductAliasData>;
    return {
        aliases: parsed.aliases ?? {},
        rejected: Array.isArray(parsed.rejected) ? parsed.rejected : [],
    };
}

/** Guarda alias y rechazos cifrados con la llave de la bóveda. */
export async function saveProductAliases(familyId: string, data: ProductAliasData): Promise<void> {
    const key = getMemoryVaultKey();
    if (!key) throw new Error('Bóveda bloqueada');
    const encrypted = await encryptText(JSON.stringify(data), key);
    await updateDoc(doc(db, 'families', familyId), {
        productAliasesEncrypted: encrypted,
    });
}
