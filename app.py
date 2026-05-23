import io
import uuid
import zipfile
import threading
from pathlib import Path
from flask import Flask, request, jsonify, send_file, render_template
from rembg import remove
from PIL import Image

app = Flask(__name__)

OUTPUT_FOLDER = Path("outputs")
OUTPUT_FOLDER.mkdir(exist_ok=True)

ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "bmp", "tiff"}

# job_id -> { total, done, failed, results: [{original, output}], errors: [...] }
jobs: dict = {}
jobs_lock = threading.Lock()


def allowed_file(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS


def delete_file(path: Path):
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass


def process_images(job_id: str, files_data: list[tuple[str, bytes]]):
    """Run in background thread. files_data = [(original_filename, bytes)]."""
    with jobs_lock:
        jobs[job_id]["total"] = len(files_data)

    for original_name, data in files_data:
        stem = Path(original_name).stem
        out_name = f"{stem}_{job_id[:8]}.png"
        out_path = OUTPUT_FOLDER / out_name

        try:
            result_bytes = remove(data)
            img = Image.open(io.BytesIO(result_bytes)).convert("RGBA")
            img.save(out_path, "PNG")
            with jobs_lock:
                jobs[job_id]["done"] += 1
                jobs[job_id]["results"].append(
                    {"original": original_name, "output": out_name}
                )
        except Exception as e:
            with jobs_lock:
                jobs[job_id]["failed"] += 1
                jobs[job_id]["errors"].append(
                    {"original": original_name, "error": str(e)}
                )


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/upload", methods=["POST"])
def upload():
    if "files" not in request.files:
        return jsonify({"error": "No files provided"}), 400

    uploaded = request.files.getlist("files")
    # Read into memory — uploads never touch disk
    valid = [(f.filename, f.read()) for f in uploaded if f and allowed_file(f.filename)]

    if not valid:
        return jsonify({"error": "No valid image files"}), 400

    job_id = str(uuid.uuid4())
    with jobs_lock:
        jobs[job_id] = {"total": 0, "done": 0, "failed": 0, "results": [], "errors": []}

    thread = threading.Thread(target=process_images, args=(job_id, valid), daemon=True)
    thread.start()

    return jsonify({"job_id": job_id, "count": len(valid)})


@app.route("/api/status/<job_id>")
def status(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "Job not found"}), 404
    processed = job["done"] + job["failed"]
    complete = processed >= job["total"] > 0
    return jsonify({
        "total": job["total"],
        "done": job["done"],
        "failed": job["failed"],
        "complete": complete,
        "results": job["results"] if complete else [],
        "errors": job["errors"],
    })


@app.route("/api/download/<filename>")
def download_single(filename: str):
    path = OUTPUT_FOLDER / filename
    if not path.exists() or not path.is_file():
        return jsonify({"error": "File not found"}), 404

    # Read into memory, delete from disk, then serve
    data = path.read_bytes()
    delete_file(path)

    # Remove this result from its job store entry
    with jobs_lock:
        for job in jobs.values():
            job["results"] = [r for r in job["results"] if r["output"] != filename]

    return app.response_class(
        response=data,
        status=200,
        mimetype="image/png",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@app.route("/api/download-zip/<job_id>")
def download_zip(job_id: str):
    with jobs_lock:
        job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "Job not found"}), 404

    # Build zip entirely in memory
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for r in job["results"]:
            fp = OUTPUT_FOLDER / r["output"]
            if fp.exists():
                zf.writestr(r["output"], fp.read_bytes())

    # Delete all output files for this job, then drop the job
    for r in job["results"]:
        delete_file(OUTPUT_FOLDER / r["output"])
    with jobs_lock:
        jobs.pop(job_id, None)

    buf.seek(0)
    return send_file(
        buf,
        as_attachment=True,
        download_name=f"removed_bg_{job_id[:8]}.zip",
        mimetype="application/zip"
    )


if __name__ == "__main__":
    app.run(debug=True, port=5000)