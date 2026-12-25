#!/usr/bin/env python3
"""Build the static zero-dependency Rust PDF deskew worker (x86_64-unknown-linux-musl)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CRATE = ROOT / "native/pdf_deskew"
DEFAULT_TARGET = "x86_64-unknown-linux-musl"


def resolve_cargo(parser):
    env = os.environ.copy()
    local = ROOT / "artifacts/rust-dtw-toolchain"
    local_cargo = local / "cargo/bin/cargo"
    if local_cargo.exists():
        env.update(
            CARGO_HOME=str(local / "cargo"),
            RUSTUP_HOME=str(local / "rustup"),
            RUSTC=str(local / "cargo/bin/rustc"),
        )
        return str(local_cargo), env
    cargo = shutil.which("cargo")
    if cargo is None:
        parser.error("Rust is required. Install a toolchain from https://rustup.rs, then rerun this build.")
    return cargo, env


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="Run Rust unit tests before the release build")
    parser.add_argument("--target", default=DEFAULT_TARGET, help=f"Rust target triple (default: {DEFAULT_TARGET})")
    parser.add_argument(
        "--target-cpu",
        default="x86-64-v3",
        help="Target CPU ISA level for RUSTFLAGS (default: x86-64-v3, supported on Haswell+/EPYC)",
    )
    args = parser.parse_args()
    cargo, env = resolve_cargo(parser)
    if args.target_cpu:
        existing_flags = env.get("RUSTFLAGS", "").strip()
        cpu_flag = f"-C target-cpu={args.target_cpu}"
        env["RUSTFLAGS"] = f"{existing_flags} {cpu_flag}".strip() if existing_flags else cpu_flag

    base = [cargo, "--offline"]
    if args.test:
        subprocess.run(base + ["test", "--manifest-path", str(CRATE / "Cargo.toml")], env=env, check=True)
    cmd = base + ["build", "--release", "--manifest-path", str(CRATE / "Cargo.toml")]
    if args.target:
        cmd += ["--target", args.target]
    subprocess.run(cmd, env=env, check=True)

    rel_dir = CRATE / "target" / args.target / "release" if args.target else CRATE / "target/release"
    binary = rel_dir / "mw-pdf-deskew-worker"
    sources = {
        str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(CRATE.glob("src/*.rs")) + [CRATE / "Cargo.toml"]
    }
    compiler = subprocess.check_output([env.get("RUSTC", "rustc"), "--version"], env=env, text=True).strip()
    info = {
        "compiler": compiler,
        "target": args.target,
        "target_cpu": args.target_cpu,
        "profile": "release",
        "binary_bytes": binary.stat().st_size,
        "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
        "sources_sha256": sources,
        "dependencies": "Rust standard library only (static musl)",
    }
    (rel_dir / "build-info.json").write_text(json.dumps(info, indent=2) + "\n")
    if args.target == DEFAULT_TARGET:
        bin_dir = CRATE / "bin"
        bin_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(binary, bin_dir / "mw-pdf-deskew-worker")
        (bin_dir / "mw-pdf-deskew-worker").chmod(0o755)
        (bin_dir / "build-info.json").write_text(json.dumps(info, indent=2) + "\n")
    print(f"Built {binary} ({binary.stat().st_size:,} bytes) with {compiler}")


if __name__ == "__main__":
    main()
