export type Status =
  | "pending"
  | "processing"
  | "uploaded_private"
  | "approved"
  | "rejected"
  | "failed";

export type Language = "he" | "en" | "other";

/** What anyone may see. */
export interface PublicSong {
  id: string;
  created_at: string;
  query_text: string;
  title: string | null;
  artist: string | null;
  language: Language;
  status: Status;
  youtube_url: string | null;
}

/** What /admin sees. */
export interface AdminSong extends PublicSong {
  source_url: string | null;
  attempts: number;
  locked_by: string | null;
  updated_at: string;
  lyrics_text: string | null;
  lyrics_source: string | null;
  youtube_video_id: string | null;
  preview_image_url: string | null;
  error_message: string | null;
}

/** A bug report or suggestion, as /admin sees it. */
export interface Report {
  id: string;
  created_at: string;
  message: string;
  name: string | null;
  image_url: string | null;
}
