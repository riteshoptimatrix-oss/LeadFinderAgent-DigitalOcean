from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List, Dict, Any, Optional


class Settings(BaseSettings):
    PROJECT_NAME: str = "Lead Finder Agent"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"

    # MongoDB
    MONGODB_URL: str = "mongodb://localhost:27017/lead_finder_agent"  # Default, to be overridden by env
    DATABASE_NAME: str = "lead_finder_agent"

    # Security
    SECRET_KEY: str = "super_secret_key_change_in_production"
    ENCRYPTION_KEY: Optional[str] = None
    EMAIL_TESTING_ALLOWED_EMAILS: str = "khushi.optimatrix@gmail.com"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15  # 15 minutes
    REFRESH_TOKEN_EXPIRE_MINUTES: int = 10080  # 7 days
    JWT_ISSUER: str = "optimatrix_auth_server"
    JWT_AUDIENCE: str = "lead_finder_frontend"

    # SSL Configuration
    DISABLE_SSL_VERIFICATION: str = "false"

    # Admin Setup
    ADMIN_EMAIL: Optional[str] = None
    ADMIN_PASSWORD: Optional[str] = None
    ADMIN_NAME: str = "System Administrator"

    # Demo User Setup
    DEMO_USER_EMAIL: str = "demo@leadfinderagent.com"
    DEMO_USER_PASSWORD: str = "demo123@.com"
    DEMO_USER_NAME: str = "Demo User"

    # CORS
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Request Limits
    MAX_REQUEST_SIZE_MB: int = 10
    AI_X_API_RATE_LIMIT_PER_MINUTE: int = 60
    AI_X_API_MAX_PAGE_LIMIT: int = 500

    # Browser & Worker Resource Controls
    BROWSER_MAX_CONCURRENCY: int = 3
    BROWSER_PAGE_TIMEOUT_MS: int = 30000
    BROWSER_WATCHDOG_INTERVAL_SECONDS: int = 300
    BROWSER_MAX_CHILD_PROCESSES: int = 30
    PREWARM_AI_BROWSER: bool = False
    ENABLE_AUTO_REPORT_WORKER: bool = False
    ENABLE_LEGACY_WORKERS: bool = False
    SCREENSHOT_RETENTION_DAYS: int = 7
    REPORT_RETENTION_DAYS: int = 14
    UIUX_SCREENSHOT_FORMAT: str = "jpeg"
    UIUX_SCREENSHOT_QUALITY: int = 80

    # Environment
    ENVIRONMENT: str = "development"
    FRONTEND_BASE_URL: str = "http://localhost:3000"
    BACKEND_PUBLIC_URL: str = "https://leadfinder.easymsgsender.com"
    TRACKING_DOMAIN: str = "leadfinder.easymsgsender.com"

    # ── SMTP (Email AI fallback / default outbound relay) ──────────────────
    SMTP_SERVER: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_ENCRYPTION: str = "TLS"   # TLS (STARTTLS), SSL (implicit SSL/TLS), or None
    SMTP_USE_AUTH: bool = True
    SMTP_FROM_NAME: str = "Lead Finder Agent"
    SMTP_FROM_EMAIL: str = ""

    # ── Transactional Auth Emails (Forgot Password ONLY — isolated from Mail Sender) ─
    # "auto" prefers configured AUTH_SMTP (or SMTP fallback) and falls back to Resend.
    AUTH_EMAIL_PROVIDER: str = "auto"
    AUTH_SMTP_SERVER: str = ""
    AUTH_SMTP_PORT: int = 465
    AUTH_SMTP_USERNAME: str = ""
    AUTH_SMTP_PASSWORD: str = ""
    AUTH_SMTP_ENCRYPTION: str = "SSL"   # SSL (465), TLS (587), or None
    AUTH_SMTP_USE_AUTH: bool = True
    AUTH_SMTP_FROM_NAME: str = "Lead Finder Agent"
    AUTH_SMTP_FROM_EMAIL: str = ""
    AUTH_SMTP_NO_REPLY: bool = True
    AUTH_SMTP_REPLY_TO: str = ""
    RESEND_API_KEY: str = ""
    RESEND_FROM_EMAIL: str = "onboarding@resend.dev"

    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True, extra="ignore")

    @property
    def cors_origins_list(self) -> List[str]:
        """Parse comma-separated CORS origins into a list."""
        origins = [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]
        for local_origin in [
            "http://localhost:3000", "http://127.0.0.1:3000",
            "http://localhost:3001", "http://127.0.0.1:3001",
            "http://localhost:8000", "http://127.0.0.1:8000"
        ]:
            if local_origin not in origins:
                origins.append(local_origin)
        return origins

    @property
    def smtp_is_configured(self) -> bool:
        """True when usable Mail Sender fallback SMTP credentials are present."""
        return bool(self.SMTP_SERVER and self.SMTP_USERNAME and self.SMTP_PASSWORD)

    @property
    def auth_smtp_is_configured(self) -> bool:
        """True when dedicated Forgot Password SMTP credentials are present."""
        return bool(self.AUTH_SMTP_SERVER and self.AUTH_SMTP_USERNAME and self.AUTH_SMTP_PASSWORD)

    def smtp_profile_dict(self, name: str = "Default SMTP (env)") -> Dict[str, Any]:
        """Build a default SMTP profile from environment configuration."""
        return {
            "name": name,
            "host": self.SMTP_SERVER,
            "port": self.SMTP_PORT,
            "username": self.SMTP_USERNAME,
            "password": self.SMTP_PASSWORD,
            "encryption": self.SMTP_ENCRYPTION if self.SMTP_ENCRYPTION in ("TLS", "SSL", "None") else "TLS",
            "timeout": 15,
            "daily_limit": 500,
            "hourly_limit": 50,
            "priority": 1,
            "is_active": True,
            "is_default": True,
        }


settings = Settings()
