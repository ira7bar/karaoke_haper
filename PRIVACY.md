# Privacy policy

This app runs the קריוקי חאפר karaoke queue. It makes karaoke videos and uploads them to one YouTube channel, which belongs to the app's owner.

## Google and YouTube data

The app uses YouTube API Services. Only the channel's owner signs in with Google. Visitors who request songs never do.

With the owner's permission, the app uploads videos to that channel, reads the privacy status of those videos, and makes a video public when an admin approves it or has turned on automatic approval. It uses Google data for nothing else, and does not sell it or share it with anyone.

The owner's sign-in token is stored as a secret with the services that run the app. The owner can withdraw access at any time in their [Google security settings](https://security.google.com/settings/security/permissions).

Google's own use of data is described in the [Google Privacy Policy](https://policies.google.com/privacy). By using YouTube through this app, you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms).

## Song requests

A request stores what was typed into the form: the song name, the language, any lyrics or lyrics link, and the audio file. Audio files are private, and are deleted once the song is approved or rejected. The song and its status are shown publicly in the queue. Requesting a song does not involve a name, email address or account. The app has no advertising or analytics. A sign-in cookie is set only for admins.

Requests are stored in Supabase. When a video is ready, the song's name and the video's link may be emailed to the app's owner through Resend. The companies that host the app may keep standard technical logs.

## Bug reports and suggestions

A report stores its text, the date, and a name and image if you add them. Only the app's owner can see it, in the admin page and by email through Resend. The owner can delete it at any time. Images are made smaller in your browser before they are sent, which also removes location data.

## Contact

To ask a question or have a request deleted, [open an issue](https://github.com/ira7bar/karaoke_haper/issues).
