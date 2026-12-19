#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
TGZ_PATH="${TMP_DIR}/anylang.tgz"
IMAGE_NAME="anylang-smoke-test"

cleanup() {
	rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

cd "${ROOT_DIR}"

echo "==> 1/4 Building package..."
npm run build

echo "==> 2/4 Packing ./dist into fixed archive anylang.tgz..."
PACKED_FILE="$(npm pack ./dist --pack-destination "${TMP_DIR}" --silent | tail -n 1)"
mv "${TMP_DIR}/${PACKED_FILE}" "${TGZ_PATH}"

# echo "==> 3/4 Linting packed tarball with publint..."
# npx --yes publint "${TGZ_PATH}"

echo "==> 4/4 Running clean-room smoke tests in Docker..."
docker build -t "${IMAGE_NAME}" "${ROOT_DIR}/examples/smoke"
docker run --rm -v "${TGZ_PATH}:/pkg/anylang.tgz:ro" "${IMAGE_NAME}"
