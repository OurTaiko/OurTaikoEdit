// Where OurTaiko's published files are: the same paths under two roots. (Nothing is imported
// here: the desktop app's content policy is made of these addresses too.)

export const CANONICAL_ROOT = 'https://distrib.ourtaiko.org/'
/** Its copy for mainland China. */
export const MIRROR_ROOT = 'https://static.sakura-bot.cn/ourtaiko/'

/** Both, the one to try first in front (the platform's `prefersMirror`). */
export const distributionRoots = (mirror: boolean): string[] => (mirror ? [MIRROR_ROOT, CANONICAL_ROOT] : [CANONICAL_ROOT, MIRROR_ROOT])
