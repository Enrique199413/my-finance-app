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
    const totalSpent = items.reduce((sum, item) => sum + (item.amount || 0), 0);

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

    // Posibles duplicados: solo sugerencias, decide el usuario
    const duplicateSuggestions = useMemo(() => {
        if (!aliasesReady) return [];
        const listDate = (item: ShoppingListItem) => {
            const list = completedLists.find(l => l.id === item.listId);
            return (list?.completedAt || item.createdAt).getTime();
        };
        const lastPrice = (groupItems: ShoppingListItem[]) => {
            const priced = groupItems
                .filter(i => (i.unitPrice || 0) > 0)
                .sort((a, b) => listDate(a) - listDate(b));
            return priced.length > 0 ? (priced[priced.length - 1].unitPrice || 0) : 0;
        };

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
                    lastPriceA: lastPrice(a.items),
                    lastPriceB: lastPrice(b.items),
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

    const persistAliasData = async (next: ProductAliasData, successMessage: string) => {
        setSavingAlias(true);
        try {
            await saveProductAliases(familyId, next);
            setAliasData(next);
            setChoosingPair(null);
            toast.success(successMessage);
        } catch (error) {
            console.error('Error saving product aliases:', error);
            toast.error('No se pudo guardar. Inténtalo de nuevo.');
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

    const selectProduct = (name: string) => {
        setSelectedProductName(name);
        setSearchQuery(name);
    };

    // Derived Stats
    let avgPrice = 0;
    let minPrice = 0;
    let maxPrice = 0;

    if (chartData.length > 0) {
        const prices = chartData.map(d => d.price).filter(p => p > 0);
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
                            <button
                                key={p.originalName}
                                onClick={() => selectProduct(p.originalName)}
                                className="w-full text-left px-5 py-3.5 hover:bg-white/50 dark:hover:bg-white/10 transition-colors flex justify-between items-center gap-3 cursor-pointer"
                            >
                                <span className="font-medium truncate">{p.originalName}</span>
                                <span className="text-xs shrink-0 text-black/60 dark:text-white/60 bg-black/5 dark:bg-white/10 px-2.5 py-1 rounded-full">
                                    Comprado {p.count} {p.count === 1 ? 'vez' : 'veces'}
                                </span>
                            </button>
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
                                    <button
                                        key={c.name}
                                        onClick={() => selectProduct(c.name)}
                                        className="w-full text-left px-3 py-2.5 rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                                    >
                                        <span className="min-w-0">
                                            <span className="block font-medium truncate">{c.name}</span>
                                            <span className="block text-xs text-black/55 dark:text-white/55">
                                                {formatCurrency(c.first)} → {formatCurrency(c.last)}
                                            </span>
                                        </span>
                                        <span className="shrink-0 font-bold text-danger-500">▲ {c.percent.toFixed(0)}%</span>
                                    </button>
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
                                    <button
                                        key={c.name}
                                        onClick={() => selectProduct(c.name)}
                                        className="w-full text-left px-3 py-2.5 rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                                    >
                                        <span className="min-w-0">
                                            <span className="block font-medium truncate">{c.name}</span>
                                            <span className="block text-xs text-black/55 dark:text-white/55">
                                                {formatCurrency(c.first)} → {formatCurrency(c.last)}
                                            </span>
                                        </span>
                                        <span className="shrink-0 font-bold text-accent-600 dark:text-accent-400">▼ {Math.abs(c.percent).toFixed(0)}%</span>
                                    </button>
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
                                                <p className="font-medium truncate">{group.originalName}</p>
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
                                    <button
                                        key={p.originalName}
                                        onClick={() => selectProduct(p.originalName)}
                                        className="w-full text-left px-3 py-2.5 rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors flex justify-between items-center gap-3 cursor-pointer"
                                    >
                                        <span className="font-medium truncate">{p.originalName}</span>
                                        <span className="text-xs font-bold shrink-0 bg-primary-500/15 text-primary-600 dark:text-primary-300 px-2.5 py-1 rounded-full">
                                            x{p.count}
                                        </span>
                                    </button>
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
                                    <button
                                        key={p.originalName}
                                        onClick={() => selectProduct(p.originalName)}
                                        className="w-full text-left px-3 py-2.5 rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors cursor-pointer"
                                    >
                                        <span className="font-medium truncate block">{p.originalName}</span>
                                    </button>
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
                            <button
                                key={p.originalName}
                                onClick={() => selectProduct(p.originalName)}
                                className="text-sm px-3.5 py-2 rounded-full bg-white/50 dark:bg-white/10 hover:bg-white/80 dark:hover:bg-white/20 border border-white/50 dark:border-white/10 transition-colors flex items-center gap-2 cursor-pointer"
                            >
                                <span>{p.originalName}</span>
                                {p.count > 1 && (
                                    <span className="text-[10px] font-bold bg-primary-500/15 px-1.5 py-0.5 rounded-md text-primary-600 dark:text-primary-300">
                                        {p.count}
                                    </span>
                                )}
                            </button>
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
                        <h2 className="text-2xl font-bold ml-1 truncate">{selectedGroup.originalName}</h2>
                    </div>

                    {/* Stats Header */}
                    <div className="grid grid-cols-3 gap-3 sm:gap-4">
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-black/55 dark:text-white/55 mb-1">Precio promedio</p>
                            <p className="text-lg sm:text-2xl font-bold truncate">{formatCurrency(avgPrice)}</p>
                        </div>
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-accent-600 dark:text-accent-400 mb-1 flex items-center gap-1">
                                <TrendingDown size={14} /> Mejor precio
                            </p>
                            <p className="text-lg sm:text-2xl font-bold text-accent-600 dark:text-accent-400 truncate">{formatCurrency(minPrice)}</p>
                        </div>
                        <div className="card !p-4 sm:!p-5">
                            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-danger-600 dark:text-danger-400 mb-1 flex items-center gap-1">
                                <TrendingUp size={14} /> Más alto
                            </p>
                            <p className="text-lg sm:text-2xl font-bold text-danger-500 truncate">{formatCurrency(maxPrice)}</p>
                        </div>
                    </div>

                    {/* Chart */}
                    <div className="card !p-4 sm:!p-5">
                        <h3 className="font-bold text-lg mb-4">Evolución de precio</h3>
                        {chartData.filter(d => d.price > 0).length < 2 ? (
                            <p className="text-sm text-black/60 dark:text-white/60 py-8 text-center">
                                Solo hay un precio registrado de este producto. Cuando lo compres otra vez, aquí verás su evolución.
                            </p>
                        ) : (
                            <div className="h-[260px] sm:h-[320px] w-full text-black/60 dark:text-white/60">
                                <ResponsiveContainer width="100%" height="100%">
                                    <LineChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 5 }}>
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
                                Si un producto se agrupó mal por error tipográfico (ej. "tomate chrry"), pulsa el lápiz para corregirlo.
                            </p>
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
                                        <div className="text-right shrink-0">
                                            <p className="font-bold text-primary-600 dark:text-primary-400">
                                                {formatCurrency(d.price)}
                                            </p>
                                            <p className="text-xs text-black/55 dark:text-white/55">
                                                {d.quantity} {d.unit}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
