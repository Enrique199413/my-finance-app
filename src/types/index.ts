// ===== USER =====
export interface AppUser {
    uid: string;
    email: string;
    displayName: string;
    photoURL?: string;
    createdAt: Date;
    preferences?: UserPreferences;
}

export interface ThemePreferences {
    primaryColor?: string;
    accentColor?: string;
    navbarColor?: string;
    backgroundColorLight?: string;
    backgroundColorDark?: string;
}

export interface UserPreferences {
    theme?: ThemePreferences;
    keepVaultUnlocked?: boolean;
}

// ===== FAMILY =====
export interface Family {
    id: string;
    name: string;
    ownerId: string;
    inviteCode: string;
    currency: string;
    shoppingListUnits?: string[];
    isVaultEnabled?: boolean; // Indicates if E2EE has been turned on for this family
    // Alias de productos confirmados por el usuario, cifrados con la
    // llave de la bóveda (ver productAliases.service). Nunca en claro.
    productAliasesEncrypted?: string;
    createdAt: Date;
}

export interface FamilyEscrow {
    familyId: string;
    userId: string;
    salt: string;
    encryptedKey: string;
    updatedAt: Date;
}

export interface FamilyMember {
    id: string;
    familyId: string;
    userId: string;
    displayName: string;
    photoURL?: string;
    role: 'owner' | 'member';
    publicKey?: string;
    vaultAccessRequestedAt?: number; // Solicitud antigua (antes del acceso por dispositivo)
    vaultDeviceRequest?: {
        deviceId: string;
        publicKey: string;
        requestedAt: number;
    };
    joinedAt: Date;
}

// ===== ACCOUNTS =====

// ===== SHOPPING =====
export interface ShoppingList {
    id: string;
    familyId: string;
    name: string;
    status: 'pending' | 'completed';
    budget?: number;
    storeName?: string;
    createdAt: Date;
    completedAt?: Date;
}

export interface ShoppingListItem {
    id: string;
    listId: string;
    name: string;
    amount: number;
    quantity?: number;
    unitPrice?: number;
    unit?: string; // pza, kg, g, L, ml, etc.
    isChecked: boolean;
    createdAt: Date;
}
