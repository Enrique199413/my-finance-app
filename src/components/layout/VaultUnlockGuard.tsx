import { useState, useEffect } from 'react';
import { ShieldCheck, Lock, ArrowRight, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { useFamily } from '../../context/FamilyContext';
import { getMemoryVaultKey, setMemoryVaultKey, unlockEscrowPayload, hasPinEscrow, unwrapMasterKeyWithRSA, generateRSAKeyPair, loadVaultKeyFromStorage, saveVaultKeyToStorage, clearVaultKeyFromStorage, type EscrowPayload } from '../../services/crypto.service';
import { collection, doc, getDoc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../../services/firebase';

export default function VaultUnlockGuard({ children }: { children: React.ReactNode }) {
    const { user, appUser, updateUserPreferences } = useAuth();
    const { family } = useFamily();
    const [isLocked, setIsLocked] = useState(false);
    const [pin, setPin] = useState('');
    const [loading, setLoading] = useState(false);
    const [escrowPayload, setEscrowPayload] = useState<EscrowPayload | null>(null);
    const [keepUnlocked, setKeepUnlocked] = useState(appUser?.preferences?.keepVaultUnlocked || false);
    const [requestSent, setRequestSent] = useState(false);
    const [requesting, setRequesting] = useState(false);
    const [rsaFailed, setRsaFailed] = useState(false);

    useEffect(() => {
        // If no user/family, or vault is not enabled for this family, do nothing.
        if (!user || !family || !family.isVaultEnabled) {
            setIsLocked(false);
            return;
        }

        // If the vault is enabled, check if we have the key in RAM
        const memKey = getMemoryVaultKey();
        if (memKey) {
            setIsLocked(false);
            return;
        }

        async function fetchEscrowAndStorage() {
            // Check storage first
            if (appUser?.preferences?.keepVaultUnlocked) {
                const storedKey = await loadVaultKeyFromStorage(user!.uid);
                if (storedKey) {
                    setMemoryVaultKey(storedKey);
                    setIsLocked(false);
                    return;
                }
            } else {
                clearVaultKeyFromStorage(user!.uid);
            }

            // Key is NOT in RAM or storage but vault is enabled. We need to lock the app and fetch the Escrow
            setIsLocked(true);
            try {
                const escrowRef = doc(db, 'families', family!.id, 'escrow', user!.uid);
                const escrowSnap = await getDoc(escrowRef);
                if (escrowSnap.exists()) {
                    setEscrowPayload(escrowSnap.data() as EscrowPayload);
                } else {
                    toast.error('No se encontró llave de recuperación para esta Bóveda. Contacte soporte.');
                }
            } catch (err) {
                console.error("Error fetching escrow:", err);
                toast.error("Error al obtener datos de la Bóveda");
            }
        }
        
        fetchEscrowAndStorage();
    }, [user, family, appUser]);

    // Cada origen/dispositivo tiene su propio par RSA y un deviceId estable.
    // Solicitar acceso aquí nunca sobrescribe la llave de otro dispositivo.
    const getDeviceId = (): string => {
        let deviceId = localStorage.getItem('vault_device_id');
        if (!deviceId) {
            deviceId = crypto.randomUUID();
            localStorage.setItem('vault_device_id', deviceId);
        }
        return deviceId;
    };

    // Sobres RSA a probar, en orden: el de este dispositivo, el heredado de
    // campo separado y el RSA antiguo en encryptedKey (compatibilidad total
    // con producción: quien ya entraba sigue entrando sin hacer nada).
    const rsaEnvelopesFor = (payload: EscrowPayload): string[] => {
        const deviceId = localStorage.getItem('vault_device_id');
        const candidates = [
            deviceId ? payload.rsaEnvelopes?.[deviceId] : undefined,
            payload.rsaEncryptedKey,
            !payload.salt ? payload.encryptedKey : undefined,
        ].filter((e): e is string => !!e);
        return [...new Set(candidates)];
    };

    const hasPrivateKey = !!user && !!localStorage.getItem(`rsa_private_${user.uid}`);
    const canUseRsa = !!escrowPayload && rsaEnvelopesFor(escrowPayload).length > 0 && hasPrivateKey && !rsaFailed;
    const canUsePin = !!escrowPayload && hasPinEscrow(escrowPayload);

    const handleUnlock = async (payloadOverride?: EscrowPayload) => {
        const payload = payloadOverride || escrowPayload;
        if (!payload) return;

        setLoading(true);
        try {
            let unlockedMasterKey: CryptoKey | undefined;
            const privateKeyPem = localStorage.getItem(`rsa_private_${user!.uid}`);

            // Probar cada sobre RSA con la privada de este dispositivo; un
            // sobre de otro dispositivo simplemente no abre y se sigue.
            if (privateKeyPem) {
                for (const envelope of rsaEnvelopesFor(payload)) {
                    try {
                        unlockedMasterKey = await unwrapMasterKeyWithRSA(envelope, privateKeyPem);
                        break;
                    } catch {
                        // Sobre de otro dispositivo: probar el siguiente
                    }
                }
            }

            if (!unlockedMasterKey && hasPinEscrow(payload) && pin.length >= 6) {
                try {
                    unlockedMasterKey = await unlockEscrowPayload(payload, pin);
                } catch {
                    toast.error('Ese PIN no es correcto. Revísalo e inténtalo de nuevo.');
                    setPin('');
                    setLoading(false);
                    return;
                }
            }

            if (!unlockedMasterKey) {
                // Ningún sobre abre aquí: este dispositivo necesita aprobación
                // propia, sin tocar el acceso de los demás dispositivos.
                setRsaFailed(true);
                toast.error(hasPinEscrow(payload)
                    ? 'No se pudo desbloquear. Revisa tu PIN o solicita acceso en este dispositivo.'
                    : 'Este dispositivo no tiene tu llave. Solicita acceso para que te aprueben aquí.');
                setLoading(false);
                return;
            }

            setMemoryVaultKey(unlockedMasterKey);

            if (keepUnlocked) {
                await saveVaultKeyToStorage(unlockedMasterKey, user!.uid);
                if (!appUser?.preferences?.keepVaultUnlocked) {
                    await updateUserPreferences({ keepVaultUnlocked: true });
                }
            } else {
                clearVaultKeyFromStorage(user!.uid);
            }

            toast.success('Bóveda Desbloqueada 🔓');
            setIsLocked(false);
            setPin('');
        } catch (err) {
            console.error("Failed to unlock vault:", err);
            toast.error('Ocurrió un error al intentar desbloquear la bóveda.');
            setPin('');
        }
        setLoading(false);
    };

    // Dispositivo/dominio nuevo sin llave privada: generar par nuevo aquí y
    // pedir aprobación a un miembro que tenga la bóveda desbloqueada.
    const handleRequestAccess = async () => {
        if (!user || !family) return;
        setRequesting(true);
        try {
            const keyPair = await generateRSAKeyPair();
            localStorage.setItem(`rsa_private_${user.uid}`, keyPair.privateKey);
            const deviceId = getDeviceId();

            const membersQuery = query(
                collection(db, 'familyMembers'),
                where('familyId', '==', family.id),
                where('userId', '==', user.uid)
            );
            const snap = await getDocs(membersQuery);
            if (snap.empty) throw new Error('No se encontró tu registro de miembro');
            // La solicitud va en su propio campo: NO se sobrescribe publicKey,
            // para no romper el acceso del dispositivo que ya funcionaba.
            await updateDoc(doc(db, 'familyMembers', snap.docs[0].id), {
                vaultDeviceRequest: {
                    deviceId,
                    publicKey: keyPair.publicKey,
                    requestedAt: Date.now(),
                },
            });
            setRequestSent(true);
            toast.success('Solicitud enviada');
        } catch (err) {
            console.error('Error requesting vault access:', err);
            toast.error('No se pudo enviar la solicitud. Inténtalo de nuevo.');
        }
        setRequesting(false);
    };

    // Tras la aprobación, el escrow cambió: recargarlo y desbloquear.
    const handleRetryAfterApproval = async () => {
        if (!user || !family) return;
        try {
            const snap = await getDoc(doc(db, 'families', family.id, 'escrow', user.uid));
            if (snap.exists()) {
                const payload = snap.data() as EscrowPayload;
                setEscrowPayload(payload);
                await handleUnlock(payload);
            }
        } catch (err) {
            console.error('Error reloading escrow:', err);
            toast.error('No se pudo comprobar la aprobación.');
        }
    };

    if (!isLocked) {
        return <>{children}</>;
    }

    // App is locked because it needs the PIN to get the memory key
    return (
        <div className="min-h-screen flex items-center justify-center gradient-bg p-4 relative overflow-hidden">
            {/* Background decorations */}
            <div className="absolute top-0 right-0 w-96 h-96 bg-primary-400/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2" />
            <div className="absolute bottom-0 left-0 w-96 h-96 bg-accent-400/10 rounded-full blur-3xl translate-y-1/2 -translate-x-1/2" />

            <div className="w-full max-w-md animate-slide-up z-10">
                <div className="glass rounded-3xl p-8 shadow-xl shadow-primary-500/5 text-center">
                    <div className="w-16 h-16 mx-auto bg-primary-100 dark:bg-primary-900/30 rounded-2xl flex items-center justify-center mb-4 shadow-inner">
                        <ShieldCheck size={32} className="text-primary-600 dark:text-primary-400" />
                    </div>

                    <h1 className="text-2xl font-bold mb-2">Bóveda Bloqueada</h1>
                    <p className="text-sm text-black/70 dark:text-white/70 mb-8 leading-relaxed">
                        Esta familia tiene cifrado de extremo a extremo activado.
                        Ingresa tu PIN de 6 dígitos para entrar, igual en producción, en un preview o en un dispositivo nuevo.
                    </p>

                    {!escrowPayload ? (
                        <div className="flex flex-col items-center justify-center py-4 text-primary-500 animate-pulse">
                            <Loader size={24} className="animate-spin mb-2" />
                            <span className="text-sm">Obteniendo credenciales seguras...</span>
                        </div>
                    ) : canUseRsa && !canUsePin ? (
                        <div className="space-y-4 mt-6">
                            <div className="p-4 rounded-xl bg-accent-50 dark:bg-accent-900/10 border border-accent-100 dark:border-accent-900/30">
                                <p className="text-sm text-accent-700 dark:text-accent-400 font-medium font-semibold mb-1">
                                    Este dispositivo tiene tu llave
                                </p>
                                <p className="text-xs text-accent-600/80 dark:text-accent-400/80">
                                    Descifrará la bóveda automáticamente al tocar el botón.
                                </p>
                            </div>
                            <div className="flex items-center gap-2 max-w-xs mx-auto mt-4 text-sm text-black/70 dark:text-white/70 justify-center">
                                <input
                                    type="checkbox"
                                    id="keepUnlockedRSA"
                                    checked={keepUnlocked}
                                    onChange={(e) => setKeepUnlocked(e.target.checked)}
                                    className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                                />
                                <label htmlFor="keepUnlockedRSA">Mantener desbloqueado por 1 mes</label>
                            </div>
                            <button
                                onClick={() => handleUnlock()}
                                disabled={loading}
                                className="btn-primary w-full max-w-xs mx-auto flex items-center justify-center gap-2 py-3 disabled:opacity-50 mt-4"
                            >
                                {loading ? 'Descifrando Bóveda...' : <>Desbloquear Bóveda <ArrowRight size={18} /></>}
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {canUsePin && !requestSent && (
                                <>
                                    <div className="relative max-w-xs mx-auto">
                                        <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-black/40" />
                                        <input
                                            type="password"
                                            maxLength={6}
                                            value={pin}
                                            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                                            onKeyDown={(e) => e.key === 'Enter' && handleUnlock()}
                                            placeholder="••••••"
                                            className="input-field pl-12 text-center tracking-[0.5em] text-xl font-mono py-3"
                                            autoFocus
                                        />
                                    </div>
                                    <div className="flex items-center gap-2 max-w-xs mx-auto mt-4 text-sm text-black/70 dark:text-white/70 justify-center">
                                        <input
                                            type="checkbox"
                                            id="keepUnlockedPIN"
                                            checked={keepUnlocked}
                                            onChange={(e) => setKeepUnlocked(e.target.checked)}
                                            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                                        />
                                        <label htmlFor="keepUnlockedPIN" className="cursor-pointer">Mantener desbloqueado por 1 mes</label>
                                    </div>
                                    <button
                                        onClick={() => handleUnlock()}
                                        disabled={loading || pin.length < 6}
                                        className="btn-primary w-full max-w-xs mx-auto flex items-center justify-center gap-2 py-3 disabled:opacity-50 mt-4"
                                    >
                                        {loading ? 'Descifrando...' : <>Desbloquear con PIN <ArrowRight size={18} /></>}
                                    </button>
                                    {canUseRsa && (
                                        <button
                                            onClick={() => handleUnlock()}
                                            disabled={loading}
                                            className="text-sm font-medium text-primary-600 dark:text-primary-300 underline underline-offset-4 cursor-pointer disabled:opacity-50"
                                        >
                                            O desbloquear con la llave de este dispositivo
                                        </button>
                                    )}
                                    <p className="text-xs text-black/60 dark:text-white/60 pt-2">
                                        ¿No recuerdas tu PIN? Como alternativa puedes solicitar acceso en este dispositivo.
                                    </p>
                                </>
                            )}

                            {!requestSent ? (
                                <>
                                    {!canUsePin && (
                                        <div className="p-4 rounded-xl bg-warning-500/10 border border-warning-500/30">
                                            <p className="text-sm font-semibold mb-1">Este dispositivo no tiene tu llave</p>
                                            <p className="text-xs text-black/70 dark:text-white/70">
                                                Este dispositivo o dominio (por ejemplo, un preview) no tiene tu llave y aún no tienes PIN. Solicita acceso aquí y te aprueban desde Familia, o crea un PIN en Familia desde un dispositivo donde ya entres y úsalo aquí sin aprobaciones.
                                            </p>
                                        </div>
                                    )}
                                    <button
                                        onClick={handleRequestAccess}
                                        disabled={requesting}
                                        className={`${canUsePin ? 'btn-secondary' : 'btn-primary'} w-full max-w-xs mx-auto flex items-center justify-center gap-2 py-3 disabled:opacity-50`}
                                    >
                                        {requesting ? 'Generando llave…' : 'Solicitar acceso en este dispositivo'}
                                    </button>
                                </>
                            ) : (
                                <>
                                    <div className="p-4 rounded-xl bg-accent-50 dark:bg-accent-900/10 border border-accent-100 dark:border-accent-900/30">
                                        <p className="text-sm font-semibold mb-1">Solicitud enviada</p>
                                        <p className="text-xs text-black/70 dark:text-white/70">
                                            Pide a un miembro con la bóveda desbloqueada que te apruebe en Familia (puede ser tú mismo desde producción). Cuando lo haga, toca el botón de abajo.
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2 max-w-xs mx-auto text-sm text-black/70 dark:text-white/70 justify-center">
                                        <input
                                            type="checkbox"
                                            id="keepUnlockedRequest"
                                            checked={keepUnlocked}
                                            onChange={(e) => setKeepUnlocked(e.target.checked)}
                                            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                                        />
                                        <label htmlFor="keepUnlockedRequest" className="cursor-pointer">Mantener desbloqueado por 1 mes</label>
                                    </div>
                                    <button
                                        onClick={handleRetryAfterApproval}
                                        disabled={loading}
                                        className="btn-primary w-full max-w-xs mx-auto flex items-center justify-center gap-2 py-3 disabled:opacity-50"
                                    >
                                        {loading ? 'Comprobando…' : <>Ya me aprobaron, desbloquear <ArrowRight size={18} /></>}
                                    </button>
                                </>
                            )}
                        </div>
                    )}
                </div>

                <p className="text-center text-xs text-black/70 dark:text-white/70 mt-6 flex items-center justify-center gap-1 opacity-70">
                    <Lock size={10} /> Tus datos nunca tocan nuestros servidores sin cifrar
                </p>
            </div>
        </div>
    );
}
