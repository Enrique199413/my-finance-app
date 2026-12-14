import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import type { ShoppingList, ShoppingListItem } from '../../types';
import { getItemsForListsOnce, updateShoppingListItem } from '../../services/shopping.service';
import {
    loadProductAliases,
    saveProductAliases,
    normalizeProductName,
    normalizeSearchText,
    canonicalKeyFor,
    canonicalNameFor,
    duplicateSimilarity,
    rejectedPairKey,
    EMPTY_ALIAS_DATA,
    type ProductAliasData,
} from '../../services/productAliases.service';
import { Search, Loader2, TrendingUp, TrendingDown, Clock, Edit2, Check, X, Tag, ShoppingCart, List, ArrowLeft, Receipt, Package, GitMerge, Unlink } from 'lucide-react';
import { format } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import toast from 'react-hot-toast';

interface PriceAnalysisProps {
    familyId: string;
    completedLists: ShoppingList[];
}

export const PriceAnalysis: React.FC<PriceAnalysisProps> = ({ familyId, completedLists }) => {
    const { i18n } = useTranslation();
    const dateLocale = i18n.language === 'es' ? es : enUS;

    const [loading, setLoading] = useState(true);
    const [items, setItems] = useState<ShoppingListItem[]>([]);

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedProductName, setSelectedProductName] = useState<string | null>(null);

    // Homologación de productos: alias confirmados por el usuario.
    // Nada se fusiona automáticamente; cada fusión nace de un botón.
    const [aliasData, setAliasData] = useState<ProductAliasData>(EMPTY_ALIAS_DATA);
    const [aliasesReady, setAliasesReady] = useState(false);
    const [savingAlias, setSavingAlias] = useState(false);
    const [choosingPair, setChoosingPair] = useState<string | null>(null);

    // Renombrar un producto (p. ej. mal escrito) sin reescribir el
    // historial: se guarda como alias confirmado, igual que una fusión.
    const [renamingProduct, setRenamingProduct] = useState<{ key: string; name: string } | null>(null);
    const [renameValue, setRenameValue] = useState('');

    // Modificar el precio de una compra histórica (p. ej. cargado como
    // 0,01 por error). Solo se aplica al tocar Guardar y solo toca ese
    // registro; dejarlo "Sin precio" lo excluye de los cálculos.
    const [priceEditor, setPriceEditor] = useState<{
        item: ShoppingListItem;
        displayDate: string;
        storeName: string;
    } | null>(null);
    const [priceMode, setPriceMode] = useState<'paquete' | 'anaquel'>('paquete');
    const [priceValue, setPriceValue] = useState('');
    const [anaquel, setAnaquel] = useState<{ pricePer: string; size: string; sizeUnit: 'g' | 'kg' | 'ml' | 'L' }>({
        pricePer: '',
        size: '',
        sizeUnit: 'g',
    });
    const [priceError, setPriceError] = useState('');
    const [confirmingNoPrice, setConfirmingNoPrice] = useState(false);
    const [savingPrice, setSavingPrice] = useState(false);

    // Editing State
    const [editingItemId, setEditingItemId] = useState<string | null>(null);
    const [editingName, setEditingName] = useState('');
    const [savingItem, setSavingItem] = useState(false);

    useEffect(() => {
        const fetchItems = async () => {
            setLoading(true);
            try {
                const listIds = completedLists.map(l => l.id);
                const fetchedItems = await getItemsForListsOnce(familyId, listIds);
                setItems(fetchedItems);
            } catch (error) {
                console.error("Error fetching items:", error);
                toast.error("Error al cargar el historial");
            } finally {
                setLoading(false);
            }
        };

        if (completedLists.length > 0) {
            fetchItems();
        } else {
            setLoading(false);
        }
    }, [familyId, completedLists]);

    // Cargar alias confirmados (cifrados en el doc de la familia)
    useEffect(() => {
        let cancelled = false;
        loadProductAliases(familyId)
            .then((data) => {
                if (!cancelled) {
                    setAliasData(data);
                    setAliasesReady(true);
                }
            })
            .catch((error) => {
                console.error('Error loading product aliases:', error);
                if (!cancelled) {
                    // Sin alias legibles no se ofrecen fusiones, para no
                    // sobrescribir las homologaciones ya guardadas.
                    setAliasesReady(false);
                }
            });
        return () => { cancelled = true; };
    }, [familyId]);

    // Agrupar por producto canónico: alias confirmados por el usuario
    // + normalización de comparación (nunca reescribe nombres guardados)
    const productStats = useMemo(() => {
        const map = new Map<string, {
            key: string;
            originalName: string;
            count: number;
            items: ShoppingListItem[];
            variants: Map<string, number>;
        }>();

        items.forEach(item => {
            const key = canonicalKeyFor(item.name, aliasData);
            if (!map.has(key)) {
                map.set(key, { key, originalName: item.name, count: 0, items: [], variants: new Map() });
            }
            const group = map.get(key)!;
            group.count += 1;
            group.items.push(item);
            group.variants.set(item.name, (group.variants.get(item.name) || 0) + 1);
        });

        return Array.from(map.values())
            .map(group => {
                const canonical = group.items
                    .map(item => canonicalNameFor(item.name, aliasData))
                    .find((name): name is string => name !== null);
                const mostUsedVariant = [...group.variants.entries()]
                    .sort((a, b) => b[1] - a[1])[0]?.[0];
                return {
                    key: group.key,
                    originalName: canonical || mostUsedVariant || group.originalName,
                    count: group.count,
                    items: group.items,
                };
            })
            .sort((a, b) => b.count - a.count);
    }, [items, aliasData]);

    const mostBought = productStats.filter(p => p.count > 1).slice(0, 5);
    const boughtOnce = productStats.filter(p => p.count === 1).slice(0, 5);

    // Resumen del historial (solo sumas de datos ya cargados)
    // Los precios en 0 (no se cargó precio) no cuentan en ningún cálculo:
    // ni totales, ni promedios, ni subidas/bajadas, ni la gráfica.
    const totalSpent = items.reduce((sum, item) => sum + ((item.amount || 0) > 0 ? (item.amount || 0) : 0), 0);

    // Mayor subida / bajada: primer precio registrado contra el último
    const priceChanges = useMemo(() => {
        const listDate = (item: ShoppingListItem) => {
            const list = completedLists.find(l => l.id === item.listId);
            return (list?.completedAt || item.createdAt).getTime();
        };
        return productStats
            .map(p => {
                const priced = p.items
                    .filter(i => (i.unitPrice || 0) > 0)
                    .sort((a, b) => listDate(a) - listDate(b));
                if (priced.length < 2) return null;
                const first = priced[0].unitPrice || 0;
                const last = priced[priced.length - 1].unitPrice || 0;
                if (first === last) return null;
                return {
                    key: p.key,
                    name: p.originalName,
                    first,
                    last,
                    percent: ((last - first) / first) * 100,
                };
            })
            .filter((c): c is NonNullable<typeof c> => c !== null)
            .sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));
    }, [productStats, completedLists]);

    const biggestRises = priceChanges.filter(c => c.percent > 0).slice(0, 5);
    const biggestDrops = priceChanges.filter(c => c.percent < 0).slice(0, 5);

    // Selected Product Logic
    const selectedGroup = useMemo(() => {
        if (!selectedProductName) return null;
        const key = canonicalKeyFor(selectedProductName, aliasData);
        return productStats.find(p => p.key === key) || null;
    }, [selectedProductName, productStats, aliasData]);

    // Último precio registrado de un grupo de producto
    const lastPriceFor = (groupItems: ShoppingListItem[]) => {
        const listDate = (item: ShoppingListItem) => {
            const list = completedLists.find(l => l.id === item.listId);
            return (list?.completedAt || item.createdAt).getTime();
        };
        const priced = groupItems
            .filter(i => (i.unitPrice || 0) > 0)
            .sort((a, b) => listDate(a) - listDate(b));
        return priced.length > 0 ? (priced[priced.length - 1].unitPrice || 0) : 0;
    };

    // Posibles duplicados: solo sugerencias, decide el usuario
    const duplicateSuggestions = useMemo(() => {
        if (!aliasesReady) return [];

        const suggestions: {
            pairKey: string;
            a: typeof productStats[number];
            b: typeof productStats[number];
            lastPriceA: number;
            lastPriceB: number;
            similarity: number;
        }[] = [];

        for (let i = 0; i < productStats.length; i++) {
            for (let j = i + 1; j < productStats.length; j++) {
                const a = productStats[i];
                const b = productStats[j];
                const pairKey = rejectedPairKey(a.key, b.key);
                if (aliasData.rejected.includes(pairKey)) continue;
                const similarity = duplicateSimilarity(a.originalName, b.originalName);
                if (similarity === null) continue;
                suggestions.push({
                    pairKey,
                    a,
                    b,
                    lastPriceA: lastPriceFor(a.items),
                    lastPriceB: lastPriceFor(b.items),
                    similarity,
                });
            }
        }

        return suggestions
            .sort((x, y) => y.similarity - x.similarity || (y.a.count + y.b.count) - (x.a.count + x.b.count))
            .slice(0, 10);
    }, [productStats, aliasData, aliasesReady, completedLists]);

    const activeAliases = useMemo(
        () => Object.entries(aliasData.aliases)
            .map(([aliasKey, entry]) => ({ aliasKey, ...entry }))
            .sort((a, b) => a.canonical.localeCompare(b.canonical)),
        [aliasData]
    );

    // Llenado rápido al renombrar: productos que ya existen en el
    // historial y coinciden con lo escrito (comparación normalizada).
    // Desde el inicio sugiere parecidos al nombre actual. Tocar una
    // sugerencia solo la pone en el campo; nada se aplica sin Guardar.
    const renameSuggestions = useMemo(() => {
        if (!renamingProduct) return [];
        const query = renameValue.trim();
        const querySearch = normalizeSearchText(query);
        const queryKey = normalizeProductName(query);

        return productStats
            .filter(p => p.key !== renamingProduct.key)
            .map(p => {
                const nameSearch = normalizeSearchText(p.originalName);
                let score = 0;
                if (!query) {
                    score = 1;
                } else if (normalizeProductName(p.originalName) === queryKey) {
                    score = 4;
                } else if (nameSearch.startsWith(querySearch)) {
                    score = 3;
                } else if (nameSearch.includes(querySearch) || querySearch.includes(nameSearch)) {
                    score = 2;
                } else if (duplicateSimilarity(p.originalName, query) !== null) {
                    score = 1;
                }
                return { product: p, score, lastPrice: lastPriceFor(p.items) };
            })
            .filter(s => s.score > 0)
            .sort((a, b) => b.score - a.score || b.product.count - a.product.count)
            .slice(0, 8);
    }, [renamingProduct, renameValue, productStats, completedLists]);

    // Si el nombre nuevo ya es otro producto, renombrar = homologar con él
    const findRenameTarget = (newName: string): string | null => {
        if (!renamingProduct) return null;
        const newKey = normalizeProductName(newName);
        if (newKey === renamingProduct.key) return null;
        const targetGroup = productStats.find(p =>
            p.key !== renamingProduct.key &&
            (p.key === canonicalKeyFor(newName, aliasData) ||
                normalizeProductName(p.originalName) === newKey)
        );
        if (targetGroup) return targetGroup.originalName;
        // Nombre que ya es alias confirmado de otro producto
        if (canonicalKeyFor(newName, aliasData) !== renamingProduct.key) {
            return canonicalNameFor(newName, aliasData);
        }
        return null;
    };

    // El nombre escrito ya pertenece a este mismo producto (es una de
    // sus variantes): no hay nada que renombrar ni homologar.
    const renameAlreadySame = renamingProduct !== null &&
        renameValue.trim() !== '' &&
        normalizeProductName(renameValue) !== renamingProduct.key &&
        canonicalKeyFor(renameValue.trim(), aliasData) === renamingProduct.key;

    const renameTarget = renamingProduct && renameValue.trim() && !renameAlreadySame
        ? findRenameTarget(renameValue.trim())
        : null;

    const persistAliasData = async (next: ProductAliasData, successMessage: string): Promise<boolean> => {
        setSavingAlias(true);
        try {
            await saveProductAliases(familyId, next);
            setAliasData(next);
            setChoosingPair(null);
            toast.success(successMessage);
            return true;
        } catch (error) {
            console.error('Error saving product aliases:', error);
            toast.error('No se pudo guardar. Inténtalo de nuevo.');
            return false;
        } finally {
            setSavingAlias(false);
        }
    };

    // "Es el mismo": el usuario elige qué nombre queda como principal
    const handleMerge = (keepName: string, otherName: string) => {
        const otherKey = normalizeProductName(otherName);
        const aliases = { ...aliasData.aliases };
        // Los alias que apuntaban al nombre absorbido pasan al principal
        Object.entries(aliases).forEach(([aliasKey, entry]) => {
            if (normalizeProductName(entry.canonical) === otherKey) {
                aliases[aliasKey] = { ...entry, canonical: keepName };
            }
        });
        aliases[otherKey] = { canonical: keepName, aliasName: otherName };
        // El principal no puede ser alias de sí mismo ni de otro
        delete aliases[normalizeProductName(keepName)];
        persistAliasData(
            { aliases, rejected: aliasData.rejected },
            `«${otherName}» ahora se agrupa como «${keepName}»`
        );
    };

    const handleRejectPair = (pairKey: string) => {
        persistAliasData(
            { aliases: aliasData.aliases, rejected: [...aliasData.rejected, pairKey] },
            'Entendido, no lo volveremos a sugerir'
        );
    };

    const handleSeparate = (aliasKey: string, aliasName: string) => {
        const aliases = { ...aliasData.aliases };
        delete aliases[aliasKey];
        persistAliasData(
            { aliases, rejected: aliasData.rejected },
            `«${aliasName}» vuelve a ser un producto aparte`
        );
    };

    const openRename = (key: string, name: string) => {
        setRenamingProduct({ key, name });
        setRenameValue(name);
    };

    // Guardar el renombrado reutiliza los alias cifrados: el historial
    // no se reescribe y se puede deshacer desde "Productos homologados
    // por ti" -> Separar. Solo se aplica al tocar Guardar.
    const handleRenameSave = async () => {
        if (!renamingProduct || savingAlias) return;
        const newName = renameValue.trim();
        if (!newName || newName === renamingProduct.name || renameAlreadySame) {
            return;
        }

        const target = findRenameTarget(newName);
        const canonical = target ?? newName;
        const aliases = { ...aliasData.aliases };
        // Un solo alias nuevo: las variantes que ya apuntaban al nombre
        // viejo siguen la cadena hasta el nuevo, y Separar este alias
        // restaura el producto tal como estaba.
        aliases[renamingProduct.key] = { canonical, aliasName: renamingProduct.name };

        const saved = await persistAliasData(
            { aliases, rejected: aliasData.rejected },
            target
                ? `«${renamingProduct.name}» ahora se agrupa como «${canonical}»`
                : `«${renamingProduct.name}» ahora se muestra como «${newName}»`
        );
        if (!saved) return;

        // Si el detalle abierto era este producto, sigue al nombre nuevo
        if (selectedProductName &&
            canonicalKeyFor(selectedProductName, aliasData) === renamingProduct.key) {
            setSelectedProductName(canonical);
            setSearchQuery(canonical);
        }
        setRenamingProduct(null);
    };

    // Botón lápiz para renombrar; solo con los alias cargados, para no
    // sobrescribir homologaciones guardadas si no se pudieron leer.
    const renderRenameButton = (key: string, name: string) => aliasesReady ? (
        <button
            type="button"
            onClick={() => openRename(key, name)}
            className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-black/45 dark:text-white/45 hover:bg-black/5 dark:hover:bg-white/10 hover:text-primary-600 dark:hover:text-primary-300 transition-colors active:scale-95 cursor-pointer"
            aria-label={`Renombrar ${name}`}
            title="Renombrar"
        >
            <Edit2 size={16} />
        </button>
    ) : null;

    // Chart Data
    const chartData = useMemo(() => {
        if (!selectedGroup) return [];
        // Map items to lists to get dates
        const data = selectedGroup.items.map(item => {
            const list = completedLists.find(l => l.id === item.listId);
            const date = list?.completedAt || item.createdAt;
            return {
                ...item,
                date,
                timestamp: date.getTime(),
                price: item.unitPrice || 0,
                storeName: list?.storeName || 'Súper'
            };
        }).sort((a, b) => a.timestamp - b.timestamp);

        return data.map(d => ({
            ...d,
            displayDate: format(d.date, 'dd MMM yyyy', { locale: dateLocale }),
        }));
    }, [selectedGroup, completedLists, dateLocale]);

    // Solo compras con precio: las de precio 0 no van a la gráfica ni a
    // los promedios, pero sí se listan en el historial como "Sin precio".
    const pricedChartData = chartData.filter(d => d.price > 0);
    const unpricedCount = chartData.length - pricedChartData.length;

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat(i18n.language === 'es' ? 'es-MX' : 'es-ES', {
            style: 'currency',
            currency: 'EUR', // Use default or let user config
        }).format(amount);
    };

    const handleEditSave = async (item: ShoppingListItem) => {
        if (!editingName.trim() || editingName === item.name) {
            setEditingItemId(null);
            return;
        }
        setSavingItem(true);
        try {
            await updateShoppingListItem(familyId, item.listId, item.id, { name: editingName.trim() });

            // Update local state directly so we don't have to refetch all
            setItems(prev => prev.map(i => i.id === item.id ? { ...i, name: editingName.trim() } : i));

            setSelectedProductName(editingName.trim());

            toast.success("Nombre actualizado");
            setEditingItemId(null);
        } catch (e) {
            console.error(e);
            toast.error("Error al actualizar");
        } finally {
            setSavingItem(false);
        }
    };

    const parsePriceInput = (value: string) => {
        const num = parseFloat(value.replace(',', '.'));
        return isNaN(num) ? 0 : num;
    };

    // Misma fórmula del anaquel que la calculadora de la lista:
    // precio por kg/L × tamaño de la presentación = precio del paquete.
    const anaquelBaseUnit = (anaquel.sizeUnit === 'g' || anaquel.sizeUnit === 'kg') ? 'kg' : 'L';
    const anaquelFactor = (anaquel.sizeUnit === 'g' || anaquel.sizeUnit === 'ml') ? 0.001 : 1;
    const anaquelPackagePrice = Math.round(
        parsePriceInput(anaquel.pricePer) * parsePriceInput(anaquel.size) * anaquelFactor * 100
    ) / 100;

    const openPriceEditor = (item: ShoppingListItem, displayDate: string, storeName: string) => {
        setPriceEditor({ item, displayDate, storeName });
        setPriceMode('paquete');
        setPriceValue((item.unitPrice || 0) > 0 ? String(item.unitPrice).replace('.', ',') : '');
        setAnaquel({ pricePer: '', size: '', sizeUnit: 'g' });
        setPriceError('');
        setConfirmingNoPrice(false);
    };

    const closePriceEditor = () => {
        if (!savingPrice) setPriceEditor(null);
    };

    const applyPriceUpdate = async (unitPrice: number, successMessage: string) => {
        if (!priceEditor || savingPrice) return;
        const { item } = priceEditor;
        const quantity = item.quantity ?? 1;
        const amount = Math.round(quantity * unitPrice * 100) / 100;
        setSavingPrice(true);
        try {
            await updateShoppingListItem(familyId, item.listId, item.id, {
                unitPrice,
                amount,
                ...(priceMode === 'anaquel' && unitPrice > 0 ? { unit: 'pza' } : {}),
            });
            // Refrescar la vista con los cálculos nuevos sin recargar todo
            setItems(prev => prev.map(i => i.id === item.id
                ? { ...i, unitPrice, amount, ...(priceMode === 'anaquel' && unitPrice > 0 ? { unit: 'pza' } : {}) }
                : i));
            toast.success(successMessage);
            setPriceEditor(null);
        } catch (e) {
            console.error(e);
            toast.error('No se pudo guardar el precio. Inténtalo de nuevo.');
        } finally {
            setSavingPrice(false);
        }
    };

    const handlePriceSave = () => {
        const price = priceMode === 'anaquel' ? anaquelPackagePrice : parsePriceInput(priceValue);
        if (price <= 0) {
            setPriceError('Escribe un precio mayor que 0, o usa «Dejar sin precio» si esta compra no debe contar.');
            return;
        }
        applyPriceUpdate(Math.round(price * 100) / 100, 'Precio actualizado');
    };

    const handleNoPrice = () => {
        // Sin precio = 0 guardado, excluido de los cálculos (PR de precios en cero)
        applyPriceUpdate(0, 'Compra dejada sin precio: ya no cuenta en los cálculos');
    };

    const selectProduct = (name: string) => {
        setSelectedProductName(name);
        setSearchQuery(name);
    };

    // Derived Stats
    let avgPrice = 0;
    let minPrice = 0;
    let maxPrice = 0;

    if (pricedChartData.length > 0) {
        const prices = pricedChartData.map(d => d.price);
        if (prices.length > 0) {
            avgPrice = prices.reduce((a, b) => a + b, 0) / prices.length;
            minPrice = Math.min(...prices);
            maxPrice = Math.max(...prices);
        }
    }

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center py-20 text-black/60 dark:text-white/60">
                <Loader2 size={32} className="animate-spin mb-4 text-primary-500" />
                <p>Analizando historial de despensas...</p>
            </div>
        );
    }

    if (completedLists.length === 0) {
        return (
            <div className="card flex flex-col items-center text-center py-14 px-6">
                <ShoppingCart size={52} className="text-black/25 dark:text-white/25 mb-4" />
                <h3 className="text-xl font-bold mb-2">Aún no hay historial</h3>
                <p className="text-black/60 dark:text-white/60 max-w-md">
                    Cuando completes tu primera lista del súper, aquí verás cómo evolucionan los precios de tus productos.
                </p>
            </div>
        );
    }

    const searchResults = searchQuery && !selectedProductName
        ? productStats.filter(p => normalizeSearchText(p.originalName).includes(normalizeSearchText(searchQuery)))
        : [];

    return (
        <div className="space-y-6 animate-fade-in">
            {/* Resumen */}
            {!selectedProductName && (
                <div className="grid grid-cols-3 gap-3 sm:gap-4">
                    <div className="card !p-4 sm:!p-5">
                        <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 flex items-center gap-1.5">
                            <Receipt size={14} className="text-primary-500" /> Gastado
                        </p>
                        <p className="text-lg sm:text-2xl font-bold mt-1 truncate">{formatCurrency(totalSpent)}</p>
                    </div>
                    <div className="card !p-4 sm:!p-5">
                        <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 flex items-center gap-1.5">
                            <ShoppingCart size={14} className="text-accent-500" /> Compras
                        </p>
                        <p className="text-lg sm:text-2xl font-bold mt-1">{completedLists.length}</p>
                    </div>
                    <div className="card !p-4 sm:!p-5">
                        <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 flex items-center gap-1.5">
                            <Package size={14} className="text-primary-500" /> Productos
                        </p>
                        <p className="text-lg sm:text-2xl font-bold mt-1">{productStats.length}</p>
                    </div>
                </div>
            )}

            {/* Search */}
            <div className="relative">
                <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-black/45 dark:text-white/45" size={20} />
                <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSelectedProductName(null); // Clear selection when typing
                    }}
                    placeholder="Busca un producto para analizar su precio..."
                    className="input-field !pl-12 !py-3.5 !rounded-full w-full text-base sm:text-lg"
                />

                {/* Search Results Dropdown */}
                {searchQuery && !selectedProductName && (
                    <div className="absolute top-full mt-2 w-full glass-strong rounded-3xl z-20 max-h-72 overflow-y-auto animate-scale-in">
                        {searchResults.map((p) => (
                            <div key={p.key} className="flex items-center hover:bg-white/50 dark:hover:bg-white/10 transition-colors pr-2">
                                <button
                                    onClick={() => selectProduct(p.originalName)}
                                    className="flex-1 min-w-0 text-left pl-5 pr-2 py-3.5 flex justify-between items-center gap-3 cursor-pointer"
                                >
                                    <span className="font-medium truncate">{p.originalName}</span>
                                    <span className="text-xs shrink-0 text-black/60 dark:text-white/60 bg-black/5 dark:bg-white/10 px-2.5 py-1 rounded-full">
                                        Comprado {p.count} {p.count === 1 ? 'vez' : 'veces'}
                                    </span>
                                </button>
                                {renderRenameButton(p.key, p.originalName)}
                            </div>
                        ))}
                        {searchResults.length === 0 && (
                            <div className="px-5 py-4 text-black/60 dark:text-white/60 text-sm">
                                No se encontraron productos con ese nombre.
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Subidas y bajadas */}
            {!selectedProductName && !searchQuery && (biggestRises.length > 0 || biggestDrops.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="card !p-5">
                        <h3 className="font-bold text-danger-600 dark:text-danger-400 mb-3 flex items-center gap-2">
                            <TrendingUp size={18} />
                            Mayor subida
                        </h3>
                        {biggestRises.length === 0 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-2">Ningún producto ha subido de precio. 🎉</p>
                        ) : (
                            <div className="space-y-1">
                                {biggestRises.map((c) => (
                                    <div key={c.key} className="flex items-center rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors pr-1">
                                    <button
                                        onClick={() => selectProduct(c.name)}
                                        className="flex-1 min-w-0 text-left pl-3 pr-2 py-2.5 flex items-center justify-between gap-3 cursor-pointer"
                                    >
                                        <span className="min-w-0">
                                            <span className="block font-medium truncate">{c.name}</span>
                                            <span className="block text-xs text-black/55 dark:text-white/55">
                                                {formatCurrency(c.first)} → {formatCurrency(c.last)}
                                            </span>
                                        </span>
                                        <span className="shrink-0 font-bold text-danger-500">▲ {c.percent.toFixed(0)}%</span>
                                    </button>
                                    {renderRenameButton(c.key, c.name)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="card !p-5">
                        <h3 className="font-bold text-accent-600 dark:text-accent-400 mb-3 flex items-center gap-2">
                            <TrendingDown size={18} />
                            Mayor bajada
                        </h3>
                        {biggestDrops.length === 0 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-2">Ningún producto ha bajado de precio todavía.</p>
                        ) : (
                            <div className="space-y-1">
                                {biggestDrops.map((c) => (
                                    <div key={c.key} className="flex items-center rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors pr-1">
                                    <button
                                        onClick={() => selectProduct(c.name)}
                                        className="flex-1 min-w-0 text-left pl-3 pr-2 py-2.5 flex items-center justify-between gap-3 cursor-pointer"
                                    >
                                        <span className="min-w-0">
                                            <span className="block font-medium truncate">{c.name}</span>
                                            <span className="block text-xs text-black/55 dark:text-white/55">
                                                {formatCurrency(c.first)} → {formatCurrency(c.last)}
                                            </span>
                                        </span>
                                        <span className="shrink-0 font-bold text-accent-600 dark:text-accent-400">▼ {Math.abs(c.percent).toFixed(0)}%</span>
                                    </button>
                                    {renderRenameButton(c.key, c.name)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Posibles duplicados: sugerencias con verificación del usuario */}
            {!selectedProductName && !searchQuery && aliasesReady && (duplicateSuggestions.length > 0 || activeAliases.length > 0) && (
                <div className="card !p-5">
                    <h3 className="font-bold mb-1 flex items-center gap-2">
                        <GitMerge size={18} className="text-primary-500" />
                        Posibles duplicados
                    </h3>
                    <p className="text-xs text-black/55 dark:text-white/55 mb-4">
                        Productos con nombres parecidos. Nada se fusiona solo: tú decides si son el mismo.
                    </p>

                    {duplicateSuggestions.length === 0 && (
                        <p className="text-sm text-black/60 dark:text-white/60 py-1">
                            No hay duplicados por revisar. 🎉
                        </p>
                    )}

                    <div className="space-y-3">
                        {duplicateSuggestions.map((sug) => {
                            const pricesDiffer = sug.lastPriceA > 0 && sug.lastPriceB > 0 &&
                                Math.max(sug.lastPriceA, sug.lastPriceB) / Math.min(sug.lastPriceA, sug.lastPriceB) > 2.5;
                            const isChoosing = choosingPair === sug.pairKey;
                            return (
                                <div key={sug.pairKey} className="rounded-2xl bg-white/50 dark:bg-white/5 border border-white/50 dark:border-white/10 px-4 py-3.5">
                                    <div className="grid grid-cols-2 gap-3">
                                        {[{ group: sug.a, price: sug.lastPriceA }, { group: sug.b, price: sug.lastPriceB }].map(({ group, price }) => (
                                            <div key={group.key} className="min-w-0">
                                                <div className="flex items-center gap-1">
                                                    <p className="font-medium truncate flex-1 min-w-0">{group.originalName}</p>
                                                    {renderRenameButton(group.key, group.originalName)}
                                                </div>
                                                <p className="text-xs text-black/55 dark:text-white/55">
                                                    Comprado {group.count} {group.count === 1 ? 'vez' : 'veces'}
                                                    {price > 0 && <> · último {formatCurrency(price)}</>}
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                    {pricesDiffer && (
                                        <p className="text-xs font-semibold text-danger-500 mt-2">
                                            Ojo, precios muy distintos: revisa que de verdad sea el mismo producto.
                                        </p>
                                    )}
                                    {!isChoosing ? (
                                        <div className="flex flex-wrap gap-2 mt-3">
                                            <button
                                                onClick={() => setChoosingPair(sug.pairKey)}
                                                disabled={savingAlias}
                                                className="min-h-[44px] px-4 rounded-full bg-primary-500 text-white font-semibold text-sm hover:bg-primary-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                            >
                                                Es el mismo
                                            </button>
                                            <button
                                                onClick={() => handleRejectPair(sug.pairKey)}
                                                disabled={savingAlias}
                                                className="min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                            >
                                                No es el mismo
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="mt-3">
                                            <p className="text-sm font-medium mb-2">¿Qué nombre queda como principal?</p>
                                            <div className="flex flex-wrap gap-2">
                                                <button
                                                    onClick={() => handleMerge(sug.a.originalName, sug.b.originalName)}
                                                    disabled={savingAlias}
                                                    className="min-h-[44px] px-4 rounded-full bg-primary-500 text-white font-semibold text-sm hover:bg-primary-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                                >
                                                    Queda «{sug.a.originalName}»
                                                </button>
                                                <button
                                                    onClick={() => handleMerge(sug.b.originalName, sug.a.originalName)}
                                                    disabled={savingAlias}
                                                    className="min-h-[44px] px-4 rounded-full bg-primary-500 text-white font-semibold text-sm hover:bg-primary-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                                >
                                                    Queda «{sug.b.originalName}»
                                                </button>
                                                <button
                                                    onClick={() => setChoosingPair(null)}
                                                    disabled={savingAlias}
                                                    className="min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                                >
                                                    Cancelar
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {activeAliases.length > 0 && (
                        <div className="mt-5">
                            <h4 className="font-semibold text-sm mb-2 flex items-center gap-2">
                                <Unlink size={15} className="text-primary-500" />
                                Productos homologados por ti
                            </h4>
                            <div className="space-y-1">
                                {activeAliases.map((alias) => (
                                    <div key={alias.aliasKey} className="flex items-center justify-between gap-3 px-3 py-2 rounded-2xl hover:bg-white/50 dark:hover:bg-white/5 transition-colors">
                                        <p className="text-sm min-w-0 truncate">
                                            <span className="font-medium">{alias.aliasName}</span>
                                            <span className="text-black/55 dark:text-white/55"> → {alias.canonical}</span>
                                        </p>
                                        <button
                                            onClick={() => handleSeparate(alias.aliasKey, alias.aliasName)}
                                            disabled={savingAlias}
                                            className="shrink-0 min-h-[44px] px-3.5 rounded-full bg-black/5 dark:bg-white/10 text-sm font-semibold hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                        >
                                            Separar
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Quick Discover (if no product is selected) */}
            {!selectedProductName && !searchQuery && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="card !p-5">
                        <h3 className="font-bold text-primary-600 dark:text-primary-400 mb-3 flex items-center gap-2">
                            <TrendingUp size={18} />
                            Productos más comprados
                        </h3>
                        {mostBought.length === 0 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-2">
                                Cuando repitas productos en tus listas, aquí verás tus básicos.
                            </p>
                        ) : (
                            <div className="space-y-1">
                                {mostBought.map((p) => (
                                    <div key={p.key} className="flex items-center rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors pr-1">
                                        <button
                                            onClick={() => selectProduct(p.originalName)}
                                            className="flex-1 min-w-0 text-left pl-3 pr-2 py-2.5 flex justify-between items-center gap-3 cursor-pointer"
                                        >
                                            <span className="font-medium truncate">{p.originalName}</span>
                                            <span className="text-xs font-bold shrink-0 bg-primary-500/15 text-primary-600 dark:text-primary-300 px-2.5 py-1 rounded-full">
                                                x{p.count}
                                            </span>
                                        </button>
                                        {renderRenameButton(p.key, p.originalName)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="card !p-5">
                        <h3 className="font-bold text-accent-600 dark:text-accent-400 mb-3 flex items-center gap-2">
                            <Tag size={18} />
                            Comprados una sola vez
                        </h3>
                        {boughtOnce.length === 0 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-2">
                                Todo lo que compras ya lo has repetido al menos una vez.
                            </p>
                        ) : (
                            <div className="space-y-1">
                                {boughtOnce.map((p) => (
                                    <div key={p.key} className="flex items-center rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors pr-1">
                                        <button
                                            onClick={() => selectProduct(p.originalName)}
                                            className="flex-1 min-w-0 text-left pl-3 pr-2 py-2.5 cursor-pointer"
                                        >
                                            <span className="font-medium truncate block">{p.originalName}</span>
                                        </button>
                                        {renderRenameButton(p.key, p.originalName)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {!selectedProductName && !searchQuery && (
                <div className="card !p-5">
                    <h3 className="font-bold mb-4 flex items-center gap-2">
                        <List size={18} className="text-primary-500" />
                        Todos los productos ({productStats.length})
                    </h3>
                    <div className="flex flex-wrap gap-2 max-h-[300px] overflow-y-auto">
                        {productStats.map((p) => (
                            <span
                                key={p.key}
                                className="text-sm pl-3.5 pr-1 min-h-[44px] rounded-full bg-white/50 dark:bg-white/10 hover:bg-white/80 dark:hover:bg-white/20 border border-white/50 dark:border-white/10 transition-colors inline-flex items-center gap-1"
                            >
                                <button
                                    onClick={() => selectProduct(p.originalName)}
                                    className="flex items-center gap-2 py-2 cursor-pointer"
                                >
                                    <span>{p.originalName}</span>
                                    {p.count > 1 && (
                                        <span className="text-[10px] font-bold bg-primary-500/15 px-1.5 py-0.5 rounded-md text-primary-600 dark:text-primary-300">
                                            {p.count}
                                        </span>
                                    )}
                                </button>
                                {renderRenameButton(p.key, p.originalName)}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {/* Selected Product Analysis */}
            {selectedProductName && selectedGroup && (
                <div className="space-y-5 animate-scale-in">

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => {
                                setSelectedProductName(null);
                                setSearchQuery('');
                            }}
                            className="p-2 -ml-2 rounded-full hover:bg-white/50 dark:hover:bg-white/10 transition-colors text-black/70 dark:text-white/70 active:scale-95 flex items-center gap-1.5 cursor-pointer"
                        >
                            <ArrowLeft size={20} />
                            <span className="font-semibold text-sm">Volver</span>
                        </button>
                        <h2 className="text-2xl font-bold ml-1 truncate flex-1 min-w-0">{selectedGroup.originalName}</h2>
                        {aliasesReady && (
                            <button
                                type="button"
                                onClick={() => openRename(selectedGroup.key, selectedGroup.originalName)}
                                className="shrink-0 min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm flex items-center gap-2 hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 cursor-pointer"
                            >
                                <Edit2 size={15} />
                                Renombrar
                            </button>
                        )}
                    </div>

                    {/* Stats Header */}
                    <div className="grid grid-cols-3 gap-3 sm:gap-4">
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 mb-1">Precio promedio</p>
                            <p className="text-lg sm:text-2xl font-bold truncate">{pricedChartData.length > 0 ? formatCurrency(avgPrice) : '—'}</p>
                        </div>
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-accent-600 dark:text-accent-400 mb-1 flex items-center gap-1">
                                <TrendingDown size={14} /> Mejor precio
                            </p>
                            <p className="text-lg sm:text-2xl font-bold text-accent-600 dark:text-accent-400 truncate">{pricedChartData.length > 0 ? formatCurrency(minPrice) : '—'}</p>
                        </div>
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-danger-600 dark:text-danger-400 mb-1 flex items-center gap-1">
                                <TrendingUp size={14} /> Más alto
                            </p>
                            <p className="text-lg sm:text-2xl font-bold text-danger-500 truncate">{pricedChartData.length > 0 ? formatCurrency(maxPrice) : '—'}</p>
                        </div>
                    </div>

                    {/* Chart */}
                    <div className="card !p-4 sm:!p-5">
                        <h3 className="font-bold text-lg mb-4">Evolución de precio</h3>
                        {pricedChartData.length < 2 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-8 text-center">
                                {pricedChartData.length === 0
                                    ? 'Este producto no tiene precios registrados todavía. Cuando lo compres con precio, aquí verás su evolución.'
                                    : 'Solo hay un precio registrado de este producto. Cuando lo compres otra vez, aquí verás su evolución.'}
                            </p>
                        ) : (
                            <div className="h-[260px] sm:h-[320px] w-full text-black/60 dark:text-white/60">
                                <ResponsiveContainer width="100%" height="100%">
                                    <LineChart data={pricedChartData} margin={{ top: 8, right: 16, left: 0, bottom: 5 }}>
                                        <CartesianGrid strokeDasharray="3 3" opacity={0.25} vertical={false} />
                                        <XAxis
                                            dataKey="displayDate"
                                            tick={{ fontSize: 11, fill: 'currentColor' }}
                                            tickMargin={10}
                                            minTickGap={24}
                                            stroke="currentColor"
                                            opacity={0.6}
                                        />
                                        <YAxis
                                            tick={{ fontSize: 11, fill: 'currentColor' }}
                                            tickFormatter={(val: number) => formatCurrency(val)}
                                            width={64}
                                            stroke="currentColor"
                                            opacity={0.6}
                                            domain={['auto', 'auto']}
                                        />
                                        <Tooltip
                                            contentStyle={{
                                                borderRadius: '16px',
                                                border: '1px solid rgba(255,255,255,0.4)',
                                                boxShadow: '0 8px 32px rgba(49,46,129,0.18)',
                                                backgroundColor: 'rgba(255,255,255,0.92)',
                                                color: '#0f0d2e',
                                            }}
                                            formatter={(value: any) => [formatCurrency(Number(value)), 'Precio']}
                                            labelStyle={{ color: '#0f0d2e', fontWeight: 'bold', marginBottom: '4px' }}
                                        />
                                        <Line
                                            type="monotone"
                                            dataKey="price"
                                            stroke="#6366f1"
                                            strokeWidth={3}
                                            dot={{ r: 4, fill: '#10b981', stroke: '#fff', strokeWidth: 2 }}
                                            activeDot={{ r: 7, fill: '#6366f1', stroke: '#fff', strokeWidth: 2 }}
                                        />
                                    </LineChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>

                    {/* Historical List & Typo Fixer */}
                    <div className="card !p-0 overflow-hidden">
                        <div className="px-5 pt-5 pb-3">
                            <h3 className="font-bold flex items-center gap-2">
                                <Clock size={18} className="text-primary-500" />
                                Historial de compras
                            </h3>
                            <p className="text-xs text-black/55 dark:text-white/55 mt-1">
                                Si un producto se agrupó mal por error tipográfico (ej. "tomate chrry"), pulsa el lápiz junto al nombre. Para corregir un precio mal cargado, pulsa el lápiz junto al precio.
                            </p>
                            {unpricedCount > 0 && (
                                <p className="text-xs text-black/55 dark:text-white/55 mt-1">
                                    {unpricedCount} {unpricedCount === 1 ? 'compra sin precio' : 'compras sin precio'} (no cuentan en los cálculos).
                                </p>
                            )}
                        </div>
                        <div className="px-2 pb-2">
                            {chartData.map((d, i) => {
                                const isEditing = editingItemId === d.id;
                                return (
                                    <div key={d.id + i} className="px-3 py-3.5 rounded-2xl hover:bg-white/50 dark:hover:bg-white/5 transition-colors flex items-center justify-between gap-3 group">
                                        <div className="flex-1 min-w-0">
                                            {isEditing ? (
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="text"
                                                        value={editingName}
                                                        onChange={(e) => setEditingName(e.target.value)}
                                                        className="input-field !py-2 !px-3 text-sm w-full max-w-[200px]"
                                                        autoFocus
                                                    />
                                                    <button
                                                        onClick={() => handleEditSave(d as ShoppingListItem)}
                                                        disabled={savingItem}
                                                        className="p-2 rounded-full bg-accent-500/15 text-accent-600 dark:text-accent-400 hover:bg-accent-500/25 transition-colors active:scale-95 cursor-pointer"
                                                        aria-label="Guardar nombre"
                                                    >
                                                        {savingItem ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                                                    </button>
                                                    <button
                                                        onClick={() => setEditingItemId(null)}
                                                        disabled={savingItem}
                                                        className="p-2 rounded-full bg-black/5 dark:bg-white/10 text-black/60 dark:text-white/60 hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 cursor-pointer"
                                                        aria-label="Cancelar"
                                                    >
                                                        <X size={16} />
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className="flex items-center gap-2">
                                                    <p className="font-medium truncate">{d.name}</p>
                                                    <button
                                                        onClick={() => {
                                                            setEditingItemId(d.id);
                                                            setEditingName(d.name);
                                                        }}
                                                        className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-all text-black/45 dark:text-white/45 active:scale-95 cursor-pointer shrink-0"
                                                        aria-label="Corregir nombre"
                                                    >
                                                        <Edit2 size={14} />
                                                    </button>
                                                </div>
                                            )}
                                            <p className="text-xs text-black/55 dark:text-white/55 flex items-center gap-1.5 mt-0.5">
                                                {d.displayDate} <span className="w-1 h-1 rounded-full bg-black/25 dark:bg-white/25 inline-block"></span> {d.storeName}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <div className="text-right">
                                                {d.price > 0 ? (
                                                    <p className="font-bold text-primary-600 dark:text-primary-400">
                                                        {formatCurrency(d.price)}
                                                    </p>
                                                ) : (
                                                    <p className="font-semibold text-black/45 dark:text-white/45">
                                                        Sin precio
                                                    </p>
                                                )}
                                                <p className="text-xs text-black/55 dark:text-white/55">
                                                    {d.quantity} {d.unit}
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => openPriceEditor(d as ShoppingListItem, d.displayDate, d.storeName)}
                                                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-black/45 dark:text-white/45 hover:bg-black/5 dark:hover:bg-white/10 hover:text-primary-600 dark:hover:text-primary-300 transition-colors active:scale-95 cursor-pointer"
                                                aria-label={`Modificar precio de ${d.name}`}
                                                title="Modificar precio"
                                            >
                                                <Edit2 size={16} />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            {/* Editor para renombrar un producto, con llenado rápido */}
            {renamingProduct && (
                <>
                    <div
                        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-md animate-fade-in"
                        onClick={() => { if (!savingAlias) setRenamingProduct(null); }}
                    />
                    <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-0 sm:flex sm:items-center sm:justify-center sm:p-4 pointer-events-none">
                        <div className="glass-strong rounded-t-[2rem] sm:rounded-[2rem] w-full sm:max-w-md mx-auto p-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pointer-events-auto max-h-[92dvh] overflow-y-auto animate-scale-in">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h3 className="text-xl font-bold">Renombrar producto</h3>
                                    <p className="text-sm text-black/60 dark:text-white/60 truncate">
                                        Ahora se llama «{renamingProduct.name}»
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setRenamingProduct(null)}
                                    disabled={savingAlias}
                                    className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                    aria-label="Cerrar"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <input
                                type="text"
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleRenameSave();
                                    if (e.key === 'Escape' && !savingAlias) setRenamingProduct(null);
                                }}
                                placeholder="Nombre correcto del producto"
                                className="input-field w-full !py-3.5 mt-4 text-base"
                                autoFocus
                            />

                            {/* Llenado rápido con productos que ya existen */}
                            <p className="text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 mt-4 mb-2">
                                Ya tienes estos productos
                            </p>
                            {renameSuggestions.length === 0 ? (
                                <p className="text-sm text-black/60 dark:text-white/60 py-1">
                                    Sin coincidencias con lo escrito. Puedes guardarlo como nombre nuevo.
                                </p>
                            ) : (
                                <div className="space-y-1 max-h-56 overflow-y-auto">
                                    {renameSuggestions.map(({ product, lastPrice }) => (
                                        <button
                                            key={product.key}
                                            type="button"
                                            onClick={() => setRenameValue(product.originalName)}
                                            className={`w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-2xl transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                                renameValue.trim() === product.originalName
                                                    ? 'bg-primary-500/15 border border-primary-500/30'
                                                    : 'hover:bg-white/50 dark:hover:bg-white/10 border border-transparent'
                                            }`}
                                        >
                                            <span className="font-medium truncate">{product.originalName}</span>
                                            <span className="text-xs shrink-0 text-black/55 dark:text-white/55">
                                                Comprado {product.count} {product.count === 1 ? 'vez' : 'veces'}
                                                {lastPrice > 0 && <> · último {formatCurrency(lastPrice)}</>}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            )}

                            {renameAlreadySame && (
                                <p className="text-sm font-semibold text-danger-500 mt-3">
                                    Ese nombre ya es este mismo producto, no hay nada que cambiar.
                                </p>
                            )}
                            {renameTarget && (
                                <p className="text-sm font-semibold text-primary-600 dark:text-primary-300 mt-3">
                                    Se homologará con «{renameTarget}»: contarán como el mismo producto.
                                </p>
                            )}
                            <p className="text-xs text-black/55 dark:text-white/55 mt-3">
                                El historial no se reescribe; el nombre nuevo se aplica en el análisis y puedes deshacerlo.
                            </p>

                            <div className="flex gap-2 mt-5">
                                <button
                                    type="button"
                                    onClick={() => setRenamingProduct(null)}
                                    disabled={savingAlias}
                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleRenameSave}
                                    disabled={savingAlias || !renameValue.trim() || renameValue.trim() === renamingProduct.name || renameAlreadySame}
                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-primary-500 text-white font-semibold text-sm hover:bg-primary-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                                >
                                    {savingAlias && <Loader2 size={16} className="animate-spin" />}
                                    Guardar
                                </button>
                            </div>
                        </div>
                    </div>
                </>
            )}

            {/* Editor para modificar el precio de una compra histórica */}
            {priceEditor && (
                <>
                    <div
                        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-md animate-fade-in"
                        onClick={closePriceEditor}
                    />
                    <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-0 sm:flex sm:items-center sm:justify-center sm:p-4 pointer-events-none">
                        <div className="glass-strong rounded-t-[2rem] sm:rounded-[2rem] w-full sm:max-w-md mx-auto p-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pointer-events-auto max-h-[92dvh] overflow-y-auto animate-scale-in">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h3 className="text-xl font-bold">Modificar precio</h3>
                                    <p className="text-sm text-black/60 dark:text-white/60 truncate">
                                        {priceEditor.item.name}
                                    </p>
                                    <p className="text-xs text-black/55 dark:text-white/55 mt-0.5">
                                        {priceEditor.displayDate} · {priceEditor.storeName}
                                        {(priceEditor.item.unitPrice || 0) > 0
                                            ? <> · ahora {formatCurrency(priceEditor.item.unitPrice || 0)}</>
                                            : <> · ahora sin precio</>}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={closePriceEditor}
                                    disabled={savingPrice}
                                    className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                    aria-label="Cerrar"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Modo: precio del paquete o precio por kg/L del anaquel */}
                            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-black/5 dark:bg-white/10 mt-4" role="tablist" aria-label="Modo de precio">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={priceMode === 'paquete'}
                                    onClick={() => { setPriceMode('paquete'); setPriceError(''); }}
                                    className={`min-h-[44px] rounded-full text-sm font-semibold transition-all cursor-pointer ${priceMode === 'paquete' ? 'gradient-primary text-white shadow-md' : 'text-black/70 dark:text-white/70'}`}
                                >
                                    Precio del paquete
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={priceMode === 'anaquel'}
                                    onClick={() => { setPriceMode('anaquel'); setPriceError(''); }}
                                    className={`min-h-[44px] rounded-full text-sm font-semibold transition-all cursor-pointer ${priceMode === 'anaquel' ? 'gradient-primary text-white shadow-md' : 'text-black/70 dark:text-white/70'}`}
                                >
                                    Precio por kg / L
                                </button>
                            </div>

                            {priceMode === 'paquete' ? (
                                <div className="mt-4">
                                    <label className="text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55" htmlFor="historical-price">
                                        Precio correcto
                                    </label>
                                    <div className="flex items-center gap-2 mt-2">
                                        <input
                                            id="historical-price"
                                            type="text"
                                            inputMode="decimal"
                                            value={priceValue}
                                            onChange={(e) => { setPriceValue(e.target.value); setPriceError(''); }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handlePriceSave();
                                                if (e.key === 'Escape') closePriceEditor();
                                            }}
                                            placeholder="0,00"
                                            className="input-field flex-1 !py-3.5 text-2xl font-bold text-center"
                                            autoFocus
                                        />
                                        <span className="text-xl text-black/55 dark:text-white/55">€</span>
                                    </div>
                                </div>
                            ) : (
                                <div className="mt-4 space-y-3">
                                    <p className="text-xs text-black/55 dark:text-white/55">
                                        Copia el precio por kilo o litro que decía el anaquel y el tamaño de la presentación. Calculamos el precio del paquete.
                                    </p>
                                    <div>
                                        <label className="text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55" htmlFor="historical-anaquel-price">
                                            Precio por {anaquelBaseUnit} en el anaquel
                                        </label>
                                        <div className="flex items-center gap-2 mt-2">
                                            <input
                                                id="historical-anaquel-price"
                                                type="text"
                                                inputMode="decimal"
                                                value={anaquel.pricePer}
                                                onChange={(e) => { setAnaquel(a => ({ ...a, pricePer: e.target.value })); setPriceError(''); }}
                                                placeholder="0,00"
                                                className="input-field flex-1 !py-3 text-xl font-bold text-center"
                                                autoFocus
                                            />
                                            <span className="text-black/55 dark:text-white/55">€ / {anaquelBaseUnit}</span>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55" htmlFor="historical-anaquel-size">
                                            Tamaño de la presentación
                                        </label>
                                        <div className="flex items-center gap-2 mt-2">
                                            <input
                                                id="historical-anaquel-size"
                                                type="text"
                                                inputMode="decimal"
                                                value={anaquel.size}
                                                onChange={(e) => { setAnaquel(a => ({ ...a, size: e.target.value })); setPriceError(''); }}
                                                placeholder="750"
                                                className="input-field flex-1 !py-3 text-xl font-bold text-center"
                                            />
                                            <div className="flex gap-1">
                                                {(['g', 'kg', 'ml', 'L'] as const).map(u => (
                                                    <button
                                                        key={u}
                                                        type="button"
                                                        onClick={() => setAnaquel(a => ({ ...a, sizeUnit: u }))}
                                                        className={`min-w-[44px] min-h-[44px] px-3 rounded-full text-sm font-semibold transition-all cursor-pointer ${anaquel.sizeUnit === u ? 'gradient-primary text-white shadow-md' : 'glass text-black/70 dark:text-white/70'}`}
                                                    >
                                                        {u}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                    <p className="text-center">
                                        <span className="text-2xl font-bold text-accent-600 dark:text-accent-400">{formatCurrency(anaquelPackagePrice)}</span>
                                        <span className="block text-xs text-black/55 dark:text-white/55 mt-0.5">
                                            {formatCurrency(parsePriceInput(anaquel.pricePer))} / {anaquelBaseUnit} × {anaquel.size || 0} {anaquel.sizeUnit}
                                        </span>
                                    </p>
                                </div>
                            )}

                            {priceError && (
                                <p className="text-sm font-semibold text-danger-500 mt-3">{priceError}</p>
                            )}
                            <p className="text-xs text-black/55 dark:text-white/55 mt-3">
                                Solo cambia esta compra; las demás compras del producto no se tocan.
                            </p>

                            <div className="flex gap-2 mt-5">
                                <button
                                    type="button"
                                    onClick={closePriceEditor}
                                    disabled={savingPrice}
                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handlePriceSave}
                                    disabled={savingPrice}
                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-primary-500 text-white font-semibold text-sm hover:bg-primary-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                                >
                                    {savingPrice && <Loader2 size={16} className="animate-spin" />}
                                    Guardar
                                </button>
                            </div>

                            {/* Dejar sin precio: explícito y con confirmación */}
                            {(priceEditor.item.unitPrice || 0) > 0 && (
                                <div className="mt-4 pt-4 border-t border-black/10 dark:border-white/10">
                                    {!confirmingNoPrice ? (
                                        <button
                                            type="button"
                                            onClick={() => setConfirmingNoPrice(true)}
                                            disabled={savingPrice}
                                            className="w-full min-h-[44px] px-4 rounded-full text-sm font-semibold text-danger-500 hover:bg-danger-500/10 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                        >
                                            Dejar sin precio
                                        </button>
                                    ) : (
                                        <div>
                                            <p className="text-sm text-center text-black/70 dark:text-white/70">
                                                Esta compra dejará de contar en los cálculos. Podrás ponerle precio después desde aquí.
                                            </p>
                                            <div className="flex gap-2 mt-3">
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmingNoPrice(false)}
                                                    disabled={savingPrice}
                                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                                                >
                                                    Mejor no
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={handleNoPrice}
                                                    disabled={savingPrice}
                                                    className="flex-1 min-h-[44px] px-4 rounded-full bg-danger-500 text-white font-semibold text-sm hover:bg-danger-600 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                                                >
                                                    {savingPrice && <Loader2 size={16} className="animate-spin" />}
                                                    Sí, sin precio
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};
