import { useConfirm } from '../context/ConfirmContext';
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useFamily } from '../context/FamilyContext';
import { Users, UserPlus, Copy, Check, ArrowRight, ShieldAlert, ShieldCheck, Trash2, KeyRound } from 'lucide-react';
import toast from 'react-hot-toast';
import { deleteField, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { getMemoryVaultKey, wrapMasterKeyWithRSA, createEscrowPayload, hasPinEscrow, type EscrowPayload } from '../services/crypto.service';
import { useAuth } from '../context/AuthContext';

export default function FamilyPage() {
    const { confirm } = useConfirm();
    const { t } = useTranslation();
    const { family, members, createFamily, joinFamily, removeMember } = useFamily();
    const { user } = useAuth();
    const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose');
    const [familyName, setFamilyName] = useState('');
    const [inviteCode, setInviteCode] = useState('');
    const [loading, setLoading] = useState(false);
    const [copied, setCopied] = useState(false);

    const isOwner = family?.ownerId === user?.uid;

    // 'ok': escrow válido verificado. 'none': verificado que no hay escrow.
    // 'unknown': las reglas solo dejan leer el sobre propio, así que el de
    // otro miembro no se puede verificar (no es un pendiente).
    const [escrowStatus, setEscrowStatus] = useState<Record<string, 'ok' | 'none' | 'unknown'>>({});
    // PIN propio: null = aún no se sabe, true/false según su escrow
    const [ownHasPin, setOwnHasPin] = useState<boolean | null>(null);
    const [showPinForm, setShowPinForm] = useState(false);
    const [newPin, setNewPin] = useState('');
    const [confirmPin, setConfirmPin] = useState('');
    const [savingPin, setSavingPin] = useState(false);

    useEffect(() => {
        if (!family) return;
        const checkEscrows = async () => {
            const status: Record<string, 'ok' | 'none' | 'unknown'> = {};
            for (const m of members) {
                try {
                    const snap = await getDoc(doc(db, 'families', family.id, 'escrow', m.userId));
                    if (!snap.exists()) {
                        status[m.userId] = 'none';
                    } else {
                        const data = snap.data();
                        const hasEnvelope = !!data.rsaEncryptedKey
                            || !!data.encryptedKey
                            || !!data.salt || !!data.pinSalt
                            || (data.rsaEnvelopes && Object.keys(data.rsaEnvelopes).length > 0);
                        status[m.userId] = hasEnvelope ? 'ok' : 'none';
                    }
                } catch {
                    status[m.userId] = 'unknown';
                }
            }
            setEscrowStatus(status);
        };
        checkEscrows();
    }, [family, members]);

    useEffect(() => {
        if (!family || !user) return;
        getDoc(doc(db, 'families', family.id, 'escrow', user.uid))
            .then(snap => setOwnHasPin(snap.exists() && hasPinEscrow(snap.data() as EscrowPayload)))
            .catch(() => setOwnHasPin(null));
    }, [family, user]);

    const handleApproveAccess = async (member: typeof members[number]) => {
        const memberId = member.userId;
        const deviceRequest = member.vaultDeviceRequest;
        const publicKey = deviceRequest?.publicKey || member.publicKey;
        if (!publicKey) return;
        const memoryKey = getMemoryVaultKey();
        if (!memoryKey) {
            toast.error("Debes tener la Bóveda desbloqueada en este dispositivo para aprobar miembros.");
            return;
        }

        const tid = toast.loading("Aprobando acceso seguro...");
        try {
            // Encrypt Master AES key with Member's RSA Public Key
            const envelopeKey = await wrapMasterKeyWithRSA(memoryKey, publicKey);

            // Sobre por dispositivo: se suma al mapa sin pisar los sobres de
            // los demás dispositivos ni un escrow PIN previo. Sin solicitud de
            // dispositivo (miembro nuevo o solicitud antigua) va al campo
            // heredado, como hasta ahora.
            await setDoc(doc(db, 'families', family!.id, 'escrow', memberId), deviceRequest
                ? { rsaEnvelopes: { [deviceRequest.deviceId]: envelopeKey } }
                : { rsaEncryptedKey: envelopeKey }, { merge: true });

            await updateDoc(doc(db, 'familyMembers', member.id), {
                vaultDeviceRequest: deleteField(),
                vaultAccessRequestedAt: deleteField(),
            });

            toast.success("Acceso concedido 🔒", { id: tid });
            setEscrowStatus(prev => ({ ...prev, [memberId]: 'ok' }));
        } catch (e) {
            console.error("Error approving access", e);
            toast.error("Error al conceder acceso", { id: tid });
        }
    };

    const handleSavePin = async () => {
        if (!family || !user) return;
        if (newPin.length !== 6) { toast.error('El PIN debe tener 6 dígitos.'); return; }
        if (newPin !== confirmPin) { toast.error('Los PIN no coinciden. Escríbelos de nuevo.'); setConfirmPin(''); return; }
        const memoryKey = getMemoryVaultKey();
        if (!memoryKey) { toast.error('La bóveda debe estar desbloqueada en este dispositivo para crear tu PIN.'); return; }
        setSavingPin(true);
        try {
            const payload = await createEscrowPayload(memoryKey, newPin);
            // Campos propios del PIN con merge: no se toca ningún sobre RSA
            await setDoc(doc(db, 'families', family.id, 'escrow', user.uid),
                { pinSalt: payload.salt, pinEncryptedKey: payload.encryptedKey }, { merge: true });
            setOwnHasPin(true);
            setShowPinForm(false);
            toast.success('PIN guardado. Ya puedes entrar con él en previews y dispositivos nuevos.');
        } catch (e) {
            console.error('Error saving vault PIN', e);
            toast.error('No se pudo guardar el PIN. Inténtalo de nuevo.');
        }
        setNewPin(''); setConfirmPin(''); setSavingPin(false);
    };

    const handleRemoveMember = async (memberId: string, memberName: string) => {
        if (!(await confirm(`¿Estás seguro que deseas eliminar a ${memberName} de la familia? Perderá el acceso inmediatamente.`))) return;
        
        const tid = toast.loading("Eliminando familiar...");
        try {
            await removeMember(memberId);
            toast.success("Familiar eliminado", { id: tid });
            setEscrowStatus(prev => {
                const next = { ...prev };
                delete next[memberId];
                return next;
            });
        } catch (e) {
            console.error(e);
            toast.error("Error al eliminar", { id: tid });
        }
    };

    const handleCreate = async () => {
        if (!familyName.trim()) return;
        setLoading(true);
        try {
            await createFamily(familyName.trim());
            toast.success(t('family.title') + ' ✨');
        } catch (err) {
            toast.error(String(err));
        }
        setLoading(false);
    };

    const handleJoin = async () => {
        if (!inviteCode.trim()) return;
        setLoading(true);
        try {
            await joinFamily(inviteCode.trim());
            toast.success('🎉');
        } catch (err) {
            toast.error(String(err));
        }
        setLoading(false);
    };

    const copyCode = async () => {
        if (!family) return;
        await navigator.clipboard.writeText(family.inviteCode);
        setCopied(true);
        toast.success(t('family.codeCopied'));
        setTimeout(() => setCopied(false), 2000);
    };

    // Family exists — show family view
    if (family) {
        return (
            <div className="space-y-5 sm:space-y-6 animate-fade-in max-w-2xl mx-auto w-full">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t('family.title')}</h1>

                {/* Family card */}
                <div className="card">
                    <div className="flex items-center justify-between mb-6">
                        <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-12 h-12 rounded-2xl gradient-primary flex items-center justify-center shrink-0 shadow-lg shadow-primary-500/25" aria-hidden="true">
                                <Users size={24} className="text-white" />
                            </div>
                            <div className="min-w-0">
                                <h2 className="text-xl font-bold truncate">{family.name}</h2>
                                <p className="text-sm text-black/70 dark:text-white/70">
                                    {members.length} {t('family.members').toLowerCase()}
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Invite code */}
                    <div className="glass-soft p-4 sm:p-5 rounded-3xl mb-7">
                        <p className="text-xs font-semibold uppercase tracking-wider text-black/70 dark:text-white/70 mb-2.5">
                            {t('family.shareCode')}
                        </p>
                        <div className="flex items-center gap-3">
                            <code className="flex-1 min-w-0 break-all text-lg sm:text-2xl font-mono font-bold tracking-[0.22em] sm:tracking-[0.3em] text-primary-700 dark:text-primary-300">
                                {family.inviteCode}
                            </code>
                            <button
                                type="button"
                                onClick={copyCode}
                                aria-label="Copiar código de invitación"
                                title="Copiar código de invitación"
                                className="w-11 h-11 shrink-0 grid place-items-center rounded-full bg-white/50 dark:bg-white/10 hover:bg-white/80 dark:hover:bg-white/20 transition-colors cursor-pointer active:scale-95"
                            >
                                {copied ? (
                                    <Check size={20} className="text-accent-700 dark:text-accent-300" aria-hidden="true" />
                                ) : (
                                    <Copy size={20} className="text-primary-600 dark:text-primary-300" aria-hidden="true" />
                                )}
                            </button>
                        </div>
                    </div>

                    {/* Members list */}
                    <div className="space-y-2.5">
                        <h3 className="text-xs font-semibold text-black/70 dark:text-white/70 uppercase tracking-wider pb-1">
                            {t('family.members')}
                        </h3>
                        {members.length === 0 && (
                            <p className="glass-soft rounded-3xl px-4 py-5 text-center text-sm text-black/70 dark:text-white/70">
                                Todavía no hay miembros. Comparte el código de invitación para sumar a tu familia.
                            </p>
                        )}
                        {members.map((member) => (
                            <div
                                key={member.id}
                                className="glass-soft flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3 rounded-3xl"
                            >
                                {member.photoURL ? (
                                    <img
                                        src={member.photoURL}
                                        alt=""
                                        className="w-11 h-11 rounded-full shrink-0 ring-2 ring-white/60 dark:ring-white/20 object-cover"
                                    />
                                ) : (
                                    <div className="w-11 h-11 rounded-full gradient-primary flex items-center justify-center shrink-0" aria-hidden="true">
                                        <span className="text-white font-bold text-sm">
                                            {member.displayName?.charAt(0) || '?'}
                                        </span>
                                    </div>
                                )}
                                <div className="flex-1 min-w-[9rem]">
                                    <p className="font-medium truncate">{member.displayName}</p>
                                    <p className="text-xs text-black/70 dark:text-white/70">
                                        {t(`family.${member.role}`)}
                                    </p>
                                </div>
                                {family.isVaultEnabled && (() => {
                                    const hasRequest = !!member.vaultDeviceRequest || !!member.vaultAccessRequestedAt;
                                    const canApprove = hasRequest
                                        ? !!(member.vaultDeviceRequest?.publicKey || member.publicKey)
                                        : member.userId !== user?.uid && escrowStatus[member.userId] === 'none' && !!member.publicKey;
                                    return canApprove ? (
                                        <button
                                            type="button"
                                            onClick={() => handleApproveAccess(member)}
                                            className="btn-primary text-sm font-semibold !px-4 flex items-center gap-1.5 shrink-0 cursor-pointer"
                                            title="Conceder acceso a Bóveda en su dispositivo nuevo"
                                        >
                                            <ShieldCheck size={16} aria-hidden="true" /> Aprobar Bóveda
                                        </button>
                                    ) : null;
                                })()}
                                {family.isVaultEnabled && !member.publicKey && !member.vaultDeviceRequest && (
                                    <div className="text-xs font-medium text-amber-800 dark:text-warning-400 bg-warning-500/15 flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-full" title="El usuario debe iniciar sesión para generar sus llaves de seguridad">
                                        <ShieldAlert size={14} aria-hidden="true" /> Pendiente de Ingreso
                                    </div>
                                )}
                                {family.isVaultEnabled && (member.vaultDeviceRequest || member.vaultAccessRequestedAt) && (
                                    <div className="text-xs font-medium text-amber-800 dark:text-warning-400 bg-warning-500/15 flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-full">
                                        <ShieldAlert size={14} aria-hidden="true" /> Solicita acceso en un dispositivo nuevo
                                    </div>
                                )}
                                {family.isVaultEnabled && !member.vaultDeviceRequest && !member.vaultAccessRequestedAt
                                    && escrowStatus[member.userId] === 'none' && member.publicKey && member.userId !== user?.uid && (
                                    <div className="text-xs font-medium text-amber-800 dark:text-warning-400 bg-warning-500/15 flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-full">
                                        <ShieldAlert size={14} aria-hidden="true" /> Esperando aprobación
                                    </div>
                                )}
                                {family.isVaultEnabled && escrowStatus[member.userId] === 'ok'
                                    && !member.vaultDeviceRequest && !member.vaultAccessRequestedAt && (
                                    <div className="text-xs font-medium text-accent-700 dark:text-accent-300 bg-accent-500/15 flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-full">
                                        <ShieldCheck size={14} aria-hidden="true" /> Bóveda OK
                                    </div>
                                )}
                                {isOwner && member.userId !== user?.uid && (
                                    <button
                                        type="button"
                                        onClick={() => handleRemoveMember(member.userId, member.displayName || 'este miembro')}
                                        className="w-11 h-11 shrink-0 grid place-items-center rounded-full text-black/55 dark:text-white/55 hover:bg-danger-500/10 hover:text-danger-600 dark:hover:text-danger-400 transition-colors cursor-pointer active:scale-95"
                                        title="Eliminar miembro"
                                        aria-label={`Eliminar a ${member.displayName || 'este miembro'} de la familia`}
                                    >
                                        <Trash2 size={18} aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </div>

                {family.isVaultEnabled && (
                    <div className="card">
                        <div className="flex items-center gap-3.5 mb-3">
                            <div className="w-12 h-12 rounded-2xl gradient-primary flex items-center justify-center shrink-0 shadow-lg shadow-primary-500/25" aria-hidden="true">
                                <KeyRound size={24} className="text-white" />
                            </div>
                            <h2 className="text-xl font-bold">PIN de la bóveda</h2>
                        </div>
                        <p className="text-sm text-black/70 dark:text-white/70 leading-relaxed mb-4">
                            Tu PIN de 6 dígitos sirve para entrar en previews y dispositivos nuevos sin pedir aprobaciones, como antes. Cada miembro tiene el suyo.
                            {ownHasPin ? ' Ya tienes uno creado; puedes cambiarlo cuando quieras.' : ' Todavía no tienes uno.'}
                        </p>
                        {!showPinForm ? (
                            <button type="button" onClick={() => setShowPinForm(true)} className="btn-primary !min-h-12 px-6 cursor-pointer">
                                {ownHasPin ? 'Cambiar PIN' : 'Crear PIN'}
                            </button>
                        ) : (
                            <div className="space-y-3 max-w-xs">
                                <input type="password" inputMode="numeric" maxLength={6} value={newPin}
                                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                                    placeholder="PIN nuevo (6 dígitos)" aria-label="PIN nuevo"
                                    className="input-field !rounded-2xl text-center tracking-[0.4em] font-mono" autoComplete="new-password" />
                                <input type="password" inputMode="numeric" maxLength={6} value={confirmPin}
                                    onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                                    placeholder="Repite el PIN" aria-label="Repite el PIN"
                                    className="input-field !rounded-2xl text-center tracking-[0.4em] font-mono" autoComplete="new-password" />
                                <div className="flex gap-3">
                                    <button type="button" onClick={() => { setShowPinForm(false); setNewPin(''); setConfirmPin(''); }}
                                        className="btn-secondary flex-1 !min-h-12 cursor-pointer">Cancelar</button>
                                    <button type="button" onClick={handleSavePin} disabled={savingPin || newPin.length !== 6 || confirmPin.length !== 6}
                                        className="btn-primary flex-1 !min-h-12 cursor-pointer disabled:opacity-50">
                                        {savingPin ? 'Guardando…' : 'Guardar PIN'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        );
    }

    // No family — onboarding
    return (
        <div className="min-h-[70dvh] flex items-center justify-center py-6">
            <div className="w-full max-w-md animate-slide-up">
                {mode === 'choose' && (
                    <div className="card text-center space-y-6">
                        <div className="w-20 h-20 rounded-3xl gradient-primary flex items-center justify-center mx-auto shadow-lg shadow-primary-500/30" aria-hidden="true">
                            <Users size={36} className="text-white" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold tracking-tight mb-2">{t('family.noFamily')}</h1>
                            <p className="text-black/70 dark:text-white/70 leading-relaxed">
                                {t('family.noFamilyDesc')}
                            </p>
                        </div>
                        <div className="space-y-3">
                            <button
                                type="button"
                                onClick={() => setMode('create')}
                                className="btn-primary w-full !min-h-12 flex items-center justify-center gap-2 cursor-pointer"
                            >
                                <Users size={18} />
                                {t('family.createFamily')}
                                <ArrowRight size={16} />
                            </button>
                            <button
                                type="button"
                                onClick={() => setMode('join')}
                                className="btn-secondary w-full !min-h-12 flex items-center justify-center gap-2 cursor-pointer"
                            >
                                <UserPlus size={18} />
                                {t('family.joinFamily')}
                            </button>
                        </div>
                    </div>
                )}

                {mode === 'create' && (
                    <div className="card space-y-5">
                        <h2 className="text-xl font-bold tracking-tight">{t('family.createFamily')}</h2>
                        <div>
                            <label htmlFor="family-name" className="block text-sm font-medium mb-1.5">
                                {t('family.familyName')}
                            </label>
                            <input
                                id="family-name"
                                type="text"
                                value={familyName}
                                onChange={(e) => setFamilyName(e.target.value)}
                                placeholder={t('family.familyNamePlaceholder')}
                                className="input-field !rounded-2xl"
                                autoComplete="off"
                                autoFocus
                            />
                        </div>
                        <div className="flex gap-3">
                            <button
                                type="button"
                                onClick={() => setMode('choose')}
                                className="btn-secondary flex-1 !min-h-12 cursor-pointer"
                            >
                                {t('common.back')}
                            </button>
                            <button
                                type="button"
                                onClick={handleCreate}
                                disabled={loading || !familyName.trim()}
                                className="btn-primary flex-1 !min-h-12 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {loading ? t('family.creating') : t('common.create')}
                            </button>
                        </div>
                    </div>
                )}

                {mode === 'join' && (
                    <div className="card space-y-5">
                        <h2 className="text-xl font-bold tracking-tight">{t('family.joinFamily')}</h2>
                        <div>
                            <label htmlFor="family-invite-code" className="block text-sm font-medium mb-1.5">
                                {t('family.inviteCode')}
                            </label>
                            <input
                                id="family-invite-code"
                                type="text"
                                value={inviteCode}
                                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                                placeholder={t('family.inviteCodePlaceholder')}
                                className="input-field !rounded-2xl text-center font-mono text-lg tracking-[0.2em] uppercase"
                                maxLength={8}
                                autoFocus
                            />
                        </div>
                        <div className="flex gap-3">
                            <button
                                type="button"
                                onClick={() => setMode('choose')}
                                className="btn-secondary flex-1 !min-h-12 cursor-pointer"
                            >
                                {t('common.back')}
                            </button>
                            <button
                                type="button"
                                onClick={handleJoin}
                                disabled={loading || !inviteCode.trim()}
                                className="btn-primary flex-1 !min-h-12 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {loading ? t('family.joining') : t('family.joinFamily')}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
