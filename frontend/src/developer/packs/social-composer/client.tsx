import { SocialComposer } from './SocialComposer'

const routes = {
  'og-image-maker': 'og',
  'social-image-maker': 'square',
  'social-image-resizer': 'square',
  'instagram-post-image': 'square',
  'instagram-story-image': 'story',
  'x-post-image': 'xpost',
  'x-header-image': 'xheader',
  'linkedin-post-image': 'linkedin',
  'linkedin-banner-image': 'linkedbanner',
  'youtube-thumbnail-image': 'thumbnail',
  'youtube-banner-image': 'channel',
  'profile-picture-maker': 'avatar',
}
export const panels = Object.fromEntries(
  Object.entries(routes).map(([slug, initial]) => [
    slug,
    ({ active }: { active: boolean }) => <SocialComposer active={active} initial={initial} />,
  ]),
)
