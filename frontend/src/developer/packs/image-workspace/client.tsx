import { ImageWorkbench } from './ImageWorkbench'
import { PhotoEditor } from './PhotoEditor'
import { ImageViewer } from './ImageViewer'

const single = [
  'image-compress',
  'image-convert',
  'image-rotate',
  'image-filters',
  'image-effects',
  'remove-background',
  'remove-white-background',
  'signature-extractor',
]
export const panels = {
  ...Object.fromEntries(
    single.map((slug) => [
      slug,
      ({ active }: { active: boolean }) => <ImageWorkbench slug={slug} active={active} />,
    ]),
  ),
  'photo-editor': PhotoEditor,
  'image-viewer': ImageViewer,
}
