import os
from enum import StrEnum
from pathlib import Path
from typing import Literal
from uuid import UUID

from pydantic import Field, PostgresDsn, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Environment(StrEnum):
  development = "development"
  testing = "testing"
  production = "production"


# Support both the prefixed (bessel_ENV, matching env_prefix) and bare (ENV) forms,
# and feed the result into Settings.ENV as its default so the env-file selection and
# the runtime environment can never disagree.
env = Environment(os.getenv("bessel_ENV") or os.getenv("ENV") or Environment.development)
env_file = ".env.testing" if env == Environment.testing else ".env"

file_extension = ".exe" if os.name == "nt" else ""


class Settings(BaseSettings):
  ENV: Environment = env
  # The deployed commit; empty outside a deploy.
  RELEASE: str = ""
  LOG_LEVEL: str = "DEBUG"

  CORS_ORIGINS: list[str] = Field(
    default=[
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://localhost:3001",
      "http://127.0.0.1:3001",
      # Electron desktop app (protocol.handle serves from app://localhost in production)
      "app://localhost",
    ]
  )
  FRONTEND_BASE_URL: str = Field(default="http://localhost:3001")
  # Public URL of this API, used to build OAuth redirect URIs.
  API_BASE_URL: str = Field(default="http://127.0.0.1:8100")

  # Fernet key (`Fernet.generate_key()`) encrypting third-party credentials at rest.
  CREDENTIALS_ENCRYPTION_KEY: str = ""

  # Redis
  REDIS_HOST: str = "127.0.0.1"
  REDIS_PORT: int = 6379
  REDIS_DB: int = 0

  # Database
  POSTGRES_USER: str = ""
  POSTGRES_PASSWORD: str = Field(default="")
  POSTGRES_HOST: str = "127.0.0.1"
  POSTGRES_PORT: int = 5432
  POSTGRES_DB: str = Field(default="flow")

  DATABASE_POOL_SIZE: int = Field(default=5)
  DATABASE_SYNC_POOL_SIZE: int = Field(default=1)
  DATABASE_POOL_RECYCLE_SECONDS: int = Field(default=600)  # 10 minutes
  DATABASE_COMMAND_TIMEOUT_SECONDS: int = Field(default=30)

  # Bulk jobs spread settings
  BULK_JOBS_SPREAD_THRESHOLD: int = 50
  BULK_JOBS_SPREAD_TARGET_DELAY_MS: int = 200
  BULK_JOBS_SPREAD_MIN_DELAY_MS: int = 50
  BULK_JOBS_SPREAD_MAX_MS: int = 300_000

  # Sentry
  SENTRY_DSN: str | None = None

  # Auth0
  AUTH0_DOMAIN: str = ""
  AUTH0_AUDIENCE: str = ""
  AUTH0_ALGORITHMS: list[str] = ["RS256"]
  # The Auth0 applications (web/desktop, iOS) whose tokens the web API accepts. Anyone can register an app in the
  # tenant (dynamic client registration, for MCP), and without this list a token such an app obtains for the web
  # API's audience would pass. Empty: any app, with a warning in production.
  AUTH0_CLIENT_IDS: list[str] = []

  # MCP server. Public URL of the /mcp endpoint exactly as users enter it in
  # Claude; it is also the identifier of the Auth0 API that MCP tokens target.
  MCP_RESOURCE_URL: str = "http://localhost:8100/mcp"

  # Google Places
  GOOGLE_PLACES_API_KEY: str = ""

  # Google Calendar OAuth (web application client)
  GOOGLE_OAUTH_CLIENT_ID: str = ""
  GOOGLE_OAUTH_CLIENT_SECRET: str = ""

  # OpenRouter (LLM features such as recipe import)
  OPENROUTER_API_KEY: str = ""
  RECIPE_IMPORT_MODEL: str = "google/gemini-3.1-flash-lite"

  # Memory search by meaning: a fastembed model run on this server, downloaded on first use. Empty: words only.
  MEMORY_EMBEDDING_MODEL: str = ""
  MEMORY_EMBEDDING_CACHE_DIR: Path | None = None
  # The loaded model takes 1.5 GB: where memory is scarce, let it go after this long without a search. 0 keeps it.
  MEMORY_EMBEDDING_IDLE_MINUTES: float = 0

  # Enable Banking (open banking account data). The free, restricted mode only
  # reaches accounts linked in the Enable Banking control panel, so only the
  # users listed here may connect a bank.
  ENABLE_BANKING_APP_ID: str = ""
  # The application's RSA private key as PEM (literal "\n" allowed), or a path to it.
  ENABLE_BANKING_PRIVATE_KEY: str = ""
  ENABLE_BANKING_PRIVATE_KEY_PATH: str = ""
  # Must match a redirect URL registered for the app; defaults to the web app's callback page.
  ENABLE_BANKING_REDIRECT_URL: str = ""
  ENABLE_BANKING_USER_IDS: list[UUID] = Field(default=[])
  # The banks users may connect, as Enable Banking names them. The sandbox's real
  # banks send users to the banks' own test logins, so local testing uses "Mock ASPSP".
  ENABLE_BANKING_BANKS: list[str] = Field(default=["Skandia", "Klarna", "Marginalen Bank", "Revolut"])
  ENABLE_BANKING_BANK_COUNTRY: str = "SE"

  # Avanza through its unofficial web API. The login can also trade, so only
  # the users listed here may store one.
  AVANZA_USER_IDS: list[UUID] = Field(default=[])

  # Worker
  WORKER_MAX_RETRIES: int = 20
  WORKER_MIN_BACKOFF_MILLISECONDS: int = 2_000

  # Uploaded files (task images, invoices) go to an S3-compatible bucket,
  # Cloudflare R2 in production; without one, development and tests use a
  # local folder. Production refuses uploads until the bucket is set up, since
  # a container's own disk is lost on every deploy.
  STORAGE_ENDPOINT_URL: str = ""
  STORAGE_BUCKET: str = ""
  STORAGE_ACCESS_KEY_ID: str = ""
  STORAGE_SECRET_ACCESS_KEY: str = ""
  FILES_DIR: str = Field(default="./data")

  # Oldest iOS build (CFBundleVersion) still served; older ones get 426 and an
  # update screen. 0 serves every build. Clients that don't send a build, like
  # the web app, are never turned away.
  IOS_MIN_BUILD: int = 0

  model_config = SettingsConfigDict(env_prefix="bessel_", env_file_encoding="utf-8", case_sensitive=False, env_file=env_file, extra="allow")

  def get_postgres_dsn(self, driver: Literal["asyncpg", "psycopg2"]) -> str:
    return str(
      PostgresDsn.build(
        scheme=f"postgresql+{driver}",
        username=self.POSTGRES_USER,
        password=self.POSTGRES_PASSWORD,
        host=self.POSTGRES_HOST,
        port=self.POSTGRES_PORT,
        path=self.POSTGRES_DB,
      )
    )

  @property
  def redis_url(self) -> str:
    return f"redis://{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"

  def is_environment(self, environments: set[Environment]) -> bool:
    return self.ENV in environments

  def is_testing(self) -> bool:
    return self.is_environment({Environment.testing})

  def is_development(self) -> bool:
    return self.is_environment({Environment.development})

  def enable_banking_private_key(self) -> str:
    if self.ENABLE_BANKING_PRIVATE_KEY_PATH:
      return Path(self.ENABLE_BANKING_PRIVATE_KEY_PATH).read_text()
    return self.ENABLE_BANKING_PRIVATE_KEY.replace("\\n", "\n")

  def enable_banking_redirect_url(self) -> str:
    return self.ENABLE_BANKING_REDIRECT_URL or self.generate_frontend_url("bank-connections/callback")

  def storage_configured(self) -> bool:
    return all((self.STORAGE_ENDPOINT_URL, self.STORAGE_BUCKET, self.STORAGE_ACCESS_KEY_ID, self.STORAGE_SECRET_ACCESS_KEY))

  def enable_banking_configured(self) -> bool:
    return bool(self.ENABLE_BANKING_APP_ID and (self.ENABLE_BANKING_PRIVATE_KEY or self.ENABLE_BANKING_PRIVATE_KEY_PATH))

  def generate_frontend_url(self, path: str) -> str:
    return f"{self.FRONTEND_BASE_URL}/{path}"

  @model_validator(mode="after")
  def validate_production_settings(self) -> "Settings":
    """Validate that required settings are configured in production."""
    # Auth0 signs with its RSA key. An HMAC algorithm here would let a token signed with the public key (which anyone
    # can fetch) pass, so only RSA algorithms are accepted.
    if not self.AUTH0_ALGORITHMS or any(not alg.startswith(("RS", "PS")) for alg in self.AUTH0_ALGORITHMS):
      raise ValueError(f"AUTH0_ALGORITHMS must list only RSA algorithms, got {self.AUTH0_ALGORITHMS}")

    if self.ENV == Environment.production:
      missing = []

      # Required database settings
      if not self.POSTGRES_USER:
        missing.append("POSTGRES_USER")
      if not self.POSTGRES_PASSWORD:
        missing.append("POSTGRES_PASSWORD")

      # Auth is mandatory in production — an empty domain/audience would make
      # every authenticated request fail at runtime instead of failing the boot.
      if not self.AUTH0_DOMAIN:
        missing.append("AUTH0_DOMAIN")
      if not self.AUTH0_AUDIENCE:
        missing.append("AUTH0_AUDIENCE")

      if missing:
        raise ValueError(f"Missing required environment variables for production: {', '.join(missing)}")

    return self


settings = Settings()
