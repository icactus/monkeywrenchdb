#!/usr/bin/env python3
"""Build the dependency-free DTW library; never compile during alignment."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CRATE = ROOT / "native/packed_dtw"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="Run Rust unit tests before the release build")
    args = parser.parse_args()
    env = os.environ.copy()
    cargo = shutil.which("cargo")
    if cargo is None:
        local = ROOT / "artifacts/rust-dtw-toolchain"
        cargo = str(local / "cargo/bin/cargo")
        if not Path(cargo).exists():
            parser.error("Rust is required. Install a toolchain from https://rustup.rs, then rerun this build.")
        env.update(CARGO_HOME=str(local / "cargo"), RUSTUP_HOME=str(local / "rustup"),
                   RUSTC=str(local / "cargo/bin/rustc"))
    base = [cargo, "--offline"]
    if args.test:
        subprocess.run(base + ["test", "--manifest-path", str(CRATE / "Cargo.toml")], env=env, check=True)
    subprocess.run(base + ["build", "--release", "--manifest-path", str(CRATE / "Cargo.toml")], env=env, check=True)
    sources = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
               for p in (CRATE / "Cargo.toml", CRATE / "Cargo.lock", CRATE / "src/lib.rs")}
    compiler = subprocess.check_output([env.get("RUSTC", "rustc"), "--version"], env=env, text=True).strip()
    info = {"compiler": compiler, "profile": "release", "sources_sha256": sources,
            "dependencies": "Rust standard library only", "command": base + ["build", "--release"]}
    (CRATE / "target/release/build-info.json").write_text(json.dumps(info, indent=2) + "\n")
    print(f"Built {CRATE / 'target/release'} with {compiler}")


if __name__ == "__main__":
    main()
