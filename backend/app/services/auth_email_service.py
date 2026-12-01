import asyncio
import smtplib
import ssl
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from html import escape
import httpx
from app.core.config import settings
from app.core.logger import logger


def _resolve_smtp_encryption(port: int, configured_encryption: str) -> str:
    """Normalize SMTP encryption mode and align with standard SSL/STARTTLS ports."""
    enc = (configured_encryption or "").strip().upper()
    if enc in ("NONE", "OFF", "FALSE", "NO"):
        return "NONE"
    if port == 465:
        return "SSL"
    if enc in ("SSL", "SMTPS", "SSL/TLS") and port != 587:
        return "SSL"
    if enc in ("TLS", "STARTTLS", "SSL/TLS", ""):
        return "TLS"
    return "TLS"


def _build_ssl_context() -> ssl.SSLContext:
    """Create SSL context, honoring DISABLE_SSL_VERIFICATION only when explicitly enabled."""
    if str(getattr(settings, "DISABLE_SSL_VERIFICATION", "false")).strip().lower() == "true":
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx
    return ssl.create_default_context()


def _get_auth_smtp_config():
    """Return dedicated AUTH_SMTP config if set, otherwise fallback to generic SMTP config."""
    if settings.auth_smtp_is_configured:
        return {
            "host": settings.AUTH_SMTP_SERVER.strip(),
            "port": int(settings.AUTH_SMTP_PORT or 465),
            "username": settings.AUTH_SMTP_USERNAME.strip(),
            "password": settings.AUTH_SMTP_PASSWORD,
            "encryption": settings.AUTH_SMTP_ENCRYPTION,
            "use_auth": bool(getattr(settings, "AUTH_SMTP_USE_AUTH", True)),
            "from_name": (settings.AUTH_SMTP_FROM_NAME or "Lead Finder Agent").strip(),
            "from_email": (settings.AUTH_SMTP_FROM_EMAIL or settings.AUTH_SMTP_USERNAME).strip(),
        }
    if settings.smtp_is_configured:
        return {
            "host": settings.SMTP_SERVER.strip(),
            "port": int(settings.SMTP_PORT or 587),
            "username": settings.SMTP_USERNAME.strip(),
            "password": settings.SMTP_PASSWORD,
            "encryption": settings.SMTP_ENCRYPTION,
            "use_auth": bool(getattr(settings, "SMTP_USE_AUTH", True)),
            "from_name": (settings.SMTP_FROM_NAME or "Lead Finder Agent").strip(),
            "from_email": (settings.SMTP_FROM_EMAIL or settings.SMTP_USERNAME).strip(),
        }
    return None


def _resolve_reply_to(from_email: str) -> str:
    """Resolve Reply-To header for auth emails, honoring no-reply settings."""
    explicit_reply_to = (getattr(settings, "AUTH_SMTP_REPLY_TO", "") or "").strip()
    if explicit_reply_to:
        return explicit_reply_to
    if getattr(settings, "AUTH_SMTP_NO_REPLY", True) and "@" in from_email:
        domain = from_email.split("@", 1)[1].strip()
        if domain:
            return f"noreply@{domain}"
    return from_email


def _send_email_sync(to_email: str, subject: str, html_body: str, text_body: str = "") -> bool:
    """Send an email synchronously via configured Auth SMTP server."""
    cfg = _get_auth_smtp_config()
    if not cfg:
        logger.warning(f"Auth SMTP is not configured. Skipping SMTP send to {to_email}.")
        return False

    smtp_host = cfg["host"]
    smtp_port = cfg["port"]
    smtp_user = cfg["username"]
    smtp_password = cfg["password"]
    from_email = cfg["from_email"]
    from_name = cfg["from_name"]
    encryption = _resolve_smtp_encryption(smtp_port, cfg["encryption"])
    use_auth = cfg["use_auth"]
    ssl_context = _build_ssl_context()
    no_reply = bool(getattr(settings, "AUTH_SMTP_NO_REPLY", True))
    reply_to = _resolve_reply_to(from_email)

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>"
    msg["To"] = to_email
    msg["Reply-To"] = reply_to
    if no_reply:
        msg["Auto-Submitted"] = "auto-generated"
        msg["X-Auto-Response-Suppress"] = "All"

    if text_body:
        msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    server = None
    try:
        if encryption == "SSL":
            server = smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=20, context=ssl_context)
            server.ehlo()
        else:
            server = smtplib.SMTP(smtp_host, smtp_port, timeout=20)
            server.ehlo()
            if encryption == "TLS":
                server.starttls(context=ssl_context)
                server.ehlo()

        if use_auth and smtp_user and smtp_password:
            server.login(smtp_user, smtp_password)

        server.sendmail(from_email, [to_email], msg.as_string())
        logger.info(
            f"Successfully sent auth email via SMTP ({smtp_host}:{smtp_port}, {encryption}) to {to_email}"
        )
        return True
    except Exception as e:
        logger.error(
            f"Failed to send auth email via SMTP ({smtp_host}:{smtp_port}, {encryption}) to {to_email}: {e}"
        )
        return False
    finally:
        if server is not None:
            try:
                server.quit()
            except Exception:
                pass


