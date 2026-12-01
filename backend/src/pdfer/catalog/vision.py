"""Color-vision previews in linear sRGB.

Dichromacy matrices at full severity from Machado, Oliveira & Fernandes (2009),
A Physiologically-based Model for Simulation of Color Vision Deficiency,
https://doi.org/10.1109/TVCG.2009.113 . The monochromacy preview uses Rec. 709 luminance.
"""
import numpy as np
from PIL import Image

MATRICES = {
    "Protanopia": ((.152286, 1.052583, -.204868), (.114503, .786281, .099216), (-.003882, -.048116, 1.051998)),
    "Deuteranopia": ((.367322, .860646, -.227968), (.280085, .672501, .047413), (-.011820, .042940, .968881)),
    "Tritanopia": ((1.255528, -.076749, -.178779), (-.078411, .930809, .147602), (.004733, .691367, .303900)),
    "Achromatopsia": ((.2126, .7152, .0722),) * 3,
}
MODES = tuple(MATRICES)
_samples = np.arange(256, dtype=np.float32) / 255
_LINEAR = np.where(_samples <= .04045, _samples / 12.92, ((_samples + .055) / 1.055) ** 2.4)


def simulate(image: Image.Image, mode: str) -> Image.Image:
    """Preserve image size and alpha. Work on strips to bound temporary memory."""
    if mode not in MATRICES:
        raise ValueError("Choose a listed color-vision simulation.")
    matrix = np.asarray(MATRICES[mode], dtype=np.float32)
    result = image.convert("RGBA")
    for top in range(0, image.height, 128):
        bounds = (0, top, image.width, min(top + 128, image.height))
        pixels = np.array(result.crop(bounds))
        rgb = np.clip(_LINEAR[pixels[:, :, :3]] @ matrix.T, 0, 1)
        srgb = np.where(rgb <= .0031308, 12.92 * rgb, 1.055 * rgb ** (1 / 2.4) - .055)
        pixels[:, :, :3] = np.rint(255 * srgb).astype(np.uint8)
        result.paste(Image.fromarray(pixels), (0, top))
    return result
