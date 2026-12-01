export type UserRole = 
  | 'INDIVIDUAL' 
  | 'AGENT' 
  | 'AGENT_TUR_OPERATOR' 
  | 'CORPORATE' 
  | 'CORPORATE_HR' 
  | 'ADMIN' 
  | 'OPERATOR' 
  | 'MANAGER';

export type AdminPermissionModuleKey =
  | 'dashboard'
  | 'dossiers'
  | 'destinations'
  | 'appointments'
  | 'financials'
  | 'promo_codes'
  | 'users'
  | 'audit_logs'
  | 'settings';

export interface AdminModulePermission {
  view: boolean;
  manage: boolean;
}

export type AdminPermissionSet = Record<AdminPermissionModuleKey, AdminModulePermission>;

export interface User {
  id: string;
  email: string;
  role: UserRole;
  accountStatus?: string;
  fullName?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  phone?: string;
  passportNumber?: string;
  companyName?: string;
  agencyName?: string;
  taxId?: string;
  address?: string;
  adminPermissions?: AdminPermissionSet | null;
  createdAt?: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken?: string;
}

export interface LoginCredentials {
  email?: string;
  username?: string;
  passportNumber?: string;
  identifier?: string;
  password: string;
  rememberMe?: boolean;
  expectedRole?: UserRole;
  portalRole?: string;
}

export interface RegisterPayload {
  email: string;
  password: string;
  role: UserRole;
  firstName?: string;
  lastName?: string;
  phone?: string;
  passportNumber?: string;
  companyName?: string;
  agencyName?: string;
  licenseNumber?: string;
}
