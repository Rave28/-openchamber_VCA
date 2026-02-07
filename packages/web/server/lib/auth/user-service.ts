import crypto from "crypto";
import { AuthProvider, AuthProviderType, AuthResult, User } from "./types.js";
import { CredentialsProvider } from "./providers/credentials.js";
import { GoogleProvider } from "./providers/google.js";

interface UserServiceConfig {
  sessionTtlMs?: number;
  cookieName?: string;
  providers: {
    credentials?: { password?: string };
    google?: {
      clientId?: string;
      clientSecret?: string;
      redirectUri?: string;
    };
  };
}

interface Session {
  token: string;
  user: User;
  createdAt: number;
  lastSeen: number;
}

export class UserService {
  private providers = new Map<AuthProviderType, AuthProvider>();
  private sessions = new Map<string, Session>();
  private sessionTtlMs: number;
  public cookieName: string;

  constructor(config: UserServiceConfig) {
    this.sessionTtlMs = config.sessionTtlMs || 12 * 60 * 60 * 1000;
    this.cookieName = config.cookieName || "oc_ui_session";

    if (config.providers.credentials?.password) {
      this.providers.set(
        AuthProviderType.CREDENTIALS,
        new CredentialsProvider(config.providers.credentials),
      );
    }

    if (config.providers.google?.clientId) {
      this.providers.set(
        AuthProviderType.GOOGLE,
        new GoogleProvider(config.providers.google),
      );
    }

    // Start cleanup timer
    setInterval(() => this.cleanupStaleSessions(), 10 * 60 * 1000).unref();
  }

  async authenticate(
    type: AuthProviderType,
    credentials: Record<string, unknown>,
  ): Promise<AuthResult> {
    const provider = this.providers.get(type);
    if (!provider) {
      return { success: false, error: `Provider ${type} not configured` };
    }
    return provider.authenticate(credentials);
  }

  createSession(user: User): string {
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    this.sessions.set(token, {
      token,
      user,
      createdAt: now,
      lastSeen: now,
    });
    return token;
  }

  validateSession(token: string): Session | null {
    if (!token) return null;

    const session = this.sessions.get(token);
    if (!session) return null;

    if (Date.now() - session.lastSeen > this.sessionTtlMs) {
      this.sessions.delete(token);
      return null;
    }

    session.lastSeen = Date.now();
    return session;
  }

  revokeSession(token: string) {
    this.sessions.delete(token);
  }

  getGoogleAuthUrl(state: string): string | null {
    const provider = this.providers.get(
      AuthProviderType.GOOGLE,
    ) as GoogleProvider;
    if (!provider) return null;
    return provider.getAuthUrl(state);
  }

  isProviderEnabled(type: AuthProviderType): boolean {
    return this.providers.has(type);
  }

  private cleanupStaleSessions() {
    const now = Date.now();
    for (const [token, session] of this.sessions.entries()) {
      if (now - session.lastSeen > this.sessionTtlMs) {
        this.sessions.delete(token);
      }
    }
  }
}
