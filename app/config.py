from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "ZipShare"
    app_env: str = "development"
    secret_key: str = "dev-secret-change-me"
    database_url: str = "postgresql+psycopg://zipshare_user:zipshare_pass@localhost:5432/zipshare"

    aws_region: str = "ap-south-1"
    s3_bucket_name: str = ""
    s3_prefix: str = "zipshare/objects/"
    presigned_expiry_seconds: int = 60

    max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()