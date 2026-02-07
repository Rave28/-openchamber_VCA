import crypto from "crypto";
import {
  AuthProvider,
  AuthProviderType,
  AuthResult,
  UserRole,
} from "../types.js";

interface CredentialsConfig {
  password?: string;
}

export class CredentialsProvider implements AuthProvider {
  type = AuthProviderType.CREDENTIALS;
  private expectedHash: Buffer | null = null;
  private salt: Buffer | null = null;

  constructor(private config: CredentialsConfig) {
    if (this.config.password) {
      this.salt = crypto.randomBytes(16);
      this.expectedHash = crypto.scryptSync(
        this.normalizePassword(this.config.password),
        this.salt,
        64,
      );
    }
  }

  private normalizePassword(candidate: unknown): string {
    if (typeof candidate !== "string") {
      return "";
    }
    return candidate.normalize().trim();
  }

  async authenticate(
    credentials: Record<string, unknown>,
  ): Promise<AuthResult> {
    if (!this.expectedHash || !this.salt) {
      return {
        success: false,
        error: "Password authentication not configured",
      };
    }

    const { password } = credentials;
    const normalizedCandidate = this.normalizePassword(password);

    if (!normalizedCandidate) {
      return { success: false, error: "Invalid credentials" };
    }

    try {
      const candidateHash = crypto.scryptSync(
        normalizedCandidate,
        this.salt,
        64,
      );
      const match = crypto.timingSafeEqual(candidateHash, this.expectedHash);

      if (match) {
        return {
          success: true,
          user: {
            id: "admin", // Single user admin model for now
            roles: [UserRole.ADMIN],
            provider: AuthProviderType.CREDENTIALS,
            createdAt: new Date(),
            lastLogin: new Date(),
          },
        };
      } else {
        return { success: false, error: "Invalid credentials" };
      }
    } catch {
      return { success: false, error: "Authentication error" };
    }
  }
}
