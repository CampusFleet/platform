/**
 * "How the portal works" videos (one per role + the all-roles overview). Data is generated into
 * `video-data.ts` by campusfleet-videos/tools/upload.ts; never hard-code URLs or the version, import them from here.
 * `GUIDE_VIDEO_VERSION` is also the intro-video seen version stored in `users.guides_seen[role]`.
 */
import type { GuideRole } from "./types";
import { GUIDE_VIDEO_DATA, GUIDE_VIDEO_HOST, GUIDE_VIDEO_VERSION } from "./video-data";

export { GUIDE_VIDEO_HOST, GUIDE_VIDEO_VERSION };

export interface GuideVideoFile {
  url: string;
  poster: string;
  durationSec: number;
}

export interface GuideVideo {
  title: string;
  /** 16:9, for wide screens. */
  landscape: GuideVideoFile;
  /** 9:16, for phones. */
  portrait: GuideVideoFile;
}

const DATA: Record<GuideRole | "overview", GuideVideo> & { attendance?: GuideVideo } = GUIDE_VIDEO_DATA;

/** The video of one role's portal. */
export const guideVideoFor = (role: GuideRole): GuideVideo => DATA[role];

/** "Ek bus ka din": how all roles work together. */
export const overviewVideo: GuideVideo = DATA.overview;
/** "How attendance works" (boarding layers, docs/BOARDING_LAYERS.md); null until the video is published. */
export const attendanceVideo: GuideVideo | null = DATA.attendance ?? null;

/** localStorage key that caches "this browser has seen the intro video of `role` at `version`". */
export const introVideoLocalKey = (role: GuideRole, version: number = GUIDE_VIDEO_VERSION) => `campusfleet_intro_video_${role}_v${version}`;
