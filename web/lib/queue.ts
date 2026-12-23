import "server-only";

// The worker makes pending songs with this in locked_by first. Marking the rows, instead of
// naming them in the run, means quick presses are never lost: GitHub queues only one run.
export const SELECTED = "selected";

/** Puts a song back in the queue, to be made as soon as the worker starts. The worker makes a new video, so this forgets the old one. */
export const REQUEUE = {
  status: "pending",
  error_message: null,
  youtube_video_id: null,
  youtube_url: null,
  preview_image_url: null,
  locked_by: SELECTED,
  locked_at: null,
};
