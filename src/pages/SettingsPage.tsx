import { useConfirm } from '../context/ConfirmContext';
import { useState, useEffect } from 'react';

import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useFamily } from '../context/FamilyContext';
import { Palette, Save, ShieldCheck, ShoppingCart, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { generatePalette, BASE_PALETTE, BACKGROUND_DARK_PALETTE, BACKGROUND_LIGHT_PALETTE } from '../utils/colors';
import { clearVaultKeyFromStorage } from '../services/crypto.service';

export default function SettingsPage() {
    const { confirm } = useConfirm();

    const { updateThemePreferences, setPreviewTheme } = useTheme();
    const { appUser, updateUserPreferences } = useAuth();
    const { family, updateFamily } = useFamily();
    
    const [loading, setLoading] = useState(false);
    
    // Super units state
    const defaultUnits = ['pza', 'kg', 'g', 'L', 'ml', 'paq', 'caja'];
    const [shoppingListUnits, setShoppingListUnits] = useState<string[]>([]);
    const [newUnit, setNewUnit] = useState('');
    
    // Security state
    const [keepVaultUnlocked, setKeepVaultUnlocked] = useState(false);
    
    // Theme state
    const [primaryColor, setPrimaryColor] = useState('#6366f1');
    const [accentColor, setAccentColor] = useState('#10b981');
    const [navbarColor, setNavbarColor] = useState('#1e1b4b');
    const [backgroundColorDark, setBackgroundColorDark] = useState('#0f172a');
    const [backgroundColorLight, setBackgroundColorLight] = useState('#f8fafc');

    // Initialize from user preferences
    useEffect(() => {
        if (appUser?.preferences?.theme) {
            const theme = appUser.preferences.theme;
            if (theme.primaryColor) setPrimaryColor(theme.primaryColor);
            if (theme.accentColor) setAccentColor(theme.accentColor);
            if (theme.navbarColor) setNavbarColor(theme.navbarColor);
            if (theme.backgroundColorDark) setBackgroundColorDark(theme.backgroundColorDark);
            if (theme.backgroundColorLight) setBackgroundColorLight(theme.backgroundColorLight);
        }
        if (appUser?.preferences?.keepVaultUnlocked !== undefined) {
            setKeepVaultUnlocked(appUser.preferences.keepVaultUnlocked);
        }
        if (family) {
            setShoppingListUnits(family.shoppingListUnits || defaultUnits);
        }
    }, [appUser, family]);

    // Live preview effect
    useEffect(() => {
        setPreviewTheme({
            primaryColor,
            accentColor,
            navbarColor,
            backgroundColorDark,
            backgroundColorLight,
        });
        
        // Cleanup preview on unmount
        return () => setPreviewTheme(null);
    }, [primaryColor, accentColor, navbarColor, backgroundColorDark, backgroundColorLight, setPreviewTheme]);

    const handleSaveTheme = async () => {
        setLoading(true);
        try {
            await updateThemePreferences({
                primaryColor,
                accentColor,
                navbarColor,
                backgroundColorDark,
                backgroundColorLight,
            });
            await updateUserPreferences({ keepVaultUnlocked });
            if (family) {
                await updateFamily(family.id, { shoppingListUnits });
            }
            
            if (!keepVaultUnlocked && appUser?.uid) {
                clearVaultKeyFromStorage(appUser.uid);
            }
            
            toast.success('Preferencias guardadas correctamente');
        } catch (error) {
            console.error('Failed to save theme preferences:', error);
            toast.error(String(error));
        } finally {
            setLoading(false);
        }
    };

    const handleResetTheme = async () => {
        if (!(await confirm('¿Deseas restaurar los colores por defecto?'))) return;
        setLoading(true);
        try {
            // Revert local state to defaults visually before saving
            setPrimaryColor('#6366f1');
            setAccentColor('#10b981');
            setNavbarColor('#1e1b4b');
            setBackgroundColorDark('#0f172a');
            setBackgroundColorLight('#f8fafc');

            await updateThemePreferences({
                primaryColor: '',
                accentColor: '',
                navbarColor: '',
                backgroundColorDark: '',
                backgroundColorLight: '',
            });
            toast.success('Restaurado');
        } catch (error) {
            console.error('Failed to reset theme:', error);
            toast.error(String(error));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-6 animate-fade-in max-w-2xl mx-auto">
            <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl gradient-primary flex items-center justify-center text-white shadow-lg shadow-primary-500/25 shrink-0" aria-hidden="true">
                    <Palette size={20} />
                </div>
                <div className="min-w-0">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Personalización & Ajustes</h1>
                    <p className="text-sm text-black/70 dark:text-white/70 mt-0.5">Colores, unidades del súper y seguridad de la bóveda.</p>
                </div>
            </div>

            <section className="card space-y-6" aria-labelledby="settings-colors-heading">
                <div>
                    <h2 id="settings-colors-heading" className="text-lg font-semibold flex items-center gap-2">
                        Colores de la Aplicación
                    </h2>
                    <p className="text-sm text-black/70 dark:text-white/70 mt-1">
                        Personaliza los colores principales para todas tus interfaces. Al guardar, se aplicarán en todos tus dispositivos.
                    </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-7">
                    {/* Primary Color */}
                    <div className="space-y-3">
                        <p id="settings-primary-label" className="block text-sm font-medium">Color Primario (Botones, Acentos)</p>
                        <div className="flex flex-wrap gap-1" role="group" aria-labelledby="settings-primary-label">
                            {BASE_PALETTE.map((c) => (
                                <button
                                    type="button"
                                    key={c}
                                    onClick={() => setPrimaryColor(c)}
                                    aria-label={`Color Primario (Botones, Acentos): ${c}`}
                                    aria-pressed={primaryColor === c}
                                    className="w-11 h-11 grid place-items-center rounded-full cursor-pointer"
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`w-8 h-8 rounded-full transition-all ${primaryColor === c ? 'ring-2 ring-offset-2 ring-primary-500 ring-offset-transparent scale-110' : 'hover:scale-110'}`}
                                        style={{ backgroundColor: c }}
                                    />
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-1 mt-2">
                           {Object.entries(generatePalette(primaryColor)).map(([shade, hex]) => (
                               <div key={shade} className="flex-1 text-center">
                                   <div className="h-7 rounded-lg w-full border border-white/40 dark:border-white/10" style={{ backgroundColor: hex }} title={`${shade}: ${hex}`}></div>
                                   <span className="text-[11px] text-black/70 dark:text-white/70 mt-1 block">{shade}</span>
                               </div>
                           ))}
                        </div>
                    </div>

                    {/* Accent Color */}
                    <div className="space-y-3">
                        <p id="settings-accent-label" className="block text-sm font-medium">Color de Acento (Secundario)</p>
                        <div className="flex flex-wrap gap-1" role="group" aria-labelledby="settings-accent-label">
                            {BASE_PALETTE.map((c) => (
                                <button
                                    type="button"
                                    key={c}
                                    onClick={() => setAccentColor(c)}
                                    aria-label={`Color de Acento (Secundario): ${c}`}
                                    aria-pressed={accentColor === c}
                                    className="w-11 h-11 grid place-items-center rounded-full cursor-pointer"
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`w-8 h-8 rounded-full transition-all ${accentColor === c ? 'ring-2 ring-offset-2 ring-primary-500 ring-offset-transparent scale-110' : 'hover:scale-110'}`}
                                        style={{ backgroundColor: c }}
                                    />
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-1 mt-2">
                           {Object.entries(generatePalette(accentColor)).map(([shade, hex]) => (
                               <div key={shade} className="flex-1 text-center">
                                   <div className="h-7 rounded-lg w-full border border-white/40 dark:border-white/10" style={{ backgroundColor: hex }} title={`${shade}: ${hex}`}></div>
                                   <span className="text-[11px] text-black/70 dark:text-white/70 mt-1 block">{shade}</span>
                               </div>
                           ))}
                        </div>
                    </div>

                    {/* Navbar Color */}
                    <div className="space-y-3">
                        <p id="settings-navbar-label" className="block text-sm font-medium">Color de Navbar (Modo Oscuro)</p>
                        <div className="flex flex-wrap gap-1" role="group" aria-labelledby="settings-navbar-label">
                            {BACKGROUND_DARK_PALETTE.map((c) => (
                                <button
                                    type="button"
                                    key={c}
                                    onClick={() => setNavbarColor(c)}
                                    aria-label={`Color de Navbar (Modo Oscuro): ${c}`}
                                    aria-pressed={navbarColor === c}
                                    className="w-11 h-11 grid place-items-center rounded-full cursor-pointer"
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`w-8 h-8 rounded-full transition-all ${navbarColor === c ? 'ring-2 ring-offset-2 ring-primary-500 ring-offset-transparent scale-110' : 'hover:scale-110'}`}
                                        style={{ backgroundColor: c }}
                                    />
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Background Color Dark */}
                    <div className="space-y-3">
                        <p id="settings-bg-dark-label" className="block text-sm font-medium">Fondo (Modo Oscuro)</p>
                        <div className="flex flex-wrap gap-1" role="group" aria-labelledby="settings-bg-dark-label">
                            {BACKGROUND_DARK_PALETTE.map((c) => (
                                <button
                                    type="button"
                                    key={c}
                                    onClick={() => setBackgroundColorDark(c)}
                                    aria-label={`Fondo (Modo Oscuro): ${c}`}
                                    aria-pressed={backgroundColorDark === c}
                                    className="w-11 h-11 grid place-items-center rounded-full cursor-pointer"
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`w-8 h-8 rounded-full transition-all ${backgroundColorDark === c ? 'ring-2 ring-offset-2 ring-primary-500 ring-offset-transparent scale-110' : 'hover:scale-110'}`}
                                        style={{ backgroundColor: c }}
                                    />
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Background Color Light */}
                    <div className="space-y-3">
                        <p id="settings-bg-light-label" className="block text-sm font-medium">Fondo (Modo Claro)</p>
                        <div className="flex flex-wrap gap-1" role="group" aria-labelledby="settings-bg-light-label">
                            {BACKGROUND_LIGHT_PALETTE.map((c) => (
                                <button
                                    type="button"
                                    key={c}
                                    onClick={() => setBackgroundColorLight(c)}
                                    aria-label={`Fondo (Modo Claro): ${c}`}
                                    aria-pressed={backgroundColorLight === c}
                                    className="w-11 h-11 grid place-items-center rounded-full cursor-pointer"
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`w-8 h-8 rounded-full transition-all border border-black/10 dark:border-white/20 ${backgroundColorLight === c ? 'ring-2 ring-offset-2 ring-primary-500 ring-offset-transparent scale-110' : 'hover:scale-110'}`}
                                        style={{ backgroundColor: c }}
                                    />
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

            </section>

            {/* Super Section */}
            <section className="card space-y-5" aria-labelledby="settings-super-heading">
                <div>
                    <h2 id="settings-super-heading" className="text-lg font-semibold flex items-center gap-2">
                        <ShoppingCart size={20} className="text-primary-600 dark:text-primary-300" aria-hidden="true" />
                        Súper
                    </h2>
                    <p className="text-sm text-black/70 dark:text-white/70 mt-1">
                        Administra las cantidades que puedes usar en tus listas de compras.
                    </p>
                </div>

                <div className="space-y-4">
                    {shoppingListUnits.length === 0 && (
                        <p className="text-sm text-black/70 dark:text-white/70">
                            Sin unidades todavía. Agrega la primera abajo, por ejemplo «botella».
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {shoppingListUnits.map((unit) => (
                            <div key={unit} className="glass-soft flex items-center gap-1 pl-3.5 pr-1 py-0.5 rounded-full text-sm font-medium min-h-11">
                                <span>{unit}</span>
                                <button
                                    type="button"
                                    onClick={() => setShoppingListUnits(prev => prev.filter(u => u !== unit))}
                                    className="w-11 h-11 -my-0.5 grid place-items-center rounded-full text-black/55 dark:text-white/55 hover:bg-danger-500/10 hover:text-danger-600 dark:hover:text-danger-400 transition-colors cursor-pointer active:scale-95"
                                    title="Eliminar"
                                    aria-label={`Eliminar unidad ${unit}`}
                                >
                                    <X size={16} aria-hidden="true" />
                                </button>
                            </div>
                        ))}
                    </div>
                    <div className="flex items-center gap-2 max-w-sm">
                        <label htmlFor="settings-new-unit" className="sr-only">Nueva unidad</label>
                        <input
                            id="settings-new-unit"
                            type="text"
                            value={newUnit}
                            onChange={(e) => setNewUnit(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && newUnit.trim() && !shoppingListUnits.includes(newUnit.trim())) {
                                    setShoppingListUnits(prev => [...prev, newUnit.trim()]);
                                    setNewUnit('');
                                }
                            }}
                            className="input-field !rounded-full !px-4"
                            placeholder="Nueva unidad (ej. botella)"
                        />
                        <button
                            type="button"
                            onClick={() => {
                                if (newUnit.trim() && !shoppingListUnits.includes(newUnit.trim())) {
                                    setShoppingListUnits(prev => [...prev, newUnit.trim()]);
                                    setNewUnit('');
                                }
                            }}
                            className="btn-secondary !p-0 w-12 h-12 shrink-0 grid place-items-center !rounded-full cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            disabled={!newUnit.trim()}
                            title="Agregar unidad"
                            aria-label="Agregar unidad"
                        >
                            <Plus size={20} aria-hidden="true" />
                        </button>
                    </div>
                </div>
            </section>

            {/* Security Section */}
            <section className="card space-y-5" aria-labelledby="settings-security-heading">
                <div>
                    <h2 id="settings-security-heading" className="text-lg font-semibold flex items-center gap-2">
                        <ShieldCheck size={20} className="text-primary-600 dark:text-primary-300" aria-hidden="true" />
                        Seguridad
                    </h2>
                </div>

                <div className="space-y-4">
                    <div className="glass-soft flex items-center justify-between gap-4 p-4 sm:p-5 rounded-3xl">
                        <div>
                            <p className="font-medium">Mantener Bóveda Desbloqueada</p>
                            <p className="text-sm text-black/70 dark:text-white/70">
                                Guarda el acceso por 1 mes en este dispositivo
                            </p>
                        </div>
                        <label className="relative inline-flex items-center justify-end min-w-11 min-h-11 cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                className="sr-only peer"
                                checked={keepVaultUnlocked}
                                onChange={(e) => setKeepVaultUnlocked(e.target.checked)}
                                aria-label="Mantener Bóveda Desbloqueada"
                            />
                            <div aria-hidden="true" className="relative w-12 h-7 bg-black/20 dark:bg-white/20 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 peer-checked:after:translate-x-5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-black/10 after:border after:rounded-full after:h-6 after:w-6 after:transition-all after:shadow peer-checked:bg-primary-600"></div>
                        </label>
                    </div>
                </div>
            </section>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3">
                <button
                    type="button"
                    onClick={handleResetTheme}
                    disabled={loading}
                    className="btn-secondary text-sm !min-h-12 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    Restaurar
                </button>
                <button
                    type="button"
                    onClick={handleSaveTheme}
                    disabled={loading}
                    aria-busy={loading}
                    className="btn-primary flex items-center justify-center gap-2 !min-h-12 !px-6 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {loading ? (
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                        <Save size={18} aria-hidden="true" />
                    )}
                    Guardar Preferencias
                </button>
            </div>
        </div>
    );
}
