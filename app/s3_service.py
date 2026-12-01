import re
import uuid
import boto3
from botocore.exceptions import ClientError

from app.config import settings


def get_s3_client():
    return boto3.client("s3", region_name=settings.aws_region)


def build_object_key() -> str:
    prefix = settings.s3_prefix.lstrip("/")
    if prefix and not prefix.endswith("/"):
        prefix = f"{prefix}/"
    return f"{prefix}{uuid.uuid4().hex}"


def sanitize_filename(filename: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n]+', "_", filename).strip()
    return cleaned or "download.bin"


def upload_bytes_to_s3(
    data: bytes,
    content_type: str,
    object_key: str,
) -> None:
    client = get_s3_client()
    client.put_object(
        Bucket=settings.s3_bucket_name,
        Key=object_key,
        Body=data,
        ContentType=content_type,
    )


def create_presigned_download_url(
    object_key: str,
    download_filename: str,
    expires_in: int | None = None,
) -> str:
    client = get_s3_client()
    safe_name = sanitize_filename(download_filename)
    ttl = expires_in if expires_in is not None else settings.presigned_expiry_seconds
    return client.generate_presigned_url(
        ClientMethod="get_object",
        Params={
            "Bucket": settings.s3_bucket_name,
            "Key": object_key,
            "ResponseContentDisposition": f'attachment; filename="{safe_name}"',
        },
        ExpiresIn=ttl,
    )


def delete_object_from_s3(object_key: str) -> None:
    client = get_s3_client()
    try:
        client.delete_object(
            Bucket=settings.s3_bucket_name,
            Key=object_key,
        )
    except ClientError as exc:
        raise RuntimeError(f"Failed to delete S3 object: {exc.response.get('Error', {}).get('Code', 'ClientError')}") from exc