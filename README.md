# Karaoke queue

People submit a song on a web page. That starts a GitHub Actions job, which removes the vocals, draws the lyrics on a still image, and uploads the video to YouTube as **private**. An admin watches it and publishes it with one click.

[Privacy policy](PRIVACY.md)

```
web/ (Next.js) ──► Supabase table karaoke_songs ◄── worker/ (Python, GitHub Actions)
     /  submit, see the queue                            yt-dlp → audio-separator → Pillow → ffmpeg
     /admin  approve, reject, retry ──► YouTube ◄── private upload
```

| Status | Meaning |
| --- | --- |
| `pending` | Waiting for the worker |
| `processing` | A worker has claimed it |
| `uploaded_private` | On YouTube as private, waiting for an admin |
| `approved` | Public |
| `rejected` | Declined. The private video stays on YouTube until you delete it there |
| `failed` | See the error in `/admin` |

**Auto-approve** in `/admin` publishes new videos without a review, and turns itself off after 12 hours. The worker checks it after each upload. If publishing fails, the video waits for review as usual.

## Before you start

- **YouTube's API audit.** YouTube locks videos as private when they are uploaded through an API project that was created after 28 July 2020 and has not passed its audit. Until your project passes, uploads work but **Approve cannot make them public**, and `/admin` tells you so. Apply with the [audit form](https://support.google.com/youtube/contact/yt_api_form). Until then you can download a finished video and upload it by hand in YouTube Studio.
- **YouTube often blocks downloads from cloud servers**, GitHub's included. See [YouTube asks for a sign-in](#youtube-asks-for-a-sign-in).
- **Rights.** Make sure you may use the recordings and lyrics you publish, and check YouTube's and Shironet's terms.

## 1. Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste `supabase/migrations/001_karaoke_queue.sql`, and run it once. Then do the same with `002_reports.sql`, for bug reports, and create a private `karaoke-reports` bucket for their images. Finally run `003_settings.sql`, for auto-approve.
3. In the project's API settings, copy the project URL and the **service role** key (or a newer `sb_secret_...` key). This key bypasses all access rules, so never put it in browser code.
4. Under **Storage**, create two buckets:
   - `karaoke-previews`, **public**: preview images for `/admin`. Without it, previews are skipped.
   - `karaoke-audio`, **private**: audio attached to requests. Set its file size limit to 50 MB and its allowed MIME types to `audio/*`.

### Recommended: close direct public access

The web app only talks to Supabase from its server, so it does not need the public access that the migration grants. As written, anyone who has your project's `anon` key can read every column (lyrics and error messages included), insert rows directly, and call the claim function. To close that, also run:

```sql
drop policy "Anyone can queue a song" on public.karaoke_songs;
drop policy "Anyone can read queue status" on public.karaoke_songs;
revoke execute on function public.claim_next_karaoke_song(text) from public, anon, authenticated;
grant execute on function public.claim_next_karaoke_song(text) to service_role;
```

## 2. YouTube access

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable **YouTube Data API v3**.
2. Set up the **OAuth consent screen** as External, and add the scope `https://www.googleapis.com/auth/youtube`.
3. Under **Branding**, fill in a home page, a privacy policy link and their domain; **Publish app** can stay disabled without them. This repository's page, its `PRIVACY.md` and `github.com` will do. Leave the logo empty.
4. Publish the app so its status is **In production**. While it is in *Testing*, tokens stop working after 7 days. You will see an "unverified app" warning when you sign in; for your own account you can continue past it.
5. Under **Credentials**, create an **OAuth client ID** of type **Desktop app** and download its JSON as `client_secrets.json`.
6. On a computer with a browser:

   ```bash
   python3.11 -m venv .venv
   ```

   ```bash
   source .venv/bin/activate
   ```

   ```bash
   pip install -r worker/requirements.txt
   ```

   ```bash
   python worker/get_youtube_token.py client_secrets.json
   ```

   Sign in and pick the channel that should own the videos. This writes `token.json`. Git ignores `token.json` and `client_secret*.json`; keep both private.

## 3. Test the worker locally

You need Python 3.11 or newer and `ffmpeg` (`brew install ffmpeg` or `sudo apt-get install ffmpeg`). Use the virtual environment from step 2.

**a. Make a video offline.** This uses no accounts. The first run downloads a model of about 65 MB.

```bash
python worker/run_queue.py --smoke song.mp3 --lyrics words.txt --title "שם השיר" --artist "שם הזמר"
```

Open `smoke-output/karaoke.mp4`. Check that the vocals are gone and that the Hebrew reads correctly.

**b. Check the accounts.** This changes nothing.

```bash
cp worker/.env.example worker/.env
```

Fill in `worker/.env`, then:

```bash
set -a; source worker/.env; set +a
```

```bash
python worker/run_queue.py --check
```

