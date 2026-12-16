import base64
import hashlib
from cryptography.fernet import Fernet
from app.core.config import settings


def _fernet_from_secret(secret: str) -> Fernet:
    key_hash = hashlib.sha256(secret.encode()).digest()
    fernet_key = base64.urlsafe_b64encode(key_hash)
    return Fernet(fernet_key)


def get_fernet() -> Fernet:
    # Prefer dedicated ENCRYPTION_KEY when configured; fall back to SECRET_KEY
    raw_key = (settings.ENCRYPTION_KEY or "").strip() or settings.SECRET_KEY
    if raw_key == settings.ENCRYPTION_KEY and raw_key:
        try:
            # Accept a raw Fernet key directly if valid, otherwise derive 32-byte key via SHA-256
            return Fernet(raw_key.encode())
        except Exception:
            return _fernet_from_secret(raw_key)
    return _fernet_from_secret(raw_key)


def encrypt_string(plain_text: str) -> str:
    if not plain_text:
        return plain_text
    f = get_fernet()
    return f.encrypt(plain_text.encode()).decode()


def decrypt_string(cipher_text: str) -> str:
    if not cipher_text:
        return cipher_text
    f = get_fernet()
    try:
        return f.decrypt(cipher_text.encode()).decode()
    except Exception:
        # Backward compatibility: if ENCRYPTION_KEY was newly enabled, try SECRET_KEY before plaintext fallback
        if (settings.ENCRYPTION_KEY or "").strip():
            try:
                return _fernet_from_secret(settings.SECRET_KEY).decrypt(cipher_text.encode()).decode()
            except Exception:
                pass
        # If decryption fails (e.g. was plaintext before we added encryption), return as-is
        return cipher_text
