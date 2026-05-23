# BgDrop — Batch Background Remover

Clean, minimal Flask app for batch background removal powered by `rembg`.

## Setup

```bash
cd bgremover

# Create virtualenv (recommended)
python -m venv .venv
source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Run
python app.py
```

Then open http://localhost:5000 in your browser.

## Features

- **Drag & drop** or browse — upload multiple images at once
- **Batch processing** — all images processed concurrently in a background thread
- **Live progress bars** — per-file status + overall batch progress
- **Checkerboard preview** — transparent background shown correctly in results grid
- **Download individually** or **Download all as ZIP**

## Notes

- First run downloads the rembg U2Net model (~170MB) automatically to `~/.u2net/`
- Processed images are saved as transparent PNGs in the `outputs/` folder
- For GPU acceleration: `pip install rembg[gpu]` and make sure CUDA is set up

## GPU (optional)

```bash
pip install rembg[gpu]
```

Set `REMBG_PROVIDER=cuda` env var or it auto-detects.
