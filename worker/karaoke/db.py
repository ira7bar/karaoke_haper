"""Supabase access over its REST and Storage HTTP APIs."""

import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

from .config import Config

log = logging.getLogger("karaoke.db")

AUDIO_EXTENSIONS = ("mp3", "m4a", "wav", "flac", "ogg", "opus")
MAX_ERROR_LENGTH = 1000

# The website puts this in locked_by of a pending song to have it made now.
SELECTED = "selected"


class Database:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.session = requests.Session()
        self.session.headers.update(
            {"apikey": cfg.supabase_key, "Authorization": f"Bearer {cfg.supabase_key}"}
        )

    def _request(self, method: str, path: str, **kwargs) -> requests.Response:
        kwargs.setdefault("timeout", 30)
        response = self.session.request(method, f"{self.cfg.supabase_url}{path}", **kwargs)
        if not response.ok:
            raise requests.HTTPError(
                f"Supabase {method} {path} returned {response.status_code}: {response.text[:300]}",
                response=response,
            )
        return response

    # --- queue -----------------------------------------------------------

    def check(self) -> None:
        self._request("GET", "/rest/v1/karaoke_songs", params={"select": "id", "limit": 1})

    def claim_next(self) -> dict | None:
        rows = self._request(
            "POST",
            "/rest/v1/rpc/claim_next_karaoke_song",
            json={"worker_id": self.cfg.worker_id},
        ).json()
        return rows[0] if rows else None

    def claim_selected(self) -> dict | None:
        """Claim the oldest song an admin picked. The filters make the update atomic, like the RPC."""
        filters = {"status": "eq.pending", "locked_by": f"eq.{SELECTED}"}
        while True:
            rows = self._request(
                "GET", "/rest/v1/karaoke_songs",
                params={**filters, "select": "id,attempts", "order": "created_at", "limit": 1},
            ).json()
            if not rows:
                return None
            claimed = self._request(
                "PATCH", "/rest/v1/karaoke_songs",
                params={**filters, "id": f"eq.{rows[0]['id']}"},
                json={
                    "status": "processing",
                    "attempts": rows[0]["attempts"] + 1,
                    "locked_by": self.cfg.worker_id,
                    "locked_at": datetime.now(timezone.utc).isoformat(),
                },
                headers={"Prefer": "return=representation"},
            ).json()
            if claimed:
                return claimed[0]

    def has_selected(self) -> bool:
        params = {"status": "eq.pending", "locked_by": f"eq.{SELECTED}", "select": "id", "limit": 1}
        return bool(self._request("GET", "/rest/v1/karaoke_songs", params=params).json())

    def update_song(self, song_id: str, **fields) -> None:
        """Update a row, retrying: losing the final write would orphan an upload."""
        for attempt in range(1, 5):
            try:
                self._request(
                    "PATCH",
                    "/rest/v1/karaoke_songs",
                    params={"id": f"eq.{song_id}"},
                    json=fields,
                )
                log.info("Updated song %s: %s", song_id, ", ".join(fields))
                return
            except requests.RequestException as exc:
                status = exc.response.status_code if exc.response is not None else None
                if attempt == 4 or (status is not None and status < 500):
                    raise
                log.warning("Update failed (attempt %d), retrying: %s", attempt, exc)
                time.sleep(2**attempt)

    def auto_approve(self) -> bool:
        """Whether an admin turned on auto-approve. Any problem means no: the video then waits for review."""
        params = {"id": "eq.1", "select": "auto_approve_until"}
        try:
            rows = self._request("GET", "/rest/v1/karaoke_settings", params=params).json()
        except requests.RequestException as exc:
            log.warning("Auto-approve is off; its setting could not be read: %s", exc)
            return False
        until = rows[0]["auto_approve_until"] if rows else None
        return bool(until) and datetime.fromisoformat(until) > datetime.now(timezone.utc)

    def mark_failed(self, song_id: str, message: str) -> None:
        self.update_song(song_id, status="failed", error_message=message[:MAX_ERROR_LENGTH])

    def fail_stale_songs(self) -> None:
        """Surface rows left in 'processing' by a killed run so an admin can retry them."""
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=self.cfg.stale_minutes)
        rows = self._request(
            "PATCH",
            "/rest/v1/karaoke_songs",
            params={"status": "eq.processing", "locked_at": f"lt.{cutoff.isoformat()}"},
            json={
                "status": "failed",
                "error_message": "The worker stopped before finishing (timeout or crash).",
            },
            headers={"Prefer": "return=representation"},
        ).json()
        for row in rows:
            log.warning("Marked stale song %s as failed (was locked by %s)", row["id"], row["locked_by"])

    # --- storage (optional) ------------------------------------------------

    def upload_preview(self, song_id: str, image: Path) -> str | None:
        """Upload the preview image. Returns None when storage is not set up."""
        bucket = self.cfg.preview_bucket
        try:
            self._request(
                "POST",
                f"/storage/v1/object/{bucket}/{song_id}.jpg",
                data=image.read_bytes(),
                headers={"Content-Type": "image/jpeg", "x-upsert": "true"},
            )
        except requests.RequestException as exc:
            log.warning("Preview skipped; is there a public bucket named %r? %s", bucket, exc)
            return None
        # The version parameter stops browsers showing the old image after a retry.
        return (
            f"{self.cfg.supabase_url}/storage/v1/object/public/{bucket}/{song_id}.jpg"
            f"?v={int(time.time())}"
        )

    def delete_audio(self, song_id: str) -> None:
        """Best effort, like the website after an approval."""
        try:
            self._request(
                "DELETE",
                f"/storage/v1/object/{self.cfg.audio_bucket}",
                json={"prefixes": [f"{song_id}.{ext}" for ext in AUDIO_EXTENSIONS]},
            )
        except requests.RequestException as exc:
            log.warning("Could not delete the audio of song %s: %s", song_id, exc)

    def download_manual_audio(self, song_id: str, dest_dir: Path) -> Path | None:
        """Manual upload hook: use <audio bucket>/<song id>.<ext> if an admin put one there."""
        bucket = self.cfg.audio_bucket
        try:
            files = self._request(
                "POST",
                f"/storage/v1/object/list/{bucket}",
                json={"prefix": "", "search": song_id, "limit": 10},
            ).json()
        except requests.RequestException as exc:
            log.info("No manual audio bucket available (%s)", exc)
            return None

        wanted = {f"{song_id}.{ext}" for ext in AUDIO_EXTENSIONS}
        name = next((f["name"] for f in files if f["name"].lower() in wanted), None)
        if name is None:
            return None

        log.info("Using manually uploaded audio %s/%s", bucket, name)
        dest = dest_dir / f"source{Path(name).suffix.lower()}"
        dest.write_bytes(
            self._request("GET", f"/storage/v1/object/{bucket}/{name}", timeout=120).content
        )
        return dest
