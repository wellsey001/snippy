'use strict';
// The ready-made video styles, used by both the desktop and the phone app.
const VIDEO_TEMPLATES = [
  { id: 'recap', recap: true, name: 'Recap', desc: '“And with that, it comes to an end”, then everything in date order, cut fast. For a year, a month or a trip.', swatch: 'linear-gradient(135deg,#0b0b0f 45%,#f8fafc)',
    bpm: 120, pattern: [1], trans: [[null, 0]], look: 'none', move: 'none', titleAnim: 'typewriter' },
  { id: 'quick', name: 'Quick cuts', desc: 'Fast and punchy: a cut on almost every beat, with flashes.', swatch: 'linear-gradient(135deg,#FF3B6B,#FFE14D)',
    bpm: 128, pattern: [2, 1, 1, 2, 1, 1, 1, 1], trans: [['flash', 0.18], [null, 0]], look: 'vivid', move: 'punch', titleAnim: 'pop' },
  { id: 'travel', name: 'Smooth travel', desc: 'Gentle crossfades and slow camera drift. Lovely for trips.', swatch: 'linear-gradient(135deg,#38BDF8,#F59E0B)',
    bpm: 100, pattern: [4], trans: [['cross', 0.6]], look: 'warm', move: 'drift', titleAnim: 'slide' },
  { id: 'hype', name: 'Hype', desc: 'Whips, zooms and glitches with big shouty stickers.', swatch: 'linear-gradient(135deg,#8B5CF6,#F472B6)',
    bpm: 140, pattern: [2, 2, 1, 1, 2], trans: [['whip', 0.25], ['zoom', 0.3], ['glitch', 0.25], ['spin', 0.35]], look: 'vivid', move: 'punch', titleAnim: 'pop',
    stickers: [['shout', 'YES!'], ['burst', 'WOW!'], ['shout', 'BOOM!']] },
  { id: 'memories', name: 'Memories', desc: 'Slow, warm and nostalgic, with film grain and soft fades.', swatch: 'linear-gradient(135deg,#B45309,#FDE68A)',
    bpm: 90, pattern: [4, 4, 6], trans: [['dip', 0.5], ['cross', 0.8]], look: 'vintage', fx: 'grain', move: 'drift', titleAnim: 'fade' },
  { id: 'slideshow', name: 'Photo slideshow', desc: 'For photos: each one zooms gently, with soft crossfades.', swatch: 'linear-gradient(135deg,#10B981,#A7F3D0)',
    bpm: 100, pattern: [6], trans: [['cross', 0.7]], look: 'none', move: 'kenburns', titleAnim: 'fade' },
  { id: 'vlog', name: 'Day in my life', desc: 'Clean slides between shots, a bright look, and room for chat.', swatch: 'linear-gradient(135deg,#F97316,#FDBA74)',
    bpm: 110, pattern: [4, 2, 2], trans: [['push', 0.35]], look: 'vivid', move: 'none', titleAnim: 'slide' },
];
