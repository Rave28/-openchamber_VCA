export enum UserRole {
  ADMIN = "admin",
  USER = "user",
  GUEST = "guest",
}

export interface User {
  id: string;
  email?: string;
  name?: string;
  roles: UserRole[];
  provider: AuthProviderType;
  providerId?: string; // ID from the provider (e.g. google sub)
  createdAt: Date;
  lastLogin: Date;
}

export enum AuthProviderType {
  CREDENTIALS = "credentials",
  GOOGLE = "google",
}

export interface AuthResult {
  success: boolean;
  user?: User;
  error?: string;
  redirectUrl?: string; // For OAuth flows
}

export interface AuthProvider {
  type: AuthProviderType;
  authenticate(credentials: Record<string, unknown>): Promise<AuthResult>;
}
