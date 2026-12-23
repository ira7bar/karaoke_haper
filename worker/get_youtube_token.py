#!/usr/bin/env python3
"""Create the YouTube OAuth token. Run once on a computer with a browser.

  python worker/get_youtube_token.py client_secrets.json

Writes token.json; its contents go into the YT_TOKEN_JSON secret.
"""

import os
import sys
from pathlib import Path

from google_auth_oauthlib.flow import InstalledAppFlow

from karaoke.youtube import SCOPES


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    flow = InstalledAppFlow.from_client_secrets_file(sys.argv[1], SCOPES)
    # "consent" makes Google return a refresh token even if you approved before.
    credentials = flow.run_local_server(port=0, prompt="consent", access_type="offline")
    out = Path("token.json")
    out.touch(mode=0o600)
    out.write_text(credentials.to_json())
    os.chmod(out, 0o600)
    print(f"Saved {out.resolve()}. Keep it private and do not commit it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
