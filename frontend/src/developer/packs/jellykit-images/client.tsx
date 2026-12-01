import { CompareImages } from './CompareImages'
import { GifMaker } from './GifMaker'
import { RedactImage, PixelateRegions, ScreenshotStudio } from './MarkedImage'

export const panels = {
  'image-compare': CompareImages,
  'image-redact': RedactImage,
  'image-pixelate': PixelateRegions,
  'screenshot-studio': ScreenshotStudio,
  'gif-maker': GifMaker,
}
