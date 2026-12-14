import { motion, AnimatePresence } from 'framer-motion';
import { useConfirm } from '../context/ConfirmContext';
import { useState, useEffect, useRef } from 'react';
import { useFamily } from '../context/FamilyContext';
import {
    subscribeToShoppingLists,
    subscribeToShoppingListItems,
    createShoppingList,
    addShoppingListItem,
    updateShoppingListItem,
    completeShoppingList,
    deleteShoppingList,
    deleteShoppingListItem,
    getCompletedListsHistory,
    getItemsForListsOnce
} from '../services/shopping.service';
import type { ShoppingList, ShoppingListItem } from '../types';
import {
    ShoppingCart, Plus, Check, Trash2, ArrowRight, X, ArrowLeft, TrendingUp, Minus, ChevronDown
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PriceAnalysis } from '../components/shopping/PriceAnalysis';

export default function ShoppingListsPage() {
    const { confirm } = useConfirm();
    const { family, updateFamily } = useFamily();
    const [lists, setLists] = useState<ShoppingList[]>([]);
    const [items, setItems] = useState<ShoppingListItem[]>([]);
    const [activeListId, setActiveListId] = useState<string | null>(null);

    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState<'lists' | 'analysis'>('lists');
    const [showChecked, setShowChecked] = useState(false);
    const [newItemName, setNewItemName] = useState('');
    const [newItemAmount, setNewItemAmount] = useState('');
    const [newItemQuantity, setNewItemQuantity] = useState('1');
    const [newItemUnit, setNewItemUnit] = useState('pza');
    const [historyProducts, setHistoryProducts] = useState<{ name: string; unitPrice: number; unit: string }[]>([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [newListName, setNewListName] = useState('');
    const [newListBudget, setNewListBudget] = useState('');

    // Checkout Modal State
    const [showCheckoutModal, setShowCheckoutModal] = useState(false);
    // Aviso de productos comprados sin precio: bloquea el cierre
    const [showZeroPriceSheet, setShowZeroPriceSheet] = useState(false);
    const [checkoutStoreName, setCheckoutStoreName] = useState('');

    // Welcome Wizard State
    const [showWelcomeWizard, setShowWelcomeWizard] = useState(false);
    const [dontShowAgain, setDontShowAgain] = useState(false);

    // To track auto-selection
    const hasAutoSelected = useRef(false);

    // Inline Item Editing State
    const [editingItemId, setEditingItemId] = useState<string | null>(null);
    const [editingFields, setEditingFields] = useState<{
        name: string;
        quantity: string;
        unitPrice: string;
        unit: string;
    }>({ name: '', quantity: '1', unitPrice: '0', unit: 'pza' });
    // Modo anaquel: precio por kg/L del anaquel × tamaño de la presentación
    const [priceMode, setPriceMode] = useState<'paquete' | 'anaquel'>('paquete');
    const [anaquel, setAnaquel] = useState<{ pricePer: string; size: string; sizeUnit: 'g' | 'kg' | 'ml' | 'L' }>({
        pricePer: '', size: '', sizeUnit: 'g',
    });

    const defaultUnits = ['pza', 'kg', 'g', 'L', 'ml', 'paq', 'caja'];
    const UNIT_OPTIONS = family?.shoppingListUnits || defaultUnits;

    useEffect(() => {
        const hasDismissed = localStorage.getItem('hideSuperWelcome') === 'true';
        if (family && family.shoppingListUnits === undefined && !hasDismissed) {
            setShowWelcomeWizard(true);
        } else {
            setShowWelcomeWizard(false);
        }
    }, [family]);

    useEffect(() => {
        if (!family) return;
        const unsub = subscribeToShoppingLists(family.id, (fetchedLists) => {
            setLists(fetchedLists);
            // Auto select a pending list if none is selected (only once)
            if (!activeListId && !hasAutoSelected.current) {
                const pending = fetchedLists.find(l => l.status === 'pending');
                if (pending) {
                    setActiveListId(pending.id);
                    hasAutoSelected.current = true;
                }
            }
        });
        return () => unsub();
    }, [family, activeListId]);

    useEffect(() => {
        if (!family || !activeListId) return;
        const unsub = subscribeToShoppingListItems(family.id, activeListId, (fetchedItems) => {
            setItems(fetchedItems);
        });
        return () => unsub();
    }, [family, activeListId]);

    // Productos ya comprados (listas completadas) para sugerir al añadir
    useEffect(() => {
        if (!family) return;
        let cancelled = false;
        (async () => {
            try {
                const history = await getCompletedListsHistory(family.id);
                const pastItems = await getItemsForListsOnce(family.id, history.map(l => l.id));
                const byName = new Map<string, { name: string; unitPrice: number; unit: string }>();
                for (const item of pastItems) {
                    const key = item.name.trim().toLowerCase();
                    if (!key) continue;
                    byName.set(key, {
                        name: item.name.trim(),
                        unitPrice: item.unitPrice || 0,
                        unit: item.unit || 'pza',
                    });
                }
                if (!cancelled) setHistoryProducts([...byName.values()].sort((a, b) => a.name.localeCompare(b.name)));
            } catch {
                // Sin historial no pasa nada: se añade como nuevo
            }
        })();
        return () => { cancelled = true; };
    }, [family]);

    const activeList = lists.find(l => l.id === activeListId);

    useEffect(() => {
        if (!editingItemId) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setEditingItemId(null); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [editingItemId]);

    // Sort logic
    const pendingLists = lists.filter(l => l.status === 'pending');
    const completedLists = lists.filter(l => l.status === 'completed');

    const handleCreateList = async () => {
        if (!family || !newListName.trim()) return;
        setLoading(true);
        try {
            const listId = await createShoppingList(family.id, newListName.trim(), parseFloat(newListBudget) || undefined);
            setActiveListId(listId);
            setNewListName('');
            setNewListBudget('');
            toast.success('Lista creada');
        } catch (err) {
            toast.error('Error al crear lista');
        } finally {
            setLoading(false);
        }
    };

    const suggestions = newItemName.trim().length >= 1
        ? historyProducts
            .filter(prod => prod.name.toLowerCase().includes(newItemName.trim().toLowerCase()))
            .filter(prod => !items.some(i => i.name.trim().toLowerCase() === prod.name.toLowerCase()))
            .slice(0, 6)
        : [];

    const handleAddFromHistory = async (prod: { name: string; unitPrice: number; unit: string }) => {
        if (!family || !activeListId) return;
        try {
            await addShoppingListItem(family.id, activeListId, prod.name, prod.unitPrice, 1, prod.unit);
            setNewItemName('');
            setShowSuggestions(false);
            toast.success(`${prod.name} añadido`);
        } catch {
            toast.error('Error al añadir producto');
        }
    };

    const handleAddItem = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!family || !activeListId || !newItemName.trim()) return;

        const qty = parseFloat(newItemQuantity) || 1;
        const price = parseFloat(newItemAmount) || 0;

        try {
            await addShoppingListItem(
                family.id,
                activeListId,
                newItemName.trim(),
                price,
                qty,
                newItemUnit || undefined
            );
            setNewItemName('');
            setNewItemAmount('');
            setNewItemQuantity('1');
            setNewItemUnit('pza');
        } catch (err) {
            toast.error('Error al agregar ítem');
        }
    };

    const handleToggleItem = async (item: ShoppingListItem) => {
        if (!family || !activeListId) return;
        try {
            await updateShoppingListItem(family.id, activeListId, item.id, {
                isChecked: !item.isChecked
            });
        } catch (err) {
            toast.error('Error al actualizar ítem');
        }
    };

    const handleDeleteItem = async (itemId: string) => {
        if (!family || !activeListId) return;
        try {
            await deleteShoppingListItem(family.id, activeListId, itemId);
        } catch (err) {
            toast.error('Error al eliminar ítem');
        }
    }

    const handleDeleteList = async (listId: string) => {
        if (!family) return;
        if (!(await confirm('¿Seguro que deseas eliminar esta lista?'))) return;
        try {
            await deleteShoppingList(family.id, listId);
            if (activeListId === listId) setActiveListId(null);
            toast.success('Lista eliminada');
        } catch (err) {
            toast.error('Error al eliminar lista');
        }
    }

    // Precio efectivo de un item: unitPrice, con amount como respaldo
    // de datos antiguos. Sin precio (0, nulo o ausente) no puede pasar
    // al historial, porque el análisis calcularía subidas desde 0.
    const itemPrice = (item: ShoppingListItem) => item.unitPrice ?? item.amount ?? 0;
    const unpricedCheckedItems = items.filter(i => i.isChecked && !(itemPrice(i) > 0));

    const promptCompleteList = async () => {
        if (!family || !activeListId || !activeList) return;

        // Solo bloquean los marcados: son los que quedan en el historial.
        // Los no marcados se mueven a la lista de pendientes.
        if (unpricedCheckedItems.length > 0) {
            setShowZeroPriceSheet(true);
            return;
        }

        const uncheckedItems = items.filter(i => !i.isChecked);

        let confirmMessage = "¿Confirmar compra?";
        if (uncheckedItems.length > 0) {
            confirmMessage = `Faltan comprar ${uncheckedItems.length} artículos. ¿Terminar compra y pasarlos a una siguiente lista?`;
        }

        if (!(await confirm(confirmMessage))) return;
        setShowCheckoutModal(true);
    };

    const handleCompleteList = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!family || !activeListId || !activeList || !checkoutStoreName.trim()) return;
        if (unpricedCheckedItems.length > 0) {
            setShowCheckoutModal(false);
            setShowZeroPriceSheet(true);
            return;
        }

        setLoading(true);
        try {
            await completeShoppingList(family.id, activeListId, activeList.name, checkoutStoreName.trim());
            toast.success('Compra completada');
            setActiveListId(null); // will auto fallback to pending
            setShowCheckoutModal(false);
            setCheckoutStoreName('');
        } catch (err) {
            toast.error('Error al completar la compra');
        } finally {
            setLoading(false);
        }
    };

    const submitInlineEdit = async (itemId: string) => {
        if (!family || !activeListId) return;
        const qty = parseFloat(editingFields.quantity) || 1;
        const price = parseFloat(editingFields.unitPrice) || 0;
        const newName = editingFields.name.trim();

        if (!newName) {
            toast.error('El nombre no puede estar vacío');
            return;
        }

        const finalPrice = priceMode === 'anaquel' ? anaquelPackagePrice : price;
        const finalUnit = priceMode === 'anaquel' ? 'pza' : editingFields.unit;

        try {
            await updateShoppingListItem(family.id, activeListId, itemId, {
                name: newName,
                quantity: qty,
                unitPrice: finalPrice,
                unit: finalUnit,
                amount: qty * finalPrice,
            });
        } catch (err) {
            toast.error('Error al actualizar ítem');
        }
        setEditingItemId(null);
    };

    const cancelInlineEdit = () => {
        setEditingItemId(null);
    };

    const startInlineEdit = (item: ShoppingListItem) => {
        if (activeList?.status !== 'pending') return;
        setEditingItemId(item.id);
        setEditingFields({
            name: item.name,
            quantity: (item.quantity ?? 1).toString(),
            unitPrice: (item.unitPrice ?? item.amount).toString(),
            unit: item.unit ?? 'pza',
        });
        setPriceMode('paquete');
        setAnaquel({ pricePer: '', size: '', sizeUnit: 'g' });
    };

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('es-MX', {
            style: 'currency',
            currency: family?.currency || 'EUR'
        }).format(amount);
    };

    const listTotal = items.reduce((sum, item) => sum + (item.amount || 0), 0);
    const totalEstimate = activeList?.budget || listTotal;
    const totalSelected = items.filter(i => i.isChecked).reduce((sum, item) => sum + (item.amount || 0), 0);
    const budget = activeList?.budget || 0;
    const budgetRemaining = budget - totalSelected;
    const overBudget = budget > 0 && budgetRemaining < 0;
    const progressPercent = totalEstimate === 0 ? 0 : Math.min(100, Math.round((totalSelected / totalEstimate) * 100));

    const pendingItems = items.filter(i => !i.isChecked);
    const checkedItems = items.filter(i => i.isChecked);
    const editingItem = items.find(i => i.id === editingItemId) ?? null;
    const sheetQty = parseFloat(editingFields.quantity) || 0;
    const sheetPrice = parseFloat(editingFields.unitPrice) || 0;
    const anaquelBaseUnit = (anaquel.sizeUnit === 'g' || anaquel.sizeUnit === 'kg') ? 'kg' : 'L';
    const anaquelFactor = (anaquel.sizeUnit === 'g' || anaquel.sizeUnit === 'ml') ? 0.001 : 1;
    const anaquelPackagePrice = Math.round((parseFloat(anaquel.pricePer) || 0) * (parseFloat(anaquel.size) || 0) * anaquelFactor * 100) / 100;

    const stepQuantity = (delta: number) => {
        const step = ['kg', 'L'].includes(editingFields.unit) ? 0.1 : 1;
        const next = Math.max(0, Math.round(((parseFloat(editingFields.quantity) || 0) + delta * step) * 100) / 100);
        setEditingFields(f => ({ ...f, quantity: String(next) }));
    };

    // Get unique store names for autocomplete
    const uniqueStores = Array.from(new Set(completedLists.map(l => l.storeName).filter(Boolean))) as string[];

    const renderItemRow = (item: ShoppingListItem) => (
        <div
            key={item.id}
            className={`flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-2xl transition-colors ${item.isChecked ? 'opacity-60' : 'hover:bg-white/40 dark:hover:bg-white/5'}`}
        >
            <button
                onClick={() => activeList?.status === 'pending' && handleToggleItem(item)}
                disabled={activeList?.status === 'completed'}
                aria-label={item.isChecked ? `Desmarcar ${item.name}` : `Marcar ${item.name}`}
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border-2 transition-colors cursor-pointer ${item.isChecked ? 'bg-accent-500 border-accent-500 text-white' : 'border-black/25 dark:border-white/35 hover:border-accent-500'}`}
            >
                {item.isChecked && <Check size={16} strokeWidth={3} />}
            </button>

            <button
                type="button"
                onClick={() => startInlineEdit(item)}
                className="flex-1 min-w-0 text-left cursor-pointer py-1"
            >
                <span className={`block truncate font-medium ${item.isChecked ? 'line-through text-black/45 dark:text-white/45' : ''}`}>
                    {item.name}
                </span>
                <span className="block text-xs text-black/55 dark:text-white/55">
                    {item.quantity ?? 1} {item.unit ?? 'pza'}
                    {item.unitPrice ? ` · ${formatCurrency(item.unitPrice)} / ${item.unit ?? 'pza'}` : ''}
                </span>
            </button>

            <button
                type="button"
                onClick={() => startInlineEdit(item)}
                className={`shrink-0 text-base font-semibold px-2 py-2 rounded-xl cursor-pointer ${item.isChecked ? 'text-black/45 dark:text-white/45' : ''}`}
                aria-label={`Editar precio de ${item.name}`}
            >
                {formatCurrency(item.amount)}
            </button>
        </div>
    );

    return (
        <div className="relative w-full max-w-5xl mx-auto h-full flex flex-col gap-6">
            {/* Header / Tabs */}
            <div className="flex items-center justify-between flex-wrap gap-4">
                <h1 className="text-3xl font-bold flex items-center gap-2">
                    <ShoppingCart className="text-primary-500" size={30} />
                    Súper
                </h1>

                <div className="flex glass rounded-full p-1 relative">
                    <button
                        onClick={() => setActiveTab('lists')}
                        className={`relative px-5 py-2 text-sm font-semibold rounded-full transition-all cursor-pointer z-10 ${activeTab === 'lists' ? 'text-white' : 'text-black/60 dark:text-white/60'}`}
                    >
                        {activeTab === 'lists' && (
                            <motion.div
                                layoutId="super-tab-indicator"
                                className="absolute inset-0 gradient-primary shadow-md rounded-full -z-10"
                                transition={{ type: 'spring', bounce: 0.2, duration: 0.5 }}
                            />
                        )}
                        Listas
                    </button>
                    <button
                        onClick={() => setActiveTab('analysis')}
                        className={`relative px-5 py-2 text-sm font-semibold rounded-full transition-all cursor-pointer flex items-center gap-2 z-10 ${activeTab === 'analysis' ? 'text-white' : 'text-black/60 dark:text-white/60'}`}
                    >
                        {activeTab === 'analysis' && (
                            <motion.div
                                layoutId="super-tab-indicator"
                                className="absolute inset-0 gradient-primary shadow-md rounded-full -z-10"
                                transition={{ type: 'spring', bounce: 0.2, duration: 0.5 }}
                            />
                        )}
                        <TrendingUp size={16} />
                        Análisis
                    </button>
                </div>
            </div>

            <div className="relative w-full flex flex-col flex-1 min-h-0">
                <AnimatePresence mode="wait">
                    {activeTab === 'analysis' ? (
                        <motion.div
                            key="analysis"
                            initial={{ opacity: 0, x: 20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -20 }}
                            transition={{ duration: 0.2 }}
                            className="w-full flex-1"
                        >
                            <PriceAnalysis familyId={family!.id} completedLists={completedLists} />
                        </motion.div>
                    ) : (
                        <motion.div
                            key="lists"
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 20 }}
                            transition={{ duration: 0.2 }}
                            className="flex flex-col md:flex-row gap-6 flex-1 min-h-0 w-full"
                        >
                            {/* Lists column */}
                            <div className={`w-full md:w-1/3 flex-col gap-4 ${activeListId ? 'hidden md:flex' : 'flex'}`}>
                                <div className="card flex flex-col gap-3">
                                    <input
                                        type="text"
                                        placeholder="Nueva lista (ej. Súper semana...)"
                                        value={newListName}
                                        onChange={e => setNewListName(e.target.value)}
                                        className="input-field"
                                    />
                                    <input
                                        type="number"
                                        placeholder="Presupuesto (opcional)"
                                        value={newListBudget}
                                        onChange={e => setNewListBudget(e.target.value)}
                                        className="input-field text-right"
                                    />
                                    <button
                                        onClick={handleCreateList}
                                        disabled={loading || !newListName.trim()}
                                        className="btn-primary flex items-center justify-center gap-1 w-full disabled:opacity-50"
                                    >
                                        <Plus size={18} /> Crear lista
                                    </button>
                                </div>

                                <div className="flex-1 overflow-y-auto space-y-5 pr-1">
                                    {pendingLists.length > 0 && (
                                        <div>
                                            <h3 className="text-xs font-bold text-black/60 dark:text-white/60 uppercase tracking-wide mb-2 px-1">Activas</h3>
                                            <div className="space-y-2">
                                                {pendingLists.map(list => (
                                                    <button
                                                        key={list.id}
                                                        type="button"
                                                        onClick={() => setActiveListId(list.id)}
                                                        className={`w-full glass rounded-3xl px-4 py-3.5 cursor-pointer transition-all flex justify-between items-center text-left ${activeListId === list.id ? 'ring-2 ring-primary-500' : 'hover:scale-[1.01]'}`}
                                                    >
                                                        <span className="flex flex-col min-w-0">
                                                            <span className="font-semibold truncate">{list.name}</span>
                                                            <span className="text-xs text-black/55 dark:text-white/55">
                                                                {list.createdAt.toLocaleDateString()}
                                                            </span>
                                                        </span>
                                                        {activeListId === list.id && <ArrowRight size={18} className="text-primary-500 shrink-0" />}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {completedLists.length > 0 && (
                                        <details className="group">
                                            <summary className="text-xs font-bold text-black/60 dark:text-white/60 uppercase tracking-wide cursor-pointer select-none flex items-center justify-between outline-none glass rounded-full px-4 py-2.5">
                                                Historial
                                                <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
                                            </summary>
                                            <div className="space-y-2 mt-2">
                                                {completedLists.map(list => (
                                                    <div
                                                        key={list.id}
                                                        onClick={() => setActiveListId(list.id)}
                                                        className={`glass rounded-3xl px-4 py-3 opacity-70 cursor-pointer transition-all flex justify-between items-center ${activeListId === list.id ? 'ring-2 ring-gray-400' : 'hover:opacity-100'}`}
                                                    >
                                                        <div className="flex flex-col min-w-0">
                                                            <span className="font-semibold text-sm truncate">{list.name}</span>
                                                            <span className="text-xs text-black/55 dark:text-white/55">
                                                                {list.completedAt?.toLocaleDateString()}
                                                                {list.storeName ? ` · ${list.storeName}` : ''}
                                                            </span>
                                                        </div>
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); handleDeleteList(list.id); }}
                                                            className="p-2 rounded-full hover:bg-danger-500/10 text-danger-500 shrink-0"
                                                            aria-label={`Eliminar ${list.name}`}
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        </details>
                                    )}
                                </div>
                            </div>

                            {/* Active list */}
                            <div className={`w-full md:flex-1 glass-strong rounded-[2rem] min-h-[500px] flex-col relative overflow-hidden ${!activeListId ? 'hidden md:flex' : 'flex'}`}>
                                {!activeList ? (
                                    <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-black/60 dark:text-white/60">
                                        <ShoppingCart size={52} className="mb-4 opacity-50" />
                                        <h2 className="text-lg font-semibold">Selecciona o crea una lista</h2>
                                        <p className="text-sm max-w-sm mt-2">Agrega los insumos que necesitas y sincroniza el tachado en tiempo real con tu familia.</p>
                                    </div>
                                ) : (
                                    <>
                                        <div className="px-5 pt-5 pb-4 flex flex-col gap-3">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <button onClick={() => setActiveListId(null)} className="md:hidden p-2 -ml-2 rounded-full hover:bg-white/50 dark:hover:bg-white/10 transition-colors" aria-label="Volver a listas">
                                                        <ArrowLeft size={22} />
                                                    </button>
                                                    <div className="min-w-0">
                                                        <h2 className="text-2xl font-bold flex items-center gap-2 truncate">
                                                            {activeList.status === 'completed' && <Check className="text-accent-500 shrink-0" />}
                                                            {activeList.name}
                                                        </h2>
                                                        <p className="text-sm text-black/60 dark:text-white/60">
                                                            {items.length === 0
                                                                ? 'Lista vacía'
                                                                : pendingItems.length === 0
                                                                    ? 'Todo en el carro'
                                                                    : `Quedan ${pendingItems.length} de ${items.length}`}
                                                        </p>
                                                    </div>
                                                </div>
                                                {activeList.status === 'pending' && (
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        <button
                                                            onClick={() => handleDeleteList(activeList.id)}
                                                            className="p-2.5 rounded-full text-danger-500 hover:bg-danger-500/10 transition-colors"
                                                            title="Eliminar lista"
                                                            aria-label="Eliminar lista"
                                                        >
                                                            <Trash2 size={20} />
                                                        </button>
                                                        <button
                                                            onClick={promptCompleteList}
                                                            disabled={loading || items.length === 0}
                                                            className="btn-primary flex items-center gap-2 disabled:opacity-50"
                                                        >
                                                            <Check size={18} />
                                                            Terminar
                                                        </button>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                                                <div className={`${overBudget ? 'bg-danger-500' : 'bg-accent-500'} h-full rounded-full transition-all duration-500 ease-out`} style={{ width: `${progressPercent}%` }} />
                                            </div>

                                            {budget > 0 ? (
                                                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
                                                    <span className="text-black/60 dark:text-white/60">
                                                        Presupuesto{' '}
                                                        <span className="font-bold text-base text-black dark:text-white">{formatCurrency(budget)}</span>
                                                    </span>
                                                    <span className="text-black/60 dark:text-white/60">
                                                        En el carro{' '}
                                                        <span className={`font-bold text-base ${overBudget ? 'text-danger-500' : 'text-accent-600 dark:text-accent-400'}`}>{formatCurrency(totalSelected)}</span>
                                                    </span>
                                                    <span className={`font-semibold ${overBudget ? 'text-danger-500' : 'text-accent-600 dark:text-accent-400'}`}>
                                                        {overBudget
                                                            ? `Te pasaste por ${formatCurrency(Math.abs(budgetRemaining))}`
                                                            : `Te quedan ${formatCurrency(budgetRemaining)}`}
                                                    </span>
                                                </div>
                                            ) : (
                                                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
                                                    <span className="text-black/60 dark:text-white/60">
                                                        Llevas en el carro{' '}
                                                        <span className="font-bold text-xl text-accent-600 dark:text-accent-400">{formatCurrency(totalSelected)}</span>
                                                    </span>
                                                    {listTotal > 0 && (
                                                        <span className="text-black/60 dark:text-white/60">
                                                            Total de la lista{' '}
                                                            <span className="font-bold text-base text-black dark:text-white">{formatCurrency(listTotal)}</span>
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Items */}
                                        <div className="flex-1 overflow-y-auto px-3 pb-3">
                                            {items.length === 0 ? (
                                                <div className="text-center py-12 text-black/60 dark:text-white/60">
                                                    La lista está vacía. Añade el primer producto abajo.
                                                </div>
                                            ) : (
                                                <div className="space-y-1">
                                                    {pendingItems.map(renderItemRow)}

                                                    {checkedItems.length > 0 && (
                                                        <div className="pt-2">
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowChecked(v => !v)}
                                                                className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-sm font-semibold text-black/60 dark:text-white/60 hover:bg-white/40 dark:hover:bg-white/5 transition-colors cursor-pointer"
                                                            >
                                                                <span className="flex items-center gap-2">
                                                                    <Check size={16} className="text-accent-500" />
                                                                    En el carro ({checkedItems.length})
                                                                </span>
                                                                <ChevronDown size={18} className={`transition-transform ${showChecked ? 'rotate-180' : ''}`} />
                                                            </button>
                                                            {showChecked && (
                                                                <div className="space-y-1 mt-1">
                                                                    {checkedItems.map(renderItemRow)}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Add item: one field, price via the sheet */}
                                        {activeList.status === 'pending' && (
                                            <div className="p-4 pt-2 relative">
                                                {showSuggestions && suggestions.length > 0 && (
                                                    <div className="absolute bottom-full left-4 right-4 mb-2 glass-strong rounded-3xl overflow-hidden z-30 animate-scale-in">
                                                        <p className="px-5 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-black/50 dark:text-white/50">
                                                            Ya lo has comprado
                                                        </p>
                                                        {suggestions.map(prod => (
                                                            <button
                                                                key={prod.name}
                                                                type="button"
                                                                onClick={() => handleAddFromHistory(prod)}
                                                                className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left hover:bg-white/50 dark:hover:bg-white/10 transition-colors cursor-pointer"
                                                            >
                                                                <span className="font-medium truncate">{prod.name}</span>
                                                                <span className="text-sm text-black/60 dark:text-white/60 shrink-0">
                                                                    {prod.unitPrice > 0 ? `${formatCurrency(prod.unitPrice)} / ${prod.unit}` : prod.unit}
                                                                </span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                                <form onSubmit={handleAddItem} className="flex gap-2 items-center">
                                                    <input
                                                        type="text"
                                                        placeholder="Añadir producto…"
                                                        value={newItemName}
                                                        onChange={e => { setNewItemName(e.target.value); setShowSuggestions(true); }}
                                                        onFocus={() => setShowSuggestions(true)}
                                                        onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                                                        className="input-field flex-1 !py-3.5 !rounded-full !px-5 text-base"
                                                    />
                                                    <button
                                                        type="submit"
                                                        disabled={!newItemName.trim() || loading}
                                                        className="btn-primary !rounded-full w-12 h-12 !p-0 flex items-center justify-center shrink-0 disabled:opacity-50"
                                                        aria-label="Añadir producto"
                                                    >
                                                        <Plus size={24} />
                                                    </button>
                                                </form>
                                                <p className="text-xs text-black/50 dark:text-white/50 mt-2 px-2">
                                                    Toca un producto o su precio para ajustar cantidad y precio.
                                                </p>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            {/* Price calculator sheet */}
            <AnimatePresence>
                {editingItem && (
                    <>
                        <motion.div
                            key="sheet-backdrop"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={cancelInlineEdit}
                            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-md"
                        />
                        <motion.div
                            key="sheet"
                            initial={{ y: '100%' }}
                            animate={{ y: 0 }}
                            exit={{ y: '100%' }}
                            transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
                            className="fixed inset-x-0 bottom-0 z-50 sm:inset-0 sm:flex sm:items-center sm:justify-center sm:p-4 pointer-events-none"
                        >
                            <div className="glass-strong rounded-t-[2rem] sm:rounded-[2rem] w-full sm:max-w-md mx-auto p-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pointer-events-auto max-h-[92dvh] overflow-y-auto">
                                <div className="w-10 h-1.5 rounded-full bg-black/20 dark:bg-white/25 mx-auto mb-4 sm:hidden" />
                                <div className="flex items-start justify-between gap-3 mb-5">
                                    <input
                                        type="text"
                                        value={editingFields.name}
                                        onChange={e => setEditingFields(f => ({ ...f, name: e.target.value }))}
                                        onKeyDown={e => { if (e.key === 'Enter') submitInlineEdit(editingItem.id); }}
                                        className="flex-1 min-w-0 bg-transparent text-2xl font-bold outline-none border-b border-transparent focus:border-primary-400 pb-1"
                                        aria-label="Nombre del producto"
                                    />
                                    <button onClick={cancelInlineEdit} className="p-2 -mr-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10" aria-label="Cerrar">
                                        <X size={22} />
                                    </button>
                                </div>

                                {/* Quantity stepper */}
                                <p className="text-xs font-bold uppercase tracking-wide text-black/55 dark:text-white/55 mb-2">Cantidad</p>
                                <div className="flex items-center justify-between gap-3 mb-4">
                                    <button
                                        type="button"
                                        onClick={() => stepQuantity(-1)}
                                        className="w-14 h-14 rounded-full glass flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                                        aria-label="Quitar uno"
                                    >
                                        <Minus size={26} />
                                    </button>
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        inputMode="decimal"
                                        value={editingFields.quantity}
                                        onChange={e => setEditingFields(f => ({ ...f, quantity: e.target.value }))}
                                        className="w-28 bg-transparent text-center text-4xl font-bold outline-none"
                                        aria-label="Cantidad"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => stepQuantity(1)}
                                        className="w-14 h-14 rounded-full glass flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                                        aria-label="Añadir uno"
                                    >
                                        <Plus size={26} />
                                    </button>
                                </div>

                                {/* Modo de precio */}
                                <div className="grid grid-cols-2 gap-1 p-1 rounded-full glass mb-6" role="tablist" aria-label="Modo de precio">
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={priceMode === 'paquete'}
                                        onClick={() => setPriceMode('paquete')}
                                        className={`py-2.5 rounded-full text-sm font-semibold transition-all cursor-pointer ${priceMode === 'paquete' ? 'gradient-primary text-white shadow-md' : 'text-black/70 dark:text-white/70'}`}
                                    >
                                        Precio del paquete
                                    </button>
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={priceMode === 'anaquel'}
                                        onClick={() => setPriceMode('anaquel')}
                                        className={`py-2.5 rounded-full text-sm font-semibold transition-all cursor-pointer ${priceMode === 'anaquel' ? 'gradient-primary text-white shadow-md' : 'text-black/70 dark:text-white/70'}`}
                                    >
                                        Precio por kg / L
                                    </button>
                                </div>

                                {priceMode === 'paquete' ? (
                                    <>
                                        {/* Unit chips */}
                                        <div className="flex flex-wrap gap-2 mb-6">
                                            {UNIT_OPTIONS.map(u => (
                                                <button
                                                    key={u}
                                                    type="button"
                                                    onClick={() => setEditingFields(f => ({ ...f, unit: u }))}
                                                    className={`px-4 py-2 rounded-full text-sm font-semibold transition-all cursor-pointer ${editingFields.unit === u ? 'gradient-primary text-white shadow-md' : 'glass text-black/70 dark:text-white/70'}`}
                                                >
                                                    {u}
                                                </button>
                                            ))}
                                        </div>

                                        {/* Unit price */}
                                        <p className="text-xs font-bold uppercase tracking-wide text-black/55 dark:text-white/55 mb-2">
                                            Precio por {editingFields.unit}
                                        </p>
                                        <div className="flex items-baseline gap-2 mb-6">
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                inputMode="decimal"
                                                value={editingFields.unitPrice}
                                                onChange={e => setEditingFields(f => ({ ...f, unitPrice: e.target.value }))}
                                                onKeyDown={e => { if (e.key === 'Enter') submitInlineEdit(editingItem.id); }}
                                                className="w-40 bg-transparent text-4xl font-bold outline-none border-b-2 border-primary-400/60 focus:border-primary-500 pb-1"
                                                aria-label="Precio unitario"
                                            />
                                            <span className="text-lg text-black/55 dark:text-white/55">{family?.currency || 'EUR'}</span>
                                        </div>

                                        <div className="flex items-center justify-between mb-6">
                                            <span className="text-sm text-black/60 dark:text-white/60">
                                                {sheetQty} {editingFields.unit} × {formatCurrency(sheetPrice)}
                                            </span>
                                            <span className="text-2xl font-bold">{formatCurrency(sheetQty * sheetPrice)}</span>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <p className="text-sm text-black/60 dark:text-white/60 mb-4">
                                            Copia el precio por kilo o litro que dice el anaquel y el tamaño de la presentación. Calculamos el precio del paquete.
                                        </p>

                                        <p className="text-xs font-bold uppercase tracking-wide text-black/55 dark:text-white/55 mb-2">
                                            Precio por {anaquelBaseUnit} en el anaquel
                                        </p>
                                        <div className="flex items-baseline gap-2 mb-5">
                                            <input
                                                type="number"
                                                step="0.01"
                                                min="0"
                                                inputMode="decimal"
                                                placeholder="5,99"
                                                value={anaquel.pricePer}
                                                onChange={e => setAnaquel(a => ({ ...a, pricePer: e.target.value }))}
                                                className="w-40 bg-transparent text-4xl font-bold outline-none border-b-2 border-primary-400/60 focus:border-primary-500 pb-1"
                                                aria-label={`Precio por ${anaquelBaseUnit}`}
                                            />
                                            <span className="text-lg text-black/55 dark:text-white/55">{family?.currency || 'EUR'} / {anaquelBaseUnit}</span>
                                        </div>

                                        <p className="text-xs font-bold uppercase tracking-wide text-black/55 dark:text-white/55 mb-2">
                                            Tamaño de la presentación
                                        </p>
                                        <div className="flex items-center gap-3 mb-6">
                                            <input
                                                type="number"
                                                step="any"
                                                min="0"
                                                inputMode="decimal"
                                                placeholder="750"
                                                value={anaquel.size}
                                                onChange={e => setAnaquel(a => ({ ...a, size: e.target.value }))}
                                                className="w-32 bg-transparent text-4xl font-bold outline-none border-b-2 border-primary-400/60 focus:border-primary-500 pb-1"
                                                aria-label="Tamaño de la presentación"
                                            />
                                            <div className="flex gap-1.5">
                                                {(['g', 'kg', 'ml', 'L'] as const).map(u => (
                                                    <button
                                                        key={u}
                                                        type="button"
                                                        onClick={() => setAnaquel(a => ({ ...a, sizeUnit: u }))}
                                                        className={`px-3.5 py-2 rounded-full text-sm font-semibold transition-all cursor-pointer ${anaquel.sizeUnit === u ? 'gradient-primary text-white shadow-md' : 'glass text-black/70 dark:text-white/70'}`}
                                                    >
                                                        {u}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="glass rounded-3xl px-5 py-4 mb-6">
                                            <div className="flex items-center justify-between">
                                                <span className="text-sm font-semibold">Precio del paquete</span>
                                                <span className="text-2xl font-bold text-accent-600 dark:text-accent-400">{formatCurrency(anaquelPackagePrice)}</span>
                                            </div>
                                            <p className="text-sm text-black/60 dark:text-white/60 mt-1">
                                                {formatCurrency(parseFloat(anaquel.pricePer) || 0)} / {anaquelBaseUnit} × {anaquel.size || 0} {anaquel.sizeUnit}
                                                {sheetQty !== 1 && <> · {sheetQty} paquetes = {formatCurrency(sheetQty * anaquelPackagePrice)}</>}
                                            </p>
                                        </div>
                                    </>
                                )}

                                <div className="flex gap-3">
                                    <button
                                        type="button"
                                        onClick={() => { handleDeleteItem(editingItem.id); setEditingItemId(null); }}
                                        className="p-3.5 rounded-2xl text-danger-500 hover:bg-danger-500/10 transition-colors"
                                        aria-label="Eliminar producto"
                                    >
                                        <Trash2 size={22} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={cancelInlineEdit}
                                        className="btn-secondary flex-1 !rounded-2xl"
                                    >
                                        Cancelar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => submitInlineEdit(editingItem.id)}
                                        className="btn-primary flex-1 !rounded-2xl flex items-center justify-center gap-2"
                                    >
                                        <Check size={20} /> Guardar
                                    </button>
                                </div>
                            </div>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>

            {/* Welcome Wizard Modal */}
            {showWelcomeWizard && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-fade-in">
                    <div className="glass-strong rounded-[2rem] w-full max-w-sm text-center p-6 space-y-4">
                        <div className="w-16 h-16 bg-primary-100 dark:bg-primary-800/50 text-primary-600 dark:text-primary-400 rounded-full flex items-center justify-center mx-auto mb-2">
                            <ShoppingCart size={32} />
                        </div>
                        <h3 className="text-xl font-bold">¡Bienvenido al Súper!</h3>
                        <p className="text-sm text-black/65 dark:text-white/65">
                            Aquí puedes crear listas compartidas con tu familia. Para facilitar tus compras, hemos agregado algunas unidades de medida por defecto.
                        </p>
                        <p className="text-sm text-black/65 dark:text-white/65">
                            Podrás modificarlas en cualquier momento desde <strong>Ajustes &gt; Súper</strong>.
                        </p>
                        <label className="flex items-center gap-3 text-sm text-left glass rounded-2xl p-3 cursor-pointer mt-2">
                            <input
                                type="checkbox"
                                checked={dontShowAgain}
                                onChange={(e) => setDontShowAgain(e.target.checked)}
                                className="rounded text-primary-500 w-4 h-4 cursor-pointer"
                            />
                            <span className="text-black/65 dark:text-white/65 select-none leading-tight">Lo entiendo. No volver a mostrar este mensaje</span>
                        </label>
                        <button
                            onClick={() => {
                                if (family && family.shoppingListUnits === undefined) {
                                    updateFamily(family.id, { shoppingListUnits: defaultUnits });
                                }
                                if (dontShowAgain) {
                                    localStorage.setItem('hideSuperWelcome', 'true');
                                }
                                setShowWelcomeWizard(false);
                            }}
                            className="btn-primary w-full mt-2"
                        >
                            Comenzar
                        </button>
                    </div>
                </div>
            )}

            {/* Aviso: productos comprados sin precio */}
            {showZeroPriceSheet && activeList && (
                <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-md animate-fade-in">
                    <div className="glass-strong rounded-t-[2rem] sm:rounded-[2rem] w-full sm:max-w-md max-h-[92dvh] overflow-y-auto p-6 pb-[calc(2rem+env(safe-area-inset-bottom))]">
                        <div className="flex items-start justify-between gap-3">
                            <h3 className="text-xl font-bold">Faltan precios</h3>
                            <button
                                type="button"
                                onClick={() => setShowZeroPriceSheet(false)}
                                className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 cursor-pointer"
                                aria-label="Cerrar aviso"
                            >
                                <X size={18} />
                            </button>
                        </div>
                        {unpricedCheckedItems.length > 0 ? (
                            <>
                                <p className="text-sm text-black/65 dark:text-white/65 mt-2">
                                    Estos productos no tienen precio. Ponles precio para cerrar la lista, así el análisis de precios sale bien. Toca uno para cargarlo.
                                </p>
                                <div className="space-y-1 mt-4">
                                    {unpricedCheckedItems.map(item => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => startInlineEdit(item)}
                                            className="w-full min-h-[44px] text-left px-4 py-3 rounded-2xl hover:bg-white/50 dark:hover:bg-white/10 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                                        >
                                            <span className="font-medium truncate">{item.name}</span>
                                            <span className="text-sm font-semibold shrink-0 text-primary-600 dark:text-primary-300">Poner precio</span>
                                        </button>
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowZeroPriceSheet(false)}
                                    className="w-full min-h-[44px] mt-5 px-4 rounded-full bg-black/5 dark:bg-white/10 font-semibold text-sm hover:bg-black/10 dark:hover:bg-white/20 transition-colors active:scale-95 cursor-pointer"
                                >
                                    Ahora no
                                </button>
                            </>
                        ) : (
                            <>
                                <p className="text-sm text-black/65 dark:text-white/65 mt-2">
                                    Listo, todos los productos comprados ya tienen precio.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowZeroPriceSheet(false);
                                        promptCompleteList();
                                    }}
                                    className="btn-primary w-full min-h-[44px] mt-5 !rounded-full flex items-center justify-center gap-2"
                                >
                                    <Check size={18} /> Cerrar lista
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Checkout Modal */}
            {showCheckoutModal && activeList && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-fade-in">
                    <div className="glass-strong rounded-[2rem] w-full max-w-sm overflow-hidden">
                        <div className="p-5 pb-0 flex justify-between items-center">
                            <h3 className="font-bold text-lg flex items-center gap-2">
                                <ShoppingCart size={20} className="text-primary-500" />
                                Completar compra
                            </h3>
                            <button onClick={() => setShowCheckoutModal(false)} className="p-1.5 hover:bg-black/5 dark:hover:bg-white/10 rounded-full transition-colors" aria-label="Cerrar">
                                <X size={20} />
                            </button>
                        </div>
                        <form onSubmit={handleCompleteList} className="p-5 space-y-4">
                            <div className="space-y-2">
                                <label className="text-sm font-semibold text-black/65 dark:text-white/65">
                                    ¿En qué súper compraste?
                                </label>
                                <input
                                    type="text"
                                    list="store-suggestions"
                                    required
                                    autoFocus
                                    placeholder="Ej. Mercadona, Carrefour, Lidl..."
                                    value={checkoutStoreName}
                                    onChange={(e) => setCheckoutStoreName(e.target.value)}
                                    className="input-field w-full"
                                />
                                <datalist id="store-suggestions">
                                    {uniqueStores.map(store => (
                                        <option key={store} value={store} />
                                    ))}
                                </datalist>
                                <p className="text-xs text-black/55 dark:text-white/55">
                                    Si no existe, se guardará como uno nuevo.
                                </p>
                            </div>

                            <div className="flex gap-3 pt-1">
                                <button
                                    type="button"
                                    onClick={() => setShowCheckoutModal(false)}
                                    className="btn-secondary flex-1 !rounded-2xl"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={loading || !checkoutStoreName.trim()}
                                    className="btn-primary flex-1 !rounded-2xl flex justify-center items-center gap-2 disabled:opacity-50"
                                >
                                    {loading ? 'Guardando...' : <><Check size={18} /> Terminar</>}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