**c. Process one real song.** Submit one through the web app (step 4), or add a row in Supabase's Table Editor, then:

```bash
python worker/run_queue.py
```

The song should reach `uploaded_private`, and the private video should appear in YouTube Studio.

## 4. Web app

Locally:

```bash
cp web/.env.example web/.env.local
```

Fill in `web/.env.local`, then:

```bash
npm --prefix web install
```

```bash
npm --prefix web run dev
```

Open <http://localhost:3000> and <http://localhost:3000/admin>.

To host it on [Vercel](https://vercel.com), import this repository, set **Root Directory** to `web`, and add the variables from `web/.env.example`. Choose a long random `ADMIN_PASSWORD`.

## 5. GitHub Actions

The website starts the workflow when a song is added. A run makes up to 6 songs, then starts another run if more are waiting.

1. Under **Settings → Secrets and variables → Actions**, add:

   | Secret | Value |
   | --- | --- |
   | `SUPABASE_URL` | Project URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | Service role key |
   | `YT_CLIENT_SECRETS_JSON` | Contents of `client_secrets.json` |
   | `YT_TOKEN_JSON` | Contents of `token.json` |
   | `YT_COOKIES_B64` | Optional, see below |
   | `RESEND_API_KEY` | Optional: emails you when a video is ready for review, through [Resend](https://resend.com) |
   | `NOTIFY_EMAIL` | Optional: where to send it. Must be the address of the Resend account |

2. Submit a test song and use **Run workflow**.
3. If it succeeds, let the website start runs: set `GITHUB_WORKER_TOKEN` as described in `web/.env.example`.

Do the first run with a song in the queue. The workflow's cache is saved once, by the first successful run, and never updated after that. If the queue was empty, the model is missing from the cache and is downloaded again on every run. To reset it, delete the cache under **Actions → Caches**.

## How lyrics are chosen

The person adding a song can look the words up on Shironet, and fix them, before sending it. The worker then goes by `lyrics_source`:

1. `manual`: the stored `lyrics_text` is used as is.
2. `edited`, with or without a Shironet link: the words were checked or changed on the form or in `/admin`. They are used as is, and only the credits are looked up.
3. A Shironet link: that page is opened, in any language. **Retry** uses it again.
4. Otherwise Shironet is searched by title and artist, for Hebrew songs only.
5. If nothing is found, no video is made. The song goes to **Failed** in `/admin`, where **Edit** adds the words, and an email is sent.

Writer and composer credits appear on the image only when the lyrics came from Shironet. Shironet uses bot protection and may refuse some requests; the worker logs that and falls back.

To correct lyrics, edit `lyrics_text` in Supabase's Table Editor, set `lyrics_source` to `manual`, and press **Retry**.

## Troubleshooting

Each run logs every step with the song's ID. Failed songs show their error in `/admin`. A song that fails does not turn the Actions run red; bad secrets or an unreachable Supabase do, and in that case no song is claimed.

Set `LOG_LEVEL=DEBUG` for more detail, or `KEEP_TEMP=1` to keep the intermediate files.

### YouTube asks for a sign-in

Export cookies for youtube.com in Netscape `cookies.txt` format, ideally from a spare account, because YouTube may restrict an account used this way. Then encode the file and save the output as `YT_COOKIES_B64`:

```bash
base64 < cookies.txt | tr -d '\n'
```

Cookies expire, so this may need repeating. If it keeps failing, add the audio by hand or run the worker on your own computer.

### Adding audio by hand

Every song is submitted with an audio file. The form does not take YouTube links, because YouTube blocks downloads from GitHub. To add it to an existing request instead, copy the song's ID from `/admin`, upload the file to the `karaoke-audio` bucket as `<id>.mp3` (or `.m4a`, `.wav`, `.flac`, `.ogg`, `.opus`), and press **Retry**. Attached audio takes priority over the YouTube link, and is deleted when the song is approved or rejected.

### `invalid_grant`

The YouTube token expired or was revoked. Run `get_youtube_token.py` again and update `YT_TOKEN_JSON` in both GitHub and the web host.

### A song is stuck in `processing`

The worker was killed. The next run marks it `failed` once it has been locked for 90 minutes, and you can then retry it.

## Known limits

- The submission page has no rate limit or captcha, so anyone with its address can add songs and upload files.
- Songs over 10 minutes are refused (`MAX_DURATION_SECONDS`), to stay within the job's 45 minute timeout.
- The font, [Rubik](https://github.com/googlefonts/rubik) (`worker/assets/fonts/OFL.txt`), covers Hebrew, Latin, Cyrillic and Arabic. Other scripts show as boxes.
- `CHANNEL_NAME` (default `קריוקי חאפר`) is printed on the image and starts the YouTube title: `קריוקי חאפר - artist - song`.
- `SITE_URL` is linked in each video's description and in the emails.
- To change the look, replace `worker/assets/background.png` (1920×1080).
