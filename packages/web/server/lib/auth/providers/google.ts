import {
  AuthProvider,
  AuthProviderType,
  AuthResult,
  UserRole,
} from "../types.js";

interface GoogleConfig {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
}

export class GoogleProvider implements AuthProvider {
  type = AuthProviderType.GOOGLE;

  private GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
  private GOOGLE_USERINFO_URI = "https://www.googleapis.com/oauth2/v3/userinfo";

  constructor(private config: GoogleConfig) {}

  isEnabled(): boolean {
    return !!(this.config.clientId && this.config.clientSecret);
  }

  async authenticate(
    credentials: Record<string, unknown>,
  ): Promise<AuthResult> {
    if (!this.isEnabled()) {
      return { success: false, error: "Google Auth not configured" };
    }

    const { code } = credentials;
    if (typeof code !== "string" || !code) {
      return { success: false, error: "Missing authorization code" };
    }

    try {
      // Exchange code for token
      const tokenParams = new URLSearchParams({
        code,
        client_id: this.config.clientId!,
        client_secret: this.config.clientSecret!,
        redirect_uri: this.config.redirectUri!,
        grant_type: "authorization_code",
      });

      const tokenRes = await fetch(this.GOOGLE_TOKEN_URI, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenParams,
      });

      if (!tokenRes.ok) {
        throw new Error("Failed to exchange token");
      }

      const tokenData = await tokenRes.json();

      // Get User Info
      const userRes = await fetch(this.GOOGLE_USERINFO_URI, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });

      if (!userRes.ok) {
        throw new Error("Failed to fetch user info");
      }

      const userData = await userRes.json();

      return {
        success: true,
        user: {
          id: userData.sub || userData.id,
          email: userData.email,
          name: userData.name,
          roles: [UserRole.USER], // Default role for social login
          provider: AuthProviderType.GOOGLE,
          providerId: userData.sub,
          createdAt: new Date(), // In a real DB we'd look this up
          lastLogin: new Date(),
        },
      };
    } catch (err: unknown) {
      console.error("Google Auth Error:", err);
      const errorMessage =
        err instanceof Error ? err.message : "Authentication failed";
      return { success: false, error: errorMessage };
    }
  }

  getAuthUrl(state: string): string {
    if (!this.isEnabled()) return "";

    const params = new URLSearchParams({
      client_id: this.config.clientId!,
      redirect_uri: this.config.redirectUri!,
      response_type: "code",
      scope: "openid email profile",
      state: state,
      access_type: "online",
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
}
