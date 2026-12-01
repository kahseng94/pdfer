from PIL import Image
import pytest

from pdfer.catalog.vision import MODES, simulate


@pytest.mark.parametrize("mode", MODES)
def test_simulation_keeps_neutrals_alpha_and_dimensions(mode):
    source = Image.new("RGBA", (2, 131), (128, 128, 128, 63))
    source.putpixel((1, 130), (255, 0, 0, 209))
    out = simulate(source, mode)
    assert out.size == source.size and out.getpixel((0, 0)) == (128, 128, 128, 63)
    assert out.getpixel((1, 130))[-1] == 209
    assert out.getpixel((1, 130))[:3] != (255, 0, 0)
    if mode == "Achromatopsia":
        assert out.getpixel((1, 130))[:3] == (127, 127, 127)