async def _send_via_resend(to_email: str, subject: str, html_body: str) -> bool:
    """Send transactional email using the Resend HTTP API."""
    if not settings.RESEND_API_KEY:
        return False
    from_header = f"{settings.SMTP_FROM_NAME} <{settings.RESEND_FROM_EMAIL}>"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {settings.RESEND_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": from_header,
                    "to": [to_email],
                    "subject": subject,
                    "html": html_body,
                },
            )
            if 200 <= response.status_code < 300:
                logger.info(f"Successfully sent password reset email via Resend to {to_email}")
                return True
            logger.error(f"Resend API error ({response.status_code}) sending to {to_email}: {response.text}")
            return False
    except Exception as e:
        logger.error(f"Failed to send email via Resend to {to_email}: {e}")
        return False


async def send_password_reset_email(email: str, user_name: str, reset_token: str) -> bool:
    """Send password reset email via SMTP or Resend according to AUTH_EMAIL_PROVIDER."""
    frontend_url = getattr(settings, "FRONTEND_BASE_URL", "http://localhost:3000").rstrip("/")
    reset_link = f"{frontend_url}/reset-password?token={reset_token}"
    safe_name = escape(user_name or "User")

    subject = "Reset Your Lead Finder Agent Password"
    no_reply_notice = "This is an automated no-reply email. Please do not reply to this message."
    text_body = (
        f"Hello {user_name or 'User'},\n\n"
        "We received a request to reset your password.\n"
        f"Open this link to reset it (expires in 15 minutes):\n{reset_link}\n\n"
        "If you did not request this, you can safely ignore this email.\n\n"
        "Regards,\nLead Finder Agent Team\n\n"
        f"{no_reply_notice}"
    )
    html_body = f"""
    <html>
      <head></head>
      <body style="font-family: sans-serif; line-height: 1.6; color: #333;">
        <p>Hello {safe_name},</p>
        <p>We received a request to reset your password.</p>
        <p>Click the button below to reset it.</p>
        <div style="margin: 30px 0;">
            <a href="{reset_link}" style="background-color: #c1121f; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Reset Password</a>
        </div>
        <p>This link will expire in 15 minutes.</p>
        <p>If you did not request this, you can safely ignore this email.</p>
        <br/>
        <p>Regards,<br/>Lead Finder Agent Team</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0 12px;" />
        <p style="font-size: 12px; color: #888;">{no_reply_notice}</p>
      </body>
    </html>
    """

    provider = (getattr(settings, "AUTH_EMAIL_PROVIDER", "auto") or "auto").strip().lower()

    if provider == "smtp":
        return await asyncio.to_thread(_send_email_sync, email, subject, html_body, text_body)

    if provider == "resend":
        return await _send_via_resend(email, subject, html_body)

    # "auto": prefer configured Auth SMTP (or fallback SMTP), fall back to Resend if not configured or fails
    if settings.auth_smtp_is_configured or settings.smtp_is_configured:
        sent = await asyncio.to_thread(_send_email_sync, email, subject, html_body, text_body)
        if sent:
            return True
        if settings.RESEND_API_KEY:
            logger.warning(f"SMTP send failed for {email}; falling back to Resend.")
            return await _send_via_resend(email, subject, html_body)
        return False

    if settings.RESEND_API_KEY:
        return await _send_via_resend(email, subject, html_body)

    logger.warning(
        f"Neither SMTP nor RESEND_API_KEY is configured. Mock sending password reset email to {email}."
    )
    return False

