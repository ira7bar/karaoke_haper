"""Email the admin through Resend when a video is ready for review. Optional."""

import logging

import requests

from .config import Config

log = logging.getLogger("karaoke.notify")


def email_ready_for_review(cfg: Config, title: str, artist: str | None, video_url: str) -> None:
    """Best effort: the video is already uploaded, so a failed email must not fail the song."""
    if not (cfg.resend_api_key and cfg.notify_email):
        log.info("Email skipped; RESEND_API_KEY and NOTIFY_EMAIL are not both set")
        return
    name = " - ".join(filter(None, [artist, title]))
    try:
        response = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {cfg.resend_api_key}"},
            json={
                # Resend's shared sender. It can only write to the Resend account's own address.
                "from": f"{cfg.channel_name} <onboarding@resend.dev>",
                "to": [cfg.notify_email],
                "subject": " ".join(f"שיר חדש ממתין לאישור: {name}".split()),
                "text": f"{name}\n\nצפייה (פרטי): {video_url}\nאישור או דחייה: {cfg.site_url}/admin\n",
            },
            timeout=20,
        )
        if response.ok:
            log.info("Emailed the admin")
        else:
            log.warning("Email failed (%d): %s", response.status_code, response.text[:300])
    except requests.RequestException as exc:
        log.warning("Email failed: %s", exc)
