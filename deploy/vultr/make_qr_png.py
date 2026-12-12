"""Write a PNG for a Telegram QR login URL. Usage: make_qr_png.py URL OUT.png"""

import sys

import qrcode


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: make_qr_png.py tg://login?token=... out.png")
    url, out = sys.argv[1], sys.argv[2]
    img = qrcode.make(url)
    img.save(out)
    print(out)


if __name__ == "__main__":
    main()
