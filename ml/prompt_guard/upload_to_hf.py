"""Upload trained ONNX prompt-injection guard artifacts to Hugging Face Hub."""

from __future__ import annotations

import os
from pathlib import Path
from huggingface_hub import HfApi

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"


def main():
    repo_id = os.environ.get("HF_REPO_ID", "").strip()
    token = os.environ.get("HF_TOKEN", "").strip()
    if not repo_id or not token:
        raise SystemExit(
            "Set HF_REPO_ID (e.g. bapatata688/adia-prompt-guard-onnx) and HF_TOKEN first."
        )

    api = HfApi(token=token)
    api.create_repo(repo_id=repo_id, repo_type="model", exist_ok=True)

    uploads = [
        (ARTIFACTS_DIR / "prompt_guard_head.onnx", "prompt_guard_head.onnx"),
        (ARTIFACTS_DIR / "metrics.json", "metrics.json"),
        (ARTIFACTS_DIR / "MODEL_CARD.md", "README.md"),
    ]
    for local_path, remote_name in uploads:
        if not local_path.is_file():
            raise FileNotFoundError(f"Missing artifact: {local_path}. Run train_shared_head.py first.")
        api.upload_file(
            path_or_fileobj=str(local_path),
            path_in_repo=remote_name,
            repo_id=repo_id,
            repo_type="model",
        )
        print(f"Uploaded {remote_name} -> https://huggingface.co/{repo_id}")


if __name__ == "__main__":
    main()
