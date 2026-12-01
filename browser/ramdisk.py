"""Load the stock guest's virtio entropy module before switching to the application disk."""
import gzip
from pathlib import Path


def prepare(source: Path, target: Path):
    archive = gzip.decompress(source.read_bytes())
    output = bytearray()
    start = 0
    installed = False
    align = lambda n: (n + 3) & ~3
    while archive[start:start + 6] == b"070701":
        header = bytearray(archive[start:start + 110])
        size, namesize = int(header[54:62], 16), int(header[94:102], 16)
        name = archive[start + 110:start + 110 + namesize]
        data_start = align(start + 110 + namesize)
        data = archive[data_start:data_start + size]
        if name.rstrip(b"\0") in (b"init", b"./init"):
            original = b"modprobe -a ext4 virtio_blk virtio_net"
            if original not in data:
                raise ValueError("Unexpected upstream boot script.")
            data = data.replace(original, b"modprobe -a ext4 virtio_blk virtio_rng\necho 'pdfer: opening the application disk'")
            data = data.replace(b"exec switch_root", b"echo 'pdfer: switching to the local document engine'\nexec switch_root")
            header[54:62] = f"{len(data):08x}".encode()
            installed = True
        output.extend(header + name)
        output.extend(bytes(align(len(output)) - len(output)))
        output.extend(data)
        output.extend(bytes(align(len(output)) - len(output)))
        start = align(data_start + size)
        if name == b"TRAILER!!!\0": break
    if not installed:
        raise ValueError("The pinned initramfs has no boot script.")
    target.write_bytes(gzip.compress(bytes(output), mtime=0))
