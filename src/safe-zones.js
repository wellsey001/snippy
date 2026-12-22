'use strict';
// Where each app puts its own buttons, captions and bars over a full-screen portrait video, as
// shares of the frame (from the apps' layouts at the time of writing; they change now and then).
// Used by both the desktop and the phone app.
const SAFE_ZONES = {
  tiktok: { name: 'TikTok', zones: [
    { x: 0, y: 0, w: 1, h: 0.075, label: 'Following · For You' },
    { x: 0.86, y: 0.36, w: 0.14, h: 0.44, label: 'Like, comment, share' },
    { x: 0, y: 0.8, w: 1, h: 0.2, label: 'Name, caption and sound' },
  ] },
  reels: { name: 'Instagram Reels', zones: [
    { x: 0, y: 0, w: 1, h: 0.08, label: 'Reels · camera' },
    { x: 0.86, y: 0.5, w: 0.14, h: 0.3, label: 'Like, comment, share' },
    { x: 0, y: 0.8, w: 1, h: 0.2, label: 'Name, caption and audio' },
  ] },
  shorts: { name: 'YouTube Shorts', zones: [
    { x: 0, y: 0, w: 1, h: 0.07, label: 'Search · menu' },
    { x: 0.85, y: 0.42, w: 0.15, h: 0.4, label: 'Like, dislike, comment, share' },
    { x: 0, y: 0.82, w: 1, h: 0.18, label: 'Channel, title and sound' },
  ] },
  whatsapp: { name: 'WhatsApp status', zones: [
    { x: 0, y: 0, w: 1, h: 0.1, label: 'Progress bar and name' },
    { x: 0, y: 0.89, w: 1, h: 0.11, label: 'Reply' },
  ] },
};
