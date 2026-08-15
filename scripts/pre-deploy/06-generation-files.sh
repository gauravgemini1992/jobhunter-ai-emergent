#!/usr/bin/env bash
# 06 — PDF / DOCX generation service files present.
set -euo pipefail

for f in \
  "/app/services/pdf/pdf.service.jsx" \
  "/app/services/pdf"
do
  if [ ! -e "$f" ]; then
    echo "❌ Missing generation asset: $f"
    exit 1
  fi
done

# @react-pdf/renderer must be installed
if [ ! -d "/app/node_modules/@react-pdf/renderer" ]; then
  echo "❌ @react-pdf/renderer not installed"
  exit 1
fi

# docx package must be installed
if [ ! -d "/app/node_modules/docx" ]; then
  echo "❌ docx package not installed"
  exit 1
fi

echo "✅ PDF + DOCX generation service files and dependencies present."
exit 0
